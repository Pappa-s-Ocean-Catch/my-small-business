import assert from 'node:assert/strict';
import test from 'node:test';

import { createMarketplaceLocalClient } from '../lib/marketplace-local-client';

const session = { provider: 'uber_eats' as const, cookies: 'fixture', providerConfig: {}, updatedAt: null };

test('reuses the provider client session source across local active requests', async () => {
  let activeCalls = 0;
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => session,
    invalidate: () => undefined,
    createProviderClient: () => ({
      getActiveOrders: async () => { activeCalls += 1; return { provider: 'uber_eats', orders: [], nextCursor: null }; },
      getHistory: async () => ({ provider: 'uber_eats', orders: [], nextCursor: null }),
      getOrderDetail: async () => ({ provider: 'uber_eats', workflowUuid: 'wf', orderId: '', orderUUID: '' }),
    }),
  });
  await client.getActiveOrders('uber_eats');
  await client.getActiveOrders('uber_eats');
  assert.equal(activeCalls, 2);
});

test('refreshes once and retries once after a provider 401', async () => {
  let calls = 0;
  let invalidations = 0;
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => session,
    invalidate: () => { invalidations += 1; },
    createProviderClient: () => ({
      getActiveOrders: async () => { calls += 1; if (calls === 1) throw new Error('Uber Eats active orders request failed (401)'); return { provider: 'uber_eats', orders: [], nextCursor: null }; },
      getHistory: async () => ({ provider: 'uber_eats', orders: [], nextCursor: null }),
      getOrderDetail: async () => ({ provider: 'uber_eats', workflowUuid: 'wf', orderId: '', orderUUID: '' }),
    }),
  });
  await client.getActiveOrders('uber_eats');
  assert.equal(calls, 2);
  assert.equal(invalidations, 1);
});

test('passes the supplied native transport to the shared provider client', async () => {
  let transportCalls = 0;
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => ({ provider: 'uber_eats', cookies: 'selectedRestaurant=store-1', providerConfig: {}, updatedAt: null }),
    invalidate: () => undefined,
    transport: async () => {
      transportCalls += 1;
      return new Response(JSON.stringify({ status: 'success', data: { rows: [] } }), { status: 200 });
    },
  });

  await client.getActiveOrders('uber_eats');
  assert.equal(transportCalls, 1);
});

test('does not retry a second provider 401', async () => {
  let calls = 0;
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => session,
    invalidate: () => undefined,
    createProviderClient: () => ({
      getActiveOrders: async () => { calls += 1; throw new Error('Uber Eats active orders request failed (401)'); },
      getHistory: async () => ({ provider: 'uber_eats', orders: [], nextCursor: null }),
      getOrderDetail: async () => ({ provider: 'uber_eats', workflowUuid: 'wf', orderId: '', orderUUID: '' }),
    }),
  });
  await assert.rejects(() => client.getActiveOrders('uber_eats'), /401/);
  assert.equal(calls, 2);
});

test('local Uber detail preserves store instructions through the shared native transport', async () => {
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => ({ ...session, cookies: 'selectedRestaurant=store-1' }),
    invalidate: () => undefined,
    transport: async ({ init }) => {
      assert.match(JSON.parse(String(init.body)).query, /storeInstructions/);
      return new Response(JSON.stringify({ data: { liveOrderDetails: {
        orderId: 'UE-note', storeInstructions: '2 potato cakes please 🙏 NO DIM SIMS ',
      } } }), { status: 200 });
    },
  });
  const detail = await client.getOrderDetail('uber_eats', 'workflow-note', { mode: 'live' });
  assert.equal(detail.storeInstructions, '2 potato cakes please 🙏 NO DIM SIMS');
});

test('refreshes a rejected session once for the current HTTP error message format', async () => {
  let calls = 0;
  let invalidations = 0;
  const client = createMarketplaceLocalClient({
    getSessionBundle: async () => session,
    invalidate: () => { invalidations++; },
    createProviderClient: () => ({
      getActiveOrders: async () => { calls++; throw new Error('DoorDash active request failed (401; response=json-authentication)'); },
      getHistory: async () => ({ provider: 'doordash', orders: [], nextCursor: null }),
      getOrderDetail: async () => ({ provider: 'doordash', workflowUuid: 'order-1', orderId: '', orderUUID: '' }),
    }),
  });
  await assert.rejects(client.getActiveOrders('doordash'), /401/);
  assert.equal(calls, 2);
  assert.equal(invalidations, 1);
});
