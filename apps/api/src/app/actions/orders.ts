'use server';

import { getPickupTimeForDelivery, validateDeliverySchedule } from '@my-small-business/shipday/scheduling';

import { createServiceRoleClient, createServerSupabaseClient } from '@my-small-business/supabase/server';
import { CartItemData } from './cart';
import { getPostHogClient } from '@/lib/posthog-server';
import { groupOrderItemsByOrderId } from '@/lib/order-items';
import { buildDefaultStoreHours, isDeliveryTimeWithinHours, isPickupTimeWithinHours, isStoreOpenNow } from '@/lib/store-hours';
import type {
  Order,
  OrderEvent,
  OrderItem,
  OrderItemAddon,
  OrderChannel,
  DeliveryAddressInput,
  OrderStatus,
  PaymentStatus,
  StoreHours,
} from '@my-small-business/types';

type CreateOrderCartItem = CartItemData & {
  section?: string | null;
};

type CreateOrderCartAddon = CartItemData['addons'][number] & {
  section?: string | null;
};

const DEFAULT_KITCHEN_SECTION = 'Fried';

function normalizeKitchenSection(value?: string | null): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function parseKitchenSections(value?: string | null): string[] {
  const normalized = normalizeKitchenSection(value);
  if (!normalized) return [];

  return Array.from(
    new Set(
      normalized
        .split(',')
        .map((section) => section.trim())
        .filter(Boolean)
    )
  );
}

function isCombineProduct(
  productName?: string | null,
  categoryName?: string | null,
  ingredientProducts?: Array<unknown> | number | boolean | null
): boolean {
  if (typeof ingredientProducts === 'boolean') {
    if (ingredientProducts) return true;
  } else if (typeof ingredientProducts === 'number') {
    if (ingredientProducts > 0) return true;
  } else if (Array.isArray(ingredientProducts) && ingredientProducts.length > 0) {
    return true;
  }

  if (categoryName && /pack|combo/i.test(categoryName)) return true;
  if (!productName) return false;
  return /\b(pack|combo|box|meal for)\b/i.test(productName);
}

function resolveKitchenSections(
  baseSection?: string | null,
  addons?: Array<{ section?: string | null }>,
  fallbackSection?: string | null,
  combineSections?: Array<string | null | undefined> | string | null,
  options?: {
    productName?: string | null;
    categoryName?: string | null;
    hasIngredients?: boolean | null;
    ingredients?: Array<unknown> | number | null;
    hasIncludes?: boolean | null;
    includes?: Array<unknown> | number | null;
  }
): string[] {
  const addonSections = Array.from(
    new Set(
      (addons || []).flatMap((addon) => parseKitchenSections(addon.section))
    )
  );

  let parsedCombineSections = Array.from(
    new Set(
      (Array.isArray(combineSections) ? combineSections : [combineSections])
        .filter(Boolean)
        .flatMap((section) => parseKitchenSections(section))
    )
  );

  const componentList = Array.isArray(options?.includes)
    ? options.includes
    : Array.isArray(options?.ingredients)
      ? options.ingredients
      : null;

  if (parsedCombineSections.length === 0 && componentList && componentList.length > 0) {
    const extracted = new Set<string>();
    for (const comp of componentList) {
      if (comp && typeof comp === 'object' && 'section' in comp) {
        const s = (comp as { section?: string | null }).section;
        if (s) {
          parseKitchenSections(s).forEach((sec) => extracted.add(sec));
        }
      }
    }
    if (extracted.size > 0) {
      parsedCombineSections = Array.from(extracted);
    }
  }

  const hasIngredientProducts = Boolean(
    options?.hasIncludes
    || options?.hasIngredients
    || (Array.isArray(options?.includes) && options.includes.length > 0)
    || (Array.isArray(options?.ingredients) && options.ingredients.length > 0)
    || (typeof options?.includes === 'number' && options.includes > 0)
    || (typeof options?.ingredients === 'number' && options.ingredients > 0)
  );

  if (
    parsedCombineSections.length === 0
    && (hasIngredientProducts || (options?.productName && isCombineProduct(options.productName, options.categoryName, hasIngredientProducts)))
  ) {
    parsedCombineSections = [DEFAULT_KITCHEN_SECTION];
  }

  const baseSections = parseKitchenSections(baseSection);

  if (addonSections.length > 0) {
    if (parsedCombineSections.length > 0) {
      const merged = new Set<string>();
      for (const section of addonSections) merged.add(section);
      for (const section of parsedCombineSections) merged.add(section);
      return Array.from(merged);
    }
    return addonSections;
  }

  if (baseSections.length > 1) {
    return baseSections;
  }

  if (parsedCombineSections.length > 0) {
    const merged = new Set<string>();
    for (const section of baseSections) merged.add(section);
    for (const section of parsedCombineSections) merged.add(section);
    return Array.from(merged);
  }

  if (baseSections.length > 0) return baseSections;

  const fallbackSections = parseKitchenSections(fallbackSection);
  return fallbackSections.length > 0 ? fallbackSections : [DEFAULT_KITCHEN_SECTION];
}

function formatKitchenSectionValue(
  baseSection?: string | null,
  addons?: Array<{ section?: string | null }>,
  fallbackSection?: string | null,
  combineSections?: Array<string | null | undefined> | string | null,
  options?: {
    productName?: string | null;
    categoryName?: string | null;
    hasIngredients?: boolean | null;
    ingredients?: Array<unknown> | number | null;
    hasIncludes?: boolean | null;
    includes?: Array<unknown> | number | null;
  }
): string {
  return resolveKitchenSections(baseSection, addons, fallbackSection, combineSections, options).join(', ');
}

