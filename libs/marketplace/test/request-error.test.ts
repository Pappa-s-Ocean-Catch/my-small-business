import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketplaceProviderClient } from '../src/client';
import { getMarketplaceFailure } from '../src/request-error';

test('upstream 401 exposes the actual DD key only in admin diagnostics', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'session=secret-cookie', providerConfig: { storeId: 34, ddAttKey: 'secret-key' }, updatedAt: null }),
    transport: async () => new Response(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'secret-cookie secret-key alice@example.com', customer: { name: 'Private Customer' } }), { status: 401, headers: { 'content-type': 'application/json', 'x-request-id': 'request-123' } }),
  });
  let caught: unknown;
  try { await client.getOrderDetail('doordash', 'delivery-1'); } catch (error) { caught = error; }
  const staff = getMarketplaceFailure(caught, false);
  assert.equal(staff.upstreamStatus, 401);
  assert.match(staff.message, /session/i);
  assert.equal(staff.diagnostics, undefined);
  const admin = getMarketplaceFailure(caught, true);
  assert.equal(admin.upstreamStatus, 401);
  assert.equal(admin.diagnostics?.request.method, 'POST');
  assert.equal(admin.diagnostics?.request.ddAttKey, 'secret-key');
  assert.doesNotMatch(JSON.stringify(staff), /secret-key|secret-cookie/);
  assert.equal(admin.diagnostics?.response?.requestId, 'request-123');
  assert.doesNotMatch(JSON.stringify(admin), /secret-cookie|alice@example.com|Private Customer/);
});

test('network failures retain readable request diagnostics without inventing an HTTP status', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'uber_eats', cookies: 'selectedRestaurant=store-1; session=secret', providerConfig: {}, updatedAt: null }),
    transport: async () => { throw new TypeError('Network request failed'); },
  });
  let caught: unknown;
  try { await client.getOrderDetail('uber_eats', 'workflow-1'); } catch (error) { caught = error; }
  const failure = getMarketplaceFailure(caught, true);
  assert.equal(failure.upstreamStatus, null);
  assert.ok(failure.diagnostics?.request.url.includes('ubereats.com'));
  assert.doesNotMatch(JSON.stringify(failure), /session=secret/);
});

test('dump responses show the effective destination and correlate the local dump record', async () => {
  const client = createMarketplaceProviderClient({
    getSession: async () => ({ provider: 'doordash', cookies: 'fixture', providerConfig: { storeId: 34, ddAttKey: 'fixture-key' }, updatedAt: null }),
    transport: async () => {
      const response = new Response('rejected', { status: 418, headers: { 'x-request-dump-id': 'dump-123', 'x-request-dump-url': 'http://192.168.4.28:3011/doordash/order-detail', 'x-request-id': 'upstream-123' } });
      Object.defineProperty(response, 'url', { value: 'http://192.168.4.28:3011/doordash/order-detail' });
      return response;
    },
  });
  let caught: unknown;
  try { await client.getOrderDetail('doordash', 'delivery-1'); } catch (error) { caught = error; }
  const { diagnostics } = getMarketplaceFailure(caught, true);
  assert.equal(diagnostics?.request.url, 'http://192.168.4.28:3011/doordash/order-detail');
  assert.equal(diagnostics?.request.originalUrl, 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/orders_details/');
  assert.equal(diagnostics?.response?.requestDumpId, 'dump-123');
  assert.equal(diagnostics?.response?.requestId, 'upstream-123');
});
