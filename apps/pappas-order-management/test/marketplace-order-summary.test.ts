import test from 'node:test';
import assert from 'node:assert/strict';
import { getMarketplaceImportDiscountAmount, getMarketplaceImportPayout } from '../lib/marketplace-order-summary';

test('getMarketplaceImportDiscountAmount returns order-level discount when item totals match subtotal before discount', () => {
  const discount = getMarketplaceImportDiscountAmount({
    subtotalAmount: 37.8,
    totalAmount: 28.3,
    discountAmount: 9.5,
    items: [
      { price: 'A$15.80' },
      { price: 'A$1.30' },
      { price: 'A$20.70' },
    ],
  });

  assert.equal(discount, 9.5);
});

test('getMarketplaceImportDiscountAmount skips order-level discount when item prices already reflect the discount', () => {
  const discount = getMarketplaceImportDiscountAmount({
    subtotalAmount: 31.8,
    totalAmount: 31.8,
    discountAmount: 14.7,
    items: [
      { price: 'A$10.60' },
      { price: 'A$2.40' },
      { price: 'A$18.80' },
    ],
  });

  assert.equal(discount, 0);
});


test('DoorDash reuses payout: prefer actual, otherwise derive from commission and tax', () => {
  const candidate = { provider: 'doordash', totalAmount: 30.9, netPayout: '', commissionAmount: 9.27, commissionTaxAmount: 0.93 };
  assert.equal(getMarketplaceImportPayout(candidate), 20.7);
  assert.equal(getMarketplaceImportPayout({ ...candidate, netPayout: 'A$20.00' }), 20);
  assert.equal(getMarketplaceImportPayout({ ...candidate, commissionAmount: 0, commissionTaxAmount: 0 }), 30.9);
  assert.equal(getMarketplaceImportPayout({ ...candidate, netPayout: 'A$0.00' }), 0);
  assert.equal(getMarketplaceImportPayout({ ...candidate, commissionAmount: null }), null);
  assert.equal(getMarketplaceImportPayout({ ...candidate, commissionAmount: NaN }), null);
  assert.equal(getMarketplaceImportPayout({ ...candidate, provider: 'uber_eats', netPayout: 'A$18.50' }), 18.5);
});
