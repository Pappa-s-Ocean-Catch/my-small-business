import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketplaceDirectHttpTransport } from '../lib/marketplace-direct-http-core';

test('forwards the exact cookie/key pair and JSON body without cookie-store operations', async () => {
  const body = JSON.stringify({ country: 'AU', storeId: 123, deliveryUuid: 'order-1' });
  const calls: unknown[][] = [];
  const transport = createMarketplaceDirectHttpTransport(() => ({
    requestAsync: async (...args) => {
      calls.push(args);
      return { status: 200, url: args[0], headers: { 'content-type': 'application/json' }, body: '{"data":{"orderId":"order-1"}}' };
    },
  }));
  const response = await transport({ url: 'https://merchant-portal.doordash.com/details', init: {
    method: 'POST', headers: { Cookie: 'session=a=b; other=c', 'dd-att-key': 'key+/=suffix', 'Content-Type': 'application/json' }, body,
  } });
  assert.deepEqual(calls, [['https://merchant-portal.doordash.com/details', 'POST', {
    cookie: 'session=a=b; other=c', 'dd-att-key': 'key+/=suffix', 'content-type': 'application/json',
  }, body]]);
  assert.equal(response.url, 'https://merchant-portal.doordash.com/details');
  assert.deepEqual(await response.json(), { data: { orderId: 'order-1' } });
});

test('preserves upstream 418 body and diagnostic headers', async () => {
  const transport = createMarketplaceDirectHttpTransport(() => ({ requestAsync: async () => ({
    status: 418, url: 'https://merchant-portal.doordash.com/details',
    headers: { 'content-type': 'text/plain', 'x-request-id': 'request-1', 'cf-ray': 'ray-1' }, body: 'Rejected',
  }) }));
  const response = await transport({ url: 'https://merchant-portal.doordash.com/details', init: { method: 'POST', body: '{}' } });
  assert.equal(response.status, 418);
  assert.equal(response.ok, false);
  assert.equal(response.headers.get('x-request-id'), 'request-1');
  assert.equal(response.headers.get('cf-ray'), 'ray-1');
  assert.equal(await response.text(), 'Rejected');
});

test('native failures surface without falling back to the shared cookie store', async () => {
  const transport = createMarketplaceDirectHttpTransport(() => { throw new Error('Rebuild required'); });
  await assert.rejects(transport({ url: 'https://example.com', init: {} }), /Rebuild required/);
});

test('concurrent requests retain their own credential pairs', async () => {
  const pending: Array<{ cookie: string; key: string; finish: () => void }> = [];
  const transport = createMarketplaceDirectHttpTransport(() => ({ requestAsync: async (url, _method, headers) => {
    await new Promise<void>((resolve) => pending.push({ cookie: headers.cookie, key: headers['dd-att-key'], finish: resolve }));
    return { status: 200, url, headers: {}, body: headers.cookie };
  } }));
  const first = transport({ url: 'https://example.com/1', init: { headers: { Cookie: 'session=first', 'dd-att-key': 'first-key' } } });
  const second = transport({ url: 'https://example.com/2', init: { headers: { Cookie: 'session=second', 'dd-att-key': 'second-key' } } });
  assert.deepEqual(pending.map(({ cookie, key }) => ({ cookie, key })), [
    { cookie: 'session=first', key: 'first-key' }, { cookie: 'session=second', key: 'second-key' },
  ]);
  pending[1].finish();
  pending[0].finish();
  assert.equal(await (await first).text(), 'session=first');
  assert.equal(await (await second).text(), 'session=second');
});

test('handles bodyless HTTP responses and rejects unsupported request bodies', async () => {
  let calls = 0;
  const transport = createMarketplaceDirectHttpTransport(() => ({ requestAsync: async () => {
    calls++;
    return { status: 204, url: 'https://example.com', headers: {}, body: '' };
  } }));
  const response = await transport({ url: 'https://example.com', init: {} });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  await assert.rejects(transport({ url: 'https://example.com', init: { body: new FormData() } }), /string request body/);
  assert.equal(calls, 1);
});
