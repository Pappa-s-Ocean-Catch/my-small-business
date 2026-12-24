import { supabase } from './supabase';
import { isAdminUser } from './auth';
import { fetchAllPages } from './report-data';
import { inventoryStockInput, validateInventoryProduct, type InventoryAction, type InventoryCatalog, type InventoryMovement, type InventoryProduct, type InventoryProductForm } from './inventory-domain';

export async function requireInventoryAdmin(): Promise<string> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user || !await isAdminUser(user.id)) throw new Error('Inventory management is only available to admins.');
  return user.id;
}
async function rows<T>(table: string, select: string): Promise<T[]> {
  const result = await fetchAllPages<T>(async (from, to) => {
    const { data, error } = await supabase.from(table).select(select).order('id').range(from, to);
    return { data: data as T[] | null, error: error?.message || null };
  });
  if (result.error) throw new Error(result.error);
  return result.data || [];
}
function mutationError(error: { code?: string; message: string }): Error {
  if (error.code === 'PGRST202') return new Error('Inventory saving is not installed on the server yet. Apply the mobile inventory database migration.');
  if (error.code === '23505') return new Error('That SKU is already used. Choose a unique SKU.');
  return new Error(error.message);
}
export async function loadInventoryCatalog(): Promise<InventoryCatalog> {
  const user = await requireInventoryAdmin();
  const [products, categories, suppliers] = await Promise.all([
    rows<InventoryProduct>('products', 'id, name, sku, unit_type, purchase_price, units_per_box, full_boxes, loose_units, total_units, reorder_level, warning_threshold, alert_threshold, category_id, supplier_id, is_active, updated_at'),
    rows<InventoryCatalog['categories'][number]>('categories', 'id, name'),
    rows<InventoryCatalog['suppliers'][number]>('suppliers', 'id, name'),
  ]);
  if (await requireInventoryAdmin() !== user) throw new Error('The signed-in account changed. Reopen inventory.');
  return { products: products.map(product => ({ ...product,
    purchase_price: Number(product.purchase_price), units_per_box: Number(product.units_per_box),
    full_boxes: Number(product.full_boxes), loose_units: Number(product.loose_units), total_units: Number(product.total_units),
    reorder_level: Number(product.reorder_level ?? 0), warning_threshold: Number(product.warning_threshold ?? 0), alert_threshold: Number(product.alert_threshold ?? 0),
  })).sort((a, b) => a.name.localeCompare(b.name)), categories: categories.sort((a, b) => a.name.localeCompare(b.name)), suppliers: suppliers.sort((a, b) => a.name.localeCompare(b.name)) };
}
export async function loadInventoryMovements(offset = 0, productId?: string) {
  const user = await requireInventoryAdmin();
  let query = supabase.from('inventory_movements').select('id, product_id, movement_type, quantity_change, previous_quantity, new_quantity, total_cost, reason, reference, notes, movement_date, product:products(name, sku), actor:profiles!inventory_movements_created_by_fkey(email)');
  if (productId) query = query.eq('product_id', productId);
  const { data, error } = await query.order('movement_date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 50);
  if (error) throw new Error(error.message);
  if (await requireInventoryAdmin() !== user) throw new Error('The signed-in account changed. Reopen inventory.');
  const page = (data || []).slice(0, 50).map((row: any) => ({ ...row,
    quantity_change: Number(row.quantity_change), previous_quantity: Number(row.previous_quantity), new_quantity: Number(row.new_quantity), total_cost: row.total_cost == null ? null : Number(row.total_cost),
    product: Array.isArray(row.product) ? row.product[0] : row.product,
    actor: Array.isArray(row.actor) ? row.actor[0] : row.actor,
  })) as InventoryMovement[];
  return { rows: page, hasMore: (data || []).length > 50 };
}
export async function saveInventoryProduct(form: InventoryProductForm, product?: InventoryProduct) {
  const input = validateInventoryProduct(form);
  await requireInventoryAdmin();
  const { error } = await supabase.rpc('mobile_inventory_save_product', { p_input: input, p_product_id: product?.id || null, p_expected_updated_at: product?.updated_at || null });
  if (error) throw mutationError(error);
}
export async function recordInventoryStock(product: InventoryProduct, action: InventoryAction, boxes: string, loose: string, reason: string, reference: string, notes: string) {
  if (!['received', 'consume', 'stocktake'].includes(action)) throw new Error('Choose a valid stock action.');
  const input = inventoryStockInput(product, action, boxes, loose);
  if (!reason.trim()) throw new Error('Enter a reason for this stock movement.');
  await requireInventoryAdmin();
  const { error } = await supabase.rpc('mobile_inventory_stock_action', {
    p_product_id: product.id, p_action: action, p_boxes: input.packs, p_loose_units: input.units,
    p_expected_updated_at: product.updated_at, p_reason: reason.trim(), p_reference: reference.trim() || null, p_notes: notes.trim() || null,
  });
  if (error) throw mutationError(error);
}
