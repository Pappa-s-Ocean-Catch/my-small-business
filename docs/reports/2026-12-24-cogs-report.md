# COGS and product quantity report

## Access and layout

Admins can open Reports → COGS & quantities. Staff see the sales report only. The existing daily, Monday–Sunday weekly,
monthly, and rolling date controls apply to both report views, using Melbourne
trading dates. The existing sales report and receipt printing remain available
under Sales.

The COGS view has four summary cards: quantities as ordered, individual items
after pack expansion, estimated COGS (or known cost subtotal when incomplete),
and sold products needing cost setup. Multi-day periods include daily quantities
and costs, including dates without sales.

Expanded items is the default table: product, individual quantity, quantity in
packs, total quantity, estimated cost. Products sold shows the original order
quantities, with each pack's entire estimated cost. Both tables support search
and an incomplete-cost filter. These are two views of the same cost; their totals
must not be added together.

## Data and setup

No migration is required. The report reads existing orders and order items,
sale_products, sale_product_includes, sale_product_ingredients, and products.
Every catalogue source is paginated, including inactive products for past sales.

In Menu catalogue, configure each pack's Bundle contents and each individual
product's Ingredients. Inventory purchase_price and units_per_box supply the cost
per inventory base unit. A recipe quantity multiplies that unit cost. Grams to kg
and millilitres to litres are supported; unknown conversions remain uncosted.
The recipe editor's generic `units` means inventory base units.

A pack recursively expands its configured contents. Two Pack for 1 sales each
containing one flake, one dim sim, and one potato cake, together with three flake
sales, produce five flakes, two dim sims and two potato cakes. The original
sales view shows two packs and three flakes. Pack parents do not duplicate the
cost of the expanded contents. A pack's own ingredient recipe is treated as
additional preparation cost (for example packaging) and has a separate row.
Do not repeat the pack contents in its ingredient recipe.

## Accuracy boundaries

Only paid, non-cancelled, non-refunded orders contribute. Recipe ingredients
marked removable are omitted when their inventory name matches the order's
recorded removal. Optional ingredient selection is not recorded and is flagged
as incomplete. Pack expansion detects cycles and flags invalid quantities.

Prices and recipes are current, not historical snapshots. This is estimated
COGS; editing recipes, bundle contents or inventory prices changes past reports.
No accounting journal, inventory movement or stock balance is changed.

Missing recipes, missing inventory, unset/default-zero prices, invalid pack
sizes, unsupported measurement conversions, and invalid quantities produce
explicit setup issues. Known costs remain visible as a subtotal plus unknown;
they are never presented as a complete total. Unlinked historical order items
retain their recorded names and quantities. Paid orders without item detail
are counted as incomplete, not inferred from their sales value. Add-ons have
no inventory mapping in the current schema; their selections are counted and
reported as uncosted. Waste, labour and overheads are outside this estimate.

## Verification

The report domain tests cover direct plus pack sales, nested packs, fractional
recipe quantities, pack preparation costs, refunds/cancellations/payment state,
missing recipes and prices, cycles, unlinked items, itemless orders, add-ons,
removals, optional ingredients, measurement conversion, and invalid quantities.
Existing report tests cover Melbourne period boundaries, daily aggregation,
pagination, chart rendering, and sales receipt snapshots.

Validation result: all 27 focused COGS and existing report tests passed, including
component rendering of incomplete costs and data-loading failures. The broader
suite passed 582/583 tests before the two render tests were added; its unrelated
cash-drawer failure cannot find the compiled `cash-drawer-dispatch` module.
App-wide type checking is blocked by pre-existing minimatch implicit types and,
when explicit node/react types are supplied, receipt QR and caller-ID errors.
No errors were reported in the changed report files. Native device interaction
and production data have not been exercised in this change.

## COGS access control

The COGS tab and report component are gated by a verified admin role. Access is
false while the role is unresolved, on lookup failure, or on account change.
Losing access immediately renders Sales and unmounts the cost report. The
catalogue loader independently validates the authenticated admin before any
catalogue query and again before returning results, rejecting results if the
account or permissions changed while loading. Nothing is persisted to a cost
cache.

This is an app-level restriction for the COGS feature. Existing database read
policies for inventory and other inventory features are unchanged; they are not
an admin-only boundary for the underlying purchase prices. Restricting all cost
sources would require a separate inventory permissions change with corresponding
POS/menu compatibility work.

Access-control tests cover initial denial, staff, signed-out users, lookup
failure, token refresh, account switching, and permission changes during loading.
