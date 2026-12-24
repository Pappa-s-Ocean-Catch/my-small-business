import assert from 'node:assert/strict';
import test from 'node:test';
import { inventoryForm, inventoryNumber, inventoryStatus, inventoryStockInput, inventoryStockLabel, validateInventoryProduct, type InventoryProduct } from '../lib/inventory-domain';
const potato = { id: 'potato', name: 'Potato cakes', sku: 'POTATO', unit_type: 'item', units_per_box: 50, purchase_price: 25, full_boxes: 3, loose_units: 12, total_units: 162, reorder_level: 50, warning_threshold: 50, alert_threshold: 10, is_active: true, updated_at: '2026-12-24T00:00:00Z' } as InventoryProduct;

test('bag counts and loose cakes convert to base units for receiving, use and stocktake', () => {
  assert.deepEqual(inventoryStockInput(potato, 'received', '2', '10'), { packs: 2, units: 10, amount: 110, total: 272, difference: 110 });
  assert.equal(inventoryStockInput(potato, 'consume', '1', '5').total, 107);
  assert.deepEqual(inventoryStockInput(potato, 'stocktake', '3', '12'), { packs: 3, units: 12, amount: 162, total: 162, difference: 0 });
  assert.equal(inventoryStockLabel(potato), '3 packs + 12 items');
});
test('stocktake accepts zero but stock receipt/use must be positive and cannot overdraw', () => {
  assert.equal(inventoryStockInput(potato, 'stocktake', '0', '0').total, 0);
  assert.throws(() => inventoryStockInput(potato, 'received', '0', '0'), /at least one/);
  assert.throws(() => inventoryStockInput(potato, 'consume', '4', '0'), /more stock/);
});
test('rejects fractional full packs, fractional cakes and loose stock equal to a full pack', () => {
  assert.throws(() => inventoryStockInput(potato, 'received', '0.5', '0'));
  assert.throws(() => inventoryStockInput(potato, 'received', '1', '0.5'), /whole numbers/);
  assert.throws(() => inventoryStockInput(potato, 'stocktake', '0', '50'), /less than/);
});
test('weight and liquid base units support three decimals and decimal pack sizes', () => {
  const oil = { ...potato, unit_type: 'litre' as const, units_per_box: 2.5, total_units: 5 };
  assert.equal(inventoryStockInput(oil, 'received', '2', '0.125').total, 10.125);
  assert.throws(() => inventoryStockInput(oil, 'received', '1', '0.0001'));
  const form = { ...inventoryForm(oil), initial_units: '2.125' };
  assert.equal(validateInventoryProduct(form).units_per_box, 2.5);
});
test('invalid numeric inputs do not silently become zero or partially parsed numbers', () => {
  for (const value of ['', ' ', '-1', 'NaN', 'Infinity', '1bag', '1e3', '1,000', '10000000']) assert.throws(() => inventoryNumber(value, 'Count'));
  assert.equal(inventoryNumber(' 12.125 ', 'Count'), 12.125);
});
test('product setup uses whole item counts, unique-code requirements and valid thresholds', () => {
  assert.equal(validateInventoryProduct(inventoryForm(potato)).purchase_price, 25);
  assert.throws(() => validateInventoryProduct({ ...inventoryForm(potato), name: ' ' }), /name and SKU/);
  assert.throws(() => validateInventoryProduct({ ...inventoryForm(potato), units_per_box: '0' }), /greater than zero/);
  assert.throws(() => validateInventoryProduct({ ...inventoryForm(potato), alert_threshold: '60' }), /must not exceed/);
  assert.throws(() => validateInventoryProduct({ ...inventoryForm(potato), purchase_price: '25.001' }));
  assert.throws(() => validateInventoryProduct({ ...inventoryForm(potato), units_per_box: '50.5' }), /whole numbers/);
});
test('low-stock filters respect reorder, warning and critical thresholds including zero', () => {
  assert.equal(inventoryStatus(potato), 'good');
  assert.equal(inventoryStatus({ ...potato, total_units: 50 }), 'warning');
  assert.equal(inventoryStatus({ ...potato, total_units: 10 }), 'critical');
  assert.equal(inventoryStatus({ ...potato, total_units: 0, alert_threshold: 0 }), 'critical');
  assert.equal(inventoryStatus({ ...potato, total_units: 75, reorder_level: 80 }), 'warning');
});
