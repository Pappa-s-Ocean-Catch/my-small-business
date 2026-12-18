import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChannelFinancialBreakdown,
  findRemovableIngredientName,
  getMarketplaceOrderStatus,
  getOrderGrossSales,
  isMarketplaceSalesOrder,
  isMarketplaceImportDuplicateError,
  normalizeMarketplaceName,
} from '../lib/marketplace-pos-import';

const storeOrder = {
  order_channel: 'instore',
  delivery_partner_name: null,
  payment_status: 'paid',
  order_status: 'completed',
  total: 100,
  marketplace_gross_sales: null,
  marketplace_gross_payout: null,
} as const;

const uberOrder = {
  order_channel: 'third_party',
  delivery_partner_name: 'Uber Eats',
  payment_status: 'paid',
  order_status: 'completed',
  total: 95,
  marketplace_gross_sales: 100,
  marketplace_gross_payout: 70,
} as const;

const doordashOrder = {
  order_channel: 'third_party',
  delivery_partner_name: 'DoorDash',
  payment_status: 'paid',
  order_status: 'completed',
  total: 90,
  marketplace_gross_sales: 100,
  marketplace_gross_payout: 80,
} as const;

test('normalizes marketplace names before comparisons', () => {
  assert.equal(normalizeMarketplaceName('  Uber   Eats  '), 'uber eats');
});

test('matches No tomato to a removable Tomato without case sensitivity', () => {
  assert.equal(
    findRemovableIngredientName('No tomato', [{ name: 'Tomato', customerCanRemove: true }]),
    'Tomato'
  );
});

test('matches without modifier text to a removable ingredient', () => {
  assert.equal(
    findRemovableIngredientName('without TOMATO', [{ name: 'Tomato', customerCanRemove: true }]),
    'Tomato'
  );
});

test('does not remove a non-removable ingredient', () => {
  assert.equal(
    findRemovableIngredientName('without TOMATO', [{ name: 'Tomato', customerCanRemove: false }]),
    null
  );
});

test('maps marketplace terminal and kitchen states', () => {
  assert.equal(getMarketplaceOrderStatus('COMPLETED', null), 'completed');
  assert.equal(getMarketplaceOrderStatus('DELIVERED', null), 'completed');
  assert.equal(getMarketplaceOrderStatus('CANCELLED', null), 'cancelled');
  assert.equal(getMarketplaceOrderStatus('REFUNDED', null), 'refunded');
  assert.equal(getMarketplaceOrderStatus('READY_FOR_PICKUP', null), 'ready');
  assert.equal(getMarketplaceOrderStatus('PREPARING', null), 'preparing');
});

test('uses a marketplace status description when the state is otherwise unknown', () => {
  assert.equal(getMarketplaceOrderStatus('IN_PROGRESS', 'Refunded after delivery'), 'refunded');
  assert.equal(getMarketplaceOrderStatus('IN_PROGRESS', 'Customer cancelled'), 'cancelled');
  assert.equal(getMarketplaceOrderStatus('IN_PROGRESS', null), 'confirmed');
});

test('maps marketplace delivery progress from state, description, and timeline', () => {
  assert.equal(getMarketplaceOrderStatus('PICKED_UP', null), 'on_the_way');
  assert.equal(getMarketplaceOrderStatus('EN_ROUTE', null), 'on_the_way');
  assert.equal(getMarketplaceOrderStatus(null, 'Driver is on the way'), 'on_the_way');
  assert.equal(getMarketplaceOrderStatus(null, 'Driver is out for delivery'), 'on_the_way');
  assert.equal(
    getMarketplaceOrderStatus(null, null, [{ changedAt: 1, orderState: 'PICKED_UP' }]),
    'on_the_way'
  );
  assert.equal(
    getMarketplaceOrderStatus(null, null, [
      { changedAt: 1_787_718_614_000, orderState: 'BEGINTRIP' },
    ]),
    'on_the_way'
  );
  assert.equal(
    getMarketplaceOrderStatus(null, null, [{ changedAt: 1, orderState: 'DELIVERED' }]),
    'completed'
  );
});

test('gives terminal marketplace statuses precedence over delivery progress', () => {
  assert.equal(
    getMarketplaceOrderStatus('PICKED_UP', null, [{ changedAt: 2, orderState: 'CANCELLED' }]),
    'cancelled'
  );
  assert.equal(
    getMarketplaceOrderStatus('DELIVERED', 'Refunded after delivery'), 'refunded'
  );
});

