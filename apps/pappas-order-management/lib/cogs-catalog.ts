import { isAdminUser } from './auth';
import { supabase } from './supabase';
import { fetchAllPages } from './report-data';
import type { CogsCatalog } from './cogs-report';

async function rows<T>(table: string, select: string): Promise<T[]> {
  const result = await fetchAllPages<T>(async (from, to) => {
    const { data, error } = await supabase.from(table).select(select).order('id').range(from, to);
    return { data: data as T[] | null, error: error?.message || null };
  });
  if (result.error) throw new Error(result.error);
  return result.data || [];
}

async function requireCogsAdmin(): Promise<string> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user || !await isAdminUser(user.id)) {
    throw new Error('COGS reports are only available to admins.');
  }
  return user.id;
}

// Include inactive products too: past sales still need their recipes and names.
export async function loadCogsCatalog(): Promise<CogsCatalog> {
  const adminId = await requireCogsAdmin();
  const [products, includes, ingredients, inventory] = await Promise.all([
    rows<CogsCatalog['products'][number]>('sale_products', 'id, name'),
    rows<CogsCatalog['includes'][number]>('sale_product_includes', 'id, parent_sale_product_id, included_sale_product_id, quantity'),
    rows<CogsCatalog['ingredients'][number]>('sale_product_ingredients', 'id, sale_product_id, product_id, quantity_required, unit_of_measure, is_optional, customer_can_remove'),
    rows<CogsCatalog['inventory'][number]>('products', 'id, name, purchase_price, units_per_box, unit_type'),
  ]);
  // Do not return costs if this account lost access while the queries ran.
  if (await requireCogsAdmin() !== adminId) {
    throw new Error('The signed-in account changed. Reopen the COGS report.');
  }
  return { products, includes, ingredients, inventory };
}
