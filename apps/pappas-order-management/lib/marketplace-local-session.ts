import {
  createSessionCache,
  type MarketplaceProvider,
  type MarketplaceSessionBundle,
} from '@my-small-business/marketplace';

import { supabase } from './supabase';
import { getApiUrl } from '@/utils/orderUtils';

async function getAccessToken() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token) throw new Error(error?.message || 'Missing authenticated session');
  return session.access_token;
}

async function loadMarketplaceSessionBundle(provider: MarketplaceProvider): Promise<MarketplaceSessionBundle> {
  const token = await getAccessToken();
  const sourceUrl = getApiUrl(`/api/marketplace/providers/${provider}/session`);
  const response = await fetch(sourceUrl, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => null) as {
    success?: boolean;
    data?: MarketplaceSessionBundle;
    error?: string;
  } | null;
  console.info('[marketplace-session] Loaded from API', {
    provider, sourceUrl, status: response.status,
    updatedAt: payload?.data?.updatedAt ?? null,
    ddAttKeyLength: typeof payload?.data?.providerConfig?.ddAttKey === 'string' ? payload.data.providerConfig.ddAttKey.length : 0,
  });
  if (!response.ok || !payload?.success || !payload.data) {
    throw new Error(payload?.error || 'Failed to load marketplace session');
  }
  return payload.data;
}

const cache = createSessionCache({ now: () => Date.now(), load: loadMarketplaceSessionBundle });

// DoorDash is under investigation: never reuse a completed session read. Only
// simultaneous requests share the same in-flight API read, keeping the pair atomic.
let doorDashInFlight: Promise<MarketplaceSessionBundle> | undefined;
export function getLocalMarketplaceSession(provider: MarketplaceProvider): Promise<MarketplaceSessionBundle> {
  if (provider !== 'doordash') return cache.get(provider);
  if (!doorDashInFlight) {
    const pending = loadMarketplaceSessionBundle(provider).finally(() => {
      if (doorDashInFlight === pending) doorDashInFlight = undefined;
    });
    doorDashInFlight = pending;
  }
  return doorDashInFlight;
}
export function invalidateLocalMarketplaceSession(provider?: MarketplaceProvider) {
  cache.invalidate(provider);
  if (!provider || provider === 'doordash') doorDashInFlight = undefined;
}
