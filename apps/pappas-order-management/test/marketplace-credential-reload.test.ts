import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/lib/marketplace-credential-reload-target.js')) {
    if (request === '@my-small-business/marketplace') return { MarketplaceRequestError: Error };
    if (request === './supabase') return { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-token' } } }) } } };
    if (request === './settings') return { loadAppSettings: async () => ({ marketplaceFetchMode: 'api' }) };
    if (request === '@/utils/orderUtils') return { getApiUrl: (path: string) => `https://fixture-api.example.com${path}` };
    if (request === './marketplace-auto-sync-settings') return { resolveMarketplaceProviderApiUrl: (_provider: string, path: string, _settings: unknown, resolve: (path: string) => string) => resolve(path) };
    if (request === './marketplace-local-active' || request === './marketplace-sync') return {};
    if (request === './marketplace-local-session') return { invalidateLocalMarketplaceSession() {} };
  }
  return originalLoad(request, parent, isMain);
};
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const filename = path.resolve(__dirname, '../lib/marketplace-credential-reload-target.js');
const loaded = new (Module as any)(filename, module);
loaded.filename = filename; loaded.paths = (Module as any)._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../../../../lib/marketplace.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);

test('credential reload requests bypass HTTP caches and return the latest raw database key', async () => {
  const previousFetch = globalThis.fetch, previousInfo = console.info;
  const requests: RequestInit[] = [], logs: unknown[][] = [];
  let key = 'raw-db-key-1';
  globalThis.fetch = async (_url, init) => {
    requests.push(init || {});
    return new Response(JSON.stringify({ success: true, data: { provider: 'doordash', updatedAt: '2026-12-19T12:00:00Z', providerConfig: { ddAttKey: key } } }));
  };
  console.info = (...args) => { logs.push(args); };
  try {
    assert.equal((await loaded.exports.getMarketplaceCredentialStatus('doordash')).providerConfig.ddAttKey, key);
    key = 'raw-db-key-2';
    assert.equal((await loaded.exports.getMarketplaceCredentialStatus('doordash')).providerConfig.ddAttKey, key);
    assert.equal(requests.length, 2);
    for (const request of requests) assert.equal(request.cache, 'no-store');
    assert.doesNotMatch(JSON.stringify(logs), /raw-db-key-1|raw-db-key-2|fixture-token/);
  } finally { globalThis.fetch = previousFetch; console.info = previousInfo; }
});
