import assert from 'node:assert/strict';
import test from 'node:test';

import { createMarketplaceProviderClient } from '../src/client';

test('builds DoorDash history boundaries from the Melbourne calendar day', async () => {
  let body: Record<string, string> | null = null;
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { businessId: 12, storeId: 34 }, updatedAt: null }),
    transport: async ({ init }) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    },
  });
  await client.getHistory('doordash', { dateRange: 'TODAY' });
  assert.match(body!.dateGte, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  assert.match(body!.dateLt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
});

test('keeps Uber history rows when Uber uses uppercase UUID field names', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'uber_eats', cookies: 'selectedRestaurant=store-1', providerConfig: {}, updatedAt: null }),
    transport: async () => new Response(JSON.stringify({ status: 'success', data: { orders: [{ orderId: 'UE-1', workflowUUID: 'workflow-1', orderUUID: 'order-1' }] } }), { status: 200 }),
  });
  const result = await client.getHistory('uber_eats', { dateRange: 'THIS_WEEK' });
  assert.deepEqual(result.orders.map((order) => ({ workflowUuid: order.workflowUuid, orderUuid: order.orderUuid })), [{ workflowUuid: 'workflow-1', orderUuid: 'order-1' }]);
});

test('preserves the complete Uber completed-history request contract', async () => {
  let request: { url: string; body: Record<string, any>; headers: Record<string, string> } | null = null;
  const logs: unknown[][] = [];
  const originalConsoleInfo = console.info;
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'uber_eats', cookies: 'session=value; selectedRestaurant=store-1', providerConfig: {}, updatedAt: null }),
    transport: async ({ url, init }) => {
      request = { url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> };
      return new Response(JSON.stringify({ status: 'success', data: { orders: [] } }), { status: 200 });
    },
  });

  console.info = (...args: unknown[]) => { logs.push(args); };
  try {
    await client.getHistory('uber_eats', { dateRange: 'THIS_MONTH', cursor: 'page-2' });
  } finally {
    console.info = originalConsoleInfo;
  }

  assert.equal(request!.url, 'https://merchants.ubereats.com/manager/api/getHistoricOrders?localeCode=en-AU');
  assert.deepEqual(request!.body.filters, {
    currentTab: '',
    displayCurrencyCode: '',
    locationConstraints: { cities: [], countries: [], locationUuids: ['store-1'] },
    dateFilter: {
      startDate: request!.body.filters.dateFilter.startDate,
      endDate: request!.body.filters.dateFilter.endDate,
      lastUpdatedAt: '',
    },
    isEatsPassSubscriber: false,
    search: null,
    orderIssuesV2: [],
    issueOrderStatusFilter: [],
    displayByocIssues: false,
  });
  assert.match(request!.body.filters.dateFilter.startDate, /^\d{4}-\d{2}-01 00:00:00$/);
  assert.match(request!.body.filters.dateFilter.endDate, /^\d{4}-\d{2}-\d{2} 23:59:59$/);
  assert.deepEqual(request!.body.sort, { sortColumn: 'SORT_COLUMN_ORDER_COMPLETED_AT', sortDirection: 'SORT_DIRECTION_DESC' });
  assert.deepEqual(request!.body.pagination, { cursor: 'page-2', nextTable: 'historyOrders', limit: 20 });
  assert.equal(request!.headers.referer, 'https://merchants.ubereats.com/manager/orders?restaurantUUID=store-1');
  assert.equal(request!.headers['x-csrf-token'], 'x');
  assert.ok(request!.headers['x-feature-flags']);
  assert.equal(request!.headers.Cookie, 'session=value; selectedRestaurant=store-1');

  const historyRequestLog = logs.find(([label]) =>
    label === '[marketplace-history] Uber Eats history request payload'
  )?.[1];
  assert.deepEqual(JSON.parse(String(historyRequestLog)), request!.body);
  assert.doesNotMatch(String(historyRequestLog), /session=value|Cookie|x-csrf-token/);
});

test('keeps the required DoorDash detail request headers in the shared client', async () => {
  let headers: HeadersInit | undefined;
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { storeId: 34, ddAttKey: 'key' }, updatedAt: null }),
    transport: async ({ init }) => {
      headers = init.headers;
      return new Response(JSON.stringify({ data: { orderId: 'DD-1', deliveryUuid: 'delivery-1' } }), { status: 200 });
    },
  });
  await client.getOrderDetail('doordash', 'delivery-1');
  assert.equal((headers as Record<string, string>)['client-version'], 'web version 2.0');
  assert.equal((headers as Record<string, string>)['origin-app'], 'merchant_portal');
});

test('restores DoorDash detail status timeline from provider timestamps', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { storeId: 34 }, updatedAt: null }),
    transport: async () => new Response(JSON.stringify({ data: { orderId: 'DD-1', deliveryUuid: 'delivery-1', actualPickupTime: '2026-08-25T01:02:03.000Z' } }), { status: 200 }),
  });
  const detail = await client.getOrderDetail('doordash', 'delivery-1');
  assert.deepEqual(detail.orderStateChanges, [{ changedAt: 1787619723000, orderState: 'PICKED_UP' }]);
});


