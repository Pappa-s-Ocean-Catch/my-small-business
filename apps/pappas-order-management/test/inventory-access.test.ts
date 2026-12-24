import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';
import { inventoryForm, type InventoryProduct } from '../lib/inventory-domain';
let allowed = true;
let user: { id: string } | null = { id: 'admin' };
let calls: Array<{ name: string; args: any }> = [];
let rpcError: { code?: string; message: string } | null = null;
let onRead = () => {};
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/lib/inventory.js')) {
    if (request === './auth') return { isAdminUser: async () => allowed };
    if (request === './supabase') return { supabase: {
      auth: { getUser: async () => ({ data: { user }, error: null }) },
      from: (table: string) => {
        calls.push({ name: table, args: null }); onRead();
        const query = { select: () => query, order: () => query, eq: () => query, range: async () => ({ data: [], error: null }) };
        return query;
      },
      rpc: async (name: string, args: any) => { calls.push({ name, args }); return { error: rpcError }; },
    } };
  }
  return originalLoad(request, parent, isMain);
};
const { loadInventoryCatalog, loadInventoryMovements, recordInventoryStock, saveInventoryProduct } = require('../lib/inventory') as typeof import('../lib/inventory');
const potato = { id: 'potato', name: 'Potato cake', sku: 'PC', unit_type: 'item', purchase_price: 25, units_per_box: 50, total_units: 162, updated_at: '2026-12-24T00:00:00.123456Z', warning_threshold: 50, alert_threshold: 10, reorder_level: 50, is_active: true } as InventoryProduct;
const reset = () => { allowed = true; user = { id: 'admin' }; calls = []; rpcError = null; onRead = () => {}; };

test('staff cannot read inventory or movements, or submit product and stock changes', async () => {
  reset(); allowed = false;
  for (const work of [() => loadInventoryCatalog(), () => loadInventoryMovements(), () => saveInventoryProduct(inventoryForm(potato), potato), () => recordInventoryStock(potato, 'received', '1', '0', 'Delivery', '', '')]) await assert.rejects(work(), /only available to admins/);
  assert.equal(calls.length, 0);
  user = null;
  await assert.rejects(loadInventoryCatalog(), /only available to admins/);
  assert.equal(calls.length, 0);
});
test('inventory reads are discarded when account changes during loading', async () => {
  reset(); onRead = () => { user = { id: 'other-admin' }; };
  await assert.rejects(loadInventoryCatalog(), /account changed/);
  reset(); onRead = () => { allowed = false; };
  await assert.rejects(loadInventoryMovements(), /only available to admins/);
});
test('stock writes pass pack counts and the original exact version to the atomic server function', async () => {
  reset();
  await recordInventoryStock(potato, 'received', '2', '12', ' Delivery ', 'INV1', 'Freezer');
  assert.deepEqual(calls, [{ name: 'mobile_inventory_stock_action', args: { p_product_id: 'potato', p_action: 'received', p_boxes: 2, p_loose_units: 12, p_expected_updated_at: potato.updated_at, p_reason: 'Delivery', p_reference: 'INV1', p_notes: 'Freezer' } }]);
  assert.equal('p_created_by' in calls[0].args, false, 'the server must derive the acting admin from auth.uid()');
});
test('invalid stock counts and missing reasons never invoke a write', async () => {
  reset();
  await assert.rejects(recordInventoryStock(potato, 'consume', '4', '0', 'Waste', '', ''), /more stock/);
  await assert.rejects(recordInventoryStock(potato, 'received', '1', '0', '', '', ''), /reason/);
  assert.equal(calls.length, 0);
});
test('product writes include pack cost and never overwrite stock with a client snapshot', async () => {
  reset();
  await saveInventoryProduct(inventoryForm(potato), potato);
  assert.equal(calls[0].name, 'mobile_inventory_save_product');
  assert.equal(calls[0].args.p_input.units_per_box, 50);
  assert.equal(calls[0].args.p_input.purchase_price, 25);
  assert.equal(calls[0].args.p_expected_updated_at, potato.updated_at);
  assert.equal('total_units' in calls[0].args.p_input, false);
});
test('missing migration, SKU conflicts and stale writes show useful errors without automatic retries', async () => {
  reset(); rpcError = { code: 'PGRST202', message: 'function missing' };
  await assert.rejects(saveInventoryProduct(inventoryForm(potato)), /database migration/);
  assert.equal(calls.length, 1);
  reset(); rpcError = { code: '23505', message: 'unique constraint' };
  await assert.rejects(saveInventoryProduct(inventoryForm(potato)), /SKU is already used/);
  reset(); rpcError = { code: '40001', message: 'Stock changed. Refresh inventory.' };
  await assert.rejects(recordInventoryStock(potato, 'stocktake', '0', '0', 'Empty freezer', '', ''), /Stock changed/);
  assert.equal(calls.length, 1);
});
