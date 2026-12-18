import Constants from 'expo-constants';
import type { MarketplaceProvider } from '@my-small-business/marketplace';

import { getLocalMarketplaceSession, invalidateLocalMarketplaceSession } from './marketplace-local-session';
import { createMarketplaceLocalClient } from './marketplace-local-client';
import { getMarketplaceAndroidCookieTransport } from './marketplace-native-cookie-transport';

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
    return nativeTransport
      ? nativeTransport(request)
      : fetch(request.url, request.init);
  },
});

export const getLocalMarketplaceActiveOrders = (provider: MarketplaceProvider, cursor?: string) => client.getActiveOrders(provider, cursor);
export const getLocalMarketplaceHistory = client.getHistory;
export const getLocalMarketplaceOrderDetail = client.getOrderDetail;
