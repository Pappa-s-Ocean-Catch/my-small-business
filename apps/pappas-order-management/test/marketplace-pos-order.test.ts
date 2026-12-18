import assert from 'node:assert/strict';
import test from 'node:test';

import type { Order } from '@my-small-business/types';
import {
  createMarketplacePosOrderService,
  findMarketplaceOrderIdByExternalId,
  type MarketplacePosOrderDependencies,
} from '../lib/marketplace-pos-order';

type MarketplaceOrderDetailInput = Parameters<
  ReturnType<typeof createMarketplacePosOrderService>['importMarketplaceOrder']
>[0];

const detail: MarketplaceOrderDetailInput = {
  provider: 'uber_eats',
  sourceName: 'Uber Eats',
  orderId: '  UE-123  ',
  orderUUID: 'workflow-ue-123',
  requestedAt: 1_754_000_000_000,
  customerName: 'Alex Customer',
  subtotalAmount: 25,
  discountAmount: 0,
  totalAmount: 25,
  netPayout: '$18.50',
  orderJobState: 'READY_FOR_PICKUP',
  statusDescription: 'Ready for courier',
  orderStateChanges: [],
  items: [{
    name: 'Classic Burger',
    price: '$25.00',
    quantity: 1,
    specialInstructions: 'Cut in half',
    customizations: [{
      name: 'Choices',
      options: [
        { name: 'Extra Cheese', quantity: 1, price: '$2.00' },
        { name: 'No Tomato', quantity: 1, price: null },
      ],
    }],
  }],
};

const existingOrder = {
  id: 'pos-existing',
  order_status: 'preparing',
  customer_name: 'Staff corrected name',
  total: 99,
  marketplace_gross_sales: 25,
  marketplace_gross_payout: 18.5,
  marketplace_workflow_uuid: 'existing-workflow-uuid',
  special_instructions: 'Staff note — preserve this',
  items: [{ id: 'staff-item' }],
} as unknown as Order;

const choicesGroupMapping = {
  provider: 'uber_eats' as const,
  entity_type: 'addon_group' as const,
  external_name: 'Choices',
  normalized_external_name: 'choices',
  parent_normalized_external_name: 'classic burger',
  internal_name: 'Extras',
  internal_entity_id: 'extras',
  is_active: true,
};

const burgerProduct = {
  id: 'burger',
  name: 'Classic Burger',
  description: 'Beef burger',
  section: 'Grilled',
  search_term: null,
  sale_price: 20,
  image_url: null,
  sale_category_id: 'mains',
  sub_category_id: null,
  sort_order: 1,
  is_active: true,
};

