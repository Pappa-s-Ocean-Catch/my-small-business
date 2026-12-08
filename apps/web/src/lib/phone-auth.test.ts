import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node runner uses source extensions.
import { normalizeAuPhone, buildFallbackOrderEmail } from './phone-auth.ts';

test('normalizeAuPhone removes zero prefix when country code is present', () => {
  assert.equal(normalizeAuPhone('+610404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('+61 0404 123 456'), '+61404123456');
  assert.equal(normalizeAuPhone('+61 (0) 404 123 456'), '+61404123456');
  assert.equal(normalizeAuPhone('610404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('00610404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('+610397438150'), '+61397438150');
});

test('normalizeAuPhone formats local Australian mobile and landline numbers to E.164', () => {
  assert.equal(normalizeAuPhone('0404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('0404 123 456'), '+61404123456');
  assert.equal(normalizeAuPhone('404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('0397438150'), '+61397438150');
  assert.equal(normalizeAuPhone('+61 404 123 456'), '+61404123456');
});

test('buildFallbackOrderEmail strips trunk zero after country code consistently', () => {
  assert.equal(
    buildFallbackOrderEmail('+610404123456'),
    'phone-61404123456@no-email.local',
  );
  assert.equal(
    buildFallbackOrderEmail('0404123456'),
    'phone-61404123456@no-email.local',
  );
});
