// Run with an existing PGlite installation without adding a production dependency:
// node scripts/test-mobile-inventory-db.mjs /path/to/@electric-sql/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const modulePath = process.argv[2];
if (!modulePath) throw new Error('Pass the path to an installed @electric-sql/pglite module.');
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    CREATE TABLE profiles (id uuid PRIMARY KEY, email text, role_slug text);
    CREATE TABLE categories (id uuid PRIMARY KEY, name text);
    CREATE TABLE suppliers (id uuid PRIMARY KEY, name text);
    CREATE TABLE products (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, sku text UNIQUE NOT NULL,
      unit_type text NOT NULL DEFAULT 'item' CHECK(unit_type IN ('item','piece','kg','litre')),
      purchase_price numeric(10,2) NOT NULL DEFAULT 0, sale_price numeric(10,2) DEFAULT 0,
      units_per_box numeric(10,3) NOT NULL DEFAULT 1 CHECK(units_per_box > 0),
      full_boxes numeric(10,3) NOT NULL DEFAULT 0 CHECK(full_boxes >= 0),
      loose_units numeric(10,3) NOT NULL DEFAULT 0 CHECK(loose_units >= 0 AND loose_units <= units_per_box),
      quantity_in_stock numeric(10,3) NOT NULL DEFAULT 0 CHECK(quantity_in_stock >= 0),
      total_units numeric(10,3) GENERATED ALWAYS AS (full_boxes * units_per_box + loose_units) STORED,
      reorder_level numeric(10,3) DEFAULT 0, warning_threshold numeric(10,3) DEFAULT 10 CHECK(warning_threshold >= 0),
      alert_threshold numeric(10,3) DEFAULT 5 CHECK(alert_threshold >= 0),
      category_id uuid REFERENCES categories(id), supplier_id uuid REFERENCES suppliers(id),
      is_active boolean NOT NULL DEFAULT true, updated_at timestamptz DEFAULT now()
    );
    CREATE TABLE inventory_movements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid REFERENCES products(id),
      movement_type text NOT NULL CHECK(movement_type IN ('received','consume','adjustment','return','transfer')),
      quantity_change numeric(10,3), previous_quantity numeric(10,3), new_quantity numeric(10,3),
      boxes_added numeric(10,3), units_added numeric(10,3), previous_boxes numeric(10,3), previous_loose_units numeric(10,3), new_boxes numeric(10,3), new_loose_units numeric(10,3),
      unit_cost numeric(10,2), total_cost numeric(10,2), reason text, reference text, notes text,
      created_by uuid REFERENCES profiles(id), movement_date timestamptz DEFAULT now(),
      CHECK(new_quantity >= 0),
      CHECK((movement_type = 'received' AND boxes_added >= 0 AND units_added >= 0) OR (movement_type = 'consume' AND boxes_added <= 0 AND units_added <= 0) OR movement_type NOT IN ('received','consume'))
    );
    ALTER TABLE products ENABLE ROW LEVEL SECURITY;
    ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
    CREATE POLICY products_read ON products FOR SELECT USING (true);
    CREATE POLICY products_write ON products FOR ALL USING (EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND role_slug='admin'));
    CREATE POLICY movements_read ON inventory_movements FOR SELECT USING (true);
    CREATE POLICY movements_write ON inventory_movements FOR ALL USING (EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND role_slug='admin'));
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT SELECT ON profiles TO authenticated;
    GRANT SELECT, INSERT, UPDATE ON products, inventory_movements TO authenticated;
    INSERT INTO profiles VALUES ('00000000-0000-4000-8000-000000000001','admin@test','admin'),('00000000-0000-4000-8000-000000000002','staff@test','staff');
  `);
  // Include the production audit-quantity trigger as well as schema constraints.
  const original = await readFile(new URL('../supabase/migrations/20250119010000_enhanced_inventory_movements.sql', import.meta.url), 'utf8');
  await db.exec(original.slice(original.indexOf('create or replace function public.validate_movement_quantity()'), original.indexOf('-- Update existing stock_movements')));
  await db.exec(await readFile(new URL('../supabase/migrations/20261224120000_mobile_inventory_management.sql', import.meta.url), 'utf8'));
  await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001', false);`);
  const create = async input => (await db.query('SELECT to_jsonb(public.mobile_inventory_save_product($1::jsonb)) AS product', [JSON.stringify(input)])).rows[0].product;
  const base = { name: 'Potato cakes', sku: 'PC', unit_type: 'item', units_per_box: 50, purchase_price: 25, reorder_level: 50, warning_threshold: 50, alert_threshold: 10, is_active: true, initial_units: 162 };
  let product = await create(base);
  const action = async (mode, packs, loose, snapshot = product, reason = 'Test') => (await db.query('SELECT to_jsonb(public.mobile_inventory_stock_action($1,$2,$3,$4,$5,$6)) AS product', [snapshot.id, mode, packs, loose, snapshot.updated_at, reason])).rows[0].product;
  const stock = async () => (await db.query('SELECT * FROM products WHERE id=$1', [product.id])).rows[0];
  const movementCount = async () => Number((await db.query('SELECT count(*) FROM inventory_movements WHERE product_id=$1', [product.id])).rows[0].count);
  assert.equal(Number(product.total_units), 162);
  assert.equal(await movementCount(), 1, 'opening stock is audited');
  const old = product;
  product = await action('received', 2, 10);
  assert.equal(Number(product.total_units), 272);
  const received = (await db.query("SELECT * FROM inventory_movements WHERE product_id=$1 AND movement_type='received'", [product.id])).rows[0];
  assert.equal(Number(received.total_cost), 55);
  assert.equal(received.created_by, '00000000-0000-4000-8000-000000000001');
  await assert.rejects(action('received', 2, 10, old), /changed/);
  assert.equal(Number((await stock()).total_units), 272, 'replaying a completed write cannot duplicate stock');
  product = await action('consume', 1, 5);
  assert.equal(Number(product.total_units), 217);
  product = await action('stocktake', 3, 12);
  assert.equal(Number(product.total_units), 162);
  assert.equal(Number(product.quantity_in_stock), 162);
  assert.equal(await movementCount(), 4);
  await assert.rejects(action('consume', 4, 0), /more stock/);
  await assert.rejects(action('received', 0.5, 0), /valid pack/);
  await assert.rejects(action('stocktake', 0, 50), /Loose units/);
  await assert.rejects(action('stocktake', 0, 0.5), /whole numbers/);
  await assert.rejects(create({ ...base, sku: 'BAD', units_per_box: 0 }), /Check product/);
  await assert.rejects(create({ ...base, sku: 'BAD', alert_threshold: 100 }), /Check product/);
  await assert.rejects(create({ ...base, sku: 'BAD', unit_type: 'item', initial_units: 1.5 }), /Check product/);
  await assert.rejects(create(base), /unique constraint/);
  product = (await db.query('SELECT to_jsonb(public.mobile_inventory_save_product($1::jsonb,$2,$3)) AS product', [JSON.stringify({ ...base, units_per_box: 25, purchase_price: 12.5 }), product.id, product.updated_at])).rows[0].product;
  assert.equal(Number(product.total_units), 162, 'pack-size edit preserves individual stock');
  assert.equal(Number(product.full_boxes), 6);
  assert.equal(Number(product.loose_units), 12);
  await assert.rejects(db.query('SELECT public.mobile_inventory_save_product($1::jsonb,$2,$3)', [JSON.stringify({ ...base, unit_type: 'kg' }), product.id, product.updated_at]), /base unit/);
  // An audit failure must roll back the stock update in the same transaction.
  await db.exec(`RESET ROLE; CREATE FUNCTION reject_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reason = 'simulate failure' THEN RAISE EXCEPTION 'audit failed'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_test_audit BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION reject_test_audit(); SET ROLE authenticated;`);
  await assert.rejects(action('received', 1, 0, product, 'simulate failure'), /audit failed/);
  assert.equal(Number((await stock()).total_units), 162);
  assert.equal(await movementCount(), 4);
  product = await action('stocktake', 0, 0);
  assert.equal(Number(product.total_units), 0, 'zero-count stocktakes are supported');
  product = (await db.query('SELECT to_jsonb(public.mobile_inventory_save_product($1::jsonb,$2,$3)) AS product', [JSON.stringify({ ...base, is_active: false }), product.id, product.updated_at])).rows[0].product;
  await assert.rejects(action('received', 1, 0), /Restore/);
  const oil = await create({ ...base, sku: 'OIL', name: 'Oil', unit_type: 'litre', units_per_box: 2.5, initial_units: 6.125 });
  const oilReceived = await action('received', 1, 0.125, oil);
  assert.equal(Number(oilReceived.total_units), 8.75, 'decimal liquid quantities are preserved');
  await db.exec(`SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002', false);`);
  await assert.rejects(create({ ...base, sku: 'STAFF' }), /only available to admins/);
  await assert.rejects(action('stocktake', 0, 0), /only available to admins/);
  await db.exec('RESET ROLE; SET ROLE anon;');
  await assert.rejects(create({ ...base, sku: 'ANON' }), /permission denied/);
  console.log('PASS: product setup, bag/loose conversions, decimal quantities, receiving, use, zero stocktake, audit rollback, stale-write protection, pack-size edits and database admin permissions.');
} finally { await db.close(); }