async function enrichOrderItemsWithKitchenSections(
  supabase: Awaited<ReturnType<typeof createServiceRoleClient>>,
  items: CreateOrderCartItem[]
): Promise<Array<CreateOrderCartItem & { section: string; addons: CreateOrderCartAddon[] }>> {
  const productIds = Array.from(new Set(items.map((item) => item.product_id).filter(Boolean)));
  const addonItemIds = Array.from(
    new Set(
      items.flatMap((item) => (item.addons || []).map((addon) => addon.addon_item_id).filter(Boolean))
    )
  );

  const { data: productRows, error: productError } = await supabase
    .from('sale_products')
    .select('id, name, section, sale_category_id, sub_category_id')
    .in('id', productIds);

  if (productError) {
    throw new Error(`Failed to load product kitchen sections: ${productError.message}`);
  }

  const categoryIds = Array.from(
    new Set(
      (productRows || []).flatMap((product) => [product.sale_category_id, product.sub_category_id].filter(Boolean))
    )
  );

  const [{ data: categoryRows, error: categoryError }, { data: addonRows, error: addonError }, { data: includeRows }] = await Promise.all([
    categoryIds.length > 0
      ? supabase.from('sale_categories').select('id, name, section').in('id', categoryIds)
      : Promise.resolve({ data: [], error: null }),
    addonItemIds.length > 0
      ? supabase.from('addon_items').select('id, section').in('id', addonItemIds)
      : Promise.resolve({ data: [], error: null }),
    productIds.length > 0
      ? supabase.from('sale_product_includes').select('parent_sale_product_id, included_sale_product_id').in('parent_sale_product_id', productIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (categoryError) {
    throw new Error(`Failed to load category kitchen sections: ${categoryError.message}`);
  }

  if (addonError) {
    throw new Error(`Failed to load add-on kitchen sections: ${addonError.message}`);
  }

  const productsById = new Map(
    (productRows || []).map((product) => [product.id, product])
  );
  const categoriesById = new Map(
    (categoryRows || []).map((category) => [category.id, category])
  );
  const addonSectionsById = new Map(
    (addonRows || []).map((addon) => [addon.id, addon.section ?? null])
  );
  const includesByParentId = new Map<string, string[]>();
  for (const row of includeRows || []) {
    const list = includesByParentId.get(row.parent_sale_product_id) || [];
    list.push(row.included_sale_product_id);
    includesByParentId.set(row.parent_sale_product_id, list);
  }

  return items.map((item) => {
    const product = productsById.get(item.product_id);
    const subCat = product?.sub_category_id ? categoriesById.get(product.sub_category_id) : null;
    const saleCat = product?.sale_category_id ? categoriesById.get(product.sale_category_id) : null;
    const categoryName = subCat?.name || saleCat?.name || null;
    const fallbackSection = subCat?.section ?? saleCat?.section ?? null;

    const addons = (item.addons || []).map((addon) => ({
      ...addon,
      section: addonSectionsById.get(addon.addon_item_id) ?? addon.section ?? null,
    }));

    const includes = includesByParentId.get(product?.id || '') || [];
    const hasIngredients = includes.length > 0;
    const isCombine = isCombineProduct(product?.name, categoryName, includes);
    const combineSections = hasIngredients || isCombine ? [DEFAULT_KITCHEN_SECTION] : null;

    return {
      ...item,
      addons,
      section: formatKitchenSectionValue(
        product?.section ?? item.section ?? null,
        addons,
        fallbackSection,
        combineSections,
        {
          productName: product?.name,
          categoryName,
          hasIngredients,
          ingredients: includes,
        }
      ),
    };
  });
}

// Extend OrderInput to include CartItemData for web app
export interface OrderInput {
  customer_email: string;
  customer_phone: string;
  customer_name?: string;
  payment_method: 'online' | 'store';
  order_channel?: OrderChannel;
  order_type: 'pickup' | 'delivery';
  user_id?: string;
  order_options?: string | null;
  special_instructions?: string;
  items: CartItemData[];
  subtotal: number;
  tax?: number;
  delivery_fee?: number;
  service_fee?: number;
  total: number;
  delivery_address_id?: string;
  delivery_address?: DeliveryAddressInput;
  delivery_quote_id?: string;
  delivery_quote_amount?: number;
  delivery_quote_currency?: string;
  delivery_partner_name?: string | null;
  delivery_quote_expires_at?: string | null;
  delivery_eta_minutes?: number | null;
  reward_points_used?: number;
  reward_points_value?: number;
  delivery_instructions?: string;

  // Promotions & Coupons
  promotion_discount?: number;
  promotions_applied?: any[];
  coupon_code?: string;
  coupon_discount?: number;

  /** Customer pickup or restaurant pickup/food-ready time. Required when the store is closed. */
  scheduled_pickup_at?: string | null;
  scheduled_delivery_at?: string | null;
}

// Note: Types are no longer re-exported here
// Import types directly from @my-small-business/types instead
// This prevents runtime evaluation issues with type-only exports

const TRUNK_ZERO_COUNTRY_CODES = [
  '353', '351',
  '61', '64', '44', '84', '60', '62', '63', '65', '66',
  '81', '82', '86', '91', '92', '94', '27', '33', '49',
  '31', '32', '41', '43', '45', '46', '47', '48', '34', '30',
  '1',
];

function normalizeOrderPhone(phone: string): string {
  if (!phone) return '';
  const trimmed = phone.trim();
  if (!trimmed) return '';

  const withoutParenZero = trimmed.replace(/\(\s*0\s*\)/g, '');
  const digits = withoutParenZero.replace(/\D/g, '');
  if (!digits) return trimmed;

  if (digits.startsWith('0061')) {
    const subscriber = digits.slice(4).replace(/^0+/, '');
    if (subscriber) return `+61${subscriber}`;
  }

  if (withoutParenZero.startsWith('+')) {
    for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
      if (digits.startsWith(cc) && digits.length > cc.length) {
        const subscriber = digits.slice(cc.length).replace(/^0+/, '');
        if (subscriber) return `+${cc}${subscriber}`;
      }
    }
    return `+${digits}`;
  }

  if (/^610+[23478]\d{8}$/.test(digits)) {
    return `+61${digits.slice(2).replace(/^0+/, '')}`;
  }
  if (/^61[23478]\d{8}$/.test(digits)) {
    return `+${digits}`;
  }
  if (/^0[23478]\d{8}$/.test(digits)) {
    return `+61${digits.slice(1)}`;
  }
  if (/^4\d{8}$/.test(digits)) {
    return `+61${digits}`;
  }

  return trimmed;
}

// Create a new order from cart
export async function createOrder(input: OrderInput): Promise<{ data: Order | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();
    const inputItems = input.items as CreateOrderCartItem[];

    // Validate input
    if (!input.customer_email || !input.customer_phone) {
      return {
        data: null,
        error: 'Please enter your email and phone number so we can contact you about your order.',
      };
    }

    if (!inputItems || inputItems.length === 0) {
      return { data: null, error: 'Order must contain at least one item' };
    }

    // Enforce online payment for delivery orders
    if (input.order_type === 'delivery' && input.payment_method !== 'online') {
      return { data: null, error: 'Delivery orders require online payment' };
    }

    const scheduledPickupAt = input.order_type === 'delivery' && input.scheduled_delivery_at
      ? getPickupTimeForDelivery(input.scheduled_delivery_at)
      : input.scheduled_pickup_at ?? null;

    // Pickup-time rules:
    // - If store is closed now: customer must pre-order and choose scheduled_pickup_at
    // - If scheduled_pickup_at is provided: it must fall within store opening hours
    if (input.order_type === 'pickup' || input.order_type === 'delivery') {
      const [storeHoursRes, defaultsRes] = await Promise.all([
        supabase.from('settings').select('value').eq('key', 'store_hours').maybeSingle(),
        supabase.from('settings').select('value').eq('key', 'defaults').maybeSingle(),
      ]);

      if (storeHoursRes.error) {
        console.error('[createOrder] Failed to load store_hours:', storeHoursRes.error);
        return {
          data: null,
          error: 'Failed to load store hours. Please try again. If the problem persists, ask staff to check Settings → Store opening hours.',
        };
      }

      if (defaultsRes.error) {
        console.error('[createOrder] Failed to load defaults settings:', defaultsRes.error);
        return {
          data: null,
          error: 'Failed to load store settings. Please try again. If the problem persists, ask staff to check Settings.',
        };
      }

      const storeHoursValue = storeHoursRes.data?.value as StoreHours | undefined;
      const defaultsValue = defaultsRes.data?.value as { store_open_time?: string; store_close_time?: string } | undefined;

      const storeHours: StoreHours =
        storeHoursValue && typeof storeHoursValue === 'object'
          ? storeHoursValue
          : buildDefaultStoreHours(defaultsValue?.store_open_time ?? '10:00', defaultsValue?.store_close_time ?? '21:00');

      const isOpenNow = isStoreOpenNow(storeHours);

      if (input.order_type === 'delivery') {
        const error = validateDeliverySchedule(isOpenNow, scheduledPickupAt, input.scheduled_delivery_at);
        if (error) return { data: null, error };
        if (input.scheduled_delivery_at && !isDeliveryTimeWithinHours(storeHours, input.scheduled_delivery_at)) {
          return { data: null, error: 'Delivery time must be at least 15 minutes after opening and before closing.' };
        }
      }

      if (!isOpenNow && !scheduledPickupAt) {
        return { data: null, error: 'Store is currently closed. Please choose a pickup time to pre-order.' };
      }

      if (scheduledPickupAt && !isPickupTimeWithinHours(storeHours, scheduledPickupAt)) {
        return { data: null, error: 'Selected pickup time must be within store opening hours.' };
      }

      // Allow pre-order pickup for any of the next 7 days (including today if open)
      if (scheduledPickupAt) {
        const melbourneFormatter = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Australia/Melbourne',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        });

        const now = new Date();
        const scheduled = new Date(scheduledPickupAt);
        if (!Number.isFinite(scheduled.getTime()) || scheduled.getTime() <= now.getTime()) {
          return { data: null, error: 'Pickup time must be in the future.' };
        }

        const todayParts = melbourneFormatter.formatToParts(now);
        const schedParts = melbourneFormatter.formatToParts(scheduled);

        const getYMD = (parts: Intl.DateTimeFormatPart[]) => {
          const y = Number(parts.find((p) => p.type === 'year')?.value ?? '0');
          const m = Number(parts.find((p) => p.type === 'month')?.value ?? '1');
          const d = Number(parts.find((p) => p.type === 'day')?.value ?? '1');
          return { y, m, d };
        };

        const t = getYMD(todayParts);
        const s = getYMD(schedParts);

        const todayUtc = Date.UTC(t.y, t.m - 1, t.d);
        const schedUtc = Date.UTC(s.y, s.m - 1, s.d);
        const diffDays = Math.round((schedUtc - todayUtc) / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
          return { data: null, error: 'Pickup time must be in the future.' };
        }

        if (diffDays > 6) {
          return {
            data: null,
            error: 'Pre-order is only supported for up to 7 days in advance. Please choose a date within the next 7 days.',
          };
        }
      }
    }

    // Create order
    const normalizedCustomerPhone = normalizeOrderPhone(input.customer_phone);
    const orderData: any = {
      user_id: input.user_id || null,
      customer_email: input.customer_email,
      customer_phone: normalizedCustomerPhone,
      customer_name: input.customer_name || null,
      payment_method: input.payment_method,
      order_channel: input.order_channel ?? 'online',
      order_type: input.order_type,
      payment_status: input.payment_method === 'online' ? 'pending' : 'pending', // Will be updated when payment is processed
      order_status: input.payment_method === 'online' ? 'pending_online_payment' : 'pending',
      subtotal: input.subtotal,
      tax: input.tax || 0,
      delivery_fee: input.delivery_fee || 0,
      service_fee: input.service_fee || 0,
      promotion_discount: input.promotion_discount || 0,
      promotions_applied: input.promotions_applied || [],
      coupon_code: input.coupon_code || null,
      coupon_discount: input.coupon_discount || 0,
      total: input.total,
      reward_points_used: input.reward_points_used ?? null,
      reward_points_value: input.reward_points_value ?? null,
      order_options: input.order_options ?? null,
      special_instructions: input.special_instructions || null,
      delivery_instructions: input.delivery_instructions || null,
      scheduled_pickup_at: scheduledPickupAt,
      scheduled_delivery_at: input.scheduled_delivery_at ?? null,
    };

    // Add delivery fields if order type is delivery
    if (input.order_type === 'delivery') {
      if (input.delivery_address_id) {
        orderData.delivery_address_id = input.delivery_address_id;
      }

      if (input.delivery_address) {
        orderData.delivery_address_line1 = input.delivery_address.address_line1;
        orderData.delivery_address_line2 = input.delivery_address.address_line2 || null;
        orderData.delivery_city = input.delivery_address.city;
        orderData.delivery_state = input.delivery_address.state;
        orderData.delivery_postcode = input.delivery_address.postcode;
        orderData.delivery_country = input.delivery_address.country || 'AU';
        orderData.delivery_latitude = input.delivery_address.latitude || null;
        orderData.delivery_longitude = input.delivery_address.longitude || null;
      }

      if (input.delivery_quote_id) {
        orderData.delivery_quote_id = input.delivery_quote_id;
        orderData.delivery_quote_amount = input.delivery_quote_amount || null;
        orderData.delivery_quote_currency = input.delivery_quote_currency || 'AUD';
        orderData.delivery_partner_name = input.delivery_partner_name || null;
        orderData.delivery_quote_expires_at = input.delivery_quote_expires_at || null;
        orderData.delivery_eta_minutes = input.delivery_eta_minutes || null;
      }

      // Set initial delivery status
      orderData.delivery_status = 'pending';
    }

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert(orderData)
      .select()
      .single();

    if (orderError) {
      console.error('Error creating order:', orderError);
      return { data: null, error: orderError.message };
    }

    if (!order) {
      return { data: null, error: 'Failed to create order' };
    }

    // Create order items
    const itemsWithResolvedSections = await enrichOrderItemsWithKitchenSections(supabase, inputItems);

    const orderItemsToInsert = itemsWithResolvedSections.map(item => ({
      order_id: order.id,
      product_id: item.product_id,
      product_name: item.product_name,
      product_description: item.product_description || null,
      product_image_url: item.product_image_url || null,
      base_price: item.base_price,
      override_price: item.override_price ?? null,
      quantity: item.quantity,
      subtotal: item.subtotal,
      section: item.section ?? null,
      removed_ingredients: item.removed_ingredients || [],
      comment: item.comment || null
    }));

    const { data: orderItems, error: itemsError } = await supabase
      .from('order_items')
      .insert(orderItemsToInsert)
      .select();

    if (itemsError) {
      console.error('Error creating order items:', itemsError);
      // Try to delete the order if items failed
      await supabase.from('orders').delete().eq('id', order.id);
      return { data: null, error: itemsError.message };
    }

    // Create order item addons
    if (orderItems && orderItems.length > 0) {
      const addonsToInsert: Array<{
        order_item_id: string;
        addon_group_id: string;
        addon_group_name: string;
        addon_item_id: string;
        addon_item_name: string;
        addon_item_price: number;
        section?: string | null;
      }> = [];

      itemsWithResolvedSections.forEach((item, index) => {
        const orderItemId = orderItems[index]?.id;
        if (orderItemId && item.addons) {
          item.addons.forEach(addon => {
            addonsToInsert.push({
              order_item_id: orderItemId,
              addon_group_id: addon.addon_group_id,
              addon_group_name: addon.addon_group_name,
              addon_item_id: addon.addon_item_id,
              addon_item_name: addon.addon_item_name,
              addon_item_price: addon.addon_item_price,
              section: addon.section ?? null,
            });
          });
        }
      });

      if (addonsToInsert.length > 0) {
        const { error: addonsError } = await supabase
          .from('order_item_addons')
          .insert(addonsToInsert);

        if (addonsError) {
          console.error('Error creating order item addons:', addonsError);
          // Note: We don't delete the order here as items were created successfully
          // The addons can be added manually if needed
        }
      }
    }

    // Fetch complete order with items
    const completeOrder = await getOrder(order.id);

    if (completeOrder.data) {
      const posthog = getPostHogClient();
      posthog.capture({
        distinctId: input.user_id ?? input.customer_email,
        event: 'order_created',
        properties: {
          order_id: completeOrder.data.id,
          order_number: completeOrder.data.order_number,
          order_type: input.order_type,
          payment_method: input.payment_method,
          subtotal: input.subtotal,
          total: input.total,
          item_count: input.items.length,
          has_promotion: (input.promotion_discount ?? 0) > 0,
          has_coupon: !!input.coupon_code,
          coupon_code: input.coupon_code,
          has_reward_points: (input.reward_points_used ?? 0) > 0,
        },
      });

      // Handle coupon redemption record and count increment
      if (input.coupon_code) {
        try {
          const { data: coupon } = await supabase
            .from('coupons')
            .select('id, usage_count')
            .ilike('code', input.coupon_code.trim())
            .single();

          if (coupon) {
            // 1. Record redemption
            await supabase.from('coupon_redemptions').insert({
              coupon_id: coupon.id,
              user_id: input.user_id || null,
              order_id: completeOrder.data.id,
            });

            // 2. Increment usage count
            await supabase
              .from('coupons')
              .update({ usage_count: (coupon.usage_count || 0) + 1 })
              .eq('id', coupon.id);
          }
        } catch (couponErr) {
          console.error('[createOrder] Failed to record coupon redemption:', couponErr);
        }
      }

      await posthog.shutdown();
    }

    return completeOrder;
  } catch (error) {
    console.error('Unexpected error creating order:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Get a single order by order number
export async function getOrderByNumber(orderNumber: string): Promise<{ data: Order | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('*')
      .eq('order_number', orderNumber)
      .single();

    if (orderError) {
      console.error('Error fetching order by number:', orderError);
      return { data: null, error: orderError.message };
    }

    if (!order) {
      return { data: null, error: 'Order not found' };
    }

    type RawOrderItemAddon = {
      id: string;
      order_item_id: string;
      addon_group_id: string;
      addon_group_name: string;
      addon_item_id: string;
      addon_item_name: string;
      addon_item_price: string | number;
      created_at: string;
    };

    // Fetch order items
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', order.id)
      .order('created_at', { ascending: true });

    if (itemsError) {
      console.error('Error fetching order items:', itemsError);
      return { data: { ...order, items: [] }, error: null };
    }

    // Fetch addons for each item
    const itemsWithAddons: OrderItem[] = [];
    const itemAddonsByOrderItemId = new Map<string, RawOrderItemAddon[]>();
    const addonItemIds = new Set<string>();
    const addonGroupIds = new Set<string>();
    const saleProductIds = new Set<string>();

    if (items) {
      for (const item of items) {
        saleProductIds.add(item.product_id);
        const { data: addons, error: addonsError } = await supabase
          .from('order_item_addons')
          .select('*')
          .eq('order_item_id', item.id);

        if (addonsError) {
          console.error('Error fetching order item addons:', addonsError);
        }

        const rawAddons = (addons ?? []) as unknown as RawOrderItemAddon[];
        rawAddons.forEach((a) => {
          addonItemIds.add(a.addon_item_id);
          addonGroupIds.add(a.addon_group_id);
        });
        itemAddonsByOrderItemId.set(item.id, rawAddons);

        itemsWithAddons.push({
          ...item,
          base_price: Number(item.base_price),
          override_price: item.override_price == null ? null : Number(item.override_price),
          quantity: item.quantity,
          subtotal: Number(item.subtotal),
          removed_ingredients: (item.removed_ingredients as string[] | null) || [],
          addons: []
        });
      }
    }

    // Fetch add-on metadata (display order + required flag) once, then map into each add-on row.
    type AddonItemMetaRow = { id: string; sort_order: number | null };
    type AddonGroupMetaRow = { id: string; is_required: boolean };
    type SaleProductAddonGroupMetaRow = {
      sale_product_id: string;
      addon_group_id: string;
      display_order: number | null;
    };

    const addonItemIdList = Array.from(addonItemIds);
    const addonGroupIdList = Array.from(addonGroupIds);
    const saleProductIdList = Array.from(saleProductIds);

    const addonItemSortOrderById = new Map<string, number>();
    if (addonItemIdList.length > 0) {
      const { data: addonItemMeta, error: addonItemMetaError } = await supabase
        .from('addon_items')
        .select('id, sort_order')
        .in('id', addonItemIdList);

      if (addonItemMetaError) {
        console.error('Error fetching addon_items metadata:', addonItemMetaError);
      } else if (addonItemMeta) {
        (addonItemMeta as AddonItemMetaRow[]).forEach((row) => {
          if (typeof row.sort_order === 'number') addonItemSortOrderById.set(row.id, row.sort_order);
        });
      }
    }

    const addonGroupIsRequiredById = new Map<string, boolean>();

    const saleProductAddonGroupDisplayOrderByKey = new Map<string, number>();

    if (addonGroupIdList.length > 0) {
      const { data: addonGroupMeta, error: addonGroupMetaError } = await supabase
        .from('addon_groups')
        .select('id, is_required')
        .in('id', addonGroupIdList);

      if (addonGroupMetaError) {
        console.error('Error fetching addon_groups metadata:', addonGroupMetaError);
      } else if (addonGroupMeta) {
        (addonGroupMeta as AddonGroupMetaRow[]).forEach((row) => {
          addonGroupIsRequiredById.set(row.id, row.is_required);
        });
      }
    }

    if (saleProductIdList.length > 0 && addonGroupIdList.length > 0) {
      const { data: spagMeta, error: spagMetaError } = await supabase
        .from('sale_product_addon_groups')
        .select('sale_product_id, addon_group_id, display_order')
        .in('sale_product_id', saleProductIdList)
        .in('addon_group_id', addonGroupIdList);

      if (spagMetaError) {
        console.error('Error fetching sale_product_addon_groups metadata:', spagMetaError);
      } else if (spagMeta) {
        (spagMeta as SaleProductAddonGroupMetaRow[]).forEach((row) => {
          if (typeof row.display_order === 'number') {
            saleProductAddonGroupDisplayOrderByKey.set(
              `${row.sale_product_id}:${row.addon_group_id}`,
              row.display_order
            );
          }
        });
      }
    }

    // Attach mapped add-on metadata.
    for (const orderItem of itemsWithAddons) {
      const rawAddons = itemAddonsByOrderItemId.get(orderItem.id) ?? [];
      orderItem.addons = rawAddons.map((a) => ({
        id: a.id,
        order_item_id: a.order_item_id,
        addon_group_id: a.addon_group_id,
        addon_group_name: a.addon_group_name,
        addon_item_id: a.addon_item_id,
        addon_item_name: a.addon_item_name,
        addon_item_price: Number(a.addon_item_price),
        created_at: a.created_at,
        display_order: addonItemSortOrderById.get(a.addon_item_id),
        is_required: addonGroupIsRequiredById.get(a.addon_group_id),
        display_group_order: saleProductAddonGroupDisplayOrderByKey.get(
          `${orderItem.product_id}:${a.addon_group_id}`
        ),
      }));
    }

    return {
      data: {
        ...order,
        subtotal: Number(order.subtotal),
        tax: Number(order.tax),
        delivery_fee: Number(order.delivery_fee),
        service_fee: Number(order.service_fee),
        promotion_discount: Number(order.promotion_discount ?? 0),
        promotions_applied: (order.promotions_applied as any[]) ?? [],
        coupon_discount: Number(order.coupon_discount ?? 0),
        coupon_code: order.coupon_code || null,
        total: Number(order.total),
        items: itemsWithAddons
      },
      error: null
    };
  } catch (error) {
    console.error('Unexpected error fetching order by number:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Get a single order by ID
export async function getOrder(orderId: string): Promise<{ data: Order | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .single();

    if (orderError) {
      console.error('Error fetching order:', orderError);
      return { data: null, error: orderError.message };
    }

    if (!order) {
      return { data: null, error: 'Order not found' };
    }

    type RawOrderItemAddon = {
      id: string;
      order_item_id: string;
      addon_group_id: string;
      addon_group_name: string;
      addon_item_id: string;
      addon_item_name: string;
      addon_item_price: string | number;
      created_at: string;
    };

    // Fetch order items
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', order.id)
      .order('created_at', { ascending: true });

    if (itemsError) {
      console.error('Error fetching order items:', itemsError);
      return { data: { ...order, items: [] }, error: null };
    }

    // Fetch addons for each item
    const itemsWithAddons: OrderItem[] = [];
    const itemAddonsByOrderItemId = new Map<string, RawOrderItemAddon[]>();
    const addonItemIds = new Set<string>();
    const addonGroupIds = new Set<string>();
    const saleProductIds = new Set<string>();

    if (items) {
      for (const item of items) {
        saleProductIds.add(item.product_id);
        const { data: addons, error: addonsError } = await supabase
          .from('order_item_addons')
          .select('*')
          .eq('order_item_id', item.id);

        if (addonsError) {
          console.error('Error fetching order item addons:', addonsError);
        }

        const rawAddons = (addons ?? []) as unknown as RawOrderItemAddon[];
        rawAddons.forEach((a) => {
          addonItemIds.add(a.addon_item_id);
          addonGroupIds.add(a.addon_group_id);
        });
        itemAddonsByOrderItemId.set(item.id, rawAddons);

        itemsWithAddons.push({
          ...item,
          base_price: Number(item.base_price),
          override_price: item.override_price == null ? null : Number(item.override_price),
          quantity: item.quantity,
          subtotal: Number(item.subtotal),
          removed_ingredients: (item.removed_ingredients as string[] | null) || [],
          addons: []
        });
      }
    }

    // Fetch add-on metadata (display order + required flag) once, then map into each add-on row.
    type AddonItemMetaRow = { id: string; sort_order: number | null };
    type AddonGroupMetaRow = { id: string; is_required: boolean };
    type SaleProductAddonGroupMetaRow = {
      sale_product_id: string;
      addon_group_id: string;
      display_order: number | null;
    };

    const addonItemIdList = Array.from(addonItemIds);
    const addonGroupIdList = Array.from(addonGroupIds);
    const saleProductIdList = Array.from(saleProductIds);

    const addonItemSortOrderById = new Map<string, number>();
    if (addonItemIdList.length > 0) {
      const { data: addonItemMeta, error: addonItemMetaError } = await supabase
        .from('addon_items')
        .select('id, sort_order')
        .in('id', addonItemIdList);

      if (addonItemMetaError) {
        console.error('Error fetching addon_items metadata:', addonItemMetaError);
      } else if (addonItemMeta) {
        (addonItemMeta as AddonItemMetaRow[]).forEach((row) => {
          if (typeof row.sort_order === 'number') addonItemSortOrderById.set(row.id, row.sort_order);
        });
      }
    }

    const addonGroupIsRequiredById = new Map<string, boolean>();

    const saleProductAddonGroupDisplayOrderByKey = new Map<string, number>();

    if (addonGroupIdList.length > 0) {
      const { data: addonGroupMeta, error: addonGroupMetaError } = await supabase
        .from('addon_groups')
        .select('id, is_required')
        .in('id', addonGroupIdList);

      if (addonGroupMetaError) {
        console.error('Error fetching addon_groups metadata:', addonGroupMetaError);
      } else if (addonGroupMeta) {
        (addonGroupMeta as AddonGroupMetaRow[]).forEach((row) => {
          addonGroupIsRequiredById.set(row.id, row.is_required);
        });
      }
    }

    if (saleProductIdList.length > 0 && addonGroupIdList.length > 0) {
      const { data: spagMeta, error: spagMetaError } = await supabase
        .from('sale_product_addon_groups')
        .select('sale_product_id, addon_group_id, display_order')
        .in('sale_product_id', saleProductIdList)
        .in('addon_group_id', addonGroupIdList);

      if (spagMetaError) {
        console.error('Error fetching sale_product_addon_groups metadata:', spagMetaError);
      } else if (spagMeta) {
        (spagMeta as SaleProductAddonGroupMetaRow[]).forEach((row) => {
          if (typeof row.display_order === 'number') {
            saleProductAddonGroupDisplayOrderByKey.set(
              `${row.sale_product_id}:${row.addon_group_id}`,
              row.display_order
            );
          }
        });
      }
    }

    for (const orderItem of itemsWithAddons) {
      const rawAddons = itemAddonsByOrderItemId.get(orderItem.id) ?? [];
      orderItem.addons = rawAddons.map((a) => ({
        id: a.id,
        order_item_id: a.order_item_id,
        addon_group_id: a.addon_group_id,
        addon_group_name: a.addon_group_name,
        addon_item_id: a.addon_item_id,
        addon_item_name: a.addon_item_name,
        addon_item_price: Number(a.addon_item_price),
        created_at: a.created_at,
        display_order: addonItemSortOrderById.get(a.addon_item_id),
        is_required: addonGroupIsRequiredById.get(a.addon_group_id),
        display_group_order: saleProductAddonGroupDisplayOrderByKey.get(
          `${orderItem.product_id}:${a.addon_group_id}`
        ),
      }));
    }

    return {
      data: {
        ...order,
        subtotal: Number(order.subtotal),
        tax: Number(order.tax),
        delivery_fee: Number(order.delivery_fee),
        service_fee: Number(order.service_fee),
        promotion_discount: Number(order.promotion_discount ?? 0),
        promotions_applied: (order.promotions_applied as any[]) ?? [],
        coupon_discount: Number(order.coupon_discount ?? 0),
        coupon_code: order.coupon_code || null,
        total: Number(order.total),
        items: itemsWithAddons
      },
      error: null
    };
  } catch (error) {
    console.error('Unexpected error fetching order:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

export async function getOrderEvents(orderId: string): Promise<{ data: OrderEvent[] | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    const { data, error } = await supabase
      .from('order_events')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching order events:', error);
      return { data: null, error: error.message };
    }

    return {
      data: (data ?? []).map((event) => ({
        id: event.id,
        order_id: event.order_id,
        source: event.source,
        event_type: event.event_type,
        status: event.status,
        message: event.message,
        external_order_number: event.external_order_number,
        external_delivery_id: event.external_delivery_id,
        details: (event.details as Record<string, unknown> | null) ?? {},
        created_at: event.created_at,
      })),
      error: null,
    };
  } catch (error) {
    console.error('Unexpected error fetching order events:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Get all orders (for admin)
export async function getAllOrders(filters?: {
  status?: string;
  payment_status?: string;
  limit?: number;
  date?: string; // ISO date string (YYYY-MM-DD)
}): Promise<{ data: Order[] | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    let query = supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (filters?.status) {
      query = query.eq('order_status', filters.status);
    }

    if (filters?.payment_status) {
      query = query.eq('payment_status', filters.payment_status);
    }

    if (filters?.date) {
      // Filter by date - get all orders for the selected date (start of day to end of day)
      const selectedDate = new Date(filters.date);
      const startOfDay = new Date(selectedDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(selectedDate);
      endOfDay.setHours(23, 59, 59, 999);

      query = query
        .gte('created_at', startOfDay.toISOString())
        .lte('created_at', endOfDay.toISOString());
    }

    if (filters?.limit) {
      query = query.limit(filters.limit);
    }

    const { data: orders, error: ordersError } = await query;

    if (ordersError) {
      console.error('Error fetching orders:', ordersError);
      return { data: null, error: ordersError.message };
    }

    const orderIds = (orders ?? []).map((order) => order.id);
    const { data: items, error: itemsError } = orderIds.length > 0
      ? await supabase
        .from('order_items')
        .select('*')
        .in('order_id', orderIds)
        .order('created_at', { ascending: true })
      : { data: [], error: null };

    if (itemsError) {
      console.error('Error fetching order items:', itemsError);
    }

    const itemsByOrderId = groupOrderItemsByOrderId(items ?? []);
    const ordersWithItems: Order[] = (orders ?? []).map((order) => ({
      ...order,
      subtotal: Number(order.subtotal),
      tax: Number(order.tax),
      delivery_fee: Number(order.delivery_fee),
      service_fee: Number(order.service_fee),
      promotion_discount: Number(order.promotion_discount ?? 0),
      coupon_discount: Number(order.coupon_discount ?? 0),
      coupon_code: order.coupon_code || null,
      total: Number(order.total),
      items: (itemsByOrderId.get(order.id) ?? []).map((item) => ({
        ...item,
        base_price: Number(item.base_price),
        override_price: item.override_price == null ? null : Number(item.override_price),
        quantity: item.quantity,
        subtotal: Number(item.subtotal),
        removed_ingredients: (item.removed_ingredients as string[] | null) || [],
      })),
    }));

    return { data: ordersWithItems, error: null };
  } catch (error) {
    console.error('Unexpected error fetching orders:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Update order status
export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<{ data: Order | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .update({ order_status: status })
      .eq('id', orderId)
      .select()
      .single();

    if (orderError) {
      console.error('Error updating order status:', orderError);
      return { data: null, error: orderError.message };
    }

    if (!order) {
      return { data: null, error: 'Order not found' };
    }

    // Reward points are awarded by the database completion trigger. Send the review email here.
    if (status === 'completed' && order) {
      try {
        const { sendOrderCompletedEmail } = require('./email');
        await sendOrderCompletedEmail(order);
      } catch (err) {
        console.error('Failed to send order completed review email:', err);
      }
    }

    return getOrder(orderId);
  } catch (error) {
    console.error('Unexpected error updating order status:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Update payment status
export async function updatePaymentStatus(
  orderId: string,
  paymentStatus: PaymentStatus
): Promise<{ data: Order | null; error: string | null }> {
  try {
    const supabase = await createServiceRoleClient();

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .update({ payment_status: paymentStatus })
      .eq('id', orderId)
      .select()
      .single();

    if (orderError) {
      console.error('Error updating payment status:', orderError);
      return { data: null, error: orderError.message };
    }

    if (!order) {
      return { data: null, error: 'Order not found' };
    }

    return getOrder(orderId);
  } catch (error) {
    console.error('Unexpected error updating payment status:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

// Get customer orders (respects RLS - customers can only see their own orders)
export async function getCustomerOrders(): Promise<{ data: Order[] | null; error: string | null }> {
  try {
    const supabase = await createServerSupabaseClient();

    // Get current user
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return { data: null, error: 'Not authenticated' };
    }

    // Fetch orders for this user (RLS will filter automatically)
    const { data: orders, error: ordersError } = await supabase
      .from('orders')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (ordersError) {
      console.error('Error fetching customer orders:', ordersError);
      return { data: null, error: ordersError.message };
    }

    const ordersWithItems: Order[] = [];
    if (!orders || orders.length === 0) {
      return { data: ordersWithItems, error: null };
    }

    // Load all order items in a single query to avoid N+1 database calls.
    const orderIds = orders.map((order) => order.id);
    const { data: allItems, error: itemsError } = await supabase
      .from('order_items')
      .select('*')
      .in('order_id', orderIds)
      .order('created_at', { ascending: true });

    if (itemsError) {
      console.error('Error fetching order items:', itemsError);
    }

    // Load all addons in a single query to avoid N+1 database calls.
    const itemIds = (allItems ?? []).map((item) => item.id);
    const { data: allAddons, error: addonsError } = itemIds.length > 0
      ? await supabase
          .from('order_item_addons')
          .select('*')
          .in('order_item_id', itemIds)
      : { data: [], error: null };

    if (addonsError) {
      console.error('Error fetching order item addons:', addonsError);
    }

    const addonsByOrderItemId = new Map<string, typeof allAddons>();
    (allAddons ?? []).forEach((addon) => {
      const existing = addonsByOrderItemId.get(addon.order_item_id) ?? [];
      existing.push(addon);
      addonsByOrderItemId.set(addon.order_item_id, existing);
    });

    const itemsByOrderId = new Map<string, OrderItem[]>();
    (allItems ?? []).forEach((item) => {
      const mappedItem: OrderItem = {
        ...item,
        base_price: Number(item.base_price),
        override_price: item.override_price == null ? null : Number(item.override_price),
        quantity: item.quantity,
        subtotal: Number(item.subtotal),
        removed_ingredients: (item.removed_ingredients as string[] | null) || [],
        addons: (addonsByOrderItemId.get(item.id) ?? []).map((addon) => ({
          id: addon.id,
          order_item_id: addon.order_item_id,
          addon_group_id: addon.addon_group_id,
          addon_group_name: addon.addon_group_name,
          addon_item_id: addon.addon_item_id,
          addon_item_name: addon.addon_item_name,
          addon_item_price: Number(addon.addon_item_price),
          created_at: addon.created_at
        }))
      };

      const existingItems = itemsByOrderId.get(item.order_id) ?? [];
      existingItems.push(mappedItem);
      itemsByOrderId.set(item.order_id, existingItems);
    });

    for (const order of orders) {
      ordersWithItems.push({
        ...order,
        subtotal: Number(order.subtotal),
        tax: Number(order.tax),
        delivery_fee: Number(order.delivery_fee),
        service_fee: Number(order.service_fee),
        promotion_discount: Number(order.promotion_discount ?? 0),
        coupon_discount: Number(order.coupon_discount ?? 0),
        coupon_code: order.coupon_code || null,
        total: Number(order.total),
        items: itemsByOrderId.get(order.id) ?? []
      });
    }

    return { data: ordersWithItems, error: null };
  } catch (error) {
    console.error('Unexpected error fetching customer orders:', error);
    return { data: null, error: 'An unexpected error occurred' };
  }
}
