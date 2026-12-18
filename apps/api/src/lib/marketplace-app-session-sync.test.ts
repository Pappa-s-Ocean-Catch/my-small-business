import assert from 'node:assert/strict';
import test from 'node:test';
import { validateMarketplaceSession } from '../../../../libs/marketplace/src/session-validation';
import { parseAppSession, syncAppSession } from './marketplace-app-session-sync';

test('rejects invalid, oversized and injected session payloads', () => {
  for (const body of [null, {}, { cookies: 123 }, { cookies: 'x\ny' }, { cookies: 'a'.repeat(65537) }, { cookies: 'x=1', providerConfig: [] }, { cookies: 'x=1', providerConfig: { ddAttKey: 'a\nb' } }]) {
    assert.throws(() => parseAppSession(body, {}));
  }
});
test('merges only approved captured configuration and preserves saved settings', () => {
  const result = parseAppSession({ cookies: ' x=y ', providerConfig: { storeId: 34, ddAttKey: 'new', injected: 'ignore' } }, { businessId: 12, ddAttKey: 'old', customSetting: true });
  assert.deepEqual(result, { cookies: 'x=y', providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'new', customSetting: true } });
});
test('failed validation never saves the candidate session', async () => {
  let saved = false;
  await assert.rejects(syncAppSession({ cookies: 'x=y', providerConfig: {} }, { validate: async () => { throw new Error('401'); }, save: async () => { saved = true; } }));
  assert.equal(saved, false);
});
test('successful validation runs before saving and returns saved status', async () => {
  const calls: string[] = [];
  const result = await syncAppSession({ cookies: 'x=y', providerConfig: {} }, {
    validate: async () => { calls.push('validate'); },
    save: async (session) => { calls.push('save'); assert.equal(session.cookies, 'x=y'); return 'saved'; },
  });
  assert.deepEqual(calls, ['validate', 'save']);
  assert.equal(result, 'saved');
});

test('actual provider fetch failures never replace the saved session', async () => {
  for (const failedStage of ['active', 'history', 'detail', 'network', 'malformed']) {
    let saved = false;
    const candidate = { cookies: 'candidate-cookie=1', providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'candidate-key' } };
    await assert.rejects(syncAppSession(candidate, {
      validate: async (session) => {
        await validateMarketplaceSession({ provider: 'doordash', ...session, updatedAt: null }, async ({ url, init }) => {
          assert.equal(new Headers(init.headers).get('cookie'), candidate.cookies);
          assert.equal(new Headers(init.headers).get('dd-att-key'), 'candidate-key');
          if (failedStage === 'network') throw new TypeError('Network request failed');
          if (failedStage === 'malformed') return new Response('<html>Login required</html>', { status: 200 });
          const stage = url.includes('orders_details') ? 'detail' : JSON.parse(String(init.body)).type;
          if (stage === failedStage) return new Response('{}', { status: 401 });
          return new Response(JSON.stringify({ orders: [{ orderId: 'order-1', deliveryUuid: 'delivery-1' }] }), { status: 200 });
        });
      },
      save: async () => { saved = true; },
    }));
    assert.equal(saved, false, `saved after failed ${failedStage} validation`);
  }
});


test('candidate DoorDash keys stay opaque and non-string keys are rejected', () => {
  const key = 'gAAAAA.aB+/=%2F_%3D.MixedCase';
  assert.equal(parseAppSession({ cookies: 'session=fresh', providerConfig: { ddAttKey: key } }, { ddAttKey: 'old' }).providerConfig.ddAttKey, key);
  assert.throws(() => parseAppSession({ cookies: 'session=fresh', providerConfig: { ddAttKey: 123 } }, {}));
});
