import assert from 'node:assert/strict';
import test from 'node:test';
import type { MarketplaceSessionBundle, MarketplaceTransport } from '../src/contracts';
import { validateMarketplaceSession } from '../src/session-validation';

const dd: MarketplaceSessionBundle = { provider: 'doordash', cookies: 'candidate-cookie=1', providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'candidate-key' }, updatedAt: null };
const uber: MarketplaceSessionBundle = { provider: 'uber_eats', cookies: 'candidate-cookie=1; selectedRestaurant=store-1', providerConfig: {}, updatedAt: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('validates active, history and a real order detail with the candidate cookies/key', async () => {
  const operations: string[] = [];
  await validateMarketplaceSession(dd, async ({ url, init }) => {
    assert.equal(new Headers(init.headers).get('cookie'), dd.cookies);
    assert.equal(new Headers(init.headers).get('dd-att-key'), 'candidate-key');
    const body = JSON.parse(String(init.body));
    if (url.includes('orders_details')) {
      operations.push('detail');
      assert.equal(body.deliveryUuid, 'history-delivery');
      return json({ data: { orderId: 'order-1', deliveryUuid: body.deliveryUuid, orders: [] } });
    }
    operations.push(body.type);
    return json({ orders: body.type === 'history' ? [{ orderId: 'order-1', deliveryUuid: 'history-delivery' }] : [] });
  });
  assert.deepEqual(operations, ['active', 'history', 'detail']);
});

for (const stage of ['active', 'history', 'detail']) {
  test(`blocks validation when ${stage} returns 401`, async () => {
    await assert.rejects(validateMarketplaceSession(dd, async ({ url, init }) => {
      const operation = url.includes('orders_details') ? 'detail' : JSON.parse(String(init.body)).type;
      if (operation === stage) return json({ error: 'Unauthorized' }, 401);
      return json({ orders: [{ orderId: 'order-1', deliveryUuid: 'delivery-1' }] });
    }));
  });
}

test('accepts valid empty lists without attempting a fabricated detail request', async () => {
  let calls = 0;
  await validateMarketplaceSession(dd, async ({ url }) => {
    calls += 1;
    assert.ok(!url.includes('orders_details'));
    return json({ orders: [] });
  });
  assert.equal(calls, 2);
});

test('rejects network failures, HTML login pages and malformed success payloads', async () => {
  const transports: MarketplaceTransport[] = [
    async () => { throw new TypeError('Network failure'); },
    async () => new Response('<html>Sign in</html>', { status: 200 }),
    async () => json({ message: 'Sign in' }),
    async () => json({ orders: [], errors: [{ message: 'Unauthorized' }] }),
    async () => json({ orders: [{ unexpected: true }] }),
  ];
  for (const transport of transports) await assert.rejects(validateMarketplaceSession(dd, transport));
});

test('rejects a 200 response containing an empty detail object', async () => {
  await assert.rejects(validateMarketplaceSession(dd, async ({ url }) => url.includes('orders_details')
    ? json({ data: {} })
    : json({ orders: [{ orderId: 'order-1', deliveryUuid: 'delivery-1' }] })));
});

test('checks Uber success status and an actual list field', async () => {
  await validateMarketplaceSession(uber, async ({ init }) => {
    assert.equal(new Headers(init.headers).get('cookie'), uber.cookies);
    return json({ status: 'success', data: { orders: [] } });
  });
  for (const payload of [{ status: 'success' }, { status: 'failure', data: { orders: [] } }, { status: 'success', data: { orders: [] }, errors: [{ message: 'Denied' }] }]) {
    await assert.rejects(validateMarketplaceSession(uber, async () => json(payload)));
  }
});
