import assert from 'node:assert/strict';
import test from 'node:test';

import { createMarketplaceCookieStoreTransport } from '../lib/marketplace-native-cookie-transport-core';

test('uses the native cookie store instead of a manually supplied Cookie header and restores existing cookies', async () => {
  const events: string[] = [];
  let requestHeaders: Headers | undefined;
  const transport = createMarketplaceCookieStoreTransport({
    cookieStore: {
      getAsArray: async () => [{ name: 'sid', value: 'preserve', path: '/', secure: true }],
      set: async (_url, cookie) => { events.push(`set:${cookie.name}=${cookie.value}`); return true; },
      clearByName: async (_url, name) => { events.push(`clear:${name}`); return true; },
    },
    fetch: async (_url, init) => {
      requestHeaders = new Headers(init.headers);
      return new Response('{}', { status: 200 });
    },
  });

  await transport({
    url: 'https://merchants.ubereats.com/manager/api/getActiveOrders',
    init: { headers: { Cookie: 'sid=abc; selectedRestaurant=store-1', 'x-csrf-token': 'x' } },
  });

  assert.equal(requestHeaders?.has('cookie'), false);
  assert.equal(requestHeaders?.get('x-csrf-token'), 'x');
  assert.deepEqual(events, [
    'set:sid=abc',
    'set:selectedRestaurant=store-1',
    'clear:sid',
    'clear:selectedRestaurant',
    'set:sid=preserve',
  ]);
});

test('leaves requests without a Cookie header untouched', async () => {
  let cookieStoreUsed = false;
  const transport = createMarketplaceCookieStoreTransport({
    cookieStore: {
      getAsArray: async () => { cookieStoreUsed = true; return []; },
      set: async () => true,
      clearByName: async () => true,
    },
    fetch: async (_url, init) => new Response(String(new Headers(init.headers).get('accept')), { status: 200 }),
  });

  const response = await transport({ url: 'https://merchant-portal.doordash.com/orders', init: { headers: { accept: 'application/json' } } });
  assert.equal(await response.text(), 'application/json');
  assert.equal(cookieStoreUsed, false);
});

test('HTTP dump requests seed cookies for HTTP and preserve the DD key at native fetch', async () => {
  const seeded: Array<{ secure?: boolean }> = [];
  const transport = createMarketplaceCookieStoreTransport({
    cookieStore: {
      getAsArray: async () => [],
      set: async (_url, cookie) => { seeded.push(cookie); return true; },
      clearByName: async () => true,
    },
    fetch: async (url, init) => {
      assert.equal(url, 'http://10.0.2.2:3011/doordash/order-detail');
      assert.equal(new Headers(init.headers).get('dd-att-key'), 'fixture-key');
      assert.equal(new Headers(init.headers).has('cookie'), false);
      return new Response('{}');
    },
  });
  await transport({ url: 'http://10.0.2.2:3011/doordash/order-detail', init: { headers: { Cookie: 'sid=fixture', 'dd-att-key': 'fixture-key' } } });
  assert.equal(seeded.length, 1);
  assert.equal(seeded[0].secure, false);
});
