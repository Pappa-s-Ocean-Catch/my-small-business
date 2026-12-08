import assert from 'node:assert/strict';
import test from 'node:test';
import type { Order } from '@my-small-business/types';
import { buildCompletedOrderStats } from '../lib/completed-order-stats';
import { buildChannelFinancialBreakdown } from '../lib/marketplace-pos-import';

const order = (overrides: Partial<Order> = {}): Order => ({
  order_channel: 'instore', payment_method: 'store', payment_method_detail: 'Cash',
  payment_status: 'paid', order_status: 'completed', total: 100,
  delivery_partner_name: null, marketplace_gross_sales: null, marketplace_gross_payout: null,
  ...overrides,
} as Order);
const uber = (overrides: Partial<Order> = {}) => order({
  order_channel: 'third_party', delivery_partner_name: 'Uber Eats',
  marketplace_gross_sales: 100, ...overrides,
});
const doordash = (overrides: Partial<Order> = {}) => order({
  order_channel: 'third_party', delivery_partner_name: 'DoorDash',
  marketplace_gross_sales: 100, ...overrides,
});

test('Report implements the requested ten percent deduction and Uber 30% commission policy', () => {
  for (const [input, expected] of [
    [order(), 90],
    [order({ order_channel: 'phone_pickup' }), 90],
    [order({ payment_method_detail: 'Card' }), 90],
    [uber(), 63],
    [uber({ marketplace_gross_payout: 100 }), 63],
    [uber({ marketplace_gross_payout: 80 }), 63],
    [uber({ marketplace_gross_payout: 0 }), 63],
    [uber({ marketplace_gross_sales: 39.1, marketplace_gross_payout: 39.1, total: 39.1 }), 24.63],
    [doordash({ marketplace_gross_payout: 80 }), 72],
    [doordash(), 63],
    [doordash({ marketplace_gross_payout: 0 }), 0],
  ] as const) {
    assert.equal(buildChannelFinancialBreakdown([input]).reduce((sum, row) => sum + (row.netSales ?? 0), 0), expected);
  }
});

test('Completed shows Report net sales and retains gross collection figures by payment type', () => {
  const inputs = [
    order(),
    order({ payment_method_detail: 'Card' }),
    uber({ total: 95, marketplace_gross_payout: 100 }),
    doordash({ total: 90, marketplace_gross_payout: 80 }),
  ];
  assert.deepEqual(buildCompletedOrderStats(inputs), {
    totalOrders: 4, totalNetSales: 315, totalCash: 100, totalCard: 100, totalMarketplace: 185,
  });
});

test('Completed excludes unpaid, cancelled and refunded orders as Report does', () => {
  assert.deepEqual(buildCompletedOrderStats([
    order({ payment_status: 'pending' }), order({ order_status: 'cancelled' }),
    uber({ order_status: 'refunded' }), order({ payment_status: 'refunded' }),
  ]), { totalOrders: 0, totalNetSales: 0, totalCash: 0, totalCard: 0, totalMarketplace: 0 });
});

test('Completed applies Uber 30% commission plus 10% GST and agrees with Report rounding across channels', () => {
  const inputs = [
    order({ total: 10.05 }),
    order({ total: 10.05 }),
    uber({ marketplace_gross_sales: 10.05, marketplace_gross_payout: 10.05, total: 10.05 }),
    doordash({ marketplace_gross_payout: 0 }),
    doordash({ marketplace_gross_payout: 7.03 }),
  ];
  const reportTotal = buildChannelFinancialBreakdown(inputs).reduce((sum, row) => sum + (row.netSales ?? 0), 0);
  assert.equal(buildCompletedOrderStats(inputs).totalNetSales.toFixed(2), reportTotal.toFixed(2));
  assert.equal(buildCompletedOrderStats(inputs).totalNetSales, 30.75);
  assert.equal(buildCompletedOrderStats([doordash({ marketplace_gross_payout: 0 })]).totalNetSales, 0);
});

test('Completed handles an empty day', () => {
  assert.deepEqual(buildCompletedOrderStats([]), { totalOrders: 0, totalNetSales: 0, totalCash: 0, totalCard: 0, totalMarketplace: 0 });
});
