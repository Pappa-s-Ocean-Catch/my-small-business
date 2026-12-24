import type { Order } from '@my-small-business/types';
import { isMarketplaceSalesOrder } from './marketplace-pos-import';
import { formatDateInMelbourne } from './report-timezone';

export type CogsProduct = { id: string; name: string };
export type CogsInclude = { parent_sale_product_id: string; included_sale_product_id: string; quantity: number };
export type CogsIngredient = {
  sale_product_id: string; product_id: string; quantity_required: number;
  unit_of_measure: string | null; is_optional: boolean; customer_can_remove: boolean;
};
export type CogsInventory = {
  id: string; name: string; purchase_price: number | null;
  units_per_box: number | null; unit_type: string;
};
export type CogsCatalog = {
  products: CogsProduct[]; includes: CogsInclude[];
  ingredients: CogsIngredient[]; inventory: CogsInventory[];
};
export type CogsRow = {
  id: string; name: string; direct: number; inPacks: number; quantity: number;
  knownCost: number; incomplete: boolean; preparation: boolean;
};
export type CogsDay = { date: string; quantity: number; knownCost: number; incomplete: boolean };

// Convert recipe measurements to inventory base units. Unknown conversions must
// remain uncosted; e.g. a cup of flour cannot safely be converted to kg here.
export function recipeBaseQuantity(quantity: number, unit: string | null, base: string): number | null {
  const normalized = (unit || 'units').trim().toLowerCase();
  const count = ['units', 'unit', 'item', 'items', 'piece', 'pieces'];
  if (count.includes(normalized)) return quantity; // Inventory base quantity, as in the recipe editor.
  if (base === 'kg') {
    if (['kg', 'kilogram', 'kilograms'].includes(normalized)) return quantity;
    if (['g', 'gram', 'grams'].includes(normalized)) return quantity / 1000;
  }
  if (base === 'litre') {
    if (['l', 'litre', 'litres', 'liter', 'liters'].includes(normalized)) return quantity;
    if (['ml', 'millilitre', 'millilitres'].includes(normalized)) return quantity / 1000;
  }
  return null;
}

