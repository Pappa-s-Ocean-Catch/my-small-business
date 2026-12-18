import { createMarketplaceProviderClient } from './client';
import type { MarketplaceSessionBundle, MarketplaceTransport } from './contracts';

/** Read-only probes using the candidate session; never reads or writes saved credentials. */
export async function validateMarketplaceSession(
  session: MarketplaceSessionBundle,
  transport: MarketplaceTransport = ({ url, init }) => fetch(url, init),
) {
  let listHadRows = false;
  const client = createMarketplaceProviderClient({
    getSession: async () => session,
    transport: async (request) => {
      const response = await transport(request);
      if (!response.ok) return response; // Shared client supplies the HTTP rejection.
      const payload = await response.clone().json().catch(() => null);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || payload.error || (Array.isArray(payload.errors) && payload.errors.length > 0)) {
        throw new Error('Marketplace session validation returned an error payload');
      }
      const isList = session.provider === 'doordash'
        ? new URL(request.url).pathname.endsWith('/get_orders')
        : new URL(request.url).pathname.includes('/manager/api/');
      if (isList) {
        const history = session.provider === 'uber_eats' && request.url.includes('getHistoricOrders');
        const rows = session.provider === 'doordash' ? payload.orders
          : history ? payload.data?.orders
          : payload.data?.rows ?? payload.data?.orders ?? payload.data?.activeOrders;
        if (!Array.isArray(rows) || (session.provider === 'uber_eats' && payload.status !== 'success')) {
          throw new Error('Marketplace session validation returned an invalid order list');
        }
        listHadRows = rows.length > 0;
      }
      return response;
    },
  });

  const active = await client.getActiveOrders(session.provider);
  if (listHadRows && !active.orders.length) throw new Error('Marketplace active orders could not be read');
  const history = await client.getHistory(session.provider, { dateRange: 'THIS_WEEK', mode: 'history' });
  if (listHadRows && !history.orders.length) throw new Error('Marketplace order history could not be read');

  const sample = history.orders[0] ?? active.orders[0];
  if (sample) {
    const detail = await client.getOrderDetail(session.provider, sample.workflowUuid, {
      mode: history.orders.length ? 'history' : 'live',
    });
    if (typeof detail.orderId !== 'string' || !detail.orderId.trim()) {
      throw new Error('Marketplace order detail could not be read');
    }
  }
  return { detailChecked: Boolean(sample) };
}
