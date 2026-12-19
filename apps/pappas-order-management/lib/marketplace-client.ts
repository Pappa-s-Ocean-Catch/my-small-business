import type { MarketplaceProvider, MarketplaceProviderClient } from '@my-small-business/marketplace';
import type { MarketplaceFetchMode } from './marketplace-auto-sync-settings';

export function createMarketplaceClient(input: {
  getMode: (provider: MarketplaceProvider) => MarketplaceFetchMode;
  api: MarketplaceProviderClient;
  local: MarketplaceProviderClient;
  custom?: MarketplaceProviderClient;
}): MarketplaceProviderClient {
  const selectClient = (provider: MarketplaceProvider): MarketplaceProviderClient => {
    const mode = input.getMode(provider);
    if (mode === 'local') return input.local;
    if (mode === 'custom') return input.custom ?? input.api;
    return input.api;
  };

  return {
    getActiveOrders: (provider, cursor) => selectClient(provider).getActiveOrders(provider, cursor),
    getHistory: (provider, options) => selectClient(provider).getHistory(provider, options),
    getOrderDetail: (provider, workflowUuid, options) => selectClient(provider).getOrderDetail(provider, workflowUuid, options),
  };
}