export function buildCogsReport(orders: Order[], catalog: CogsCatalog) {
  const products = new Map(catalog.products.map(p => [p.id, p]));
  const inventory = new Map(catalog.inventory.map(p => [p.id, p]));
  const includes = new Map<string, CogsInclude[]>();
  const ingredients = new Map<string, CogsIngredient[]>();
  for (const link of catalog.includes) includes.set(link.parent_sale_product_id, [...(includes.get(link.parent_sale_product_id) || []), link]);
  for (const recipe of catalog.ingredients) ingredients.set(recipe.sale_product_id, [...(ingredients.get(recipe.sale_product_id) || []), recipe]);
  const expanded = new Map<string, CogsRow>();
  const sold = new Map<string, CogsRow>();
  const days = new Map<string, CogsDay>();
  const issues = new Set<string>();
  let ordersWithoutItems = 0;
  let addonSelections = 0;
  let soldQuantity = 0;
  let expandedQuantity = 0;
  let knownCost = 0;
  let incomplete = false;
  const addRow = (target: Map<string, CogsRow>, id: string, name: string, quantity: number, inPack: boolean, cost: number, missing: boolean, preparation = false) => {
    const row = target.get(id) || { id, name, direct: 0, inPacks: 0, quantity: 0, knownCost: 0, incomplete: false, preparation };
    row.quantity += quantity;
    row[inPack ? 'inPacks' : 'direct'] += quantity;
    row.knownCost += cost;
    row.incomplete ||= missing;
    target.set(id, row);
  };
  const visit = (id: string, name: string, quantity: number, inPack: boolean, path: Set<string>, removed: string[]): { cost: number; missing: boolean; units: number } => {
    if (path.has(id)) {
      issues.add(`Pack composition contains a cycle at ${name}. Fix its Bundle setup.`);
      return { cost: 0, missing: true, units: 0 };
    }
    const nextPath = new Set(path).add(id);
    const children = includes.get(id) || [];
    const recipes = ingredients.get(id) || [];
    let cost = 0;
    let missing = false;
    if (!children.length && !recipes.length) {
      missing = true;
      issues.add(`${name}: add an ingredient recipe and inventory purchase price.`);
    }
    for (const recipe of recipes) {
      const stock = inventory.get(recipe.product_id);
      if (recipe.customer_can_remove && stock && removed.includes(stock.name)) continue;
      // Optional ingredients have no explicit selection snapshot. Do not assume
      // that they were used, or silently call the resulting estimate complete.
      if (recipe.is_optional) {
        missing = true;
        issues.add(`${name}: optional ingredient usage is not recorded.`);
        continue;
      }
      const baseQuantity = recipeBaseQuantity(Number(recipe.quantity_required), recipe.unit_of_measure, stock?.unit_type || '');
      // Inventory defaults prices to zero, so zero cannot prove cost was set.
      const price = stock?.purchase_price;
      const box = Number(stock?.units_per_box);
      if (!stock || price == null || !Number.isFinite(Number(price)) || Number(price) <= 0 || !Number.isFinite(box) || box <= 0 || baseQuantity == null || !Number.isFinite(baseQuantity) || baseQuantity <= 0) {
        missing = true;
        issues.add(`${name}: check ${stock?.name || 'ingredient'} purchase price, pack size, and measurement units.`);
        continue;
      }
      cost += quantity * baseQuantity * Number(price) / box;
    }
    // Packs have no extra preparation cost unless they have their own recipe.
    // Their contents are costed once, recursively, without costing the parent twice.
    if (!children.length || recipes.length) addRow(expanded, id, children.length ? `${name} (pack preparation)` : name, quantity, inPack, cost, missing, children.length > 0);
    let units = children.length ? 0 : quantity;
    for (const child of children) {
      const childQuantity = Number(child.quantity);
      if (!Number.isFinite(childQuantity) || childQuantity <= 0) {
        missing = true;
        issues.add(`${name}: invalid pack quantity.`);
        continue;
      }
      const result = visit(child.included_sale_product_id, products.get(child.included_sale_product_id)?.name || 'Unknown pack item', quantity * childQuantity, true, nextPath, []);
      cost += result.cost;
      missing ||= result.missing;
      units += result.units;
    }
    return { cost, missing, units };
  };
  for (const order of orders.filter(isMarketplaceSalesOrder)) {
    const date = formatDateInMelbourne(new Date(order.created_at));
    const day = days.get(date) || { date, quantity: 0, knownCost: 0, incomplete: false };
    if (!order.items?.length) {
      ordersWithoutItems++;
      incomplete = day.incomplete = true;
    }
    for (const item of order.items || []) {
      const quantity = Number(item.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        incomplete = day.incomplete = true;
        issues.add('Some order items have invalid quantities and could not be tallied.');
        continue;
      }
      const id = item.product_id || `unlinked:${item.product_name}`;
      const result = visit(id, products.get(id)?.name || item.product_name, quantity, false, new Set(), item.removed_ingredients || []);
      const addons = item.addons?.length || 0;
      addonSelections += addons * quantity;
      result.missing ||= addons > 0;
      addRow(sold, id, item.product_name, quantity, false, result.cost, result.missing);
      soldQuantity += quantity;
      expandedQuantity += result.units;
      knownCost += result.cost;
      incomplete ||= result.missing;
      day.quantity += result.units;
      day.knownCost += result.cost;
      day.incomplete ||= result.missing;
    }
    days.set(date, day);
  }
  if (ordersWithoutItems) issues.add(`${ordersWithoutItems} paid order(s) have no item detail; their quantities and costs are unavailable.`);
  if (addonSelections) issues.add(`${addonSelections} add-on selection(s) have no cost mapping and are excluded from estimated cost.`);
  const sort = (rows: Map<string, CogsRow>) => [...rows.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name));
  return { sold: sort(sold), expanded: sort(expanded), days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), soldQuantity, expandedQuantity, knownCost, incomplete, issues: [...issues], ordersWithoutItems, addonSelections };
}
