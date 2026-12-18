import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoginModalHandoff, parseMarketplaceLoginCapture, validateLoginCookies, MARKETPLACE_LOGIN_SCRIPT } from '../lib/marketplace-login';

test('accepts only DoorDash API captures from a provider page', () => {
  const message = JSON.stringify({ type: 'marketplace-session', url: 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/get_orders', ddAttKey: 'fresh', storeId: 34, businessId: 12 });
  assert.deepEqual(parseMarketplaceLoginCapture('doordash', 'https://www.doordash.com/merchant/orders', message), { ddAttKey: 'fresh', storeId: 34, businessId: 12 });
  assert.equal(parseMarketplaceLoginCapture('doordash', 'https://evil.example', message), null);
  assert.equal(parseMarketplaceLoginCapture('uber_eats', 'https://merchants.ubereats.com/manager/', message), null);
  assert.equal(parseMarketplaceLoginCapture('doordash', 'https://www.doordash.com/', message.replace('merchant-portal.doordash.com/', 'merchant-portal.doordash.com.evil.example/')), null);
});
test('rejects malformed, oversized and multiline key captures', () => {
  for (const message of ['invalid', 'x'.repeat(20000), JSON.stringify({ type: 'marketplace-session', url: 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/get_orders', ddAttKey: 'a\nb' })]) {
    assert.equal(parseMarketplaceLoginCapture('doordash', 'https://www.doordash.com/', message), null);
  }
});
test('requires cookies and Uber outlet selection', () => {
  assert.throws(() => validateLoginCookies('doordash', ''));
  assert.throws(() => validateLoginCookies('uber_eats', 'session=value'));
  assert.doesNotThrow(() => validateLoginCookies('uber_eats', 'session=value; selectedRestaurant=store'));
  assert.doesNotThrow(() => validateLoginCookies('doordash', 'session=value'));
});
test('injected observer script is valid JavaScript', () => {
  assert.doesNotThrow(() => new Function(MARKETPLACE_LOGIN_SCRIPT));
});

test('observer preserves fetch/XHR requests and captures only approved metadata', async () => {
  const { runInNewContext } = await import('node:vm');
  const messages: Record<string, unknown>[] = [];
  const requests: unknown[][] = [];
  class XHR {
    open(...args: unknown[]) { requests.push(['open', ...args]); }
    setRequestHeader(...args: unknown[]) { requests.push(['header', ...args]); }
    send(...args: unknown[]) { requests.push(['send', ...args]); }
  }
  const response = { ok: true };
  const window = {
    fetch: (...args: unknown[]) => { requests.push(['fetch', ...args]); return Promise.resolve(response); },
    ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) },
  };
  const context = { window, URL, Headers, XMLHttpRequest: XHR, location: { href: 'https://www.doordash.com/merchant/orders' } };
  runInNewContext(MARKETPLACE_LOGIN_SCRIPT, context);
  runInNewContext(MARKETPLACE_LOGIN_SCRIPT, context); // Installing twice must not wrap twice.
  const url = 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/get_orders';
  const init = { headers: { 'DD-ATT-KEY': 'fresh' }, body: JSON.stringify({ storeIds: [34], businessIds: [12], password: 'never-capture' }) };
  assert.equal(await window.fetch(url, init), response);
  assert.equal(requests[0][1], url);
  assert.equal(requests[0][2], init);
  assert.deepEqual(messages[0], { type: 'marketplace-session', url, ddAttKey: 'fresh', storeId: 34, businessId: 12 });
  assert.equal(messages.length, 1);
  await window.fetch('https://example.com/login', { headers: { 'dd-att-key': 'ignore' } });
  assert.equal(messages.length, 1);
  const xhr = new XHR();
  xhr.open('POST', url);
  xhr.setRequestHeader('dd-att-key', 'xhr-key');
  xhr.send(init.body);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].ddAttKey, 'xhr-key');
  assert.doesNotMatch(JSON.stringify(messages), /never-capture|password/);
  assert.deepEqual(requests.at(-1), ['send', init.body]);
});


test('iOS modal handoff waits for dismissal and opens only once', () => {
  const calls: string[] = [];
  const handoff = createLoginModalHandoff(true);
  handoff.closeThenOpen(() => calls.push('close'), () => calls.push('open'));
  assert.deepEqual(calls, ['close']);
  handoff.didDismiss();
  handoff.didDismiss();
  assert.deepEqual(calls, ['close', 'open']);
});

test('Android modal handoff does not wait for the iOS-only dismissal event', () => {
  const calls: string[] = [];
  const handoff = createLoginModalHandoff(false);
  handoff.closeThenOpen(() => calls.push('close'), () => calls.push('open'));
  assert.deepEqual(calls, ['close', 'open']);
  handoff.didDismiss();
  assert.deepEqual(calls, ['close', 'open']);
});

test('review captures restored sessions and lets manual edits override captured values', () => {
  const { createMarketplaceLoginDraft, buildMarketplaceLoginPayload } = require('../lib/marketplace-login');
  const saved = { businessId: 12, storeId: 34, ddAttKey: 'saved-token' };
  const draft = createMarketplaceLoginDraft('session=restored', saved, { ddAttKey: 'captured-token' });
  assert.equal(draft.ddAttKey, 'captured-token');
  draft.ddAttKey = 'manual.+/%2B=Token';
  draft.cookies = 'session=manual';
  const payload = buildMarketplaceLoginPayload('doordash', draft, saved);
  assert.equal(payload.cookies, 'session=manual');
  assert.equal(payload.providerConfig.ddAttKey, 'manual.+/%2B=Token');
  assert.equal(saved.ddAttKey, 'saved-token');
  const refreshed = createMarketplaceLoginDraft('session=new', saved, { ddAttKey: 'new-captured-token' });
  assert.equal(refreshed.ddAttKey, 'new-captured-token');
  assert.equal(refreshed.cookies, 'session=new');
});

test('review treats the saved DoorDash key as opaque and rejects incomplete candidates', () => {
  const { createMarketplaceLoginDraft, buildMarketplaceLoginPayload } = require('../lib/marketplace-login');
  const key = 'gAAAAA.aB+/=%2F_%3D.MixedCase';
  const config = { businessId: 12, storeId: 34, ddAttKey: key };
  const draft = createMarketplaceLoginDraft('session=restored', config, {});
  assert.equal(buildMarketplaceLoginPayload('doordash', draft, config).providerConfig.ddAttKey, key);
  assert.throws(() => buildMarketplaceLoginPayload('doordash', { ...draft, ddAttKey: '' }, config));
  assert.throws(() => buildMarketplaceLoginPayload('doordash', { ...draft, cookies: '' }, config));
  assert.throws(() => buildMarketplaceLoginPayload('doordash', { ...draft, storeId: 'invalid' }, config));
});
