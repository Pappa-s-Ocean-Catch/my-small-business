# Mobile inventory management

## Using the app

Admins open More → Inventory (also in the drawer and the COGS setup panel).
Staff cannot open the workspace or its forms. Access defaults to denied during
role lookup and the whole workspace unmounts on account change or loss of admin
permission. Each read and write independently checks the authenticated admin.

The stock screen includes a search by name/SKU, category filters, active,
low-stock and archived filters, and summaries of active products, stock alerts
and estimated stock value. Values use current purchase prices divided by pack
size; stock with unset prices is flagged as missing cost data.

Products can be created, edited, archived and restored. Set a unique SKU, base
unit (items/pieces/kg/litres), units per bag/box, purchase price per complete
bag/box, opening stock, reorder/warning/critical levels, and an existing category
and supplier. Category and supplier creation remain in the web portal. A zero
price means unknown for COGS. Base unit changes require a new product; pack size
changes preserve the existing quantity of base units.

For potato cakes, choose Items, 50 per pack and a $25 purchase price per pack.
The matching menu ingredient quantity is 1 unit. Three unopened bags and 12
loose cakes are 162 items. Stock thresholds are also expressed in items, not
bags. Use the link to Menu catalogue to connect the inventory product to menu
Ingredients. Inventory choices refresh when returning to Menu catalogue.

Receive adds packs and loose units; Use / waste subtracts them; Stocktake sets
the physically counted stock and records the difference. Full packs are whole
numbers, loose units are below pack size, and fractional kg/litres support up to
three decimal places. Zero stocktakes are valid. The screen previews the new
quantity before saving and requires a reason. Optional notes and an invoice or
reference are stored with the movement.

Global and per-product movement histories show newest records first, acting
admin, timestamp in Melbourne time, before/after quantities, reason, reference,
notes and estimated movement cost. Older records are loaded in pages of 50.
Sales/COGS reports do not automatically deduct inventory; stock movement and
physical counting are explicit operations.

## Database deployment

Apply `supabase/migrations/20261224120000_mobile_inventory_management.sql` before
using saves in the updated app. It adds two SECURITY INVOKER RPCs:

- `mobile_inventory_save_product`: admin-checked product setup, preserving base
  quantity on pack-size edits and recording opening stock in the same transaction.
- `mobile_inventory_stock_action`: admin-checked receive/use/stocktake; locks the
  product, checks the exact `updated_at` supplied by the form, prevents negative
  stock, synchronizes `quantity_in_stock`, `full_boxes`, and `loose_units`, and
  inserts the audit record atomically. The acting admin is always `auth.uid()`.

An account losing permission cannot submit changes through these RPCs. Anonymous
execution is revoked; authenticated users still require an admin profile and
existing row-level write policies. These functions do not change existing read
policies on inventory tables, which remain broader than the app's admin screen.

Concurrent/stale saves are rejected with a refresh instruction; the app does not
automatically retry mutations. This also prevents duplicate stock from retrying
an old form after a lost response. A missing RPC produces an explicit migration
message; duplicate SKUs produce a field-specific error. No production migration,
app release, or real stock change is performed by this implementation work.

## Validation

Unit tests cover bag conversion, zero counts, fractional weight/liquid units,
invalid numbers, product setup, stock alerts, admin access, auth changes, RPC
payloads, stale-write behavior, missing migration and duplicate-SKU errors. COGS
and sales-report regression tests also pass (52 focused tests in total).

An isolated PostgreSQL-compatible PGlite run applies the actual migration against
a representative schema with the production quantity-validation trigger and
row-level policies. It verifies product creation and audit, receiving, use,
stocktake, zero stock, decimal quantities, pack-size edits without quantity
changes, stale/replayed writes, audit rollback, actor identity, inactive products,
SKU uniqueness and server-side staff/anonymous denial.

To rerun with an existing temporary PGlite installation:

```sh
node scripts/test-mobile-inventory-db.mjs /path/to/@electric-sql/pglite/dist/index.js
```

The full unit suite passed 609/610 tests; the existing cash-drawer test still
fails because the test build omits `cash-drawer-dispatch`. App-wide type checking
reports the existing receipt QR and caller-ID errors, with none in the inventory
or changed report files. Native device interaction has not been tested.
