import { overrideDoorDashOrderDetailRequest } from './marketplace-request-override';
import Constants from 'expo-constants';
import type { MarketplaceProvider } from '@my-small-business/marketplace';

import { getLocalMarketplaceSession, invalidateLocalMarketplaceSession } from './marketplace-local-session';
import { createMarketplaceLocalClient } from './marketplace-local-client';
import { getMarketplaceAndroidCookieTransport } from './marketplace-native-cookie-transport';
import { marketplaceDirectHttpTransport } from './marketplace-direct-http';

const nativeTransport = getMarketplaceAndroidCookieTransport();

const client = createMarketplaceLocalClient({
  getSessionBundle: async (provider) => {
    const session = await getLocalMarketplaceSession(provider);
    const override = __DEV__ && provider === 'doordash'
      ? Constants.expoConfig?.extra?.doorDashCookieOverride
      : undefined;
    return typeof override === 'string' && override.trim()
      ? { ...session, cookies: override.trim() }
      : session;
  },
  invalidate: invalidateLocalMarketplaceSession,
  transport: async (request) => {
    if (__DEV__ && new URL(request.url).hostname === 'merchant-portal.doordash.com') {
      // Temporary local diagnostic: deliberately includes full session credentials.
      const outgoingHeaders = new Headers(request.init.headers);
      console.log('[marketplace-doordash] LOCAL DEBUG outgoing Cookie',
        outgoingHeaders.get('cookie'));
      console.log('[marketplace-doordash] LOCAL DEBUG outgoing dd-att-key',
        outgoingHeaders.get('dd-att-key'));
    }
    const routed = overrideDoorDashOrderDetailRequest(request, Constants.expoConfig?.extra?.doorDashOrderDetailOverrideUrl, __DEV__);
    if (routed.url !== request.url) console.info('[marketplace-doordash] Request dump override', { url: routed.url });
    if (new URL(request.url).hostname === 'merchant-portal.doordash.com' && marketplaceDirectHttpTransport) {
      console.info('[marketplace-doordash] Transport', { transport: 'native-direct-http', url: routed.url });
      return marketplaceDirectHttpTransport(routed);
    }
    return nativeTransport
      ? nativeTransport(routed)
      : fetch(routed.url, routed.init);
  },
});

export const getLocalMarketplaceActiveOrders = (provider: MarketplaceProvider, cursor?: string) => client.getActiveOrders(provider, cursor);
export const getLocalMarketplaceHistory = client.getHistory;
export const getLocalMarketplaceOrderDetail = client.getOrderDetail;
