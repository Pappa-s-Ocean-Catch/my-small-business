import assert from 'node:assert/strict';
import test from 'node:test';
import type { Order, OrderItem } from '@my-small-business/types';
import { buildCogsReport, recipeBaseQuantity, type CogsCatalog } from '../lib/cogs-report';

const item = (product_id: string | null, quantity = 1, extra: Partial<OrderItem> = {}) => ({ product_id, product_name: product_id || 'Deleted item', quantity, removed_ingredients: [], ...extra } as OrderItem);
const order = (items: OrderItem[], extra: Partial<Order> = {}) => ({ id: 'order', payment_status: 'paid', order_status: 'completed', created_at: '2026-12-23T23:00:00Z', items, ...extra } as Order);
function catalog(): CogsCatalog {
  return {
    products: ['pack', 'flake', 'dimsim', 'potato'].map(id => ({ id, name: id })),
    includes: ['flake', 'dimsim', 'potato'].map(id => ({ parent_sale_product_id: 'pack', included_sale_product_id: id, quantity: 1 })),
    ingredients: ['flake', 'dimsim', 'potato'].map(id => ({ sale_product_id: id, product_id: id, quantity_required: 1, unit_of_measure: 'units', is_optional: false, customer_can_remove: false })),
    inventory: ['flake', 'dimsim', 'potato'].map(id => ({ id, name: id, purchase_price: id === 'flake' ? 30 : 10, units_per_box: 10, unit_type: 'item' })),
  };
}

test('packs expand and combine with individual sales without double-counting costs', () => {
  const report = buildCogsReport([order([item('pack', 2), item('flake', 3)])], catalog());
  assert.equal(report.soldQuantity, 5);
  assert.equal(report.expandedQuantity, 9);
  assert.equal(report.knownCost, 19);
  assert.equal(report.incomplete, false);
  assert.equal(report.sold.find(row => row.id === 'pack')?.knownCost, 10);
  assert.deepEqual(report.expanded.find(row => row.id === 'flake'), { id: 'flake', name: 'flake', direct: 3, inPacks: 2, quantity: 5, knownCost: 15, incomplete: false, preparation: false });
  assert.equal(report.expanded.reduce((sum, row) => sum + row.knownCost, 0), report.knownCost);
  assert.equal(report.days[0].date, '2026-12-24');
});

test('nested pack multipliers, fractional quantities and preparation costs are included once', () => {
  const source = catalog();
  source.products.push({ id: 'family', name: 'family' });
  source.includes.push({ parent_sale_product_id: 'family', included_sale_product_id: 'pack', quantity: 2 });
  source.ingredients.push({ ...source.ingredients[0], sale_product_id: 'pack', quantity_required: 0.5 });
  const report = buildCogsReport([order([item('family', 3)])], source);
  assert.equal(report.expandedQuantity, 18);
  assert.equal(report.knownCost, 39);
  assert.equal(report.expanded.filter(row => row.preparation).length, 1);
  assert.equal(report.expanded.reduce((sum, row) => sum + row.knownCost, 0), 39);
});

test('excludes cancelled, refunded and unpaid orders', () => {
  const report = buildCogsReport([
    order([item('pack')], { order_status: 'cancelled' }),
    order([item('pack')], { order_status: 'refunded' }),
    order([item('pack')], { payment_status: 'refunded' }),
    order([item('pack')], { payment_status: 'pending' }),
    order([item('flake')]),
  ], catalog());
  assert.equal(report.knownCost, 3);
  assert.equal(report.expandedQuantity, 1);
});

test('missing recipes and prices stay unknown, while quantities and known costs remain visible', () => {
  const source = catalog();
  source.ingredients = source.ingredients.filter(row => row.sale_product_id !== 'dimsim');
  source.inventory.find(row => row.id === 'potato')!.purchase_price = null;
  const report = buildCogsReport([order([item('pack')])], source);
  assert.equal(report.knownCost, 3);
  assert.equal(report.expandedQuantity, 3);
  assert.equal(report.incomplete, true);
  assert.equal(report.sold[0].incomplete, true);
  assert.equal(report.expanded.filter(row => row.incomplete).length, 2);
});

test('protects against cyclic packs without losing valid sibling contents', () => {
  const source = catalog();
  source.includes.push({ parent_sale_product_id: 'pack', included_sale_product_id: 'pack', quantity: 1 });
  const report = buildCogsReport([order([item('pack')])], source);
  assert.equal(report.incomplete, true);
  assert.equal(report.knownCost, 5);
  assert.equal(report.expandedQuantity, 3);
  assert.match(report.issues.join(' '), /cycle/);
});

test('unlinked items, itemless orders and addons surface incomplete coverage', () => {
  const report = buildCogsReport([order([]), order([item(null, 2), item('flake', 3, { addons: [{ addon_item_name: 'Sauce' } as any] })])], catalog());
  assert.equal(report.ordersWithoutItems, 1);
  assert.equal(report.addonSelections, 3);
  assert.equal(report.incomplete, true);
  assert.equal(report.sold.find(row => row.id === 'flake')?.incomplete, true);
  assert.equal(report.expandedQuantity, 5);
  assert.equal(report.knownCost, 9);
  assert.equal(report.days[0].incomplete, true);
});

test('removed ingredients cost nothing; optional ingredient usage remains unknown', () => {
  const source = catalog();
  source.ingredients[0].customer_can_remove = true;
  const removed = buildCogsReport([order([item('flake', 1, { removed_ingredients: ['flake'] })])], source);
  assert.equal(removed.knownCost, 0);
  assert.equal(removed.incomplete, false);
  source.ingredients[0].is_optional = true;
  const optional = buildCogsReport([order([item('flake')])], source);
  assert.equal(optional.incomplete, true);
  assert.equal(optional.knownCost, 0);
});

test('converts grams/ml and flags unsupported measurements and invalid costs', () => {
  assert.equal(recipeBaseQuantity(250, 'grams', 'kg'), 0.25);
  assert.equal(recipeBaseQuantity(250, 'ml', 'litre'), 0.25);
  assert.equal(recipeBaseQuantity(1, 'cups', 'kg'), null);
  assert.equal(recipeBaseQuantity(1, 'kg', 'item'), null);
  const source = catalog();
  source.ingredients[0].quantity_required = 250;
  source.ingredients[0].unit_of_measure = 'grams';
  source.inventory[0].unit_type = 'kg';
  source.inventory[0].units_per_box = 1;
  const report = buildCogsReport([order([item('flake', 2)])], source);
  assert.equal(report.knownCost, 15);
  source.inventory[0].units_per_box = 0;
  assert.equal(buildCogsReport([order([item('flake')])], source).incomplete, true);
});

test('default zero prices remain uncosted and invalid quantities do not poison totals', () => {
  const source = catalog();
  source.inventory[0].purchase_price = 0;
  const report = buildCogsReport([order([item('flake'), item('dimsim', NaN)])], source);
  assert.equal(report.knownCost, 0);
  assert.equal(report.expandedQuantity, 1);
  assert.equal(report.incomplete, true);
  assert.equal(report.expanded[0].incomplete, true);
});
