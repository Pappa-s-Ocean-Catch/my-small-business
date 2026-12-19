export type MarketplaceDiagnostics = {
  request: {
    method: string;
    url: string;
    originalUrl?: string;
    cookiePresent: boolean;
    ddAttKeyPresent: boolean;
    /** Included only in admin-facing failure diagnostics. */
    ddAttKey?: string | null;
    body: Record<string, string | number | number[]>;
  };
  response?: {
    status: number;
    category: string;
    contentType: string | null;
    requestId: string | null;
    requestDumpId?: string | null;
    cloudflareRay: string | null;
    bodyFields: string[];
    reason: string | null;
  };
};

export class MarketplaceRequestError extends Error {
  constructor(message: string, public upstreamStatus: number | null, public diagnostics?: MarketplaceDiagnostics) {
    super(message);
    this.name = 'MarketplaceRequestError';
  }
}

/** Deliberately summarize responses instead of copying provider bodies containing customer data. */
export function marketplaceDiagnostics(url: string, init: RequestInit, response?: Response, category = 'network', payload?: unknown): MarketplaceDiagnostics {
  const headers = new Headers(init.headers);
  const body: MarketplaceDiagnostics['request']['body'] = {};
  try {
    const input = JSON.parse(String(init.body));
    for (const key of ['country', 'storeId', 'deliveryUuid', 'operationName']) {
      const value = input[key];
      if (typeof value === 'number' && Number.isFinite(value)) body[key] = value;
      else if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value)) body[key] = value;
    }
    for (const key of ['businessIds', 'storeIds']) {
      if (Array.isArray(input[key]) && input[key].every((value: unknown) => typeof value === 'number' && Number.isFinite(value))) body[key] = input[key].slice(0, 10);
    }
    const workflow = input.variables?.workflowUUID;
    if (typeof workflow === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(workflow)) body.workflowUuid = workflow;
  } catch { /* Never include an unparsed request body. */ }
  let safeUrl = '[invalid URL]';
  try { const parsed = new URL(url); safeUrl = `${parsed.origin}${parsed.pathname}`; } catch { /* Keep safe fallback. */ }
  const originalUrl = safeUrl;
  const effectiveUrl = response?.url || response?.headers.get('x-request-dump-url');
  if (effectiveUrl) {
    try { const parsed = new URL(effectiveUrl); safeUrl = `${parsed.origin}${parsed.pathname}`; } catch { /* Keep the original URL if the transport supplies an invalid URL. */ }
  }
  const diagnostic: MarketplaceDiagnostics = { request: { method: init.method || 'GET', url: safeUrl, ...(safeUrl !== originalUrl ? { originalUrl } : {}), cookiePresent: headers.has('cookie'), ddAttKeyPresent: headers.has('dd-att-key'), ddAttKey: headers.get('dd-att-key'), body } };
  if (response) {
    const raw = JSON.stringify(payload ?? '').toLowerCase();
    const reason = /expired/.test(raw) ? 'Session expired'
      : /unauthor|unauthentic/.test(raw) ? 'Authentication rejected'
      : /forbidden|permission.denied/.test(raw) ? 'Access denied'
      : /rate.limit|too.many.requests/.test(raw) ? 'Rate limited' : null;
    const knownFields = ['error', 'errors', 'errorCode', 'code', 'message', 'status', 'statusCode', 'success', 'data', 'detail'];
    diagnostic.response = {
      status: response.status, category,
      contentType: response.headers.get('content-type'),
      requestId: response.headers.get('x-request-id'),
      requestDumpId: response.headers.get('x-request-dump-id'),
      cloudflareRay: response.headers.get('cf-ray'),
      bodyFields: payload && typeof payload === 'object' ? Object.keys(payload).filter((key) => knownFields.includes(key)) : [],
      reason,
    };
  }
  return diagnostic;
}

export function getMarketplaceUpstreamStatus(error: unknown): number | null {
  const value = error as { upstreamStatus?: unknown; message?: unknown } | null;
  if (typeof value?.upstreamStatus === 'number' && Number.isInteger(value.upstreamStatus) && value.upstreamStatus >= 100 && value.upstreamStatus <= 599) return value.upstreamStatus;
  const match = typeof value?.message === 'string' ? value.message.match(/\((\d{3})(?:[;)])/) : null;
  return match ? Number(match[1]) : null;
}

export function getMarketplaceFailure(error: unknown, admin: boolean) {
  const upstreamStatus = getMarketplaceUpstreamStatus(error);
  let message = 'Could not load marketplace order details. Please retry.';
  if (upstreamStatus === 401) message = admin
    ? 'The marketplace rejected the saved session. Reconnect the marketplace account and retry.'
    : 'The marketplace session needs refreshing. Please ask an admin to reconnect it.';
  else if (upstreamStatus === 403) message = 'The marketplace denied access to this order. Please ask an admin to check the connection.';
  else if (upstreamStatus === 404) message = 'This order could not be found in the marketplace. Refresh the order list and retry.';
  else if (upstreamStatus === 429) message = 'The marketplace is receiving too many requests. Wait a moment and retry.';
  else if (upstreamStatus != null && upstreamStatus >= 500) message = 'The marketplace is temporarily unavailable. Please retry shortly.';
  else if (error instanceof TypeError) message = 'Could not reach the marketplace. Check your connection and retry.';
  const diagnostics = admin ? (error as { diagnostics?: MarketplaceDiagnostics } | null)?.diagnostics : undefined;
  return { message, upstreamStatus, ...(diagnostics ? { diagnostics } : {}) };
}
