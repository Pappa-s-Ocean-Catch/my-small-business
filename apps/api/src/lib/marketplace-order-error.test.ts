import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';
import { MarketplaceRequestError, getMarketplaceFailure, marketplaceDiagnostics } from '../../../../libs/marketplace/src/request-error';

const diagnostics = marketplaceDiagnostics('https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/orders_details/', {
  method: 'POST', headers: { Cookie: 'session=secret-cookie', 'dd-att-key': 'secret-key' }, body: JSON.stringify({ storeId: 34, deliveryUuid: 'order-1' }),
}, new Response('{}', { status: 401, headers: { 'content-type': 'application/json', 'x-request-id': 'request-123' } }), 'json-authentication', { message: 'Unauthorized secret-key person@example.com' });
let role = 'staff';
let authenticated = true;
let failed = true;
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/orders/[workflowUuid]/route.js')) {
    if (request === 'next/server') return { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } };
    if (request === '@/lib/marketplace-credentials') return {
      authenticateMarketplaceRequest: async () => authenticated ? { profile: { role_slug: role } } : { error: 'Unauthorized', status: 401 },
      parseMarketplaceProvider: () => 'doordash',
      getMarketplaceCredentialBundle: async () => ({ cookies: 'secret-cookie', providerConfig: { ddAttKey: 'secret-key' } }),
    };
    if (request === '@my-small-business/marketplace') return {
      getMarketplaceFailure,
      createMarketplaceProviderClient: () => ({ getOrderDetail: async () => {
        if (failed) throw new MarketplaceRequestError('Raw private upstream error', 401, diagnostics);
        return { orderId: '123' };
      } }),
    };
  }
  return originalLoad(request, parent, isMain);
};
const { GET } = require('../app/api/marketplace/providers/[provider]/orders/[workflowUuid]/route');
const context = () => ({ params: Promise.resolve({ provider: 'doordash', workflowUuid: 'order-1' }) });
const request = () => new Request('https://example.com/api/marketplace/providers/doordash/orders/order-1');

test('staff get friendly upstream status without request/response diagnostics', async () => {
  role = 'staff'; authenticated = true; failed = true;
  const response = await GET(request(), context());
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.upstreamStatus, 401);
  assert.equal(body.diagnostics, undefined);
  assert.match(body.error, /admin/);
  assert.doesNotMatch(JSON.stringify(body), /secret|private|request-123|doordash.com/i);
});
test('admins get sanitized request and response metadata', async () => {
  role = 'admin';
  const body = await (await GET(request(), context())).json();
  assert.equal(body.upstreamStatus, 401);
  assert.equal(body.diagnostics.request.method, 'POST');
  assert.equal(body.diagnostics.request.ddAttKey, 'secret-key');
  assert.equal(body.diagnostics.response.requestId, 'request-123');
  assert.doesNotMatch(JSON.stringify(body), /secret-cookie|person@example.com|Raw private/);
});
test('unauthenticated users get no provider diagnostics and successful loads are unchanged', async () => {
  authenticated = false;
  const response = await GET(request(), context());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).diagnostics, undefined);
  authenticated = true; failed = false;
  assert.equal((await (await GET(request(), context())).json()).data.orderId, '123');
});
