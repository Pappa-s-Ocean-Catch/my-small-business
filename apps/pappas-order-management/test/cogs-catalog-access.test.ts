import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

let user: { id: string } | null;
let authError: Error | null;
let isAdmin: boolean;
let lookupFails: boolean;
let reads: number;
let onRead: () => void;
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/lib/cogs-catalog.js')) {
    if (request === './auth') return { isAdminUser: async () => {
      if (lookupFails) throw new Error('Role lookup unavailable');
      return isAdmin;
    } };
    if (request === './supabase') return { supabase: {
      auth: { getUser: async () => ({ data: { user }, error: authError }) },
      from: () => {
        reads++;
        onRead();
        return { select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) };
      },
    } };
  }
  return originalLoad(request, parent, isMain);
};
const { loadCogsCatalog } = require('../lib/cogs-catalog') as typeof import('../lib/cogs-catalog');
const reset = () => {
  user = { id: 'admin' }; authError = null; isAdmin = true; lookupFails = false; reads = 0; onRead = () => {};
};

test('staff and signed-out users cannot query any COGS source', async () => {
  reset();
  isAdmin = false;
  await assert.rejects(loadCogsCatalog(), /only available to admins/);
  assert.equal(reads, 0);
  user = null;
  await assert.rejects(loadCogsCatalog(), /only available to admins/);
  assert.equal(reads, 0);
});

test('authentication or role lookup failures deny cost data before any query', async () => {
  reset();
  authError = new Error('Invalid session');
  await assert.rejects(loadCogsCatalog(), /only available to admins/);
  assert.equal(reads, 0);
  authError = null;
  lookupFails = true;
  await assert.rejects(loadCogsCatalog(), /Role lookup unavailable/);
  assert.equal(reads, 0);
});

test('verified admin can load the COGS catalogue', async () => {
  reset();
  assert.deepEqual(await loadCogsCatalog(), { products: [], includes: [], ingredients: [], inventory: [] });
  assert.equal(reads, 4);
});

test('cost results are discarded if permission or account changes during loading', async () => {
  reset();
  onRead = () => { isAdmin = false; };
  await assert.rejects(loadCogsCatalog(), /only available to admins/);
  reset();
  onRead = () => { user = { id: 'another-admin' }; };
  await assert.rejects(loadCogsCatalog(), /account changed/);
});