function createFailOpenService(overrides: Partial<MarketplacePosOrderDependencies> = {}) {
  const saveCalls: Array<{
    orderPayload: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
  }> = [];
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async (orderPayload, items) => {
      saveCalls.push({
        orderPayload: orderPayload as unknown as Record<string, unknown>,
        items: items as unknown as Array<Record<string, unknown>>,
      });
      return { data: { ...existingOrder, id: 'pos-fail-open' } as Order, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('a new order must not enter the update path');
    },
    loadCatalog: async () => ({
      products: [burgerProduct],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({
      groups: [{
        id: 'extras', name: 'Extras', is_required: false, multiple_choice: true,
        display_order: 1, items: [],
      }],
      removableIngredients: [],
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-fail-open',
    now: () => new Date('2026-09-11T00:00:00.000Z'),
    ...overrides,
  });
  return { service, saveCalls };
}

type MarketplaceUpdateCall = {
  orderId: string;
  update: Record<string, unknown>;
};

function createExistingOrderService(
  existing: Order,
  updateCalls: MarketplaceUpdateCall[],
  expectedProvider: 'uber_eats' | 'doordash' = 'uber_eats'
) {
  return createMarketplacePosOrderService({
    findMarketplaceOrder: async (provider, externalOrderId) => {
      assert.equal(provider, expectedProvider);
      assert.equal(externalOrderId, 'UE-123');
      return { data: existing, error: null };
    },
    savePosOrder: async () => {
      throw new Error('existing imports must not be recreated');
    },
    updateMarketplaceOrder: async (orderId, update) => {
      const payload = update as unknown as Record<string, unknown>;
      updateCalls.push({ orderId, update: payload });
      return {
        data: { ...existing, order_status: update.order_status },
        error: null,
      };
    },
    loadCatalog: async () => {
      throw new Error('existing imports must not rebuild items');
    },
    loadMappings: async () => {
      throw new Error('existing imports must not reload mappings');
    },
    loadProductCustomizations: async () => {
      throw new Error('existing imports must not reload customizations');
    },
    recordUnmatchedName: async () => {
      throw new Error('existing imports must not write unmatched names');
    },
    createLocalId: () => 'unused',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });
}

test('matches a stored marketplace ID using its trimmed identity', () => {
  assert.equal(findMarketplaceOrderIdByExternalId([
    { id: 'other', external_order_number: 'UE-456' },
    { id: 'match', external_order_number: '  UE-123  ' },
  ], 'UE-123'), 'match');
});

test('imports a new marketplace detail with its provider customer profile', async () => {
  const saveCalls: Array<{ orderPayload: Record<string, unknown>; items: Array<Record<string, unknown>> }> = [];
  const savedOrder = { ...existingOrder, id: 'pos-new', order_status: 'ready' } as Order;

  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async (provider, externalOrderId) => {
      assert.equal(provider, 'uber_eats');
      assert.equal(externalOrderId, 'UE-123');
      return { data: null, error: null };
    },
    savePosOrder: async (orderPayload, items) => {
      saveCalls.push({
        orderPayload: orderPayload as unknown as Record<string, unknown>,
        items: items as unknown as Array<Record<string, unknown>>,
      });
      return { data: savedOrder, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('new imports must not update an existing order');
    },
    resolveMarketplaceCustomer: async (input: unknown) => {
      assert.deepEqual(input, {
        provider: 'uber_eats',
        externalCustomerId: 'uber-eater-42',
        customerName: 'Alex Customer',
      });
      return { data: { id: 'customer-profile-42' }, error: null };
    },
    loadCatalog: async () => ({
      products: [{
        id: 'burger',
        name: 'Classic Burger',
        description: 'Beef burger',
        section: 'Grilled',
        search_term: null,
        sale_price: 20,
        image_url: null,
        sale_category_id: 'mains',
        sub_category_id: null,
        sort_order: 1,
        is_active: true,
      }],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({
      groups: [{
        id: 'extras',
        name: 'Extras',
        is_required: false,
        multiple_choice: true,
        display_order: 1,
        items: [{
          id: 'cheese',
          addon_group_id: 'extras',
          name: 'Extra Cheese',
          extra_price: 2,
          section: null,
          sort_order: 1,
          is_active: true,
        }],
      }],
      removableIngredients: [{
        id: 'tomato',
        ingredient_name: 'Tomato',
        customer_can_remove: true,
      }],
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    marketplaceCustomerId: 'uber-eater-42',
    // The detail response's order UUID is not the workflow UUID required by
    // Uber's detail endpoints. The workflow UUID is carried from the list
    // request that loaded this detail.
    workflowUuid: 'workflow-ue-123-live',
  } as MarketplaceOrderDetailInput & { workflowUuid: string });

  assert.equal(result.created, true);
  assert.equal(result.order, savedOrder);
  assert.equal(result.error, null);
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].orderPayload.order_status, 'confirmed');
  assert.equal(saveCalls[0].orderPayload.marketplace_gross_sales, 25);
  assert.equal(saveCalls[0].orderPayload.marketplace_gross_payout, 18.5);
  assert.equal(saveCalls[0].orderPayload.external_order_number, 'UE-123');
  assert.equal(saveCalls[0].orderPayload.user_id, 'customer-profile-42');
  assert.equal(saveCalls[0].orderPayload.customer_phone, '');
  assert.equal(saveCalls[0].orderPayload.marketplace_workflow_uuid, 'workflow-ue-123-live');
  assert.deepEqual(saveCalls[0].items[0].removed_ingredients, ['Tomato']);
  assert.equal((saveCalls[0].items[0].addons as unknown[]).length, 1);
});

test('imports No Salt as an exact POS add-on before treating it as an ingredient removal', async () => {
  const savedOrder = { ...existingOrder, id: 'pos-no-salt', order_status: 'ready' } as Order;
  const saveCalls: Array<{ items: Array<Record<string, unknown>> }> = [];
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async (_orderPayload, items) => {
      saveCalls.push({ items: items as unknown as Array<Record<string, unknown>> });
      return { data: savedOrder, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('a new order must not enter the update path');
    },
    loadCatalog: async () => ({
      products: [{
        id: 'burger', name: 'Classic Burger', description: 'Beef burger', section: 'Grilled',
        search_term: null, sale_price: 20, image_url: null, sale_category_id: 'mains',
        sub_category_id: null, sort_order: 1, is_active: true,
      }],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({
      groups: [{
        id: 'extras', name: 'Extras', is_required: false, multiple_choice: true, display_order: 1,
        items: [{
          id: 'no-salt', addon_group_id: 'extras', name: 'No Salt', extra_price: 0,
          section: null, sort_order: 1, is_active: true,
        }],
      }],
      removableIngredients: [
        { id: 'salt', ingredient_name: 'Salt', customer_can_remove: true },
        { id: 'tomato', ingredient_name: 'Tomato', customer_can_remove: true },
      ],
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [{
      ...detail.items[0],
      customizations: [{
        name: 'Choices',
        options: [
          { name: 'No   Salt', quantity: 1, price: null },
          { name: 'No Tomato', quantity: 1, price: null },
        ],
      }],
    }],
  });

  assert.equal(result.created, true);
  assert.equal(result.error, null);
  assert.equal(saveCalls.length, 1);
  assert.deepEqual(saveCalls[0].items[0].removed_ingredients, ['Tomato']);
  const addons = saveCalls[0].items[0].addons as Array<Record<string, unknown>>;
  assert.equal(addons.length, 1);
  assert.equal(addons[0].addon_item_id, 'no-salt');
  assert.equal(addons[0].addon_item_name, 'No Salt');
});

test('uses an explicit No Salt add-on mapping before removal processing', async () => {
  const savedOrder = { ...existingOrder, id: 'pos-mapped-no-salt', order_status: 'ready' } as Order;
  const saveCalls: Array<{ items: Array<Record<string, unknown>> }> = [];
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async (_orderPayload, items) => {
      saveCalls.push({ items: items as unknown as Array<Record<string, unknown>> });
      return { data: savedOrder, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('a new order must not enter the update path');
    },
    loadCatalog: async () => ({
      products: [{
        id: 'burger', name: 'Classic Burger', description: 'Beef burger', section: 'Grilled',
        search_term: null, sale_price: 20, image_url: null, sale_category_id: 'mains',
        sub_category_id: null, sort_order: 1, is_active: true,
      }],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping, {
      provider: 'uber_eats', entity_type: 'addon', external_name: 'No Salt',
      normalized_external_name: 'no salt', internal_name: 'No Salt Light', is_active: true,
    }],
    loadProductCustomizations: async () => ({
      groups: [{
        id: 'extras', name: 'Extras', is_required: false, multiple_choice: true, display_order: 1,
        items: [{
          id: 'no-salt-light', addon_group_id: 'extras', name: 'No Salt Light', extra_price: 0,
          section: null, sort_order: 1, is_active: true,
        }],
      }],
      removableIngredients: [{ id: 'salt', ingredient_name: 'Salt', customer_can_remove: true }],
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [{
      ...detail.items[0],
      customizations: [{
        name: 'Choices',
        options: [{ name: 'No Salt', quantity: 1, price: null }],
      }],
    }],
  });

  assert.equal(result.created, true);
  assert.equal(result.error, null);
  assert.equal(saveCalls.length, 1);
  assert.deepEqual(saveCalls[0].items[0].removed_ingredients, []);
  const addons = saveCalls[0].items[0].addons as Array<Record<string, unknown>>;
  assert.equal(addons.length, 1);
  assert.equal(addons[0].addon_item_id, 'no-salt-light');
  assert.equal(addons[0].addon_item_name, 'No Salt Light');
});

test('creates an order with item notes when customization data reports an error', async () => {
  let saveCalls = 0;
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async () => {
      saveCalls += 1;
      return { data: existingOrder, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('a new order must not enter the update path');
    },
    loadCatalog: async () => ({
      products: [{
        id: 'burger',
        name: 'Classic Burger',
        description: 'Beef burger',
        section: 'Grilled',
        search_term: null,
        sale_price: 20,
        image_url: null,
        sale_category_id: 'mains',
        sub_category_id: null,
        sort_order: 1,
        is_active: true,
      }],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({
      groups: [{ id: 'extras', name: 'Extras', is_required: false, multiple_choice: true, display_order: 1, items: [] }],
      removableIngredients: [],
      error: 'Marketplace customizations unavailable',
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const result = await service.importMarketplaceOrder(detail);

  assert.equal(result.created, true);
  assert.equal(result.error, null);
  assert.equal(saveCalls, 1);
});

test('imports a matched product and retains an unmatched add-on as a note', async () => {
  let saveCalls = 0;
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async () => {
      saveCalls += 1;
      return { data: existingOrder, error: null };
    },
    updateMarketplaceOrder: async () => {
      throw new Error('a new order must not enter the update path');
    },
    loadCatalog: async () => ({
      products: [{
        id: 'burger',
        name: 'Classic Burger',
        description: 'Beef burger',
        section: 'Grilled',
        search_term: null,
        sale_price: 20,
        image_url: null,
        sale_category_id: 'mains',
        sub_category_id: null,
        sort_order: 1,
        is_active: true,
      }],
      categories: [{ id: 'mains', section: 'Grilled' }],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({
      groups: [{ id: 'extras', name: 'Extras', is_required: false, multiple_choice: true, display_order: 1, items: [] }],
      removableIngredients: [{
        id: 'tomato',
        ingredient_name: 'Tomato',
        customer_can_remove: true,
      }],
    }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const result = await service.importMarketplaceOrder(detail);

  assert.equal(result.created, true);
  assert.equal(result.error, null);
  assert.equal(saveCalls, 1);
});

test('records unmatched add-on quantity and price in the product note', async () => {
  const service = createMarketplacePosOrderService({
    findMarketplaceOrder: async () => ({ data: null, error: null }),
    savePosOrder: async () => ({ data: existingOrder, error: null }),
    updateMarketplaceOrder: async () => ({ data: existingOrder, error: null }),
    loadCatalog: async () => ({
      products: [{
        id: 'burger', name: 'Classic Burger', description: null, section: null, search_term: null,
        sale_price: 20, image_url: null, sale_category_id: null, sub_category_id: null, sort_order: 1, is_active: true,
      }],
      categories: [],
    }),
    loadMappings: async () => [choicesGroupMapping],
    loadProductCustomizations: async () => ({ groups: [{ id: 'extras', name: 'Extras', is_required: false, multiple_choice: true, display_order: 1, items: [] }], removableIngredients: [] }),
    recordUnmatchedName: async () => undefined,
    createLocalId: () => 'local-item',
    now: () => new Date('2026-08-02T00:00:00.000Z'),
  });

  const draft = await service.buildMarketplacePosOrderDraft({
    ...detail,
    items: [{
      ...detail.items[0],
      customizations: [{ name: 'Choices', options: [{ name: 'Extra Cheese', quantity: 1, price: '$2.00' }] }],
    }],
  });

  assert.deepEqual(draft.unresolvedIssues, [{
    kind: 'addon',
    externalName: 'Extra Cheese',
    mappingExternalName: 'Extra Cheese',
    parentExternalName: 'Classic Burger',
    marketplacePrice: '$2.00',
    marketplaceGroupName: 'Choices',
  }]);
  assert.equal(draft.cartItems[0].comment, 'Cut in half\nAdd-on [Choices]: Extra Cheese (+$2.00)');
});

test('imports an unconfigured removal as parent item and order notes', async () => {
  const { service, saveCalls } = createFailOpenService();

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [{
      ...detail.items[0],
      specialInstructions: '',
      customizations: [{
        name: 'Choices',
        options: [{ name: 'No tomato', quantity: 1, price: null }],
      }],
    }],
  });

  assert.equal(result.created, true);
  assert.equal(result.error, null);
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].items[0].comment, 'Add-on [Choices]: No tomato');
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /Classic Burger: No tomato/);
});

test('creates printable fallback rows for every unmatched marketplace product', async () => {
  const { service, saveCalls } = createFailOpenService({
    loadCatalog: async () => ({ products: [burgerProduct], categories: [] }),
    loadMappings: async () => [],
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [{
      name: 'Mystery Family Pack',
      price: '$31.50',
      quantity: 2,
      specialInstructions: 'Pack separately',
      customizations: [{
        name: 'Sauces',
        options: [{ name: 'House sauce', quantity: 3, price: '$1.25' }],
      }],
    }],
  });

  assert.equal(result.created, true);
  assert.equal(saveCalls.length, 1);
  assert.deepEqual(saveCalls[0].items[0], {
    product_id: null,
    product_name: 'Mystery Family Pack',
    product_description: 'Unmatched Uber Eats marketplace item',
    product_image_url: null,
    base_price: 31.5,
    override_price: 31.5,
    quantity: 2,
    subtotal: 31.5,
    section: null,
    removed_ingredients: [],
    comment: 'UNMATCHED POS ITEM — verify before preparing\nPack separately\nAdd-on [Sauces]: 3x House sauce (+$1.25)',
    addons: [],
  });
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /2x Mystery Family Pack \(\$31\.50\)/);
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /Pack separately/);
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /Add-on \[Sauces\]: 3x House sauce \(\+\$1\.25\)/);
});

test('creates a printable placeholder when provider detail contains no items', async () => {
  const { service, saveCalls } = createFailOpenService();

  const result = await service.importMarketplaceOrder({ ...detail, items: [] });

  assert.equal(result.created, true);
  assert.equal(saveCalls[0].items.length, 1);
  assert.equal(saveCalls[0].items[0].product_id, null);
  assert.equal(saveCalls[0].items[0].product_name, 'UNRESOLVED MARKETPLACE ORDER');
  assert.match(String(saveCalls[0].items[0].comment), /provider returned no item lines/i);
});

test('uses provider subtotal for an empty discounted order placeholder', async () => {
  const { service, saveCalls } = createFailOpenService();

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [],
    subtotalAmount: 30,
    discountAmount: 5,
    totalAmount: 25,
  });

  assert.equal(result.created, true);
  assert.equal(saveCalls[0].items[0].subtotal, 30);
  assert.equal(saveCalls[0].orderPayload.subtotal, 30);
  assert.equal(saveCalls[0].orderPayload.promotion_discount, 5);
  assert.equal(saveCalls[0].orderPayload.total, 25);
});

test('preserves provider items when catalogue and mapping reads fail', async () => {
  const { service, saveCalls } = createFailOpenService({
    loadCatalog: async () => { throw new Error('catalogue offline'); },
    loadMappings: async () => { throw new Error('mapping offline'); },
  });

  const result = await service.importMarketplaceOrder(detail);

  assert.equal(result.created, true);
  assert.equal(saveCalls[0].items[0].product_id, null);
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /POS catalogue unavailable: catalogue offline/);
  assert.match(String(saveCalls[0].orderPayload.special_instructions), /Marketplace mappings unavailable: mapping offline/);
});

test('keeps a matched product when customization data cannot be loaded', async () => {
  const { service, saveCalls } = createFailOpenService({
    loadProductCustomizations: async () => { throw new Error('customizations offline'); },
  });

  const result = await service.importMarketplaceOrder(detail);

  assert.equal(result.created, true);
  assert.equal(saveCalls[0].items[0].product_id, 'burger');
  assert.match(String(saveCalls[0].items[0].comment), /Customization data unavailable: customizations offline/);
  assert.match(String(saveCalls[0].items[0].comment), /Add-on \[Choices\]: Extra Cheese \(\+\$2\.00\)/);
  assert.match(String(saveCalls[0].items[0].comment), /Add-on \[Choices\]: No Tomato/);
});

test('does not map a stale product alias to an unrelated catalogue item', async () => {
  const { service, saveCalls } = createFailOpenService({
    loadMappings: async () => [{
      provider: 'uber_eats', entity_type: 'product', external_name: 'Mystery Family Pack',
      normalized_external_name: 'mystery family pack', internal_name: 'Deleted Product',
      internal_entity_id: 'deleted-id', is_active: true,
    }],
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    items: [{ ...detail.items[0], name: 'Mystery Family Pack' }],
  });

  assert.equal(result.created, true);
  assert.equal(saveCalls[0].items[0].product_id, null);
  assert.equal(saveCalls[0].items[0].product_name, 'Mystery Family Pack');
});

test('relies on atomic uniqueness when the advisory duplicate lookup fails', async () => {
  const { service, saveCalls } = createFailOpenService({
    findMarketplaceOrder: async () => ({ data: null, error: 'lookup unavailable' }),
  });

  const result = await service.importMarketplaceOrder(detail);

  assert.equal(result.created, true);
  assert.equal(saveCalls.length, 1);
});

test('uses workflow identity when the marketplace display order ID is absent', async () => {
  const seenExternalIds: string[] = [];
  const { service, saveCalls } = createFailOpenService({
    findMarketplaceOrder: async (_provider, externalOrderId) => {
      seenExternalIds.push(externalOrderId);
      return { data: null, error: null };
    },
  });

  const result = await service.importMarketplaceOrder({
    ...detail,
    orderId: '',
    workflowUuid: 'workflow-fallback-123',
  });

  assert.equal(result.created, true);
  assert.deepEqual(seenExternalIds, ['workflow-fallback-123']);
  assert.equal(saveCalls[0].orderPayload.external_order_number, 'workflow-fallback-123');
});

test('updates only order_status when the provider and trimmed ID already exist', async () => {
  const updateCalls: MarketplaceUpdateCall[] = [];
  const service = createExistingOrderService(existingOrder, updateCalls);

  const result = await service.importMarketplaceOrder({
    ...detail,
    orderJobState: 'PICKED_UP',
    statusDescription: 'Driver is on the way',
  });

  assert.equal(result.created, false);
  assert.equal(result.error, null);
  assert.equal(result.order?.order_status, 'on_the_way');
  assert.equal(result.order?.marketplace_workflow_uuid, 'existing-workflow-uuid');
  assert.deepEqual(updateCalls, [{
    orderId: 'pos-existing',
    update: { order_status: 'on_the_way' },
  }]);

  for (const forbiddenField of [
    'items',
    'subtotal',
    'total',
    'marketplace_gross_sales',
    'marketplace_gross_payout',
    'marketplace_workflow_uuid',
    'customer_name',
    'customer_phone',
    'order_options',
    'special_instructions',
  ]) {
    assert.equal(forbiddenField in updateCalls[0].update, false, forbiddenField);
  }
});

test('keeps local preparing or ready status when upstream has not advanced it', async () => {
  const upstreamStates = [
    { orderJobState: 'CONFIRMED', statusDescription: 'Confirmed' },
    { orderJobState: 'PREPARING', statusDescription: 'Preparing' },
    { orderJobState: 'READY_FOR_PICKUP', statusDescription: 'Ready for pickup' },
  ];

  for (const localStatus of ['preparing', 'ready'] as const) {
    for (const upstream of upstreamStates) {
      const localOrder = { ...existingOrder, order_status: localStatus } as Order;
      const updateCalls: MarketplaceUpdateCall[] = [];
      const service = createExistingOrderService(localOrder, updateCalls);

      const result = await service.syncMarketplaceOrderStatus(
        'uber_eats',
        ' UE-123 ',
        { ...detail, ...upstream }
      );

      assert.equal(result.order, localOrder, `${localStatus} / ${upstream.orderJobState}`);
      assert.deepEqual(updateCalls, [], `${localStatus} / ${upstream.orderJobState}`);
    }
  }
});

test('keeps local on-the-way status when history has no later lifecycle state', async () => {
  const localOrder = { ...existingOrder, order_status: 'on_the_way' } as Order;
  const updateCalls: MarketplaceUpdateCall[] = [];
  const service = createExistingOrderService(localOrder, updateCalls);

  const result = await service.syncMarketplaceOrderStatus(
    'uber_eats',
    'UE-123',
    {
      ...detail,
      orderJobState: null,
      statusDescription: null,
      orderStateChanges: [],
    }
  );

  assert.equal(result.order, localOrder);
  assert.deepEqual(updateCalls, []);
});

test('applies upstream delivery and terminal status changes to a local preparing order', async () => {
  const upstreamStates = [
    { orderJobState: 'PICKED_UP', statusDescription: 'Driver is on the way', status: 'on_the_way' },
    { orderJobState: 'COMPLETED', statusDescription: 'Completed', status: 'completed' },
    { orderJobState: 'CANCELLED', statusDescription: 'Cancelled', status: 'cancelled' },
    { orderJobState: 'REFUNDED', statusDescription: 'Refunded', status: 'refunded' },
  ] as const;

  for (const upstream of upstreamStates) {
    const localOrder = { ...existingOrder, order_status: 'preparing' } as Order;
    const updateCalls: MarketplaceUpdateCall[] = [];
    const service = createExistingOrderService(localOrder, updateCalls);

    const result = await service.syncMarketplaceOrderStatus(
      'uber_eats',
      'UE-123',
      { ...detail, ...upstream }
    );

    assert.equal(result.order?.order_status, upstream.status, upstream.orderJobState);
    assert.deepEqual(updateCalls, [{
      orderId: 'pos-existing',
      update: { order_status: upstream.status },
    }], upstream.orderJobState);
  }
});

test('does not reopen terminal local marketplace orders', async () => {
  for (const localStatus of ['completed', 'cancelled', 'refunded'] as const) {
    const localOrder = { ...existingOrder, order_status: localStatus } as Order;
    const updateCalls: MarketplaceUpdateCall[] = [];
    const service = createExistingOrderService(localOrder, updateCalls);

    const result = await service.syncMarketplaceOrderStatus(
      'uber_eats',
      'UE-123',
      {
        ...detail,
        orderJobState: 'PICKED_UP',
        statusDescription: 'Driver is on the way',
      }
    );

    assert.equal(result.order, localOrder, localStatus);
    assert.deepEqual(updateCalls, [], localStatus);
  }
});


test('advances Uber READY orders using the picked-up delivery job state', async () => {
  const updateCalls: MarketplaceUpdateCall[] = [];
  const service = createExistingOrderService(existingOrder, updateCalls);
  const pickedUpDetail = {
    ...detail,
    orderJobState: null,
    statusDescription: null,
    orderStateChanges: [{ changedAt: 1793510934211, orderState: 'READY' }],
    deliveryJobCurrentState: { type: 'PICKED_UP_FOOD' },
  };
  const draft = await createFailOpenService().service.buildMarketplacePosOrderDraft(pickedUpDetail);
  assert.equal(draft.metadata.orderStatus, 'on_the_way');
  const result = await service.syncMarketplaceOrderStatus('uber_eats', 'UE-123', pickedUpDetail);
  assert.equal(result.order?.order_status, 'on_the_way');
  assert.deepEqual(updateCalls, [{ orderId: 'pos-existing', update: { order_status: 'on_the_way' } }]);
});

test('keeps existing status rules for DoorDash, unpicked Uber jobs, and terminal states', async () => {
  const cases = [
    { provider: 'doordash', type: 'PICKED_UP_FOOD', state: 'READY', want: 'ready' },
    { provider: 'uber_eats', type: 'ARRIVED_AT_STORE', state: 'READY', want: 'ready' },
    { provider: 'uber_eats', type: null, state: 'READY', want: 'ready' },
    { provider: 'uber_eats', type: 'PICKED_UP_FOOD', state: 'COMPLETED', want: 'completed' },
    { provider: 'uber_eats', type: 'PICKED_UP_FOOD', state: 'CANCELLED', want: 'cancelled' },
    { provider: 'uber_eats', type: 'PICKED_UP_FOOD', state: 'REFUNDED', want: 'refunded' },
  ] as const;
  for (const row of cases) {
    const service = createExistingOrderService({ ...existingOrder, order_status: 'confirmed' } as Order, [], row.provider);
    const input = {
      ...detail,
      provider: row.provider,
      orderJobState: row.state,
      deliveryJobCurrentState: row.type ? { type: row.type } : null,
    };
    const draft = await createFailOpenService().service.buildMarketplacePosOrderDraft(input);
    assert.equal(draft.metadata.orderStatus, row.want, JSON.stringify(row));
    const result = await service.syncMarketplaceOrderStatus(row.provider, 'UE-123', input);
    assert.equal(result.order?.order_status, row.want, JSON.stringify(row));
  }
});

test('imports Uber store instructions into order notes alongside resolution warnings', async () => {
  const { service, saveCalls } = createFailOpenService();
  const input = { ...detail, storeInstructions: '2 potato cakes please 🙏 NO DIM SIMS ' };
  const result = await service.importMarketplaceOrder(input);
  assert.equal(result.error, null);
  assert.equal(result.created, true);
  const notes = String(saveCalls[0].orderPayload.special_instructions);
  assert.match(notes, /^2 potato cakes please 🙏 NO DIM SIMS\n/);
  assert.match(notes, /Check modifiers:/);
  assert.match(String(saveCalls[0].items[0].comment), /Cut in half/);
  assert.doesNotMatch(String(saveCalls[0].items[0].comment), /NO DIM SIMS/);
  assert.equal(saveCalls[0].orderPayload.delivery_instructions, null);
});

test('creates no order note for absent or blank store instructions without resolution warnings', async () => {
  for (const storeInstructions of [undefined, null, '', '   ']) {
    const { service, saveCalls } = createFailOpenService();
    const input = { ...detail, storeInstructions, items: [{ ...detail.items[0], customizations: [] }] };
    const draft = await service.buildMarketplacePosOrderDraft(input);
    assert.equal(draft.orderNotes, '');
    await service.importMarketplaceOrder(input);
    assert.equal(saveCalls[0].orderPayload.special_instructions, null);
  }
});

test('preserves existing staff notes when reimporting provider store instructions', async () => {
  const updateCalls: MarketplaceUpdateCall[] = [];
  const service = createExistingOrderService(existingOrder, updateCalls);
  await service.importMarketplaceOrder({ ...detail, ...{ storeInstructions: 'New provider note' }, orderJobState: 'PICKED_UP' });
  assert.deepEqual(updateCalls[0].update, { order_status: 'on_the_way' });
});

test('manual POS drafts retain Uber store instructions with resolution notes', async () => {
  const { service } = createFailOpenService();
  const draft = await service.buildMarketplacePosOrderDraft({ ...detail, ...{ storeInstructions: '2 potato cakes please 🙏 NO DIM SIMS ' } });
  const notes = String(draft.orderNotes);
  assert.match(notes, /^2 potato cakes please 🙏 NO DIM SIMS\n/);
  assert.match(notes, /Check modifiers:/);
});

test('DoorDash creation reuses existing payout fields with commission-derived values', async () => {
  const { service, saveCalls } = createFailOpenService();
  const result = await service.importMarketplaceOrder({ ...detail, provider: 'doordash', sourceName: 'DoorDash', totalAmount: 30.9, netPayout: '', commissionAmount: 9.27, commissionTaxAmount: 0.93 });
  assert.equal(result.error, null);
  assert.equal(saveCalls[0].orderPayload.marketplace_gross_sales, 30.9);
  assert.equal(saveCalls[0].orderPayload.marketplace_gross_payout, 20.7);
  assert.equal(Object.keys(saveCalls[0].orderPayload).some((key) => key.startsWith('marketplace_commission')), false);
});

test('DoorDash history enriches existing payout without changing POS totals/items', async () => {
  const updates: MarketplaceUpdateCall[] = [];
  const service = createExistingOrderService({ ...existingOrder, order_status: 'completed' }, updates, 'doordash');
  const result = await service.importMarketplaceOrder({ ...detail, provider: 'doordash', sourceName: 'DoorDash', commissionAmount: 9.27, totalAmount: 30.9, netPayout: 'A$21.63', orderJobState: 'COMPLETED' });
  assert.equal(result.error, null);
  assert.deepEqual(updates[0].update, { order_status: 'completed', marketplace_gross_sales: 30.9, marketplace_gross_payout: 21.63 });
});

test('DoorDash details without commission retain existing payout behavior', async () => {
  const updates: MarketplaceUpdateCall[] = [];
  const order = { ...existingOrder, order_status: 'completed', marketplace_gross_payout: 21.63 } as Order;
  const service = createExistingOrderService(order, updates, 'doordash');
  const result = await service.importMarketplaceOrder({ ...detail, provider: 'doordash', sourceName: 'DoorDash', commissionAmount: null, orderJobState: 'COMPLETED' });
  assert.equal(result.error, null);
  assert.equal(updates.length, 0);
  assert.equal(result.order?.marketplace_gross_payout, 21.63);
});

test('identical DoorDash payout snapshots do not cause repeated writes', async () => {
  const updates: MarketplaceUpdateCall[] = [];
  const order = { ...existingOrder, order_status: 'completed', marketplace_gross_sales: 30.9, marketplace_gross_payout: 21.63 } as Order;
  const service = createExistingOrderService(order, updates, 'doordash');
  await service.importMarketplaceOrder({ ...detail, provider: 'doordash', sourceName: 'DoorDash', commissionAmount: 9.27, totalAmount: 30.9, netPayout: 'A$21.63', orderJobState: 'COMPLETED' });
  assert.equal(updates.length, 0);
});

test('new commission corrects a legacy payout using existing columns', async () => {
  const updates: MarketplaceUpdateCall[] = [];
  const order = { ...existingOrder, order_status: 'completed', marketplace_gross_sales: 100, marketplace_gross_payout: 100 } as Order;
  const service = createExistingOrderService(order, updates, 'doordash');
  await service.importMarketplaceOrder({ ...detail, provider: 'doordash', sourceName: 'DoorDash', commissionAmount: 30, totalAmount: 100, netPayout: '', orderJobState: 'COMPLETED' });
  assert.equal(updates[0].update.marketplace_gross_payout, 70);
});
