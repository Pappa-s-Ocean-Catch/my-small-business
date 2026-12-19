import { MarketplaceRequestError, type MarketplaceDiagnostics } from '@my-small-business/marketplace';
import { supabase } from './supabase';
import { invalidateLocalMarketplaceSession } from './marketplace-local-session';
import { getApiUrl } from '@/utils/orderUtils';
import { loadAppSettings } from './settings';
import {
  getMarketplaceProviderCustomServerUrl,
  getMarketplaceProviderFetchMode,
  resolveMarketplaceProviderApiUrl,
} from './marketplace-auto-sync-settings';
import { getLocalMarketplaceActiveOrders } from './marketplace-local-active';
import { getLocalMarketplaceHistory, getLocalMarketplaceOrderDetail } from './marketplace-local-active';

export {
  MARKETPLACE_SYNC_INTERVAL_MS,
  createMarketplaceSyncCoordinator,
  isMarketplaceAutoSyncOpenAt,
} from './marketplace-sync';

export type MarketplaceProvider = 'uber_eats' | 'doordash';

export type MarketplaceCredentialStatus = {
  provider: MarketplaceProvider;
  configured: boolean;
  updatedAt: string | null;
  configuredBy: string | null;
  providerConfig: Record<string, string | number | boolean | null>;
};

export type MarketplaceHistoryDateRange =
  | 'TODAY'
  | 'YESTERDAY'
  | 'THIS_WEEK'
  | 'THIS_MONTH'
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'LAST_12_WEEKS'
  | 'CUSTOM';

export type MarketplaceHistoryOrder = {
  orderId: string;
  workflowUuid: string;
  orderUuid: string;
  customerName: string;
  salesTotal: string;
  netPayout: string;
  requestedAt: string;
  courierName: string;
  fulfillmentType: string;
  issueType: string;
  orderChannel: string;
  isSubscriber: boolean;
  subscriptionPass: string;
};

export type MarketplaceHistoryResult = {
  provider: MarketplaceProvider;
  orders: MarketplaceHistoryOrder[];
  nextCursor: string | null;
};

export type MarketplaceActiveOrder = {
  orderId: string;
  workflowUuid: string;
  orderUuid: string;
  customerName: string;
  salesTotal: string;
  requestedAt: string;
  courierName: string;
  fulfillmentType: string;
  orderChannel: string;
  status: string;
  statusDescription: string;
};

export type MarketplaceActiveResult = {
  provider: MarketplaceProvider;
  orders: MarketplaceActiveOrder[];
  nextCursor: string | null;
};

export type MarketplaceCredentialSavePayload = {
  cookies: string;
  providerConfig?: Record<string, string | number | boolean | null>;
};

export type MarketplaceOrderDetailItemOption = {
  name: string;
  quantity: number;
  price: string | null;
};

export type MarketplaceOrderDetailItemCustomization = {
  name: string;
  options: MarketplaceOrderDetailItemOption[];
};

export type MarketplaceOrderDetailItem = {
  name: string;
  price: string;
  quantity: number;
  specialInstructions: string;
  customizations: MarketplaceOrderDetailItemCustomization[];
};

export type MarketplaceOrderStateChange = {
  changedAt: number;
  orderState: string;
};

export type MarketplaceOrderDetail = {
  provider: MarketplaceProvider;
  sourceName: string;
  orderId: string;
  orderUUID: string;
  workflowUuid: string;
  requestedAt: number;
  completedAtTimestamp: number | null;
  customerName: string;
  marketplaceCustomerId?: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  storeInstructions?: string | null;
  courierName: string | null;
  courierPhone: string | null;
  restaurantName: string;
  subtotal: string | null;
  subtotalAmount: number | null;
  discountLabel: string | null;
  discount: string | null;
  discountAmount: number;
  total: string | null;
  totalAmount: number | null;
  netPayout: string;
  marketplaceFeeRate: string | null;
  commissionAmount?: number | null;
  commissionTaxAmount?: number | null;
  commissionRate?: number | null;
  fulfillmentType: string;
  deliveryJobCurrentState?: { type: string | null } | null;
  orderJobState: string | null;
  statusDescription: string | null;
  checkoutInfo: Array<{ key: string; amount: string; label: string }>;
  orderStateChanges: MarketplaceOrderStateChange[];
  items: MarketplaceOrderDetailItem[];
};

export type MarketplaceOrderDetailMode = 'history' | 'live';

async function getAccessToken() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token) {
    throw new Error(error?.message || 'Missing authenticated session');
  }
  return session.access_token;
}

async function fetchMarketplaceCredentials<T>(provider: MarketplaceProvider, init?: RequestInit, endpoint = 'credentials'): Promise<T> {
  const settings = await loadAppSettings();
  const url = resolveMarketplaceProviderApiUrl(
    provider,
    `/api/marketplace/providers/${provider}/${endpoint}`,
    settings,
    getApiUrl,
  );
  const token = await getAccessToken();
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });

  const payload = await response.json().catch(() => null) as { success?: boolean; data?: T; error?: string } | null;
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error || 'Marketplace request failed');
  }

  if (!payload.data) {
    throw new Error('Missing marketplace response data');
  }

  if (endpoint === 'credentials' && (init?.method ?? 'GET') === 'GET') {
    const status = payload.data as unknown as Partial<MarketplaceCredentialStatus>;
    console.info('[marketplace-credentials] Loaded from server', {
      provider, sourceUrl: url, updatedAt: status.updatedAt,
      ddAttKeyLength: typeof status.providerConfig?.ddAttKey === 'string' ? status.providerConfig.ddAttKey.length : 0,
    });
  }
  return payload.data;
}

