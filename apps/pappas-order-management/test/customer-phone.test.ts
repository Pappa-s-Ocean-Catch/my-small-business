import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAuPhone,
  getPhoneLookupValues,
  isValidPosPhone,
  normalizePosOrderCustomerPhone,
} from '../utils/phone';

test('POS normalizeAuPhone strips zero prefix when country code is present', () => {
  assert.equal(normalizeAuPhone('+610404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('+61 0404 123 456'), '+61404123456');
  assert.equal(normalizeAuPhone('610404123456'), '+61404123456');
  assert.equal(normalizeAuPhone('0404 123 456'), '+61404123456');
  assert.equal(normalizeAuPhone('0397438150'), '+61397438150');
});

test('POS getPhoneLookupValues matches canonical, local, and legacy +610 formats', () => {
  const values = getPhoneLookupValues('+610404123456');
  assert.ok(values.includes('+61404123456'));
  assert.ok(values.includes('0404123456'));
  assert.ok(values.includes('+610404123456'));

  const fromLocal = getPhoneLookupValues('0404123456');
  assert.ok(fromLocal.includes('+61404123456'));
  assert.ok(fromLocal.includes('0404123456'));
  assert.ok(fromLocal.includes('+610404123456'));
});

test('POS phone pad validator accepts +610..., 04..., 03..., +614... and rejects incomplete numbers', () => {
  assert.equal(isValidPosPhone('+610404123456'), true);
  assert.equal(isValidPosPhone('+61 0404 123 456'), true);
  assert.equal(isValidPosPhone('610404123456'), true);
  assert.equal(isValidPosPhone('0404123456'), true);
  assert.equal(isValidPosPhone('0397438150'), true);
  assert.equal(isValidPosPhone('+61404123456'), true);
  assert.equal(isValidPosPhone('04123'), false);
  assert.equal(isValidPosPhone('+6104123'), false);
});

test('POS order payload phone normalization formats delivery/pickup phones and preserves third-party order IDs', () => {
  assert.deepEqual(
    normalizePosOrderCustomerPhone({
      order_channel: 'phone_delivery',
      customer_phone: '+610404123456',
    }),
    {
      order_channel: 'phone_delivery',
      customer_phone: '+61404123456',
    },
  );
  assert.deepEqual(
    normalizePosOrderCustomerPhone({
      order_channel: 'phone_delivery',
      customer_phone: '0404 123 456',
    }),
    {
      order_channel: 'phone_delivery',
      customer_phone: '+61404123456',
    },
  );
  assert.deepEqual(
    normalizePosOrderCustomerPhone({
      order_channel: 'third_party',
      customer_phone: 'UBER-0404123456',
    }),
    {
      order_channel: 'third_party',
      customer_phone: 'UBER-0404123456',
    },
  );
});
