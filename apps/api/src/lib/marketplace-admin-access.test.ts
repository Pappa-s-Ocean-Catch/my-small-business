import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';
import { getMarketplaceAdminAccessError } from './marketplace-admin-access';

test('only an explicit admin role can change marketplace connections', () => {
  assert.equal(getMarketplaceAdminAccessError('admin'), null);
  for (const role of ['staff', 'customer', 'Admin', '', null, undefined]) {
    assert.equal(getMarketplaceAdminAccessError(role)?.status, 403);
  }
});

const state = { role: 'staff', authenticated: true, reads: 0, writes: 0, deletes: 0, validations: 0, validationFails: false };
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.includes('/providers/[provider]/') && parent.filename.endsWith('/route.js')) {
    if (request === 'next/server') return { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } };
    if (request === '@/lib/marketplace-admin-access') return { getMarketplaceAdminAccessError };
    if (request === '@my-small-business/marketplace') return { validateMarketplaceSession: async () => { state.validations++; if (state.validationFails) throw new Error('Rejected session'); } };
    if (request === '@/lib/marketplace-app-session-sync') return require('./marketplace-app-session-sync');
    if (request === '@/lib/marketplace-credentials') return {
      authenticateMarketplaceRequest: async () => state.authenticated ? { profile: { id: 'user-1', role_slug: state.role } } : { error: 'Unauthorized', status: 401 },
      parseMarketplaceProvider: (provider: string) => provider === 'doordash' ? provider : null,
      getMarketplaceCredentialStatus: async () => { state.reads++; return { provider: 'doordash', configured: true, providerConfig: { businessId: 12, storeId: 34 } }; },
      saveMarketplaceCookies: async () => { state.writes++; return { provider: 'doordash', configured: true }; },
      deleteMarketplaceCookies: async () => { state.deletes++; },
    };
  }
  return originalLoad(request, parent, isMain);
};
const syncRoute = require('../app/api/marketplace/providers/[provider]/session-sync/route');
const credentialRoute = require('../app/api/marketplace/providers/[provider]/credentials/route');
const context = () => ({ params: Promise.resolve({ provider: 'doordash' }) });
const request = (method = 'POST') => new Request('https://example.com/api/marketplace/providers/doordash/credentials', {
  method, ...(method === 'POST' ? { body: JSON.stringify({ cookies: 'candidate=1', providerConfig: { ddAttKey: 'key' } }) } : {}),
});

test('staff cannot sync, replace or delete credentials through direct API calls', async () => {
  state.role = 'staff'; state.authenticated = true;
  state.reads = state.writes = state.deletes = state.validations = 0;
  for (const handler of [syncRoute.POST, credentialRoute.POST, credentialRoute.DELETE]) {
    const response = await handler(request(handler === credentialRoute.DELETE ? 'DELETE' : 'POST'), context());
    assert.equal(response.status, 403);
  }
  assert.deepEqual([state.reads, state.writes, state.deletes, state.validations], [0, 0, 0, 0]);
});
test('admins retain connection sync, replacement and deletion access', async () => {
  state.role = 'admin'; state.authenticated = true;
  state.writes = state.deletes = state.validations = 0;
  assert.equal((await syncRoute.POST(request(), context())).status, 200);
  assert.equal((await credentialRoute.POST(request(), context())).status, 200);
  assert.equal((await credentialRoute.DELETE(request('DELETE'), context())).status, 200);
  assert.deepEqual([state.writes, state.deletes, state.validations], [2, 1, 2]);
});
test('anonymous sync is unauthorized while staff can still read connection status', async () => {
  state.authenticated = false;
  assert.equal((await syncRoute.POST(request(), context())).status, 401);
  state.authenticated = true; state.role = 'staff';
  assert.equal((await credentialRoute.GET(request('GET'), context())).status, 200);
});


test('manual connection edits cannot overwrite credentials when fetching fails', async () => {
  state.role = 'admin'; state.authenticated = true; state.validationFails = true;
  state.writes = 0;
  try {
    const response = await credentialRoute.POST(request(), context());
    assert.equal(response.status, 422);
    assert.equal(state.writes, 0);
  } finally { state.validationFails = false; }
});

test('credential reads are marked no-store so restarting clients cannot reuse an HTTP-cached key', async () => {
  state.role = 'admin'; state.authenticated = true;
  const response = await credentialRoute.GET(request('GET'), context());
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
