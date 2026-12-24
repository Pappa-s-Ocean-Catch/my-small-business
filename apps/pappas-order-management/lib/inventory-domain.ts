export type InventoryUnit = 'item' | 'piece' | 'kg' | 'litre';
export type InventoryProduct = {
  id: string; name: string; sku: string; unit_type: InventoryUnit;
  purchase_price: number; units_per_box: number; full_boxes: number; loose_units: number;
  total_units: number; reorder_level: number; warning_threshold: number; alert_threshold: number;
  category_id: string | null; supplier_id: string | null; is_active: boolean; updated_at: string;
};
export type InventoryOption = { id: string; name: string };
export type InventoryCatalog = { products: InventoryProduct[]; categories: InventoryOption[]; suppliers: InventoryOption[] };
export type InventoryAction = 'received' | 'consume' | 'stocktake';
export type InventoryMovement = {
  id: string; product_id: string; movement_type: string; quantity_change: number;
  previous_quantity: number; new_quantity: number; total_cost: number | null;
  reason: string | null; reference: string | null; notes: string | null; movement_date: string;
  product: { name: string; sku: string } | null; actor: { email: string } | null;
};
export type InventoryProductForm = {
  name: string; sku: string; unit_type: InventoryUnit; units_per_box: string; purchase_price: string;
  reorder_level: string; warning_threshold: string; alert_threshold: string;
  category_id: string; supplier_id: string; is_active: boolean; initial_units: string;
};
export const inventoryCount = (value: number) => value.toLocaleString('en-AU', { maximumFractionDigits: 3 });
export const inventoryMoney = (value: number) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
export const inventoryUnitLabel = (unit: InventoryUnit) => unit === 'kg' ? 'kg' : unit === 'litre' ? 'L' : 'items';
export function inventoryNumber(value: string, label: string, decimals = 3): number {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed) || (trimmed.split('.')[1]?.length || 0) > decimals) throw new Error(`${label}: enter a non-negative number with up to ${decimals} decimal places.`);
  const result = Number(trimmed);
  if (!Number.isFinite(result) || result >= 10_000_000) throw new Error(`${label}: value is too large.`);
  return result;
}
export function inventoryForm(product?: InventoryProduct): InventoryProductForm {
  return {
    name: product?.name || '', sku: product?.sku || '', unit_type: product?.unit_type || 'item',
    units_per_box: String(product?.units_per_box ?? 1), purchase_price: String(product?.purchase_price ?? 0),
    reorder_level: String(product?.reorder_level ?? 0), warning_threshold: String(product?.warning_threshold ?? 10),
    alert_threshold: String(product?.alert_threshold ?? 5), category_id: product?.category_id || '',
    supplier_id: product?.supplier_id || '', is_active: product?.is_active ?? true, initial_units: '0',
  };
}
export function validateInventoryProduct(form: InventoryProductForm) {
  if (!form.name.trim() || !form.sku.trim()) throw new Error('Product name and SKU are required.');
  if (!['item', 'piece', 'kg', 'litre'].includes(form.unit_type)) throw new Error('Choose a valid base unit.');
  const units_per_box = inventoryNumber(form.units_per_box, 'Units per pack');
  const purchase_price = inventoryNumber(form.purchase_price, 'Purchase price per pack', 2);
  const reorder_level = inventoryNumber(form.reorder_level, 'Reorder level');
  const warning_threshold = inventoryNumber(form.warning_threshold, 'Low-stock warning');
  const alert_threshold = inventoryNumber(form.alert_threshold, 'Critical-stock alert');
  const initial_units = inventoryNumber(form.initial_units, 'Opening stock');
  if (units_per_box <= 0) throw new Error('Units per pack must be greater than zero.');
  if (alert_threshold > warning_threshold) throw new Error('Critical-stock alert must not exceed the low-stock warning.');
  if (['item', 'piece'].includes(form.unit_type) && (!Number.isInteger(units_per_box) || !Number.isInteger(initial_units))) throw new Error('Item pack sizes and item stock counts must be whole numbers.');
  return { ...form, name: form.name.trim(), sku: form.sku.trim(), units_per_box, purchase_price, reorder_level, warning_threshold, alert_threshold, initial_units };
}
export function inventoryStockInput(product: InventoryProduct, action: InventoryAction, boxes: string, loose: string) {
  const packs = inventoryNumber(boxes, 'Full packs', 0);
  const units = inventoryNumber(loose, 'Loose units');
  if (units >= product.units_per_box) throw new Error('Loose units must be less than one full pack.');
  if (['item', 'piece'].includes(product.unit_type) && !Number.isInteger(units)) throw new Error('Item counts must be whole numbers.');
  const amount = Math.round((packs * product.units_per_box + units) * 1000) / 1000;
  if (!Number.isFinite(amount) || amount >= 10_000_000) throw new Error('Stock quantity is too large.');
  if (action !== 'stocktake' && amount <= 0) throw new Error('Enter at least one pack or loose unit.');
  const total = Math.round((action === 'stocktake' ? amount : product.total_units + (action === 'consume' ? -amount : amount)) * 1000) / 1000;
  if (total < 0) throw new Error('Cannot remove more stock than is available.');
  return { packs, units, amount, total, difference: Math.round((total - product.total_units) * 1000) / 1000 };
}
export function inventoryStatus(product: InventoryProduct): 'critical' | 'warning' | 'good' {
  if (product.total_units <= product.alert_threshold) return 'critical';
  if (product.total_units <= Math.max(product.warning_threshold, product.reorder_level)) return 'warning';
  return 'good';
}
export function inventoryStockLabel(product: InventoryProduct): string {
  const unit = inventoryUnitLabel(product.unit_type);
  if (product.units_per_box === 1 && ['item', 'piece'].includes(product.unit_type)) return `${inventoryCount(product.total_units)} ${unit}`;
  return `${inventoryCount(product.full_boxes)} packs + ${inventoryCount(product.loose_units)} ${unit}`;
}
