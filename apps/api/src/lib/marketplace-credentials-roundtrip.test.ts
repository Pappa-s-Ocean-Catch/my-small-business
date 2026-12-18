import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

let row: Record<string, any> | null = null;
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/lib/marketplace-credentials.js')) {
    if (request === '@my-small-business/supabase/server') return { createServiceRoleClient: async () => ({ from: () => ({
      upsert: async (input: unknown) => { row = JSON.parse(JSON.stringify(input)); return { error: null }; },
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }) }) };
    if (request === './staff-api-auth') return { authenticateStaffApiRequest: async () => ({}) };
  }
  return originalLoad(request, parent, isMain);
};
const { saveMarketplaceCookies, getMarketplaceCredentialBundle } = require('./marketplace-credentials') as typeof import('./marketplace-credentials');

test('saving, loading and resaving an opaque DoorDash key preserves it exactly while cookies are encrypted', async () => {
  const oldSecret = process.env.MARKETPLACE_CONFIG_SECRET;
  process.env.MARKETPLACE_CONFIG_SECRET = 'roundtrip-test-only-secret';
  const key = 'gAAAAA.aB+/=%2F_%3D.MixedCase';
  try {
    row = null;
    const status = await saveMarketplaceCookies({ provider: 'doordash', cookies: 'session=original', configuredBy: 'admin', providerConfig: { businessId: 12, storeId: 34, ddAttKey: key } });
    assert.equal(status.providerConfig.ddAttKey, key);
    assert.equal((row as any).provider_config.ddAttKey, key);
    assert.notEqual((row as any).encrypted_cookies, 'session=original');
    const loaded = await getMarketplaceCredentialBundle('doordash');
    assert.equal(loaded.providerConfig.ddAttKey, key);
    assert.equal(loaded.cookies, 'session=original');
    const resaved = await saveMarketplaceCookies({ provider: 'doordash', cookies: 'session=fresh', configuredBy: 'admin', providerConfig: loaded.providerConfig });
    assert.equal(resaved.providerConfig.ddAttKey, key);
    assert.equal((await getMarketplaceCredentialBundle('doordash')).cookies, 'session=fresh');
  } finally {
    if (oldSecret === undefined) delete process.env.MARKETPLACE_CONFIG_SECRET;
    else process.env.MARKETPLACE_CONFIG_SECRET = oldSecret;
  }
});
