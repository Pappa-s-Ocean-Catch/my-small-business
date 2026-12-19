import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/lib/marketplace-session-source-target.js')) {
    if (request === './supabase') return { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-auth' } } }) } } };
    if (request === '@/utils/orderUtils') return { getApiUrl: (path: string) => `https://fixture-api.example.com${path}` };
  }
  return originalLoad(request, parent, isMain);
};
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const filename = path.resolve(__dirname, '../lib/marketplace-session-source-target.js');
const loaded = new (Module as any)(filename, module);
loaded.filename = filename; loaded.paths = (Module as any)._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../../../../lib/marketplace-local-session.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
const { getLocalMarketplaceSession, invalidateLocalMarketplaceSession } = loaded.exports;

test('each new DoorDash operation loads the current cookie/key pair from API, not an hour-old cache', async () => {
  const previousFetch = globalThis.fetch, previousInfo = console.info;
  const calls: RequestInit[] = [], logs: unknown[][] = [];
  let version = 1;
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).endsWith('/doordash/session'));
    calls.push(init || {});
    return Response.json({ success: true, data: { provider: 'doordash', cookies: `cookie=${version}`, providerConfig: { ddAttKey: `key-${version}` }, updatedAt: `version-${version}` } });
  };
  console.info = (...args) => { logs.push(args); };
  try {
    invalidateLocalMarketplaceSession();
    const first = await getLocalMarketplaceSession('doordash');
    version = 2;
    const second = await getLocalMarketplaceSession('doordash');
    assert.equal(first.providerConfig.ddAttKey, 'key-1');
    assert.equal(second.providerConfig.ddAttKey, 'key-2');
    assert.equal(second.cookies, 'cookie=2');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.cache === 'no-store'));
    assert.doesNotMatch(JSON.stringify(logs), /key-1|key-2|cookie=1|cookie=2|fixture-auth/);
  } finally { globalThis.fetch = previousFetch; console.info = previousInfo; invalidateLocalMarketplaceSession(); }
});

test('concurrent DoorDash reads share only the in-flight API request and failures never fall back to a saved pair', async () => {
  const previousFetch = globalThis.fetch, previousInfo = console.info;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return Response.json({ success: true, data: { provider: 'doordash', cookies: 'cookie=fresh', providerConfig: { ddAttKey: 'fresh' }, updatedAt: 'latest' } });
  };
  console.info = () => {};
  try {
    invalidateLocalMarketplaceSession();
    const [first, second] = await Promise.all([getLocalMarketplaceSession('doordash'), getLocalMarketplaceSession('doordash')]);
    assert.equal(calls, 1);
    assert.equal(first, second);
    globalThis.fetch = async () => Response.json({ success: false, error: 'API unavailable' }, { status: 503 });
    await assert.rejects(getLocalMarketplaceSession('doordash'), /API unavailable/);
  } finally { globalThis.fetch = previousFetch; console.info = previousInfo; invalidateLocalMarketplaceSession(); }
});

test('Uber retains its existing in-memory session cache', async () => {
  const previousFetch = globalThis.fetch, previousInfo = console.info;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ success: true, data: { provider: 'uber_eats', cookies: 'selectedRestaurant=fixture', providerConfig: {}, updatedAt: 'latest' } });
  };
  console.info = () => {};
  try {
    invalidateLocalMarketplaceSession();
    const first = await getLocalMarketplaceSession('uber_eats');
    const second = await getLocalMarketplaceSession('uber_eats');
    assert.equal(first, second);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = previousFetch; console.info = previousInfo; invalidateLocalMarketplaceSession(); }
});