export async function getMarketplaceCredentialStatus(provider: MarketplaceProvider) {
  return fetchMarketplaceCredentials<MarketplaceCredentialStatus>(provider, { method: 'GET' });
}

export async function saveMarketplaceCookies(provider: MarketplaceProvider, payload: MarketplaceCredentialSavePayload) {
  return fetchMarketplaceCredentials<MarketplaceCredentialStatus>(provider, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function syncMarketplaceLoginSession(provider: MarketplaceProvider, payload: MarketplaceCredentialSavePayload) {
  const status = await fetchMarketplaceCredentials<MarketplaceCredentialStatus>(provider, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, 'session-sync');
  invalidateLocalMarketplaceSession(provider);
  return status;
}

export async function deleteMarketplaceCookies(provider: MarketplaceProvider) {
  const settings = await loadAppSettings();
  const url = resolveMarketplaceProviderApiUrl(
    provider,
    `/api/marketplace/providers/${provider}/credentials`,
    settings,
    getApiUrl,
  );
  const token = await getAccessToken();
  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const payload = await response.json().catch(() => null) as { success?: boolean; error?: string } | null;
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error || 'Failed to clear marketplace cookies');
  }
  invalidateLocalMarketplaceSession(provider);
}

export async function getMarketplaceHistory(
  provider: MarketplaceProvider,
  options?: { cursor?: string; dateRange?: MarketplaceHistoryDateRange; statuses?: string[]; mode?: 'history' | 'scheduled' }
) {
  const settings = await loadAppSettings();
  const fetchMode = getMarketplaceProviderFetchMode(settings, provider);
  if (fetchMode === 'local') {
    return getLocalMarketplaceHistory(provider, options) as Promise<MarketplaceHistoryResult>;
  }
  const token = await getAccessToken();
  const params = new URLSearchParams();
  if (options?.cursor) params.set('cursor', options.cursor);
  if (options?.dateRange) params.set('dateRange', options.dateRange);
  if (options?.statuses?.length) params.set('statuses', options.statuses.join(','));
  if (options?.mode) params.set('mode', options.mode);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const url = resolveMarketplaceProviderApiUrl(
    provider,
    `/api/marketplace/providers/${provider}/history${suffix}`,
    settings,
    getApiUrl,
  );

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const payload = await response.json().catch(() => null) as { success?: boolean; data?: MarketplaceHistoryResult; error?: string } | null;
  if (!response.ok || !payload?.success || !payload.data) {
    throw new Error(payload?.error || 'Failed to load marketplace history');
  }

  return payload.data;
}

export async function getMarketplaceActiveOrders(
  provider: MarketplaceProvider,
  cursor?: string,
  source: 'marketplace-screen' | 'auto-sync' = 'marketplace-screen',
) {
  const settings = await loadAppSettings();
  const fetchMode = getMarketplaceProviderFetchMode(settings, provider);
  const customServerUrl = fetchMode === 'custom'
    ? getMarketplaceProviderCustomServerUrl(settings, provider)
    : undefined;
  console.info('[marketplace]', {
    provider,
    operation: 'active-request',
    source,
    fetchMode,
    ...(customServerUrl ? { customServerUrl } : {}),
  });
  if (fetchMode === 'local') {
    return getLocalMarketplaceActiveOrders(provider, cursor) as Promise<MarketplaceActiveResult>;
  }
  const token = await getAccessToken();
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const url = resolveMarketplaceProviderApiUrl(
    provider,
    `/api/marketplace/providers/${provider}/active${suffix}`,
    settings,
    getApiUrl,
  );

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const payload = await response.json().catch(() => null) as { success?: boolean; data?: MarketplaceActiveResult; error?: string } | null;
  if (!response.ok || !payload?.success || !payload.data) {
    throw new Error(payload?.error || 'Failed to load marketplace active orders');
  }

  return payload.data;
}

export async function getMarketplaceOrderDetail(
  provider: MarketplaceProvider,
  workflowUuid: string,
  options?: { mode?: MarketplaceOrderDetailMode }
) {
  const settings = await loadAppSettings();
  const fetchMode = getMarketplaceProviderFetchMode(settings, provider);
  if (fetchMode === 'local') {
    return getLocalMarketplaceOrderDetail(provider, workflowUuid, options) as Promise<MarketplaceOrderDetail>;
  }
  const token = await getAccessToken();
  const params = new URLSearchParams();
  if (options?.mode) params.set('mode', options.mode);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const url = resolveMarketplaceProviderApiUrl(
    provider,
    `/api/marketplace/providers/${provider}/orders/${workflowUuid}${suffix}`,
    settings,
    getApiUrl,
  );

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const payload = await response.json().catch(() => null) as { success?: boolean; data?: MarketplaceOrderDetail; error?: string; upstreamStatus?: number | null; diagnostics?: MarketplaceDiagnostics } | null;
  if (!response.ok || !payload?.success || !payload.data) {
    throw new MarketplaceRequestError(payload?.error || 'Failed to load marketplace order details', payload?.upstreamStatus ?? null, payload?.diagnostics);
  }

  return payload.data;
}
