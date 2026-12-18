type Provider = 'uber_eats' | 'doordash';
export const MARKETPLACE_LOGIN_URLS: Record<Provider, string> = {
  doordash: 'https://www.doordash.com/merchant/orders',
  uber_eats: 'https://merchants.ubereats.com/manager/orders',
};
export const MARKETPLACE_COOKIE_URLS: Record<Provider, string> = {
  doordash: 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/get_orders',
  uber_eats: 'https://merchants.ubereats.com/manager/api/getActiveOrders',
};
export function parseMarketplaceLoginCapture(provider: Provider, pageUrl: string, raw: string): Record<string, string | number> | null {
  if (raw.length > 16384) return null;
  try {
    const page = new URL(pageUrl);
    const allowed = provider === 'doordash' ? ['www.doordash.com', 'merchant-portal.doordash.com'] : ['merchants.ubereats.com'];
    if (page.protocol !== 'https:' || !allowed.includes(page.hostname)) return null;
    const input = JSON.parse(raw);
    if (input.type !== 'marketplace-session' || typeof input.url !== 'string') return null;
    const url = new URL(input.url);
    if (url.origin !== new URL(MARKETPLACE_COOKIE_URLS[provider]).origin) return null;
    const prefix = provider === 'doordash' ? '/merchant-analytics-service/api/' : '/manager/api/';
    if (!url.pathname.startsWith(prefix)) return null;
    const config: Record<string, string | number> = {};
    if (provider === 'doordash') {
      if (input.ddAttKey !== undefined) {
        if (typeof input.ddAttKey !== 'string' || input.ddAttKey.length > 8192 || /[\r\n]/.test(input.ddAttKey)) return null;
        if (input.ddAttKey.trim()) config.ddAttKey = input.ddAttKey.trim();
      }
      for (const key of ['storeId', 'businessId']) {
        if (input[key] !== undefined && Number.isSafeInteger(Number(input[key])) && Number(input[key]) > 0) config[key] = Number(input[key]);
      }
    }
    return config;
  } catch { return null; }
}
export function validateLoginCookies(provider: Provider, cookies: string) {
  if (!cookies.trim()) throw new Error('No session cookies found. Finish signing in, then open Orders and retry.');
  if (provider === 'uber_eats' && !/(?:^|;\s*)selectedRestaurant=[^;]+/.test(cookies)) {
    throw new Error('Select your restaurant in Uber Eats Manager before saving the session.');
  }
}

// Observe metadata only: cookies (including HttpOnly) are read by the native module.
// Hooks preserve the original requests and never send passwords or request bodies to the app.
export const MARKETPLACE_LOGIN_SCRIPT = `
(function () {
  if (window.__marketplaceSessionObserver) return true;
  window.__marketplaceSessionObserver = true;
  function report(url, headers, body) {
    try {
      var target = new URL(url, location.href);
      if (target.origin !== 'https://merchant-portal.doordash.com' || !target.pathname.startsWith('/merchant-analytics-service/api/')) return;
      var message = { type: 'marketplace-session', url: target.href };
      var key = new Headers(headers || {}).get('dd-att-key');
      if (key) message.ddAttKey = key;
      if (typeof body === 'string') {
        try {
          var data = JSON.parse(body);
          var stores = data.storeIds;
          var businesses = data.businessIds;
          if (Array.isArray(stores) && stores.length === 1) message.storeId = stores[0];
          if (Array.isArray(businesses) && businesses.length === 1) message.businessId = businesses[0];
          if (data.storeId) message.storeId = data.storeId;
        } catch (_) {}
      }
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    } catch (_) {}
  }
  var originalFetch = window.fetch;
  if (originalFetch) window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : input.url;
      var headers = init && init.headers || input && input.headers;
      report(url, headers, init && init.body);
    } catch (_) {}
    return originalFetch.apply(this, arguments);
  };
  var open = XMLHttpRequest.prototype.open;
  var setHeader = XMLHttpRequest.prototype.setRequestHeader;
  var send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__marketplaceUrl = url; this.__marketplaceHeaders = {};
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.__marketplaceHeaders) this.__marketplaceHeaders[name] = value;
    return setHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    report(this.__marketplaceUrl, this.__marketplaceHeaders, body);
    return send.apply(this, arguments);
  };
  return true;
})(); true;
`;

// iOS must finish dismissing one native modal before presenting its replacement.
// Android does not emit the iOS onDismiss callback, so it switches immediately.
export function createLoginModalHandoff(waitForDismiss: boolean) {
  let pending: (() => void) | undefined;
  return {
    closeThenOpen(close: () => void, open: () => void) {
      if (waitForDismiss) pending = open;
      close();
      if (!waitForDismiss) open();
    },
    didDismiss() {
      const next = pending;
      pending = undefined;
      next?.();
    },
  };
}

export type MarketplaceLoginDraft = {
  cookies: string;
  ddAttKey: string;
  businessId: string;
  storeId: string;
};
type LoginConfig = Record<string, string | number | boolean | null>;

/** Capture is explicit: later portal requests must not overwrite a reviewed manual edit. */
export function createMarketplaceLoginDraft(cookies: string, saved: LoginConfig, captured: Record<string, string | number>): MarketplaceLoginDraft {
  const config = { ...saved, ...captured };
  return {
    cookies,
    ddAttKey: typeof config.ddAttKey === 'string' ? config.ddAttKey : '',
    businessId: String(config.businessId ?? ''),
    storeId: String(config.storeId ?? ''),
  };
}

export function buildMarketplaceLoginPayload(provider: Provider, draft: MarketplaceLoginDraft, saved: LoginConfig) {
  validateLoginCookies(provider, draft.cookies);
  if (/[\r\n]/.test(draft.cookies)) throw new Error('Paste the cookie header value on a single line.');
  const providerConfig = { ...saved };
  if (provider === 'doordash') {
    if (!draft.ddAttKey.trim() || /[\r\n]/.test(draft.ddAttKey)) throw new Error('Enter a valid DD ATT Key, or return to Orders and capture it again.');
    for (const key of ['businessId', 'storeId'] as const) {
      if (!Number.isSafeInteger(Number(draft[key])) || Number(draft[key]) <= 0) throw new Error('Enter valid Business ID and Store ID values.');
      providerConfig[key] = draft[key].trim();
    }
    // DoorDash owns this opaque value. Never decode, encode, or change its case.
    providerConfig.ddAttKey = draft.ddAttKey;
  }
  return { cookies: draft.cookies.trim(), providerConfig };
}