test('requests and preserves the Uber live delivery job state', async () => {
  let query = '';
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'uber_eats', cookies: 'selectedRestaurant=store-1', providerConfig: {}, updatedAt: null }),
    transport: async ({ init }) => {
      query = JSON.parse(String(init.body)).query;
      return new Response(JSON.stringify({ data: { liveOrderDetails: {
        orderId: 'UE-1',
        deliveryJobCurrentState: { type: 'PICKED_UP_FOOD' },
        orderStateChanges: [{ changedAt: 1793510934211, orderState: 'READY' }],
      } } }), { status: 200 });
    },
  });
  const detail = await client.getOrderDetail('uber_eats', 'workflow-1', { mode: 'live' });
  assert.match(query, /deliveryJobCurrentState\s*\{\s*type\s*\}/);
  assert.deepEqual(detail.deliveryJobCurrentState, { type: 'PICKED_UP_FOOD' });
});

for (const mode of ['live', 'history'] as const) {
  test(`requests and preserves Uber store instructions in ${mode} detail`, async () => {
    const client = createMarketplaceProviderClient({
      getSession: async () => ({ provider: 'uber_eats', cookies: 'selectedRestaurant=store-1', providerConfig: {}, updatedAt: null }),
      transport: async ({ init }) => {
        const query = JSON.parse(String(init.body)).query as string;
        assert.match(query, /storeInstructions/);
        return new Response(JSON.stringify({ data: { [mode === 'live' ? 'liveOrderDetails' : 'orderDetails']: {
          orderId: 'UE-note', storeInstructions: '2 potato cakes please 🙏 NO DIM SIMS ',
          items: [{ name: 'Value Pack', specialInstructions: 'Cut in half' }],
        } } }), { status: 200 });
      },
    });
    const detail = await client.getOrderDetail('uber_eats', 'workflow-note', { mode });
    assert.equal(detail.storeInstructions, '2 potato cakes please 🙏 NO DIM SIMS');
    assert.equal((detail.items as Array<{ specialInstructions: string }>)[0].specialInstructions, 'Cut in half');
  });
}

test('logs readable DoorDash HTTP rejection diagnostics without session or response secrets', async () => {
  const logs: unknown[][] = [];
  const originalWarn = console.warn;
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'secret-cookie', providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'secret-key' }, updatedAt: null }),
    transport: async () => new Response('<html>Cloudflare secret-response</html>', {
      status: 403,
      headers: { 'content-type': 'text/html', 'cf-ray': 'ray-123', 'x-request-id': 'request-123' },
    }),
  });
  console.warn = (...args: unknown[]) => { logs.push(args); };
  try {
    await assert.rejects(client.getHistory('doordash', { dateRange: 'TODAY' }), /403; response=html-cloudflare/);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(logs[0][0], '[marketplace-doordash] Request rejected');
  const diagnostic = JSON.parse(String(logs[0][1]));
  assert.equal(diagnostic.operation, 'history');
  assert.equal(diagnostic.status, 403);
  assert.equal(diagnostic.cloudflareRay, 'ray-123');
  assert.equal(diagnostic.requestId, 'request-123');
  assert.doesNotMatch(JSON.stringify(logs), /secret-cookie|secret-key|secret-response/);
});

test('logs DoorDash transport failures and preserves the original error', async () => {
  const logs: unknown[][] = [];
  const originalWarn = console.warn;
  const failure = new TypeError('Network request failed');
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'secret-cookie', providerConfig: { businessId: 12, storeId: 34 }, updatedAt: null }),
    transport: async () => { throw failure; },
  });
  console.warn = (...args: unknown[]) => { logs.push(args); };
  try {
    await assert.rejects(client.getActiveOrders('doordash'), (error) => error === failure);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(logs[0][0], '[marketplace-doordash] Request transport failed');
  assert.equal(JSON.parse(String(logs[0][1])).errorName, 'TypeError');
  assert.doesNotMatch(JSON.stringify(logs), /secret-cookie/);
});


test('sends the saved DoorDash ATT key for history and scheduled lists', async () => {
  const requests: HeadersInit[] = [];
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'saved-key' }, updatedAt: null }),
    transport: async ({ init }) => {
      requests.push(init.headers!);
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    },
  });
  await client.getHistory('doordash', { dateRange: 'TODAY' });
  await client.getHistory('doordash', { dateRange: 'TODAY', mode: 'scheduled' });
  assert.equal(requests.length, 2);
  for (const headers of requests) {
    assert.equal(new Headers(headers).get('dd-att-key'), 'saved-key');
  }
});

test('DoorDash live and history details both expose provider commission data', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { storeId: 34 }, updatedAt: null }),
    transport: async () => new Response(JSON.stringify({ data: { orderId: 'DD-commission', preTaxTotal: { unitAmount: 3090 }, commission: { unitAmount: 927 }, commissionTax: { unitAmount: 0 }, commissionRate: 30, netPayout: { unitAmount: 2163 } } }), { status: 200 }),
  });
  for (const mode of ['live', 'history'] as const) {
    const result = await client.getOrderDetail('doordash', 'delivery-commission', { mode });
    assert.equal(result.commissionAmount, 9.27);
    assert.equal(result.commissionTaxAmount, 0);
    assert.equal(result.commissionRate, 30);
    assert.equal(result.netPayout, 'A$21.63');
  }
});