test('recognizes the marketplace duplicate database error', () => {
  assert.equal(
    isMarketplaceImportDuplicateError({ code: '23505', message: 'orders_unique_marketplace_import' }),
    true
  );
  assert.equal(
    isMarketplaceImportDuplicateError({ code: '23505', message: 'another_unique_index' }),
    false
  );
});

test('calculates finance by channel from marketplace snapshots', () => {
  assert.deepEqual(
    buildChannelFinancialBreakdown([storeOrder, uberOrder, doordashOrder]).map((row) => [
      row.label,
      row.orders,
      row.grossSales,
      row.grossPayout,
      row.commission,
      row.netSales,
    ]),
    [
      ['Store', 1, 100, null, null, 90],
      ['Uber Eats', 1, 100, 70, 30, 63],
      ['DoorDash', 1, 100, 80, 20, 72],
    ]
  );
});

test('Uber Eats always deducts 30% commission then 10% GST even when netPayout echoes gross or is missing', () => {
  const [, uberFromEchoedGross] = buildChannelFinancialBreakdown([
    { ...uberOrder, total: 39.1, marketplace_gross_sales: 39.1, marketplace_gross_payout: 39.1 },
  ]);
  assert.deepEqual(uberFromEchoedGross, {
    label: 'Uber Eats',
    orders: 1,
    grossSales: 39.1,
    commission: 11.73,
    grossPayout: 27.37,
    netSales: 24.63,
  });

  const [, uberFromNullPayout] = buildChannelFinancialBreakdown([
    { ...uberOrder, total: 100, marketplace_gross_sales: 100, marketplace_gross_payout: null },
  ]);
  assert.deepEqual(uberFromNullPayout, {
    label: 'Uber Eats',
    orders: 1,
    grossSales: 100,
    commission: 30,
    grossPayout: 70,
    netSales: 63,
  });
});

test('falls back to POS total when a marketplace gross-sales snapshot is missing', () => {
  const [store, uber, doordash] = buildChannelFinancialBreakdown([
    { ...uberOrder, marketplace_gross_sales: null, total: 75 },
  ]);

  assert.equal(store.grossSales, 0);
  assert.equal(uber.grossSales, 75);
  assert.equal(doordash.grossSales, 0);
});

test('excludes unpaid, cancelled, and refunded orders from channel finance', () => {
  const rows = buildChannelFinancialBreakdown([
    { ...storeOrder, payment_status: 'pending' },
    { ...uberOrder, order_status: 'cancelled' },
    { ...doordashOrder, order_status: 'refunded' },
  ]);

  assert.equal(rows.reduce((count, row) => count + row.orders, 0), 0);
  assert.deepEqual(rows.map((row) => row.grossSales), [0, 0, 0]);
});

test('normalizes mixed-case sales fields before classifying marketplace finance', () => {
  const mixedCaseMarketplaceOrder = {
    ...uberOrder,
    order_channel: 'THIRD_PARTY',
    payment_status: 'PAID',
    order_status: 'COMPLETED',
    total: 75,
  };
  const rows = buildChannelFinancialBreakdown([
    { ...uberOrder, order_channel: 'THIRD_PARTY' },
    { ...uberOrder, order_channel: 'THIRD_PARTY', order_status: 'CANCELLED' },
    { ...uberOrder, order_status: 'REFUNDED' },
    mixedCaseMarketplaceOrder,
  ]);

  assert.equal(isMarketplaceSalesOrder(mixedCaseMarketplaceOrder), true);
  assert.equal(isMarketplaceSalesOrder({ ...mixedCaseMarketplaceOrder, order_status: 'CANCELLED' }), false);
  assert.equal(getOrderGrossSales(mixedCaseMarketplaceOrder), 100);
  assert.deepEqual(
    rows.map((row) => [row.label, row.orders, row.grossSales]),
    [
      ['Store', 0, 0],
      ['Uber Eats', 2, 200],
      ['DoorDash', 0, 0],
    ]
  );
});

test('DoorDash reports use the existing actual payout snapshot', () => {
  const [, , result] = buildChannelFinancialBreakdown([{ ...doordashOrder, marketplace_gross_sales: 30.9, marketplace_gross_payout: 21.63 }]);
  assert.equal(result.commission, 9.27);
  assert.equal(result.grossPayout, 21.63);
  assert.equal(result.netSales, 19.47);
});
