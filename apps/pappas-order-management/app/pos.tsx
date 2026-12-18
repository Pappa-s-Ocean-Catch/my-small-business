import { appDialog as Alert } from '@/lib/app-dialog';
import { productTilePalette } from '@/lib/pos-tile-palette';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { PosSearchSheet } from '@/components/pos/PosSearchSheet';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';

import { useNavigation, usePreventRemove, type NavigationAction } from '@react-navigation/native';
import { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Appbar, Menu } from 'react-native-paper';
import { mergeEditableAddons, mergeEditableRemovals } from '@/components/pos/pos-draft';
import { categoryMenuContext, productMenuContext, productTapSkipsCustomization, type ProductMenuContext } from '@/components/pos/pos-navigation';
import { findPosProductConfig, getPosLayoutColumns, isPosTileVisible } from '@/lib/pos-layout-config';
import { WorkspaceHeader, HeaderIconButton, EditorSheet } from '@/components/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import type { Order, OrderItem, OrderItemAddon, PaymentStatus } from '@my-small-business/types';
import { savePosOrder, updatePaymentStatus, updatePosOrder } from '../lib/orders';
import { createCustomerIfNotExists, findCustomerByPhone, normalizeAuPhone, type Customer } from '../lib/customers';
import { recordCouponRedemption, type Coupon } from '../lib/coupons';
import {
  calculateDeliveryFees,
  createStripeCheckoutSession,
  type DeliveryAddressDraft,
  type DeliveryQuoteResult,
} from '../lib/delivery';
import {
  DEFAULT_POS_BUTTON_COLOR,
  DEFAULT_POS_QUICK_ITEM_NOTES,
  DEFAULT_POS_QUICK_ORDER_NOTES,
  PosLayoutData,
} from '../lib/pos-layouts';
import { formatKitchenSectionValue, getOrderNotes, getOrderOptions, isScheduledPreOrder } from '../utils/orderUtils';
import { formatSmartpayError, isSmartpayPaired, processSmartpayCardPayment } from '../lib/smartpay';
import { resolveCashDrawerPrinter } from '../lib/cash-drawer';
import { autoOpenCashDrawerIfEligible, openConfiguredCashDrawer } from '../lib/cash-drawer-dispatch';
import { formatPrinterError } from '../lib/escpos-printer';
import {
  getEditedOrderPaymentAction,
  type EditedOrderPaymentChoice,
} from '../lib/edit-order-payment';
import { getEditedPosOrderPaymentUpdate } from '../lib/order-payment-status';
import { applyRewardPointsToOrder, fetchRewardPointsSettings, type RewardPointsSettings } from '../lib/reward-points';
import {
  computePosFreeItemPromotion,
  restorePosOrderPromotions,
  getFreeItemDisplayName,
  isPromotionActiveNow,
  type PosPromotion,
} from '../lib/pos-promotions';
import {
  buildMarketplacePosOrderDraft,
  type MarketplaceImportMetadata,
} from '../lib/marketplace-pos-order';
import { CallerIdAppbarAction } from '@/components/pos/CallerIdAppbarAction';
import { PosCartPane } from '../components/pos/PosCartPane';
import { useCallerId } from '@/providers/CallerIdListenerProvider';
import { PosDialogs } from '../components/pos/PosDialogs';
import { planProductTap, updateAddedLine } from '../components/pos/pos-draft';
import { PosMenuPane } from '../components/pos/PosMenuPane';
import type { PosCheckoutTab } from '../components/pos/PosCheckoutPanel';
import { usePendingOnlinePaymentsStore } from '../stores/pendingOnlinePaymentsStore';
import { useMarketplacePosDraftStore } from '../stores/marketplacePosDraftStore';
import { styles } from '../components/pos/pos.styles';
import { designTokens as tokens, getPosWorkspaceLayout } from '../lib/redesign';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LIVE_ORDERS_QUERY_KEY } from '../hooks/useLiveOrdersQuery';
import { useAppSettingsQuery } from '../hooks/useAppSettingsQuery';
import { usePosMirrorPublisher } from '../hooks/usePosMirrorPublisher';
import { posCatalogCacheStore } from '../stores/posCatalogCacheStore';
import { usePosCatalog } from '../providers/PosCatalogProvider';
import { getProductCombineSections, productsForCategories } from '../lib/pos-catalog-snapshot';
import { runPosPostSaveMutations } from '../lib/pos-post-save-operations';
import { getMelbourneTodayRange, rankTopSellers } from '../lib/pos-top-sellers';
import { formatDateInMelbourne } from '../lib/report-timezone';
import {
  addonQuantitiesFromAddons,
  buildAddonsFromQuantities,
  changeAddonQuantity as changeSelectionQuantity,
  type AddonQuantities,
} from '../lib/addon-selection';
import { useInstoreCustomerReceiptPrint } from '../providers/instoreCustomerReceiptPrintContext';
import {
  createOrReusePendingInstoreOrder,
  getPendingInstoreOrderLockMessage,
  getPendingInstorePaymentPlan,
  getPendingInstoreRewardPoints,
  type SmartpayCheckoutProgressStage,
  getSmartpayDisplayOrderNumber,
  settlePendingInstorePayment,
} from '../lib/instore-smartpay-checkout';
import type {
  AddonGroup,
  AddonItem,
  CashTenderMode,
  CustomizationData,
  LayoutCategoryButton,
  PosCartItem,
  PosCheckoutPaymentOverride,
  PosInstorePaymentChoice,
  PosPaymentChoice,
  PosThirdPartySource,
  RemovableIngredient,
  SaleCategory,
  SaleProduct,
  TopSellerProduct,
} from './pos.types';

const newLocalId = () => `pos-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const addonTotal = (addons: OrderItemAddon[]) => (
  addons.reduce((sum, addon) => sum + (addon.addon_item_price || 0), 0)
);

const cartItemHasCustomizations = (item: Pick<OrderItem, 'addons' | 'removed_ingredients' | 'comment'>) => (
  (item.addons || []).length > 0
  || (item.removed_ingredients || []).length > 0
  || Boolean(item.comment)
);

const ADDON_GROUP_PALETTE = [
  { backgroundColor: '#eff6ff', borderColor: '#93c5fd', labelColor: '#1d4ed8' },
  { backgroundColor: '#ecfdf5', borderColor: '#86efac', labelColor: '#047857' },
  { backgroundColor: '#fff7ed', borderColor: '#fdba74', labelColor: '#c2410c' },
  { backgroundColor: '#fdf2f8', borderColor: '#f9a8d4', labelColor: '#be185d' },
  { backgroundColor: '#f0fdfa', borderColor: '#5eead4', labelColor: '#0f766e' },
  { backgroundColor: '#fefce8', borderColor: '#fde047', labelColor: '#a16207' },
];

const defaultPickupTime = () => {
  const next = new Date();
  next.setMinutes(next.getMinutes() + 30);
  next.setSeconds(0, 0);
  return next;
};

const addonGroupPalette = (groupId: string) => {
  const hash = groupId.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return ADDON_GROUP_PALETTE[hash % ADDON_GROUP_PALETTE.length];
};

const formatPickupTime = (date: Date) => date.toLocaleString([], {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const formatOrderTime = (date: Date) => date.toLocaleString([], {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const formatDeliveryAddress = (address: DeliveryAddressDraft) => (
  [
    address.address_line1,
    address.address_line2,
    [address.city, address.state, address.postcode].filter(Boolean).join(' '),
  ]
    .filter((part) => Boolean(part && part.trim().length > 0))
    .join(', ')
);

type PosDiscountConfig =
  | { kind: 'none' }
  | { kind: 'percent'; percent: number }
  | { kind: 'fixed'; amount: number }
  | { kind: 'coupon'; code: string; couponId: string; amount: number; title?: string };

const EMPTY_DISCOUNT: PosDiscountConfig = { kind: 'none' };
const DEFAULT_REWARD_POINTS_SETTINGS: RewardPointsSettings = {
  points_per_dollar: 10,
  dollars_per_point: 0.001,
  enabled: true,
};

const normalizeMoney = (value: number) => Number(value.toFixed(2));

const clampDiscountAmount = (amount: number, subtotal: number) => (
  normalizeMoney(Math.max(0, Math.min(subtotal, amount)))
);

const getDiscountAmount = (discount: PosDiscountConfig, subtotal: number) => {
  if (subtotal <= 0) return 0;
  if (discount.kind === 'percent') {
    return clampDiscountAmount(subtotal * (Math.max(0, discount.percent) / 100), subtotal);
  }
  if (discount.kind === 'fixed' || discount.kind === 'coupon') {
    return clampDiscountAmount(discount.amount, subtotal);
  }
  return 0;
};

const getDiscountLabel = (discount: PosDiscountConfig) => {
  if (discount.kind === 'percent') return `${discount.percent}% off`;
  if (discount.kind === 'fixed') return `$${discount.amount.toFixed(2)} off`;
  if (discount.kind === 'coupon') return `Coupon ${discount.code}`;
  return 'No discount';
};

const getDiscountPromotionsApplied = (discount: PosDiscountConfig, amount: number) => {
  if (discount.kind === 'none' || amount <= 0) return [];
  if (discount.kind === 'percent') {
    return [{
      source: 'pos',
      kind: 'percent',
      percent: discount.percent,
      amount,
      label: `${discount.percent}% off`,
    }];
  }
  if (discount.kind === 'coupon') {
    return [{
      source: 'coupon',
      kind: 'coupon',
      code: discount.code,
      coupon_id: discount.couponId,
      amount,
      label: `Coupon ${discount.code}`,
    }];
  }

  return [{
    source: 'pos',
    kind: 'fixed',
    value: discount.amount,
    amount,
    label: `$${discount.amount.toFixed(2)} off`,
  }];
};

const getDiscountConfigFromOrder = (order: Order | null): PosDiscountConfig => {
  if (!order) return EMPTY_DISCOUNT;
  if (order.coupon_code) {
    return {
      kind: 'coupon',
      code: order.coupon_code,
      couponId: '',
      amount: Number(order.coupon_discount ?? 0),
    };
  }
  const promotions = Array.isArray(order.promotions_applied) ? order.promotions_applied : [];
  const firstPromotion = promotions[0] as Record<string, unknown> | undefined;

  if (firstPromotion?.kind === 'percent') {
    const percent = Number(firstPromotion.percent ?? 0);
    if (percent > 0) return { kind: 'percent', percent };
  }

  if (firstPromotion?.kind === 'fixed') {
    const value = Number(firstPromotion.value ?? firstPromotion.amount ?? 0);
    if (value > 0) return { kind: 'fixed', amount: value };
  }

  if ((order.promotion_discount ?? 0) > 0) {
    return { kind: 'fixed', amount: Number(order.promotion_discount) };
  }

  return EMPTY_DISCOUNT;
};

export default function PosScreen() {
  const { snapshot: catalog, status: catalogStatus, error: catalogError, refresh: refreshCatalog } = usePosCatalog();
  const { data: appSettings } = useAppSettingsQuery();
  const { printInstoreCustomerReceipt, printInstoreInstantTicket } = useInstoreCustomerReceiptPrint();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const workspaceBase = getPosWorkspaceLayout(width, fontScale);
  const workspace = workspaceBase;
  const params = useLocalSearchParams<{ 
    orderId?: string | string[]; 
    incomingCallPhone?: string | string[];
    incomingCallName?: string | string[];
    incomingCallCustomerId?: string | string[];
  }>();
  const rawOrderId = params.orderId;
  const orderId = Array.isArray(rawOrderId) ? rawOrderId[0] : rawOrderId;
  const [categories, setCategories] = useState<SaleCategory[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [selectedParentCatId, setSelectedParentCatId] = useState<string | null>(null);
  const [products, setProducts] = useState<SaleProduct[]>([]);
  const [topSellers, setTopSellers] = useState<TopSellerProduct[]>([]);
  const [cartItems, setCartItems] = useState<PosCartItem[]>([]);
  const cartItemsForTap = useRef(cartItems);
  cartItemsForTap.current = cartItems;
  const loadingProducts = false;
  const loadingSearchProducts = false;
  const [loadingTopSellers, setLoadingTopSellers] = useState(false);
  const [topSellerRefreshKey, setTopSellerRefreshKey] = useState(0);
  const [menuLevel, setMenuLevel] = useState<'groups' | 'subgroups' | 'items' | 'addons' | 'checkout' | 'search' | 'quick-list'>('groups');
  const editorMenuContext = useRef<ProductMenuContext | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchVisible, setSearchVisible] = useState(false);
  const [groupQuery, setGroupQuery] = useState('');
  const [productQuery, setProductQuery] = useState('');
  const groupScrollOffset = useRef(0);
  const [editorQuantity, setEditorQuantity] = useState(1);
  const [editorNote, setEditorNote] = useState('');
  const [editorError, setEditorError] = useState<string | null>(null);
  const [itemFeedback, setItemFeedback] = useState('');
  useEffect(() => {
    if (!itemFeedback) return;
    const timer = setTimeout(() => setItemFeedback(''), 1800);
    return () => clearTimeout(timer);
  }, [itemFeedback]);
  const [instorePaymentDialogVisible, setInstorePaymentDialogVisible] = useState(false);
  const [searchProducts, setSearchProducts] = useState<SaleProduct[]>([]);

  const [selectedProduct, setSelectedProduct] = useState<SaleProduct | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editorAddonGroups, setEditorAddonGroups] = useState<AddonGroup[]>([]);
  const [editorAddonQuantities, setEditorAddonQuantities] = useState<AddonQuantities>({});
  const [editorRemovableIngredients, setEditorRemovableIngredients] = useState<RemovableIngredient[]>([]);
  const [editorRemovedIngredientIds, setEditorRemovedIngredientIds] = useState<Record<string, boolean>>({});
  const loadingAddons = false;
  const [noteItemId, setNoteItemId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const { acceptedCall, clearAcceptedCall } = useCallerId();
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerLookupStatus, setCustomerLookupStatus] = useState<'idle' | 'loading' | 'found' | 'new' | 'error'>('idle');
  const [customerLookupError, setCustomerLookupError] = useState<string | null>(null);
  const [rewardPointsSettings, setRewardPointsSettings] = useState<RewardPointsSettings>(DEFAULT_REWARD_POINTS_SETTINGS);
  const [rewardPointsToUse, setRewardPointsToUse] = useState(0);
  const [rewardPointsValue, setRewardPointsValue] = useState(0);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [smartpayPreparing, setSmartpayPreparing] = useState(false);
  const [smartpayProcessing, setSmartpayProcessing] = useState(false);
  const [smartpayProgressStage, setSmartpayProgressStage] = useState<SmartpayCheckoutProgressStage | null>(null);
  const [smartpayDialogMinimized, setSmartpayDialogMinimized] = useState(false);
  const [pendingInstoreSmartpayOrder, setPendingInstoreSmartpayOrder] = useState<Order | null>(null);
  const [smartpayApprovedOrderId, setSmartpayApprovedOrderId] = useState<string | null>(null);
  const [smartpayPaired, setSmartpayPaired] = useState(false);
  const [cashTenderMode, setCashTenderMode] = useState<CashTenderMode | null>(null);
  const [openingCashDrawer, setOpeningCashDrawer] = useState(false);
  const configuredCashDrawerPrinter = useMemo(
    () => (appSettings ? resolveCashDrawerPrinter(appSettings) : null),
    [appSettings]
  );

  const handleManualOpenCashDrawer = useCallback(async () => {
    if (openingCashDrawer) return;
    setOpeningCashDrawer(true);
    try {
      await openConfiguredCashDrawer(appSettings);
    } catch (error) {
      Alert.alert('Cash drawer', formatPrinterError(error));
    } finally {
      setOpeningCashDrawer(false);
    }
  }, [openingCashDrawer, appSettings]);
  const cashTenderConfirmedRef = useRef(false);
  const [isPreOrder, setIsPreOrder] = useState(false);
  const [scheduledPickupAt, setScheduledPickupAt] = useState<Date>(defaultPickupTime);
  const [showPickupPicker, setShowPickupPicker] = useState(false);
  const [pickupPickerMode, setPickupPickerMode] = useState<'date' | 'time'>('date');
  const [thirdPartySource, setThirdPartySource] = useState<PosThirdPartySource>('Uber Eats');
  const [thirdPartyCustomerName, setThirdPartyCustomerName] = useState('');
  const [thirdPartyExternalOrderId, setThirdPartyExternalOrderId] = useState('');
  const [thirdPartyOrderAt, setThirdPartyOrderAt] = useState<Date>(new Date());
  const [marketplaceImportMetadata, setMarketplaceImportMetadata] = useState<MarketplaceImportMetadata | null>(null);
  const [showThirdPartyOrderAtPicker, setShowThirdPartyOrderAtPicker] = useState(false);
  const [thirdPartyOrderAtPickerMode, setThirdPartyOrderAtPickerMode] = useState<'date' | 'time'>('date');
  const [initialCheckoutTab, setInitialCheckoutTab] = useState<PosCheckoutTab>('pickup');
  const [paymentChoice, setPaymentChoice] = useState<PosPaymentChoice>('no_pay');
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [posLayout, setPosLayout] = useState<PosLayoutData | null>(null);
  const [quickOrderNote, setQuickOrderNote] = useState<string | null>(null);
  const [saltOptionDialogVisible, setSaltOptionDialogVisible] = useState(false);
  const [discountDialogVisible, setDiscountDialogVisible] = useState(false);
  const [orderNoteText, setOrderNoteText] = useState('');
  const [discountConfig, setDiscountConfig] = useState<PosDiscountConfig>(EMPTY_DISCOUNT);
  const [quickListReturnLevel, setQuickListReturnLevel] = useState<'groups' | 'subgroups' | 'items' | 'addons' | 'checkout' | 'search'>('groups');
  const [activePromotions, setActivePromotions] = useState<PosPromotion[]>([]);
  const [promotionClock, setPromotionClock] = useState(0);
  const [promotionsLoaded, setPromotionsLoaded] = useState(false);
  const [selectedFreeItemId, setSelectedFreeItemId] = useState<string | null>(null);
  const [freeItemDialogVisible, setFreeItemDialogVisible] = useState(false);
  const [eligibleFreeItemProducts, setEligibleFreeItemProducts] = useState<SaleProduct[]>([]);
  const upsertPendingOnlinePaymentSession = usePendingOnlinePaymentsStore((state) => state.upsertSession);
  const marketplaceDraft = useMarketplacePosDraftStore((state) => state.draft);
  const clearMarketplaceDraft = useMarketplacePosDraftStore((state) => state.clearDraft);
  const [toolsVisible, setToolsVisible] = useState(false);
  const [phoneViewTab, setPhoneViewTab] = useState<'menu' | 'cart'>('menu');
  const navigation = useNavigation();
  const [allowLeave, setAllowLeave] = useState(false);
  const [exitRequested, setExitRequested] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<NavigationAction | null>(null);
  usePreventRemove(!allowLeave && (cartItems.length > 0 || Boolean(selectedProduct) || smartpayProcessing || creatingOrder), ({ data }) => {
    if (smartpayProcessing || creatingOrder) { Alert.alert('Order in progress', 'Wait for the order or payment outcome before leaving.'); return; }
    Alert.alert('Leave this order?', 'The current order and any unconfirmed item changes will be discarded.', [
      { text: 'Keep ordering', style: 'cancel' },
      { text: 'Discard and leave', style: 'destructive', onPress: () => { setPendingNavigation(data.action); setAllowLeave(true); } },
    ]);
  });
  useEffect(() => {
    if (!allowLeave) return;
    if (pendingNavigation) navigation.dispatch(pendingNavigation);
    else if (exitRequested) router.back();
  }, [allowLeave, exitRequested, navigation, pendingNavigation, router]);
  const leaveAfterSave = () => { setAllowLeave(true); setExitRequested(true); };


  const goHome = () => {

    router.replace('/(drawer)/(tabs)/live-orders');
  };

  const preventPendingCartEdit = useCallback(() => {
    const lockMessage = getPendingInstoreOrderLockMessage(pendingInstoreSmartpayOrder);
    if (!lockMessage) return false;
    Alert.alert(
      'Order already saved',
      `${lockMessage}\n\nWould you like to edit this order instead?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Edit Order',
          onPress: () => {
            if (pendingInstoreSmartpayOrder?.id) {
              setPendingInstoreSmartpayOrder(null);
              router.replace(`/pos?orderId=${pendingInstoreSmartpayOrder.id}`);
            }
          },
        },
      ]
    );
    return true;
  }, [pendingInstoreSmartpayOrder, router]);

  const preventPendingIndependentCheckout = useCallback(() => {
    const lockMessage = getPendingInstoreOrderLockMessage(pendingInstoreSmartpayOrder);
    if (!lockMessage) return false;
    Alert.alert('Settle pending order', lockMessage);
    return true;
  }, [pendingInstoreSmartpayOrder]);

  const setQuickListVisible = (visible: boolean) => {
    if (visible) {
      if (menuLevel !== 'quick-list') setQuickListReturnLevel(menuLevel);
      setMenuLevel('quick-list');
      return;
    }
    setMenuLevel(quickListReturnLevel);
  };

  const openLayoutSettings = () => {
    router.push('/pos-layout-settings');
  };



  useEffect(() => {
    void fetchRewardPointsSettings().then(setRewardPointsSettings);
  }, []);

  useEffect(() => {
    if (!catalog) return;
    setCategories(catalog.categories);
    setSearchProducts(catalog.products);
    setPosLayout(catalog.preferredLayout?.layout ?? null);
  }, [catalog]);

  useEffect(() => {
    if (!catalog) return;
    setActivePromotions(catalog.promotions.filter((promotion) => isPromotionActiveNow(promotion)));
    setPromotionsLoaded(true);
  }, [catalog, promotionClock]);

  useEffect(() => {
    const timer = setInterval(() => setPromotionClock((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (cartItems.length === 0) {
      setMarketplaceImportMetadata(null);
    }
  }, [cartItems.length]);

  useFocusEffect(
    useCallback(() => {
      isSmartpayPaired().then(setSmartpayPaired).catch(() => setSmartpayPaired(false));
    }, [])
  );

  const topLevelCategories = useMemo(
    () => categories.filter((category) => !category.parent_category_id),
    [categories]
  );

  const categoryIdsForLayoutGroup = useCallback((
    layoutCategory: PosLayoutData['categories'][number] | null | undefined,
    fallbackCategoryId: string
  ) => {
    const sourceCategoryIds = layoutCategory?.sourceCategoryIds?.length
      ? layoutCategory.sourceCategoryIds
      : [fallbackCategoryId];
    const childCategoryIds = categories
      .filter((category) => sourceCategoryIds.includes(category.parent_category_id || ''))
      .map((category) => category.id);

    return Array.from(new Set([...sourceCategoryIds, ...childCategoryIds]));
  }, [categories]);

  const activeLayoutCategory = useMemo(
    () => posLayout?.categories.find((category) => category.categoryId === (selectedParentCatId || selectedCatId)) ?? null,
    [posLayout, selectedCatId, selectedParentCatId]
  );

  const childCategoriesForSelectedGroup = useMemo(() => {
    const parentId = selectedParentCatId || selectedCatId;
    if (!parentId) return [];

    const sourceCategoryIds = activeLayoutCategory?.sourceCategoryIds?.length
      ? activeLayoutCategory.sourceCategoryIds
      : [parentId];

    return categories
      .filter((category) => sourceCategoryIds.includes(category.parent_category_id || ''))
      .sort((a, b) => (
        (a.sort_order ?? 0) - (b.sort_order ?? 0)
        || a.name.localeCompare(b.name)
      ));
  }, [activeLayoutCategory, categories, selectedCatId, selectedParentCatId]);

  const layoutTopLevelCategories = useMemo<LayoutCategoryButton[]>(() => {
    const categoriesById = new Map(topLevelCategories.map((category) => [category.id, category]));
    const usedIds = new Set<string>();
    const hiddenSourceIds = new Set(
      (posLayout?.categories || [])
        .filter((category) => category.hideSourceCategories)
        .flatMap((category) => category.sourceCategoryIds?.length ? category.sourceCategoryIds : [category.categoryId])
    );
    const ordered = (posLayout?.categories || [])
      .map((layoutCategory) => {
        if (hiddenSourceIds.has(layoutCategory.categoryId)) return null;
        if (!isPosTileVisible(layoutCategory)) { usedIds.add(layoutCategory.categoryId); return null; }
        const sourceCategoryIds = layoutCategory.sourceCategoryIds?.length
          ? layoutCategory.sourceCategoryIds
          : [layoutCategory.categoryId];
        const hasExistingSource = sourceCategoryIds.some((categoryId) => categoriesById.has(categoryId));
        if (!hasExistingSource) return null;
        sourceCategoryIds.forEach((categoryId) => usedIds.add(categoryId));
        return {
          id: layoutCategory.categoryId,
          productCount: catalog ? productsForCategories(catalog, sourceCategoryIds).length : 0,
          name: layoutCategory.label || layoutCategory.title || categoriesById.get(sourceCategoryIds[0])?.name || 'Group',
          color: layoutCategory.color || DEFAULT_POS_BUTTON_COLOR,
          showProductsOnTopLevel: Boolean(layoutCategory.showProductsOnTopLevel),
        };
      })
      .filter((category): category is LayoutCategoryButton => Boolean(category));

    return [
      ...ordered,
      ...topLevelCategories
        .filter((category) => !usedIds.has(category.id) && !hiddenSourceIds.has(category.id))
        .map((category) => ({
          id: category.id,
          productCount: catalog ? productsForCategories(catalog, [category.id]).length : 0,
          name: category.name,
          color: DEFAULT_POS_BUTTON_COLOR,
          showProductsOnTopLevel: false,
        })),
    ];
  }, [posLayout, topLevelCategories, catalog]);

  const layoutProducts = useMemo(() => {
    if (!activeLayoutCategory) return products;

    const productsById = new Map(products.map((product) => [product.id, product]));
    const usedIds = new Set<string>();
    const ordered = activeLayoutCategory.products
      .map((layoutProduct) => {
        const product = productsById.get(layoutProduct.productId);
        if (!product) return null;
        usedIds.add(product.id);
        return isPosTileVisible(layoutProduct) ? product : null;
      })
      .filter((product): product is SaleProduct => Boolean(product));

    return [
      ...ordered,
      ...products.filter((product) => !usedIds.has(product.id)),
    ];
  }, [activeLayoutCategory, products]);

  const quickOrderNotes = useMemo(() => {
    const layoutNotes = posLayout?.quickOrderNotes?.filter((note) => note.trim().length > 0);
    return layoutNotes && layoutNotes.length > 0 ? layoutNotes : DEFAULT_POS_QUICK_ORDER_NOTES;
  }, [posLayout]);
  const quickItemNotes = useMemo(() => {
    const layoutNotes = posLayout?.quickItemNotes?.filter((note) => note.trim().length > 0);
    return layoutNotes && layoutNotes.length > 0 ? layoutNotes : DEFAULT_POS_QUICK_ITEM_NOTES;
  }, [posLayout]);

  const orderOptions = useMemo(() => (
    getOrderOptions({
      order_options: quickOrderNote,
      special_instructions: orderNoteText,
    }).join(',') || null
  ), [orderNoteText, quickOrderNote]);
  const orderSpecialInstructions = useMemo(() => (
    getOrderNotes({ special_instructions: orderNoteText })
  ), [orderNoteText]);

  const productButtonColor = (productId: string) => (
    activeLayoutCategory?.products.find((product) => product.productId === productId)?.color
  );

  const getProductGroupSection = useCallback((product: Pick<SaleProduct, 'sale_category_id' | 'sub_category_id'>) => {
    const subCategorySection = categories.find((category) => category.id === product.sub_category_id)?.section;
    if (subCategorySection) return subCategorySection;
    return categories.find((category) => category.id === product.sale_category_id)?.section || null;
  }, [categories]);

  const lastTopSellerFetchAtRef = useRef(0);
  const TOP_SELLER_COOLDOWN_MS = 15 * 60 * 1000;

  const invalidateTopSellers = (force = false) => {
    const now = Date.now();
    if (!force && now - lastTopSellerFetchAtRef.current < TOP_SELLER_COOLDOWN_MS) {
      return;
    }
    posCatalogCacheStore.getState().clearTopSellers();
    setTopSellerRefreshKey((key) => key + 1);
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleTopSellerRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; invalidateTopSellers(); }, 5000);
    };
    const channel = supabase
      .channel('pos-top-sellers-refresh')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, scheduleTopSellerRefresh)
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    let day = formatDateInMelbourne(new Date());
    const timer = setInterval(() => {
      const nextDay = formatDateInMelbourne(new Date());
      if (nextDay !== day) { day = nextDay; invalidateTopSellers(true); }
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const loadTopSellersToday = async () => {
    if (!catalog) return;
    const cachedTopSellers = posCatalogCacheStore.getState().getTopSellers();
    if (cachedTopSellers) {
      lastTopSellerFetchAtRef.current = Date.now();
      const current = cachedTopSellers.flatMap((seller) => {
        const product = catalog?.productsById.get(seller.id);
        return product ? [{ ...product, total_quantity_sold: seller.total_quantity_sold, total_orders: seller.total_orders }] : [];
      });
      setTopSellers(current);
      return;
    }

    setLoadingTopSellers(true);

    const { startIso, endIso } = getMelbourneTodayRange(new Date());
    const cacheTtl = Math.max(1, new Date(endIso).getTime() - Date.now());

    const { data: orderItems, error: orderItemsError } = await supabase
      .from('order_items')
      .select('product_id, quantity, order_id, orders!inner(created_at, order_status)')
      .not('product_id', 'is', null)
      .gte('orders.created_at', startIso)
      .lt('orders.created_at', endIso);

    if (orderItemsError) {
      setLoadingTopSellers(false);
      return;
    }

    const rankedSales = rankTopSellers((orderItems || []).map((item: any) => {
      const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
      return {
        productId: item.product_id,
        quantity: item.quantity,
        orderId: item.order_id,
        orderStatus: order?.order_status ?? null,
      };
    }));

    if (rankedSales.length === 0) {
      posCatalogCacheStore.getState().setTopSellers([], cacheTtl);
      setTopSellers([]);
      setLoadingTopSellers(false);
      return;
    }

    const productsById = catalog?.productsById ?? new Map<string, SaleProduct>();
    const nextTopSellers = rankedSales
      .map((sales) => {
        const product = productsById.get(sales.productId);
        if (!product || !sales) return null;
        return {
          ...product,
          total_quantity_sold: sales.quantitySold,
          total_orders: sales.orderCount,
        };
      })
      .filter((product): product is TopSellerProduct => Boolean(product));

    posCatalogCacheStore.getState().setTopSellers(nextTopSellers, cacheTtl);
    lastTopSellerFetchAtRef.current = Date.now();
    setTopSellers(nextTopSellers);
    setLoadingTopSellers(false);
  };

  useEffect(() => {
    if (menuLevel === 'groups') {
      void loadTopSellersToday();
    }
  }, [catalog, menuLevel, topSellerRefreshKey]);

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const visibleProducts = searchProducts.filter(product => isPosTileVisible(findPosProductConfig(posLayout, product.id)));
    if (!query) return visibleProducts.slice(0, 24);

    return visibleProducts
      .filter((product) => (
        product.name.toLowerCase().includes(query)
        || product.search_term?.toLowerCase().includes(query)
      ))
      .slice(0, 24);
  }, [searchProducts, searchQuery, posLayout]);

  const quickAccessProducts = useMemo(() => {
    if (!posLayout) return [];

    const catalogProducts = searchProducts;
    if (catalogProducts.length === 0) return [];

    const productsById = new Map(catalogProducts.map((product) => [product.id, product]));
    const seenProductIds = new Set<string>();

    return posLayout.categories
      .filter(isPosTileVisible).flatMap((category) => category.products)
      .map((layoutProduct) => {
        if (!layoutProduct.showOnQuickList || !isPosTileVisible(layoutProduct)) return null;
        if (seenProductIds.has(layoutProduct.productId)) return null;
        seenProductIds.add(layoutProduct.productId);
        return productsById.get(layoutProduct.productId) ?? null;
      })
      .filter((product): product is SaleProduct => Boolean(product));
  }, [posLayout, searchProducts]);

  useEffect(() => {
    if (!selectedCatId || menuLevel !== 'items') return;

    const selectProducts = () => {
      const categoryIds = selectedParentCatId
        ? [selectedCatId]
        : categoryIdsForLayoutGroup(activeLayoutCategory, selectedCatId);
      if (categoryIds.length === 0) {
        setProducts([]);
        return;
      }
      if (!catalog) return;
      const nextProducts = productsForCategories(catalog, categoryIds);
      setProducts(nextProducts);
    };

    selectProducts();
  }, [catalog, activeLayoutCategory, categoryIdsForLayoutGroup, menuLevel, selectedCatId, selectedParentCatId]);

  useEffect(() => {
    const loadOrder = async () => {
      if (!orderId) return;
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*, order_item_addons(*))')
        .eq('id', orderId)
        .single();

      if (error) {
        Alert.alert('Order', error.message);
        return;
      }

      const order = data as any;
      if (order.payment_status === 'paid') {
        Alert.alert('Edit Order', 'Paid orders cannot be edited.', [
          { text: 'OK', onPress: () => router.back() },
        ]);
        return;
      }

      const items: PosCartItem[] = (order.order_items || []).map((item: any) => ({
        ...item,
        base_price: Number(item.base_price || 0),
        override_price: item.override_price == null ? null : Number(item.override_price),
        quantity: Number(item.quantity || 1),
        subtotal: Number(item.subtotal || 0),
        removed_ingredients: item.removed_ingredients || [],
        addons: item.order_item_addons || [],
      }));
      const restoredPromotions = restorePosOrderPromotions(order as Order, items);
      setEditingOrder(order as Order);
      setCartItems(restoredPromotions.items);
      setSelectedFreeItemId(restoredPromotions.selectedFreeItemId);
      setCustomerPhone(order.customer_phone || '');
      setCustomerName(order.customer_name || '');
      setRewardPointsToUse(Number(order.reward_points_used ?? 0));
      setRewardPointsValue(Number(order.reward_points_value ?? 0));
      setQuickOrderNote(getOrderOptions(order)[0] || null);
      setOrderNoteText(getOrderNotes(order) || '');
      setDiscountConfig(getDiscountConfigFromOrder({
        ...order,
        promotion_discount: restoredPromotions.promotionDiscount,
        promotions_applied: restoredPromotions.promotionsApplied,
      } as Order));
      setPaymentChoice(
        order.payment_status !== 'paid'
          ? 'no_pay'
          : order.payment_method_detail?.toLowerCase() === 'cash'
            ? 'cash'
            : order.payment_method_detail?.toLowerCase() === 'card' ||
              order.payment_method_detail?.toLowerCase() === 'smartpay'
              ? 'card'
              : 'no_pay'
      );
      setIsPreOrder(isScheduledPreOrder(order, Date.now(), 0));
      if (order.scheduled_pickup_at) {
        const pickupAt = new Date(order.scheduled_pickup_at);
        if (Number.isFinite(pickupAt.getTime())) {
          setScheduledPickupAt(pickupAt);
        }
      }
    };

    void loadOrder();
  }, [orderId, router]);

  useEffect(() => {
    if (orderId || !marketplaceDraft) return;

    let cancelled = false;

    const importMarketplaceDraft = async () => {
      try {
        const draft = await buildMarketplacePosOrderDraft(marketplaceDraft.orderDetail);
        if (cancelled) return;

        if (draft.cartItems.length === 0) {
          Alert.alert('Marketplace', `None of the ${draft.metadata.source} items matched the POS catalog.`);
          clearMarketplaceDraft();
          return;
        }

        setCartItems(draft.cartItems);
        setCustomerPhone('');
        setCustomerName(draft.customerName);
        setSelectedCustomer(null);
        setCustomerLookupStatus('idle');
        setCustomerLookupError(null);
        setRewardPointsToUse(0);
        setRewardPointsValue(0);
        setQuickOrderNote(null);
        setDiscountConfig(
          draft.discountAmount > 0
            ? { kind: 'fixed', amount: draft.discountAmount }
            : EMPTY_DISCOUNT
        );
        setThirdPartySource(draft.metadata.source);
        setThirdPartyCustomerName(draft.customerName);
        setThirdPartyExternalOrderId(draft.metadata.externalOrderNumber);
        setThirdPartyOrderAt(draft.requestedAt);
        setMarketplaceImportMetadata(draft.metadata);
        setInitialCheckoutTab('third_party');
        setMenuLevel('checkout');
        setOrderNoteText(draft.orderNotes);
        clearMarketplaceDraft();

        if (draft.unmatchedProducts.length > 0 || draft.unmatchedOptions.length > 0) {
          Alert.alert(
            'Review imported order',
            [
              draft.unmatchedProducts.length > 0
                ? `Items not added: ${draft.unmatchedProducts.join(', ')}`
                : '',
              draft.unmatchedOptions.length > 0
                ? `Modifiers to review: ${draft.unmatchedOptions.join(', ')}`
                : '',
            ].filter(Boolean).join('\n')
          );
        }
      } catch (error) {
        if (cancelled) return;
        Alert.alert(
          'Marketplace',
          error instanceof Error ? error.message : 'Could not build this marketplace order.'
        );
        clearMarketplaceDraft();
      }
    };

    void importMarketplaceDraft();

    return () => {
      cancelled = true;
    };
  }, [
    clearMarketplaceDraft,
    marketplaceDraft,
    orderId,
  ]);

  useEffect(() => {
    const phone = customerPhone.trim();
    if (!phone) {
      setSelectedCustomer(null);
      setCustomerLookupStatus('idle');
      setCustomerLookupError(null);
      return;
    }

    if (phone.length < 6) {
      setSelectedCustomer(null);
      setCustomerLookupStatus('idle');
      setCustomerLookupError(null);
      return;
    }

    let cancelled = false;
    setCustomerLookupStatus('loading');
    setCustomerLookupError(null);

    const timer = setTimeout(() => {
      findCustomerByPhone(phone).then((result) => {
        if (cancelled) return;

        if (result.error) {
          setSelectedCustomer(null);
          setCustomerLookupStatus('error');
          setCustomerLookupError(result.error);
          return;
        }

        if (result.data) {
          setSelectedCustomer(result.data);
          setCustomerLookupStatus('found');
          setCustomerName(result.data.name || '');
          return;
        }

        setSelectedCustomer(null);
        setCustomerLookupStatus('new');
      });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [customerPhone]);

  const handleCustomerPhoneChange = useCallback((value: string) => {
    setCustomerPhone(value);
    setSelectedCustomer(null);
    setRewardPointsToUse(0);
    setRewardPointsValue(0);
    if (customerLookupStatus === 'found') {
      setCustomerName('');
    }
  }, [customerLookupStatus]);

  const handleCustomerNameChange = useCallback((value: string) => {
    setCustomerName(value);
  }, []);

  const handleSelectCustomer = useCallback((customer: Customer) => {
    const normalizedPhone = customer.phone ? normalizeAuPhone(customer.phone) : '';
    setSelectedCustomer({ ...customer, phone: normalizedPhone });
    setCustomerPhone(normalizedPhone);
    setCustomerName(customer.name ?? '');

    // Force hide lookup/found feedback to not distract once selected
    setCustomerLookupError(null);
    setCustomerLookupStatus('found');
  }, []);

  // Handle Caller ID auto-fill via route params
  useEffect(() => {
    const phoneParam = Array.isArray(params.incomingCallPhone) ? params.incomingCallPhone[0] : params.incomingCallPhone;
    const nameParam = Array.isArray(params.incomingCallName) ? params.incomingCallName[0] : params.incomingCallName;
    const customerIdParam = Array.isArray(params.incomingCallCustomerId) ? params.incomingCallCustomerId[0] : params.incomingCallCustomerId;
    
    if (phoneParam) {
      const normalizedIncomingPhone = normalizeAuPhone(phoneParam);
      setCustomerPhone(normalizedIncomingPhone);
      if (nameParam) {
        setCustomerName(nameParam);
      }
      if (customerIdParam) {
        setSelectedCustomer({ 
          id: customerIdParam, 
          phone: normalizedIncomingPhone, 
          name: nameParam || 'Unknown' 
        } as Customer);
        setCustomerLookupStatus('found');
      }
      
      // Clear the param so it doesn't re-trigger if we clear customer manually
      router.setParams({ incomingCallPhone: '', incomingCallName: '', incomingCallCustomerId: '' });
    }
  }, [params.incomingCallPhone, params.incomingCallName, params.incomingCallCustomerId, router]);

  const handleClearCustomer = useCallback(() => {
    setSelectedCustomer(null);
    setCustomerPhone('');
    setCustomerName('');
    setRewardPointsToUse(0);
    setRewardPointsValue(0);
    setCustomerLookupError(null);
    setCustomerLookupStatus('idle');
  }, []);

  const handleResetToDefaultInstore = useCallback(() => {
    setSelectedCustomer(null);
    setCustomerPhone('');
    setCustomerName('INSTORE');
    setRewardPointsToUse(0);
    setRewardPointsValue(0);
    setCustomerLookupError(null);
    setCustomerLookupStatus('idle');
  }, []);

  useEffect(() => {
    if (menuLevel !== 'checkout' && initialCheckoutTab !== 'pickup') {
      setInitialCheckoutTab('pickup');
    }
  }, [initialCheckoutTab, menuLevel]);

  const applyRewardPointsForSavedOrder = useCallback(async (

    orderIdToApply: string,
    customerUserId?: string | null,
    pointsToApply = rewardPointsToUse,
  ) => {
    if (!orderIdToApply || !customerUserId || pointsToApply <= 0) return;

    const result = await applyRewardPointsToOrder({
      userId: customerUserId,
      orderId: orderIdToApply,
      pointsToUse: pointsToApply,
    });

    if (!result.success) {
      console.warn('Failed to apply reward points to POS order', result.error);
      Alert.alert('Reward points', result.error || 'Failed to apply reward points. The order was still created.');
    }
  }, [rewardPointsToUse]);

  const selectedEditorAddons = useMemo(() => {
    return buildAddonsFromQuantities(editorAddonGroups, editorAddonQuantities);
  }, [editorAddonGroups, editorAddonQuantities]);

  const discountAmount = useMemo(
    () => getDiscountAmount(discountConfig, cartItems.reduce((sum, item) => sum + item.subtotal, 0)),
    [cartItems, discountConfig]
  );
  const cartSubtotal = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.subtotal, 0),
    [cartItems]
  );
  const isMarketplaceManualImport = marketplaceImportMetadata !== null;
  const freeItemPromoTotals = useMemo(
    () => computePosFreeItemPromotion({
      promotions: isMarketplaceManualImport ? [] : activePromotions,
      items: cartItems.map((item) => ({
        id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        base_price: Number(item.base_price || 0),
        quantity: item.quantity,
        subtotal: Number(item.subtotal || 0),
      })),
      cartSubtotal,
      selectedFreeItemId,
    }),
    [activePromotions, cartItems, cartSubtotal, isMarketplaceManualImport, selectedFreeItemId]
  );
  const freeItemPromotion = freeItemPromoTotals.freeItemPromotion;
  const unlockedFreeItemPromotion = freeItemPromoTotals.unlockedFreeItemPromotion;
  const freeItemSelectionRequired = freeItemPromoTotals.freeItemSelectionRequired;
  const freeItemDiscountAmount = freeItemPromoTotals.discountAmount;
  const freeItemAppliedPromotion = freeItemPromoTotals.appliedPromotion;
  const freeItemPromotionTitle = unlockedFreeItemPromotion?.title ?? freeItemPromotion?.promotion.title ?? null;
  const selectedFreeItemName = freeItemPromotion ? getFreeItemDisplayName(freeItemPromotion.promotion, freeItemPromotion.item.product_name) : null;

  const discountLabel = useMemo(
    () => getDiscountLabel(discountConfig),
    [discountConfig]
  );
  const activeDiscountPercent = discountConfig.kind === 'percent'
    ? discountConfig.percent
    : null;
  const rewardPointsBalance = Number(selectedCustomer?.rewardPoints ?? 0);
  const rewardPointsDollarValue = Number((rewardPointsBalance * rewardPointsSettings.dollars_per_point).toFixed(2));

  const maxRewardPointsForOrder = useMemo(() => {
    const currentBalance = Number(selectedCustomer?.rewardPoints ?? 0);
    const dollarsPerPoint = rewardPointsSettings.dollars_per_point;
    if (!rewardPointsSettings.enabled || !selectedCustomer || currentBalance <= 0 || dollarsPerPoint <= 0) return 0;

    const eligibleOrderAmount = Math.max(
      0,
      cartSubtotal
      + (editingOrder?.tax ?? 0)
      + (editingOrder?.delivery_fee ?? 0)
      + (editingOrder?.service_fee ?? 0)
      - discountAmount
      - freeItemDiscountAmount
      - (editingOrder?.coupon_discount ?? 0)
    );

    return Math.min(currentBalance, Math.floor(eligibleOrderAmount / dollarsPerPoint));
  }, [cartSubtotal, discountAmount, editingOrder, freeItemDiscountAmount, rewardPointsSettings, selectedCustomer]);

  const handleToggleRewardPoints = useCallback(() => {
    if (preventPendingCartEdit()) return;
    if (!rewardPointsSettings.enabled || !selectedCustomer) return;
    if (rewardPointsToUse > 0) {
      setRewardPointsToUse(0);
      setRewardPointsValue(0);
      return;
    }

    const nextPoints = maxRewardPointsForOrder;
    setRewardPointsToUse(nextPoints);
    setRewardPointsValue(Number((nextPoints * rewardPointsSettings.dollars_per_point).toFixed(2)));
  }, [maxRewardPointsForOrder, preventPendingCartEdit, rewardPointsSettings, rewardPointsToUse, selectedCustomer]);


  useEffect(() => {
    if (!rewardPointsSettings.enabled || maxRewardPointsForOrder <= 0) {
      setRewardPointsToUse(0);
      setRewardPointsValue(0);
      return;
    }

    setRewardPointsToUse((current) => {
      const next = Math.min(current, maxRewardPointsForOrder);
      setRewardPointsValue(Number((next * rewardPointsSettings.dollars_per_point).toFixed(2)));
      return next;
    });
  }, [maxRewardPointsForOrder, rewardPointsSettings]);

  const promotionsApplied = useMemo(
    () => {
      const manualPromotions = getDiscountPromotionsApplied(discountConfig, discountAmount);
      return freeItemAppliedPromotion ? [...manualPromotions, freeItemAppliedPromotion] : manualPromotions;
    },
    [discountAmount, discountConfig, freeItemAppliedPromotion]
  );

  const totals = useMemo(() => {
    const subtotal = cartSubtotal;
    const tax = editingOrder?.tax ?? 0;
    const total = Math.max(
      0,
      subtotal
      + tax
      + (editingOrder?.delivery_fee ?? 0)
      + (editingOrder?.service_fee ?? 0)
      - discountAmount
      - freeItemDiscountAmount
      - (editingOrder?.coupon_discount ?? 0)
      - rewardPointsValue
    );
    return { subtotal, tax, discount: discountAmount + freeItemDiscountAmount, total };
  }, [cartSubtotal, discountAmount, editingOrder, freeItemDiscountAmount, rewardPointsValue]);

  const buildCheckoutLineItems = useCallback(() => (
    cartItems.map((item) => ({
      name: selectedFreeItemId === item.id && freeItemPromotion?.item.id === item.id
        ? getFreeItemDisplayName(freeItemPromotion.promotion, item.product_name)
        : item.product_name,
      description: item.comment || undefined,
      quantity: item.quantity,
      price: Number((item.subtotal / Math.max(item.quantity, 1)).toFixed(2)),
    }))
  ), [cartItems, freeItemPromotion, selectedFreeItemId]);

  useEffect(() => {
    const eligibleIds = Array.from(new Set(unlockedFreeItemPromotion?.product_ids || []));
    setEligibleFreeItemProducts(eligibleIds.flatMap((id) => {
      const product = catalog?.productsById.get(id);
      return product ? [product] : [];
    }).sort((a, b) => a.name.localeCompare(b.name)));
  }, [unlockedFreeItemPromotion, catalog]);

  useEffect(() => {
    if (!promotionsLoaded || !selectedFreeItemId) return;
    if (pendingInstoreSmartpayOrder) return;
    if (freeItemPromotion) return;

    const stillExists = cartItems.some((item) => item.id === selectedFreeItemId);
    if (!stillExists) {
      setSelectedFreeItemId(null);
      return;
    }

    setCartItems((current) => current.filter((item) => item.id !== selectedFreeItemId));
    setSelectedFreeItemId(null);
    Alert.alert('Free item removed', 'This order no longer qualifies for the free-item promotion.');
  }, [cartItems, freeItemPromotion, pendingInstoreSmartpayOrder, promotionsLoaded, selectedFreeItemId]);

  const selectedRemovedIngredients = useMemo(
    () => editorRemovableIngredients
      .filter((ingredient) => editorRemovedIngredientIds[ingredient.id])
      .map((ingredient) => ingredient.ingredient_name),
    [editorRemovableIngredients, editorRemovedIngredientIds]
  );

  const loadCustomizations = async (
    productId: string,
    selectedAddons: OrderItemAddon[],
    selectedRemovedIngredientsForItem: string[]
  ): Promise<CustomizationData> => {
    const customizations = catalog?.customizations.get(productId) ?? { groups: [], removableIngredients: [] };
    setEditorAddonGroups(customizations.groups);
    setEditorRemovableIngredients(customizations.removableIngredients);
    setEditorAddonQuantities(addonQuantitiesFromAddons(selectedAddons));
    setEditorRemovedIngredientIds(Object.fromEntries(
      customizations.removableIngredients.map((ingredient) => [
        ingredient.id,
        selectedRemovedIngredientsForItem.includes(ingredient.ingredient_name),
      ])
    ));
    return customizations;
  };

  useEffect(() => {
    if (!catalog || !selectedProduct) return;
    const latest = catalog.productsById.get(selectedProduct.id);
    if (latest && latest !== selectedProduct) setSelectedProduct(latest);
    const latestOptions = catalog.customizations.get(selectedProduct.id);
    if (latestOptions) {
      setEditorAddonGroups(latestOptions.groups);
      setEditorRemovableIngredients(latestOptions.removableIngredients);
    }
  }, [catalog]);
  const openCategory = (categoryId: string) => {
    setProductQuery('');
    const context = categoryMenuContext(categoryId, categories, posLayout);
    setSelectedParentCatId(context.parentCategoryId);
    setSelectedCatId(context.categoryId);
    setProducts([]);
    setMenuLevel(context.level);
  };

  const openSubcategory = (categoryId: string) => {
    setSelectedCatId(categoryId);
    setProducts([]);
    setMenuLevel('items');
  };

  const openSearch = () => {
    setSearchQuery('');
    setSearchVisible(true);
  };

  const backToGroups = () => {
    setMenuLevel('groups');
    setSelectedParentCatId(null);
    setSelectedCatId(null);
    setProducts([]);
  };

  const backToSubgroups = () => {
    if (!selectedParentCatId) {
      backToGroups();
      return;
    }
    setMenuLevel('subgroups');
    setSelectedCatId(null);
    setProducts([]);
  };

  const backToItems = () => {
    clearEditor();
    const context = editorMenuContext.current;
    setSelectedParentCatId(context?.parentCategoryId ?? null);
    setSelectedCatId(context?.categoryId ?? null);
    setMenuLevel(context?.categoryId ? 'items' : 'groups');
    setPhoneViewTab('menu');
  };

  const clearEditor = () => {
    setSelectedProduct(null);
    setEditingItemId(null);
    setEditorAddonGroups([]);
    setEditorAddonQuantities({});
    setEditorRemovableIngredients([]);
    setEditorRemovedIngredientIds({});
    setEditorError(null);
  };
  const cancelEditor = () => backToItems();


  const openCheckout = () => {
    setMenuLevel('checkout');
    if (isPhoneLayout) {
      setPhoneViewTab('cart');
    }

  };


  const buildCartItem = (
    product: SaleProduct,
    quantity: number,
    addons: OrderItemAddon[],
    comment: string,
    removedIngredients: string[],
    overridePrice: number | null = null
  ): PosCartItem => ({
    id: newLocalId(),
    pos_group_name: activeLayoutCategory?.title || categories.find((category) => category.id === product.sale_category_id || category.id === product.sub_category_id)?.name || 'Menu',
    order_id: '',
    product_id: product.id,
    product_name: product.name,
    product_description: product.description,
    product_image_url: product.image_url,
    base_price: product.sale_price,
    override_price: overridePrice,
    quantity,
    subtotal: overridePrice ?? (product.sale_price + addonTotal(addons)) * quantity,
    section: formatKitchenSectionValue(
      product.section,
      addons,
      getProductGroupSection(product),
      catalog ? getProductCombineSections(catalog, product) : undefined,
      {
        productName: product.name,
        categoryName: categories.find((c) => c.id === product.sale_category_id || c.id === product.sub_category_id)?.name,
        hasIngredients: Boolean(catalog?.productIncludesByParentId.get(product.id)?.length),
        ingredients: catalog?.productIncludesByParentId.get(product.id),
      }
    ),
    removed_ingredients: removedIngredients,
    comment: comment.trim() || null,
    created_at: new Date().toISOString(),
    addons,
    pos_updated_at: Date.now(),
  });

  const getPosCartItemDisplayName = useCallback((item: Pick<PosCartItem, 'id' | 'product_name'>) => (
    selectedFreeItemId === item.id && freeItemPromotion?.item.id === item.id
      ? getFreeItemDisplayName(freeItemPromotion.promotion, item.product_name)
      : item.product_name
  ), [freeItemPromotion, selectedFreeItemId]);

  const mirrorCartInput = useMemo(() => ({
    items: [...cartItems]
      .sort((a, b) => (b.pos_updated_at || 0) - (a.pos_updated_at || 0))
      .map((item) => {
        const customizations: { label: string }[] = [];
        if (item.addons && item.addons.length > 0) {
          item.addons.forEach(a => customizations.push({ label: a.addon_item_name }));
        }
        if (item.removed_ingredients && item.removed_ingredients.length > 0) {
          item.removed_ingredients.forEach(ri => customizations.push({ label: `No ${ri}` }));
        }
        if (item.comment) {
          customizations.push({ label: `Note: ${item.comment}` });
        }
        return {
          id: item.id,
          name: getPosCartItemDisplayName(item),
          quantity: item.quantity,
          unitPrice: Number((item.subtotal / Math.max(item.quantity, 1)).toFixed(2)),
          lineTotal: item.subtotal,
          customizations: customizations.length > 0 ? customizations : undefined,
        };
      }),
    subtotal: totals.subtotal,
    discount: discountAmount + freeItemDiscountAmount + rewardPointsValue,
    total: totals.total,
  }), [
    cartItems,
    discountAmount,
    freeItemDiscountAmount,
    getPosCartItemDisplayName,
    rewardPointsValue,
    totals.subtotal,
    totals.total,
  ]);
  const { clearMirrorAfterCheckout } = usePosMirrorPublisher(mirrorCartInput);

  useEffect(() => {
    return () => {
      void clearMirrorAfterCheckout();
    };
  }, [clearMirrorAfterCheckout]);

  const handleSelectFreeItem = useCallback((product: SaleProduct) => {
    if (preventPendingCartEdit()) return;
    if (selectedFreeItemId) {
      setCartItems((current) => current.filter((item) => item.id !== selectedFreeItemId));
      setSelectedFreeItemId(null);
    }

    const newItem = buildCartItem(product, 1, [], '', []);
    setCartItems((current) => [...current, newItem]);
    setSelectedFreeItemId(newItem.id);
    setFreeItemDialogVisible(false);
  }, [buildCartItem, preventPendingCartEdit, selectedFreeItemId]);

  const quickAddProduct = async (
    product: SaleProduct,
    options: { skipCustomization?: boolean; forcePlainAdd?: boolean } = {}
  ) => {
    if (preventPendingCartEdit()) return;
    const added = buildCartItem(product, 1, [], '', []);
    const currentCart = cartItemsForTap.current;
    const plan = planProductTap(currentCart, added, selectedFreeItemId);
    cartItemsForTap.current = plan.items;
    setCartItems(plan.items);
    setItemFeedback(`${product.name} added to order`);
    if (!plan.inserted && editingItemId === plan.lineId) setEditorQuantity(plan.items.find((item) => item.id === plan.lineId)!.quantity);
    if (!plan.inserted || options.forcePlainAdd) return;
    const customizedCopy = currentCart.some((item) => item.product_id === product.id && cartItemHasCustomizations(item));
    const skipLayoutCustomization = productTapSkipsCustomization(product, categories, posLayout, selectedParentCatId || selectedCatId);
    if (!skipLayoutCustomization && (!options.skipCustomization || customizedCopy) && catalog?.customizableIds.has(product.id)) {
      editorMenuContext.current = productMenuContext(product, categories, posLayout, selectedParentCatId || selectedCatId);
      setQuickListVisible(false);
      setSearchVisible(false);
      setSelectedProduct(product);
      setEditingItemId(plan.lineId);
      setEditorQuantity(1);
      setEditorNote('');
      setEditorError(null);
      setMenuLevel('addons');
      await loadCustomizations(product.id, [], []);
    }
  };

  const openCartItemEditor = (item: PosCartItem) => {
    if (preventPendingCartEdit()) return;
    if (!item.product_id) {
      setNoteItemId(item.id);
      setNoteDraft(item.comment ?? '');
      return;
    }
    setQuickListVisible(false);

    const catalogProduct = catalog?.productsById.get(item.product_id) ?? [...products, ...searchProducts, ...topSellers].find((product) => product.id === item.product_id);
    const product: SaleProduct = {
      id: item.product_id,
      name: item.product_name,
      description: item.product_description,
      section: catalogProduct?.section ?? item.section,
      search_term: null,
      sale_price: item.base_price,
      image_url: item.product_image_url,
      sale_category_id: catalogProduct?.sale_category_id ?? null,
      sub_category_id: catalogProduct?.sub_category_id ?? null,
      sort_order: null,
      is_active: true,
    };

    editorMenuContext.current = productMenuContext(product, categories, posLayout, selectedParentCatId || selectedCatId);
    setSelectedProduct(product);
    setEditingItemId(item.id);
    setEditorQuantity(item.quantity);
    setEditorNote(item.comment || '');
    setEditorError(null);
    setPhoneViewTab('menu');
    setEditorAddonGroups([]);
    setEditorRemovableIngredients([]);
    setEditorRemovedIngredientIds({});
    setMenuLevel('addons');
    void loadCustomizations(item.product_id, item.addons || [], item.removed_ingredients || []);
  };

  const updateEditorLine = (changes: { quantity?: number; note?: string; quantities?: Record<string, number>; removedIds?: Record<string, boolean>; addonGroupId?: string }) => {
    if (preventPendingCartEdit() || !selectedProduct || !editingItemId) return;
    const quantity = changes.quantity ?? editorQuantity;
    const note = changes.note ?? editorNote;
    setCartItems((current) => {
      const line = current.find(item => item.id === editingItemId);
      if (!line) return current;
      const group = editorAddonGroups.find(group => group.id === changes.addonGroupId);
      const addons = changes.quantities && group
        ? mergeEditableAddons(line.addons || [], buildAddonsFromQuantities([group], changes.quantities), group.items.map(item => item.id))
        : line.addons || [];
      const removed = changes.removedIds
        ? mergeEditableRemovals(line.removed_ingredients || [], editorRemovableIngredients.filter(ingredient => changes.removedIds![ingredient.id]).map(ingredient => ingredient.ingredient_name), editorRemovableIngredients.map(ingredient => ingredient.ingredient_name))
        : line.removed_ingredients || [];
      const configured = buildCartItem(selectedProduct, quantity, addons, note, removed);
      return updateAddedLine(current, editingItemId, { quantity, addons, comment: note.trim() || null, removed_ingredients: removed, section: configured.section }, Date.now());
    });
    setEditorError(null);
  };
  const changeEditorQuantity = (quantity: number) => { setEditorQuantity(quantity); updateEditorLine({ quantity }); };
  const changeEditorNote = (note: string) => { setEditorNote(note); updateEditorLine({ note }); };
  const confirmEditor = () => backToItems();

  const removeCartItem = (id: string) => {
    if (preventPendingCartEdit()) return;
    if (selectedProduct && editingItemId === id) clearEditor();
    if (menuLevel === 'addons') backToItems();
    if (selectedFreeItemId === id) {
      setSelectedFreeItemId(null);
    }
    setCartItems((prev) => prev.filter((item) => item.id !== id));
  };

  const openNoteEditor = (item: PosCartItem) => {
    if (preventPendingCartEdit()) return;
    setNoteItemId(item.id);
    setNoteDraft(item.comment ?? '');
  };

  const closeNoteEditor = () => {
    setNoteItemId(null);
    setNoteDraft('');
  };

  const saveNote = () => {
    if (preventPendingCartEdit()) return;
    if (!noteItemId) return;
    const normalizedNote = noteDraft.trim();
    if (noteItemId === editingItemId) setEditorNote(normalizedNote);
    setCartItems((prev) => prev.map((item) => (
      item.id === noteItemId
        ? { ...item, comment: normalizedNote || null, pos_updated_at: Date.now() }
        : item
    )));
    closeNoteEditor();
  };

  const openPickupPicker = (mode: 'date' | 'time') => {
    setPickupPickerMode(mode);
    setShowPickupPicker(true);
  };

  const handlePickupPickerChange = (_event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS !== 'ios') setShowPickupPicker(false);
    if (!date) return;
    setScheduledPickupAt(date);
  };

  const openThirdPartyOrderAtPicker = (mode: 'date' | 'time') => {
    setThirdPartyOrderAtPickerMode(mode);
    setShowThirdPartyOrderAtPicker(true);
  };

  const handleThirdPartyOrderAtPickerChange = (_event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS !== 'ios') setShowThirdPartyOrderAtPicker(false);
    if (!date) return;
    setThirdPartyOrderAt(date);
  };

  const [clearDraftVisible, setClearDraftVisible] = useState(false);
  const clearDraft = () => {
    if (orderId || preventPendingCartEdit()) return;
    setClearDraftVisible(false);
    setCartItems([]); clearEditor(); setSelectedFreeItemId(null); setQuickOrderNote(null); setOrderNoteText(''); setDiscountConfig(EMPTY_DISCOUNT); setRewardPointsToUse(0); setRewardPointsValue(0); setMarketplaceImportMetadata(null); backToGroups();
  };
  const handleClearCart = () => {
    if (orderId) return;
    if (preventPendingCartEdit()) return;

    if (cartItems.length === 0) return;
    setClearDraftVisible(true);
  };

  const resetPosForNextOrder = useCallback(() => {
    setPhoneViewTab('menu');
    setCartItems([]);

    setCustomerPhone('');
    setCustomerName('');
    setSelectedCustomer(null);
    setRewardPointsToUse(0);
    setRewardPointsValue(0);
    setMarketplaceImportMetadata(null);
    setCustomerLookupStatus('idle');
    setCustomerLookupError(null);
    setSelectedFreeItemId(null);
    setIsPreOrder(false);
    setScheduledPickupAt(defaultPickupTime());
    setPaymentChoice('no_pay');
    setQuickOrderNote(null);
    setOrderNoteText('');
    setDiscountConfig(EMPTY_DISCOUNT);
    setSelectedProduct(null);
    setEditingItemId(null);
    setEditorAddonGroups([]);
    setEditorAddonQuantities({});
    setEditorRemovableIngredients([]);
    setEditorRemovedIngredientIds({});
    setSearchQuery('');
    setSearchVisible(false);
    setMenuLevel('groups');
    setSelectedParentCatId(null);
    setSelectedCatId(null);
    setProducts([]);
  }, []);

  const handleThirdPartySourceChange = (value: PosThirdPartySource) => {
    if (value === thirdPartySource) return;
    setThirdPartySource(value);
    setMarketplaceImportMetadata(null);
  };

  const handleThirdPartyExternalOrderIdChange = (value: string) => {
    if (value === thirdPartyExternalOrderId) return;
    setThirdPartyExternalOrderId(value);
    setMarketplaceImportMetadata(null);
  };

  const updateQuantity = (id: string, delta: number) => {
    if (preventPendingCartEdit()) return;
    const currentItem = cartItems.find((item) => item.id === id);
    if (selectedProduct && editingItemId === id && currentItem) {
      if (currentItem.quantity + delta <= 0) removeCartItem(id);
      else changeEditorQuantity(currentItem.quantity + delta);
      return;
    }
    if (menuLevel === 'addons' && currentItem && currentItem.quantity + delta <= 0) {
      backToItems();
    }

    const shouldClearSelectedFreeItem = selectedFreeItemId === id && (currentItem?.quantity ?? 0) + delta <= 0;
    if (shouldClearSelectedFreeItem) {
      setSelectedFreeItemId(null);
    }

    setCartItems((prev) => prev
      .map((item) => {
        if (item.id !== id) return item;
        const nextQuantity = item.quantity + delta;
        if (nextQuantity <= 0) {
          return null;
        }
        return {
          ...item,
          quantity: nextQuantity,
          override_price: null,
          subtotal: (item.base_price + addonTotal(item.addons || [])) * nextQuantity,
          pos_updated_at: Date.now(),
        };
      })
      .filter((item): item is PosCartItem => Boolean(item)));
  };

  const changeEditorAddonQuantity = (group: AddonGroup, item: AddonItem, delta: number) => {
    const next = changeSelectionQuantity(editorAddonQuantities, group, item, delta);
    setEditorAddonQuantities(next);
    updateEditorLine({ quantities: next, addonGroupId: group.id });
  };

  const toggleRemovedIngredient = (ingredientId: string) => {
    const next = { ...editorRemovedIngredientIds, [ingredientId]: !editorRemovedIngredientIds[ingredientId] };
    setEditorRemovedIngredientIds(next);
    updateEditorLine({ removedIds: next });
  };

  const handleCheckout = async (paymentOverride?: PosCheckoutPaymentOverride) => {
    if (preventPendingIndependentCheckout()) return;
    if (freeItemSelectionRequired) {
      setFreeItemDialogVisible(true);
      Alert.alert('Free item available', 'Please choose the free promotion item before checkout.');
      return;
    }

    const phone = customerPhone.trim() ? normalizeAuPhone(customerPhone) : '';
    const name = customerName.trim();
    const isEditingExistingOrder = Boolean(orderId);
    const finalPaymentChoice = paymentOverride ?? paymentChoice;

    if (!isEditingExistingOrder && !phone) {
      Alert.alert('Checkout', 'Please enter a customer phone number.');
      return;
    }

    if (finalPaymentChoice === 'cash' && !cashTenderConfirmedRef.current) {
      setCashTenderMode('pickup');
      return;
    }

    if (paymentOverride === 'smartpay') {
      if (!smartpayPaired) {
        Alert.alert('SmartPay not paired', 'Pair this POS register with Smartpay before taking SmartPay payments.');
        return;
      }

      try {
        setSmartpayDialogMinimized(false);
        setSmartpayProcessing(true);
        await processSmartpayCardPayment(totals.total);
      } catch (error) {
        console.error('SmartPay checkout payment failed', error);
        Alert.alert('SmartPay payment failed', formatSmartpayError(error));
        setSmartpayProcessing(false);
        return;
      }
    }

    setCreatingOrder(true);
    try {
    const pickupAt = isPreOrder
      ? (scheduledPickupAt.getTime() > Date.now() ? scheduledPickupAt : defaultPickupTime())
      : null;
    let customerId = editingOrder?.user_id ?? null;
    if (phone) {
      const { data: customer, error: customerError } = await createCustomerIfNotExists(phone, name);
      if (customerError) {
        Alert.alert('Customer', customerError);
        return;
      }
      customerId = customer?.id ?? null;
    }

    const paymentStatus: PaymentStatus = finalPaymentChoice === 'no_pay' ? 'pending' : 'paid';
    const existingPaymentDetail = editingOrder?.payment_method_detail ?? null;
    const shouldKeepExistingSmartpay =
      isEditingExistingOrder &&
      finalPaymentChoice === 'card' &&
      existingPaymentDetail?.toLowerCase() === 'smartpay';
    const paymentMethodDetail =
      finalPaymentChoice === 'smartpay' ? 'SmartPay' :
        shouldKeepExistingSmartpay ? existingPaymentDetail :
          finalPaymentChoice === 'card' ? 'Card' :
            finalPaymentChoice === 'cash' ? 'Cash' :
              null;

    const orderPayload = {
      user_id: customerId,
      customer_email: '',
      customer_phone: phone,
      customer_name: name || null,
      payment_method: 'store',
      order_channel: 'phone_pickup',
      payment_method_detail: paymentMethodDetail,
      order_type: 'pickup',
      payment_status: paymentStatus,
      order_status: 'confirmed',
      subtotal: totals.subtotal,
      tax: totals.tax,
      delivery_fee: 0,
      service_fee: 0,
      promotion_discount: discountAmount + freeItemDiscountAmount,
      promotions_applied: promotionsApplied,
      coupon_code: discountConfig.kind === 'coupon' ? discountConfig.code : null,
      coupon_discount: discountConfig.kind === 'coupon' ? discountAmount : 0,
      total: totals.total,
      reward_points_used: rewardPointsToUse || null,
      reward_points_value: rewardPointsValue || null,
      order_options: orderOptions,
      special_instructions: orderSpecialInstructions,
      delivery_address_id: null,
      delivery_address_line1: null,
      delivery_address_line2: null,
      delivery_city: null,
      delivery_state: null,
      delivery_postcode: null,
      delivery_country: null,
      delivery_latitude: null,
      delivery_longitude: null,
      delivery_quote_id: null,
      delivery_quote_amount: null,
      delivery_quote_currency: null,
      delivery_partner_name: null,
      delivery_quote_expires_at: null,
      delivery_eta_minutes: null,
      delivery_provider_id: null,
      delivery_status: null,
      delivery_tracking_url: null,
      delivery_driver_name: null,
      delivery_driver_phone: null,
      delivery_driver_pin: null,
      delivery_vehicle_info: null,
      delivery_instructions: null,
      scheduled_pickup_at: pickupAt ? pickupAt.toISOString() : null,
    } as any;

    const result = orderId
      ? await updatePosOrder(orderId, cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
        ...item,
        product_name: getPosCartItemDisplayName(item),
      })), totals, {
        user_id: customerId,
        customer_phone: phone || (editingOrder?.customer_phone ? normalizeAuPhone(editingOrder.customer_phone) : ''),
        customer_name: name || editingOrder?.customer_name || null,
        payment_method: finalPaymentChoice === 'no_pay' ? (editingOrder?.payment_method ?? 'store') : 'store',
        order_channel: editingOrder?.order_channel ?? 'phone_pickup',
        ...getEditedPosOrderPaymentUpdate(
          editingOrder?.order_status ?? 'pending',
          paymentStatus,
          paymentMethodDetail,
        ),
        order_options: orderOptions,
        special_instructions: orderSpecialInstructions,
        scheduled_pickup_at: pickupAt ? pickupAt.toISOString() : null,
        promotion_discount: discountAmount + freeItemDiscountAmount,
        promotions_applied: promotionsApplied,
        coupon_code: discountConfig.kind === 'coupon' ? discountConfig.code : null,
        coupon_discount: discountConfig.kind === 'coupon' ? discountAmount : 0,
        reward_points_used: rewardPointsToUse || null,
        reward_points_value: rewardPointsValue || null,
      })
      : await savePosOrder(orderPayload, cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
        ...item,
        product_name: getPosCartItemDisplayName(item),
      })));

    if (result.error) {
      Alert.alert('Checkout', result.error);
      return;
    }
    if (result.data?.id) {
      const savedOrderId = result.data.id;
      const failures = await runPosPostSaveMutations({
        coupon: discountConfig.kind === 'coupon' && discountConfig.couponId ? async () => {
          const redemption = await recordCouponRedemption({ couponId: discountConfig.couponId, orderId: savedOrderId, userId: customerId || null });
          if (!redemption.success) throw new Error(redemption.error || 'Coupon redemption failed');
        } : undefined,
        rewards: async () => await applyRewardPointsForSavedOrder(savedOrderId, customerId),
      });
      if (failures.length) Alert.alert('Order saved', `Some post-save updates failed: ${failures.join('; ')}`);
    }
    invalidateTopSellers();
    if (paymentStatus === 'paid' && paymentMethodDetail === 'Cash') {
      void autoOpenCashDrawerIfEligible(paymentStatus, paymentMethodDetail, appSettings);
    }
    if (isEditingExistingOrder) {
      await queryClient.refetchQueries({ queryKey: LIVE_ORDERS_QUERY_KEY });
    }
    await clearMirrorAfterCheckout();
    leaveAfterSave();
    } catch (error) {
      console.error('Checkout failed', error);
      Alert.alert('Checkout', error instanceof Error ? error.message : 'Failed to complete checkout.');
    } finally {
      setCreatingOrder(false);
      setSmartpayProcessing(false);
      cashTenderConfirmedRef.current = false;
    }
  };

  const handleSmartpayInstoreCheckout = async () => {
    if (freeItemSelectionRequired) {
      setFreeItemDialogVisible(true);
      Alert.alert('Free item available', 'Please choose the free promotion item before checkout.');
      return;
    }

    if (orderId) {
      Alert.alert('Edit Order', 'Use Update Order when editing an existing order.');
      return;
    }

    if (cartItems.length === 0 || creatingOrder || smartpayProcessing) return;
    if (!smartpayPaired) {
      Alert.alert('SmartPay not paired', 'Pair this POS register with Smartpay before taking SmartPay payments.');
      return;
    }

    let terminalApproved = Boolean(
      pendingInstoreSmartpayOrder
      && smartpayApprovedOrderId === pendingInstoreSmartpayOrder.id
    );
    let pendingOrderForAttempt = pendingInstoreSmartpayOrder;

    setSmartpayPreparing(true);
    setSmartpayProcessing(true);
    setSmartpayProgressStage(pendingOrderForAttempt ? 'awaiting_terminal' : 'creating_order');
    setSmartpayDialogMinimized(false);
    try {
      setCreatingOrder(true);
      let pendingOrder = pendingOrderForAttempt;

      if (!pendingOrder) {
        const phone = customerPhone.trim() ? normalizeAuPhone(customerPhone) : '';
        const name = customerName.trim();
        let customerId: string | null = null;
        let customerEmail = '';

        if (phone) {
          const { data: customer, error: customerError } = await createCustomerIfNotExists(phone, name);
          if (customerError) {
            Alert.alert('Customer', customerError);
            return;
          }
          customerId = customer?.id ?? null;
          customerEmail = customer?.email ?? '';
        }

        const orderPayload = {
          user_id: customerId,
          customer_email: customerEmail,
          customer_phone: phone,
          customer_name: name || 'INSTORE',
          payment_method: 'store',
          order_channel: 'instore',
          payment_method_detail: 'SmartPay',
          order_type: 'pickup',
          payment_status: 'pending',
          order_status: 'pending_online_payment',
          subtotal: totals.subtotal,
          tax: totals.tax,
          delivery_fee: 0,
          service_fee: 0,
          promotion_discount: discountAmount + freeItemDiscountAmount,
          promotions_applied: promotionsApplied,
          coupon_code: discountConfig.kind === 'coupon' ? discountConfig.code : null,
          coupon_discount: discountConfig.kind === 'coupon' ? discountAmount : 0,
          total: totals.total,
          reward_points_used: rewardPointsToUse || null,
          reward_points_value: rewardPointsValue || null,
          order_options: orderOptions,
          special_instructions: orderSpecialInstructions,
          delivery_address_id: null,
          delivery_address_line1: null,
          delivery_address_line2: null,
          delivery_city: null,
          delivery_state: null,
          delivery_postcode: null,
          delivery_country: null,
          delivery_latitude: null,
          delivery_longitude: null,
          delivery_quote_id: null,
          delivery_quote_amount: null,
          delivery_quote_currency: null,
          delivery_partner_name: null,
          delivery_quote_expires_at: null,
          delivery_eta_minutes: null,
          delivery_provider_id: null,
          delivery_status: null,
          delivery_tracking_url: null,
          delivery_driver_name: null,
          delivery_driver_phone: null,
          delivery_driver_pin: null,
          delivery_vehicle_info: null,
          delivery_instructions: null,
          scheduled_pickup_at: null,
        } as any;

        const pendingResult = await createOrReusePendingInstoreOrder({ savePosOrder }, {
          existingOrder: null,
          orderPayload,
          items: cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
            ...item,
            product_name: getPosCartItemDisplayName(item),
          })),
        });
        pendingOrder = pendingResult.order;
        pendingOrderForAttempt = pendingOrder;
        setPendingInstoreSmartpayOrder(pendingOrder);
        setSmartpayApprovedOrderId(null);
      }

      const paymentPlan = getPendingInstorePaymentPlan(
        pendingOrder,
        smartpayApprovedOrderId,
        'smartpay',
      );
      setCreatingOrder(false);
      setSmartpayPreparing(false);
      setSmartpayDialogMinimized(false);
      setSmartpayProgressStage('awaiting_terminal');
      if (paymentPlan.shouldStartTerminal) {
        await processSmartpayCardPayment(pendingOrder.total);
        terminalApproved = true;
        setSmartpayApprovedOrderId(pendingOrder.id);
      }

      setSmartpayProgressStage('settling_payment');
      const settledOrder = await settlePendingInstorePayment(
        { updatePaymentStatus },
        pendingOrder.id,
        paymentPlan.detail,
      );
      const completedOrder = { ...pendingOrder, ...settledOrder, items: pendingOrder.items };

      if (appSettings?.instoreOrderAutoPrintEnabled !== false) {
        await printInstoreInstantTicket(completedOrder);
      }
      await applyRewardPointsForSavedOrder(
        completedOrder.id,
        completedOrder.user_id,
        getPendingInstoreRewardPoints(completedOrder),
      );
      if (appSettings?.instoreOrderAutoPrintEnabled !== false) {
        await printInstoreCustomerReceipt(completedOrder);
      }
      setPendingInstoreSmartpayOrder(null);
      setSmartpayApprovedOrderId(null);
      invalidateTopSellers();
      await clearMirrorAfterCheckout();
      leaveAfterSave();
    } catch (error) {
      console.error('SmartPay instore payment failed', error);
      Alert.alert(
        terminalApproved ? 'SmartPay approved — save pending' : 'SmartPay payment failed',
        terminalApproved
          ? `The terminal approved this payment, but the order could not be settled. Retry SmartPay to reconcile Order #${getSmartpayDisplayOrderNumber(pendingOrderForAttempt)} without charging again.\n\n${formatSmartpayError(error)}`
          : formatSmartpayError(error),
      );
    } finally {
      setCreatingOrder(false);
      setSmartpayPreparing(false);
      setSmartpayProcessing(false);
      setSmartpayProgressStage(null);
      setSmartpayDialogMinimized(false);
    }
  };

  const confirmDismissSmartpayLock = () => {
    if (!smartpayProcessing) return;

    setSmartpayDialogMinimized(true);
  };

  const handleInstoreCheckout = async (payment: PosInstorePaymentChoice) => {
    if (freeItemSelectionRequired) {
      setFreeItemDialogVisible(true);
      Alert.alert('Free item available', 'Please choose the free promotion item before checkout.');
      return;
    }

    if (orderId) {
      Alert.alert('Edit Order', 'Use Update Order when editing an existing order.');
      return;
    }

    if (cartItems.length === 0) return;

    let pendingPaymentPlan: ReturnType<typeof getPendingInstorePaymentPlan> | null = null;
    if (pendingInstoreSmartpayOrder) {
      try {
        pendingPaymentPlan = getPendingInstorePaymentPlan(
          pendingInstoreSmartpayOrder,
          smartpayApprovedOrderId,
          payment,
        );
      } catch (error) {
        Alert.alert(
          smartpayApprovedOrderId === pendingInstoreSmartpayOrder.id
            ? 'SmartPay payment already approved'
            : 'Order already saved',
          error instanceof Error ? error.message : 'This pending order cannot use that payment option.',
        );
        return;
      }
    }

    if (payment === 'cash' && !cashTenderConfirmedRef.current) {
      setCashTenderMode('instore');
      return;
    }

    if (pendingInstoreSmartpayOrder && pendingPaymentPlan) {
      setCreatingOrder(true);
      try {
        const settledOrder = await settlePendingInstorePayment(
          { updatePaymentStatus },
          pendingInstoreSmartpayOrder.id,
          pendingPaymentPlan.detail,
        );
        const completedOrder = {
          ...pendingInstoreSmartpayOrder,
          ...settledOrder,
          items: pendingInstoreSmartpayOrder.items,
        };

        cashTenderConfirmedRef.current = false;
        if (pendingPaymentPlan.detail === 'Cash') {
          void autoOpenCashDrawerIfEligible('paid', 'Cash', appSettings);
        }
        await applyRewardPointsForSavedOrder(
          completedOrder.id,
          completedOrder.user_id,
          getPendingInstoreRewardPoints(completedOrder),
        );
        if (appSettings?.instoreOrderAutoPrintEnabled !== false) {
          await printInstoreCustomerReceipt(completedOrder);
        }
        setPendingInstoreSmartpayOrder(null);
        setSmartpayApprovedOrderId(null);
        invalidateTopSellers();
        await clearMirrorAfterCheckout();
        leaveAfterSave();
      } catch (error) {
        Alert.alert('Instore Order', error instanceof Error ? error.message : 'Failed to settle in-store payment.');
      } finally {
        setCreatingOrder(false);
      }
      return;
    }

    setCreatingOrder(true);
    try {
    const phone = customerPhone.trim() ? normalizeAuPhone(customerPhone) : '';
    const name = customerName.trim();
    let customerId: string | null = null;
    let customerEmail = '';

    if (phone) {
      const { data: customer, error: customerError } = await createCustomerIfNotExists(phone, name);
      if (customerError) {
        Alert.alert('Customer', customerError);
        return;
      }
      customerId = customer?.id ?? null;
      customerEmail = customer?.email ?? '';
    }

    const paymentStatus: PaymentStatus = payment === 'unpaid' ? 'pending' : 'paid';
    const paymentMethodDetail =
      payment === 'card' ? 'Card' :
        payment === 'cash' ? 'Cash' :
          null;

    const orderPayload = {
      user_id: customerId,
      customer_email: customerEmail,
      customer_phone: phone,
      customer_name: name || 'INSTORE',
      payment_method: 'store',
      order_channel: 'instore',
      payment_method_detail: paymentMethodDetail,
      order_type: 'pickup',
      payment_status: paymentStatus,
      order_status: 'confirmed',
      subtotal: totals.subtotal,
      tax: totals.tax,
      delivery_fee: 0,
      service_fee: 0,
      promotion_discount: discountAmount + freeItemDiscountAmount,
      promotions_applied: promotionsApplied,
      coupon_code: discountConfig.kind === 'coupon' ? discountConfig.code : null,
      coupon_discount: discountConfig.kind === 'coupon' ? discountAmount : 0,
      total: totals.total,
      reward_points_used: rewardPointsToUse || null,
      reward_points_value: rewardPointsValue || null,
      order_options: orderOptions,
      special_instructions: orderSpecialInstructions,
      delivery_address_id: null,
      delivery_address_line1: null,
      delivery_address_line2: null,
      delivery_city: null,
      delivery_state: null,
      delivery_postcode: null,
      delivery_country: null,
      delivery_latitude: null,
      delivery_longitude: null,
      delivery_quote_id: null,
      delivery_quote_amount: null,
      delivery_quote_currency: null,
      delivery_partner_name: null,
      delivery_quote_expires_at: null,
      delivery_eta_minutes: null,
      delivery_provider_id: null,
      delivery_status: null,
      delivery_tracking_url: null,
      delivery_driver_name: null,
      delivery_driver_phone: null,
      delivery_driver_pin: null,
      delivery_vehicle_info: null,
      delivery_instructions: null,
      scheduled_pickup_at: null,
    } as any;

    const result = await savePosOrder(orderPayload, cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
      ...item,
      product_name: getPosCartItemDisplayName(item),
    })));

    if (result.error || !result.data?.id) {
      Alert.alert('Instore Order', result.error || 'Failed to create in-store order.');
      return;
    }

    if (paymentStatus === 'paid' && paymentMethodDetail === 'Cash') {
      void autoOpenCashDrawerIfEligible(paymentStatus, paymentMethodDetail, appSettings);
    }

    const postSave = runPosPostSaveMutations({
      coupon: discountConfig.kind === 'coupon' && discountConfig.couponId ? async () => {
        const redemption = await recordCouponRedemption({ couponId: discountConfig.couponId, orderId: result.data!.id, userId: customerId || null });
        if (!redemption.success) throw new Error(redemption.error || 'Coupon redemption failed');
      } : undefined,
      rewards: () => applyRewardPointsForSavedOrder(result.data!.id, customerId),
    });

    try {
      if (paymentStatus === 'paid') {
        if (appSettings?.instoreOrderAutoPrintEnabled !== false) {
          await printInstoreInstantTicket(result.data);
        }
      }
      const failures = await postSave;
      if (failures.length) Alert.alert('Order saved', `Some post-save updates failed: ${failures.join('; ')}`);
      if (paymentStatus === 'paid') {
        if (appSettings?.instoreOrderAutoPrintEnabled !== false) {
          await printInstoreCustomerReceipt(result.data);
        }
      }
    } catch (error) {
      console.error('Instore checkout post-save work failed', error);
      Alert.alert(
        'Instore Order',
        `Order #${result.data.order_number} was created, but post-save receipt work could not be completed.`,
      );
    }
    invalidateTopSellers();
    await clearMirrorAfterCheckout();
    resetPosForNextOrder();
    leaveAfterSave();
    } catch (error) {
      console.error('Instore checkout failed', error);
      Alert.alert('Instore Order', error instanceof Error ? error.message : 'Failed to create in-store order.');
    } finally {
      setCreatingOrder(false);
      cashTenderConfirmedRef.current = false;
    }
  };

  const handleThirdPartyCheckout = async () => {
    if (preventPendingIndependentCheckout()) return;
    if (freeItemSelectionRequired) {
      setFreeItemDialogVisible(true);
      Alert.alert('Free item available', 'Please choose the free promotion item before checkout.');
      return;
    }

    if (orderId) {
      Alert.alert('Edit Order', 'Third-party checkout is only available for new POS orders right now.');
      return;
    }

    if (cartItems.length === 0) return;

    const externalOrderNumber = thirdPartyExternalOrderId.trim();
    const marketplaceCustomerName = thirdPartyCustomerName.trim();
    if (!externalOrderNumber) {
      Alert.alert('Third-party order', 'Please enter the external order ID.');
      return;
    }

    setCreatingOrder(true);

    try {
      const importedMarketplaceOrder = marketplaceImportMetadata
        && marketplaceImportMetadata.source === thirdPartySource
        && marketplaceImportMetadata.externalOrderNumber === externalOrderNumber
        ? marketplaceImportMetadata
        : null;
      const orderPayload = {
        created_at: importedMarketplaceOrder ? thirdPartyOrderAt.toISOString() : undefined,
        user_id: null,
        customer_email: '',
        customer_phone: externalOrderNumber,
        customer_name: marketplaceCustomerName || thirdPartySource,
        payment_method: 'store',
        order_channel: 'third_party',
        payment_method_detail: thirdPartySource,
        order_type: 'pickup',
        payment_status: 'paid',
        order_status: importedMarketplaceOrder?.orderStatus ?? 'confirmed',
        subtotal: totals.subtotal,
        tax: totals.tax,
        delivery_fee: 0,
        service_fee: 0,
        promotion_discount: discountAmount + freeItemDiscountAmount,
        promotions_applied: promotionsApplied,
        coupon_code: null,
        coupon_discount: 0,
        total: totals.total,
        marketplace_gross_sales: importedMarketplaceOrder?.grossSales ?? (importedMarketplaceOrder ? totals.total : null),
        marketplace_gross_payout: importedMarketplaceOrder?.grossPayout ?? null,
        reward_points_used: null,
        reward_points_value: null,
        order_options: orderOptions,
        special_instructions: orderSpecialInstructions,
        delivery_address_id: null,
        delivery_address_line1: null,
        delivery_address_line2: null,
        delivery_city: null,
        delivery_state: null,
        delivery_postcode: null,
        delivery_country: null,
        delivery_latitude: null,
        delivery_longitude: null,
        delivery_quote_id: null,
        delivery_quote_amount: null,
        delivery_quote_currency: null,
        delivery_partner_name: thirdPartySource,
        external_order_number: externalOrderNumber,
        delivery_quote_expires_at: null,
        delivery_eta_minutes: null,
        delivery_provider_id: null,
        delivery_status: null,
        delivery_tracking_url: null,
        delivery_driver_name: null,
        delivery_driver_phone: null,
        delivery_driver_pin: null,
        delivery_vehicle_info: null,
        delivery_instructions: null,
        scheduled_pickup_at: null,
      } as any;

      const result = await savePosOrder(orderPayload, cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
        ...item,
        product_name: getPosCartItemDisplayName(item),
      })));

      if (result.error) {
        Alert.alert('Third-party order', result.error);
        return;
      }

      setThirdPartyExternalOrderId('');
      setThirdPartyCustomerName('');
      setMarketplaceImportMetadata(null);
      invalidateTopSellers();
      await clearMirrorAfterCheckout();
      leaveAfterSave();
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleDeliveryCheckout = useCallback(async (
    input: { address: DeliveryAddressDraft; quote: DeliveryQuoteResult }
  ): Promise<void> => {
    if (preventPendingIndependentCheckout()) return;
    if (freeItemSelectionRequired) {
      setFreeItemDialogVisible(true);
      Alert.alert('Free item available', 'Please choose the free promotion item before checkout.');
      return;
    }

    if (orderId) {
      Alert.alert('Edit Order', 'Delivery checkout is only available for new POS orders right now.');
      return;
    }

    const phone = customerPhone.trim() ? normalizeAuPhone(customerPhone) : '';
    const name = customerName.trim();
    if (!phone) {
      Alert.alert('Delivery', 'Please enter a customer phone number.');
      return;
    }
    if (!name) {
      Alert.alert('Delivery', 'Please enter a customer name.');
      return;
    }

    setCreatingOrder(true);

    try {
      const { data: customer, error: customerError } = await createCustomerIfNotExists(phone, name);
      if (customerError) {
        Alert.alert('Customer', customerError);
        return;
      }

      const feeSummary = await calculateDeliveryFees({
        subtotal: Math.max(0, totals.subtotal - discountAmount - freeItemDiscountAmount - rewardPointsValue),
        tax: totals.tax,
        deliveryFee: input.quote.fee,
      });

      const orderPayload = {
        user_id: customer?.id ?? null,
        customer_email: customer?.email || '',
        customer_phone: phone,
        customer_name: name,
        payment_method: 'online',
        order_channel: 'phone_delivery',
        payment_method_detail: null,
        order_type: 'delivery',
        payment_status: 'pending',
        order_status: 'pending_online_payment',
        subtotal: totals.subtotal,
        tax: totals.tax,
        delivery_fee: input.quote.fee,
        service_fee: feeSummary.serviceFee,
        promotion_discount: discountAmount + freeItemDiscountAmount,
        promotions_applied: promotionsApplied,
        coupon_code: null,
        coupon_discount: 0,
        total: feeSummary.totalAmount,
        reward_points_used: rewardPointsToUse || null,
        reward_points_value: rewardPointsValue || null,
        order_options: orderOptions,
        special_instructions: orderSpecialInstructions,
        delivery_address_id: null,
        delivery_address_line1: input.address.address_line1,
        delivery_address_line2: input.address.address_line2 || null,
        delivery_city: input.address.city,
        delivery_state: input.address.state,
        delivery_postcode: input.address.postcode,
        delivery_country: input.address.country || 'AU',
        delivery_latitude: input.address.latitude ?? null,
        delivery_longitude: input.address.longitude ?? null,
        delivery_quote_id: input.quote.quote_id,
        delivery_quote_amount: input.quote.fee,
        delivery_quote_currency: input.quote.currency,
        delivery_partner_name: input.quote.provider_name,
        delivery_quote_expires_at: input.quote.expires_at,
        delivery_eta_minutes: input.quote.estimated_duration_minutes,
        delivery_provider_id: null,
        delivery_status: 'pending',
        delivery_tracking_url: null,
        delivery_driver_name: null,
        delivery_driver_phone: null,
        delivery_driver_pin: null,
        delivery_vehicle_info: null,
        delivery_instructions: input.address.delivery_instructions || null,
        scheduled_pickup_at: null,
      } as any;

      const saveResult = await savePosOrder(orderPayload, cartItems.map(({ pos_updated_at, pos_group_name, ...item }) => ({
        ...item,
        product_name: getPosCartItemDisplayName(item),
      })));
      if (saveResult.error || !saveResult.data) {
        Alert.alert('Delivery', saveResult.error || 'Failed to create delivery order');
        return;
      }

      await applyRewardPointsForSavedOrder(saveResult.data.id, customer?.id ?? null);

      const checkoutSession = await createStripeCheckoutSession({
        orderId: saveResult.data.id,
        customerEmail: customer?.email || undefined,
        customerName: name,
        customerPhone: phone,
        items: buildCheckoutLineItems(),
        subtotal: Math.max(0, totals.subtotal - discountAmount - freeItemDiscountAmount - rewardPointsValue),
        promotionDiscount: discountAmount + freeItemDiscountAmount,
        rewardPointsDiscount: rewardPointsValue,
        tax: totals.tax,
        deliveryFee: input.quote.fee,
        orderType: 'delivery',
      });

      const finalTotalAmount = Number((feeSummary.orderBaseAmount + input.quote.fee + checkoutSession.serviceFee).toFixed(2));

      if (
        checkoutSession.serviceFee !== feeSummary.serviceFee
        || finalTotalAmount !== feeSummary.totalAmount
      ) {
        const { error: syncOrderFeeError } = await supabase
          .from('orders')
          .update({
            service_fee: checkoutSession.serviceFee,
            total: finalTotalAmount,
            updated_at: new Date().toISOString(),
          })
          .eq('id', saveResult.data.id);

        if (syncOrderFeeError) {
          console.warn('Failed to sync Stripe-calculated delivery fee back to POS order', syncOrderFeeError);
        }
      }

      invalidateTopSellers();
      upsertPendingOnlinePaymentSession({
        orderId: saveResult.data.id,
        orderNumber: saveResult.data.order_number,
        customerName: name,
        customerPhone: phone,
        paymentUrl: checkoutSession.shortUrl || checkoutSession.url,
        deliveryAddress: formatDeliveryAddress(input.address),
        deliveryEtaMinutes: input.quote.estimated_duration_minutes,
        serviceFee: checkoutSession.serviceFee,
        deliveryFee: input.quote.fee,
        totalAmount: finalTotalAmount,
        isTestPayment: Boolean(checkoutSession.isTestPhoneCheckout),
        itemSummaries: cartItems.map((item) => ({
          id: item.id,
          quantity: item.quantity,
          productName: getPosCartItemDisplayName(item),
          subtotal: item.subtotal,
          comment: item.comment,
          removedIngredients: item.removed_ingredients || [],
          addons: (item.addons || []).map((addon) => ({
            id: addon.id,
            name: addon.addon_item_name,
            price: Number(addon.addon_item_price || 0),
          })),
        })),
      });
      await clearMirrorAfterCheckout();
      resetPosForNextOrder();
    } catch (error) {
      console.error('Delivery checkout failed', error);
      Alert.alert('Delivery', error instanceof Error ? error.message : 'Failed to request online delivery');
    } finally {
      setCreatingOrder(false);
    }
  }, [
    orderId,
    customerPhone,
    customerName,
    freeItemSelectionRequired,
    totals.subtotal,
    totals.tax,
    orderOptions,
    orderSpecialInstructions,
    cartItems,
    buildCheckoutLineItems,
    clearMirrorAfterCheckout,
    discountAmount,
    freeItemDiscountAmount,
    getPosCartItemDisplayName,
    preventPendingIndependentCheckout,
    resetPosForNextOrder,
    upsertPendingOnlinePaymentSession,
  ]);

  const openInstorePaymentPrompt = () => {
    if (cartItems.length === 0 || creatingOrder) return;

    setInstorePaymentDialogVisible(true);
  };

  const handleCheckoutWithEditPaymentPrompt = (paymentOverride?: PosCheckoutPaymentOverride) => {
    if (orderId) {
      openInstorePaymentPrompt();
      return Promise.resolve();
    }
    return handleCheckout(paymentOverride);
  };

  const handleCashTenderConfirm = () => {
    const mode = cashTenderMode;
    if (!mode) return;

    setCashTenderMode(null);
    cashTenderConfirmedRef.current = true;

    if (mode === 'pickup') {
      void handleCheckout('cash');
      return;
    }

    void handleInstoreCheckout('cash');
  };

  const handleChooseInstorePayment = (choice: PosInstorePaymentChoice | EditedOrderPaymentChoice) => {
    setInstorePaymentDialogVisible(false);

    if (orderId) {
      const action = getEditedOrderPaymentAction(choice);
      if (action.kind === 'cash_tender') {
        setCashTenderMode('pickup');
        return;
      }
      void handleCheckout(action.payment);
      return;
    }

    if (choice === 'smartpay') {
      void handleSmartpayInstoreCheckout();
      return;
    }

    if (choice === 'cash') {
      setCashTenderMode('instore');
      return;
    }

    void handleInstoreCheckout(choice as PosInstorePaymentChoice);
  };

  const activeCategoryName = (selectedParentCatId ? categories.find((category) => category.id === selectedCatId)?.name : activeLayoutCategory?.label || activeLayoutCategory?.title)
    || categories.find((category) => category.id === selectedCatId)?.name
    || 'Menu';
  const activeParentCategoryName = activeLayoutCategory?.label || activeLayoutCategory?.title
    || categories.find((category) => category.id === selectedParentCatId)?.name
    || 'Menu';
  const itemsBackAction = selectedParentCatId ? backToSubgroups : backToGroups;
  const itemsBackLabel = selectedParentCatId ? activeParentCategoryName : 'Groups';
  const quickQuantitiesByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cartItems) {
      if (!cartItemHasCustomizations(item)) {
        map.set(item.product_id || '', (map.get(item.product_id || '') ?? 0) + item.quantity);
      }
    }
    return map;
  }, [cartItems]);
  const quickQuantityForProduct = useCallback((productId: string) => (
    quickQuantitiesByProductId.get(productId) ?? 0
  ), [quickQuantitiesByProductId]);
  const reviewingCart = workspace.split && phoneViewTab === 'cart' && menuLevel !== 'checkout';
  const isCompactLayout = !workspace.split || reviewingCart;
  const isPhoneLayout = !workspace.split || reviewingCart;
  const isNarrowLayout = width < 760;
  const gridColumns = getPosLayoutColumns(posLayout, width, fontScale, workspace.menuWidth);
  const quickListColumns = gridColumns;
  const addonOptionWidth = workspace.menuWidth < 440 || fontScale > 1.3 ? '100%' : '48%';
  const activeCartItemId = noteItemId ?? editingItemId ?? cartItems[cartItems.length - 1]?.id ?? null;
  const checkoutPrimaryLabel = orderId
    ? 'Update Order'
    : 'Create Pickup Order • Unpaid';
  const applyPresetDiscount = (percent: number) => {
    const normalized = Math.max(0, Math.min(100, Number(percent) || 0));
    if (normalized <= 0) {
      setDiscountConfig(EMPTY_DISCOUNT);
      return;
    }
    if (discountConfig.kind === 'percent' && discountConfig.percent === normalized) {
      setDiscountConfig(EMPTY_DISCOUNT);
      return;
    }
    setDiscountConfig({ kind: 'percent', percent: normalized });
  };
  const applyCustomPercentDiscount = (percent: number) => {
    const normalized = Number(percent);
    if (!Number.isFinite(normalized) || normalized <= 0) return;
    applyPresetDiscount(normalized);
  };
  const applyCustomFixedDiscount = (amount: number) => {
    const normalized = normalizeMoney(Number(amount) || 0);
    if (!Number.isFinite(normalized) || normalized <= 0) return;
    setDiscountConfig({ kind: 'fixed', amount: normalized });
  };
  const addonSelectionCount = selectedEditorAddons.length + selectedRemovedIngredients.length;
  const addonSelectionTotal = addonTotal(selectedEditorAddons);

  if (!catalog) {
    return (
      <PosWorkspaceFrame bottomInset={insets.bottom}>
        <WorkspaceHeader title="Take order" actions={<HeaderIconButton icon="home" onPress={goHome} accessibilityLabel="Back home" />} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text>{catalogStatus === 'error' ? `Catalogue unavailable: ${catalogError}` : 'Loading POS catalogue…'}</Text>
          {catalogStatus === 'error' && <TouchableOpacity onPress={() => void refreshCatalog('manual')} accessibilityRole="button"><Text>Retry catalogue load</Text></TouchableOpacity>}
        </View>
      </PosWorkspaceFrame>
    );
  }

  return (

    <PosWorkspaceFrame bottomInset={insets.bottom}>
      <WorkspaceHeader
        showNewOrder={false}
        title={reviewingCart ? 'Current order · Full item details' : orderId ? 'Edit order' : menuLevel === 'addons' ? 'Update item' : menuLevel === 'checkout' ? 'Checkout' : 'Take order'}
        hideTitleOnPhone
        leading={!reviewingCart && menuLevel !== 'checkout' &&
          <View style={{ flexDirection: 'row', backgroundColor: '#EDF2F1', borderRadius: 8, borderWidth: 1, borderColor: tokens.color.border, padding: 2, gap: 2 }}>
            <TouchableOpacity accessibilityRole="tab" accessibilityState={{ selected: menuLevel !== 'quick-list' }} onPress={() => { backToGroups(); setPhoneViewTab('menu'); }} style={{ minHeight: 36, paddingHorizontal: width < 360 ? 8 : width < 600 ? 12 : 14, justifyContent: 'center', backgroundColor: menuLevel !== 'quick-list' ? tokens.color.surface : undefined, borderRadius: 8 }}><Text style={{ color: tokens.color.primaryPressed, fontWeight: '700', fontSize: 13 }}>Groups</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="tab" accessibilityState={{ selected: menuLevel === 'quick-list' }} onPress={() => { setQuickListVisible(true); setPhoneViewTab('menu'); }} style={{ minHeight: 36, paddingHorizontal: width < 360 ? 8 : width < 600 ? 12 : 14, justifyContent: 'center', backgroundColor: menuLevel === 'quick-list' ? tokens.color.surface : undefined, borderRadius: 8 }}><Text style={{ color: tokens.color.primaryPressed, fontWeight: '700', fontSize: 13 }}>Quick list</Text></TouchableOpacity>
          </View>
        }
        actions={<>
          {smartpayProcessing && smartpayDialogMinimized && <Appbar.Action icon="credit-card-wireless-outline" onPress={() => setSmartpayDialogMinimized(false)} accessibilityLabel="Resume SmartPay payment" />}
          {configuredCashDrawerPrinter && (
            <HeaderIconButton
              icon="cash-register"
              accessibilityLabel="Open cash drawer"
              disabled={openingCashDrawer}
              onPress={() => void handleManualOpenCashDrawer()}
            />
          )}
          <HeaderIconButton icon="magnify" accessibilityLabel="Search menu" onPress={openSearch} />
          {width >= 600 && <CallerIdAppbarAction />}
          <Menu visible={toolsVisible} onDismiss={() => setToolsVisible(false)} anchor={<HeaderIconButton icon="dots-horizontal" accessibilityLabel="Order tools" onPress={() => setToolsVisible(true)} />}>
            {width < 600 && <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }}><Text style={{ flex: 1, color: tokens.color.muted }}>Caller ID status</Text><CallerIdAppbarAction /></View>}
            <Menu.Item title="New order" leadingIcon="plus" onPress={() => { setToolsVisible(false); if (cartItems.length) handleClearCart(); else if (selectedProduct) cancelEditor(); else backToGroups(); }} />
            {configuredCashDrawerPrinter && (
              <Menu.Item
                title="Open cash drawer"
                leadingIcon="cash-register"
                disabled={openingCashDrawer}
                onPress={() => {
                  setToolsVisible(false);
                  void handleManualOpenCashDrawer();
                }}
              />
            )}
            <Menu.Item title="Current order · Full item details" leadingIcon="cart-outline" onPress={() => { setToolsVisible(false); setPhoneViewTab('cart'); }} />
            <Menu.Item title="Search all products" leadingIcon="magnify" onPress={() => { setToolsVisible(false); openSearch(); }} />
            <Menu.Item title="Refresh POS catalogue" leadingIcon="refresh" disabled={catalogStatus === 'refreshing'} onPress={() => { setToolsVisible(false); void refreshCatalog('manual'); }} />
            <Menu.Item title="POS layout settings" leadingIcon="view-grid-plus-outline" onPress={() => { setToolsVisible(false); openLayoutSettings(); }} />
            <Menu.Item title="Back to orders" leadingIcon="home-outline" onPress={() => { setToolsVisible(false); goHome(); }} />
          </Menu>
        </>}
      />
      {catalogError && <Text style={{ padding: 8, backgroundColor: '#fff7ed', color: '#9a3412' }}>Catalogue refresh failed. Using the last loaded menu. Tap Refresh to retry.</Text>}


      <View
        style={[
          styles.body,
          { padding: workspace.gutter, gap: workspace.gap },
          isCompactLayout ? styles.bodyCompact : null,
          isPhoneLayout ? styles.bodyPhone : null,
          isPhoneLayout && (phoneViewTab === 'cart' || menuLevel === 'checkout') ? styles.bodyPhoneContent : null,
          reviewingCart ? { width: '100%', maxWidth: 912, alignSelf: 'center', paddingBottom: 16 } : null,
        ]}
      >
        {isPhoneLayout ? (
          phoneViewTab === 'cart' || menuLevel === 'checkout' ? (
            menuLevel === 'checkout' ? (
              <View style={[styles.menuPane, styles.menuPaneCompact]}>
                <PosMenuPane
                  quickItemNotes={quickItemNotes}
                  layout={posLayout} layoutCategoryId={activeLayoutCategory?.categoryId}
                  isPhoneLayout={isPhoneLayout}
                  onOpenCart={() => setPhoneViewTab('cart')}
                  menuLevel={menuLevel}
                  groupQuery={groupQuery} onGroupQueryChange={setGroupQuery}
                  productQuery={productQuery} onProductQueryChange={setProductQuery}
                  groupScrollOffset={groupScrollOffset} groupColumns={gridColumns}
                  getProductGroupName={(product) => categories.find((category) => category.id === product.sub_category_id || category.id === product.sale_category_id)?.name || 'Menu'}
                  hasAddons={(productId) => Boolean(catalog?.customizableIds.has(productId))}
                  itemFeedback={itemFeedback} hasEditorDraft={Boolean(selectedProduct)} onResumeDraft={() => setMenuLevel('addons')}
                  editorQuantity={editorQuantity} onEditorQuantityChange={changeEditorQuantity}
                  editorNote={editorNote} onEditorNoteChange={changeEditorNote}
                  editorError={editorError} editingItem={Boolean(editingItemId)}
                  onConfirmEditor={confirmEditor} onCancelEditor={cancelEditor}
                  gridColumns={gridColumns}
                  quickListColumns={quickListColumns}
                  addonOptionWidth={addonOptionWidth}
                  layoutTopLevelCategories={layoutTopLevelCategories}
                  topSellers={topSellers.filter(product => isPosTileVisible(findPosProductConfig(posLayout, product.id)))}
                  loadingTopSellers={loadingTopSellers}
                  quickQuantityForProduct={quickQuantityForProduct}
                  openCategory={openCategory}
                  quickAddProduct={quickAddProduct}
                  searchQuery={searchQuery}
                  setSearchQuery={setSearchQuery}
                  searchResults={searchResults}
                  loadingSearchProducts={loadingSearchProducts}
                  backToGroups={backToGroups}
                  activeParentCategoryName={activeParentCategoryName}
                  childCategoriesForSelectedGroup={childCategoriesForSelectedGroup}
                  activeLayoutCategory={activeLayoutCategory ? {
                    color: activeLayoutCategory.color,
                    title: activeLayoutCategory.title,
                    showProductsOnTopLevel: activeLayoutCategory.showProductsOnTopLevel,
                  } : null}
                  openSubcategory={openSubcategory}
                  activeCategoryName={activeCategoryName}
                  layoutProducts={layoutProducts}
                  loadingProducts={loadingProducts}
                  itemsBackAction={itemsBackAction}
                  itemsBackLabel={itemsBackLabel}
                  selectedParentCatId={selectedParentCatId}
                  setQuickListVisible={setQuickListVisible}
                  quickAccessProducts={quickAccessProducts}
                  productButtonColor={productButtonColor}
                  productTilePalette={productTilePalette}
                  selectedProduct={selectedProduct}
                  backToItems={backToItems}
                  editorRemovableIngredients={editorRemovableIngredients}
                  editorRemovedIngredientIds={editorRemovedIngredientIds}
                  toggleRemovedIngredient={toggleRemovedIngredient}
                  editorAddonGroups={editorAddonGroups}
                  loadingAddons={loadingAddons}
                  editorAddonQuantities={editorAddonQuantities}
                  changeAddonQuantity={changeEditorAddonQuantity}
                  addonGroupPalette={addonGroupPalette}
                  addonSelectionCount={addonSelectionCount}
                  addonSelectionTotal={addonSelectionTotal}
                  openCheckout={openCheckout}
                  customerLookupStatus={customerLookupStatus}
                  customerPhone={customerPhone}
                  onChangeCustomerPhone={handleCustomerPhoneChange}
                  customerName={customerName}
                  onChangeCustomerName={handleCustomerNameChange}
                  customerLookupError={customerLookupError}
                  selectedCustomer={selectedCustomer}
                  onSelectCustomer={handleSelectCustomer}
                  onClearCustomer={handleClearCustomer}
                  onResetToDefaultInstore={handleResetToDefaultInstore}
                  rewardPointsEnabled={rewardPointsSettings.enabled}
                  rewardPointsBalance={rewardPointsBalance}
                  rewardPointsDollarValue={rewardPointsDollarValue}
                  rewardPointsApplied={rewardPointsToUse > 0}
                  appliedRewardPointsValue={rewardPointsValue}
                  onToggleRewardPoints={handleToggleRewardPoints}
                  totals={totals}
                  freeItemPromotionTitle={freeItemPromotionTitle}
                  freeItemSelectionRequired={freeItemSelectionRequired}
                  selectedFreeItemName={selectedFreeItemName}
                  onOpenFreeItemDialog={() => setFreeItemDialogVisible(true)}
                  discountLabel={discountLabel}
                  discountAmount={discountAmount}
                  activeDiscountPercent={activeDiscountPercent}
                  selectDiscountPreset={applyPresetDiscount}
                  openDiscountDialog={() => setDiscountDialogVisible(true)}
                  cartItemsCount={cartItems.length}
                  isPreOrder={isPreOrder}
                  setIsPreOrder={setIsPreOrder}
                  scheduledPickupAt={scheduledPickupAt}
                  setScheduledPickupAt={setScheduledPickupAt}
                  defaultPickupTime={defaultPickupTime}
                  formatPickupTime={formatPickupTime}
                  openPickupPicker={openPickupPicker}
                  showPickupPicker={showPickupPicker}
                  pickupPickerMode={pickupPickerMode}
                  handlePickupPickerChange={handlePickupPickerChange}
                  thirdPartyOrderAt={thirdPartyOrderAt}
                  formatOrderTime={formatOrderTime}
                  openThirdPartyOrderAtPicker={openThirdPartyOrderAtPicker}
                  showThirdPartyOrderAtPicker={showThirdPartyOrderAtPicker}
                  thirdPartyOrderAtPickerMode={thirdPartyOrderAtPickerMode}
                  handleThirdPartyOrderAtPickerChange={handleThirdPartyOrderAtPickerChange}
                  orderNoteText={orderNoteText}
                  setOrderNoteText={setOrderNoteText}
                  creatingOrder={creatingOrder}
                  smartpayPreparing={smartpayPreparing}
                  smartpayProcessing={smartpayProcessing}
                  orderId={orderId}
                  checkoutPrimaryLabel={checkoutPrimaryLabel}
                  handleCheckout={handleCheckoutWithEditPaymentPrompt}
                  smartpayPaired={smartpayPaired}
                  handleInstoreCheckout={handleInstoreCheckout}
                  handleSmartpayInstoreCheckout={handleSmartpayInstoreCheckout}
                  handleDeliveryCheckout={handleDeliveryCheckout}
                  thirdPartySource={thirdPartySource}
                  setThirdPartySource={handleThirdPartySourceChange}
                  thirdPartyCustomerName={thirdPartyCustomerName}
                  setThirdPartyCustomerName={setThirdPartyCustomerName}
                  thirdPartyExternalOrderId={thirdPartyExternalOrderId}
                  setThirdPartyExternalOrderId={handleThirdPartyExternalOrderIdChange}
                  handleThirdPartyCheckout={handleThirdPartyCheckout}
                  initialCheckoutTab={initialCheckoutTab}
                />
              </View>
            ) : (
              <PosCartPane
                expandedReview={reviewingCart}
                lockedItemId={selectedProduct ? editingItemId : null}
                cartWidth={workspace.cartWidth}
                getGroupName={(item) => item.pos_group_name || categories.find((category) => { const product = catalog?.productsById.get(item.product_id || ''); return category.id === product?.sale_category_id || category.id === product?.sub_category_id; })?.name || 'Menu'}
                isCompactLayout={isCompactLayout}
                isPhoneLayout={isPhoneLayout}
                onBackToMenu={() => setPhoneViewTab('menu')}
                orderId={orderId}
                editingOrderNumber={editingOrder?.order_number}
                cartItems={cartItems}
                quickOrderNote={quickOrderNote}
                setSaltOptionDialogVisible={setSaltOptionDialogVisible}
                activeCartItemId={activeCartItemId}
                openCartItemEditor={openCartItemEditor}
                updateQuantity={updateQuantity}
                openNoteEditor={openNoteEditor}
                removeCartItem={removeCartItem}
                totals={totals}
                freeItemPromotionTitle={freeItemPromotionTitle}
                freeItemSelectionRequired={freeItemSelectionRequired}
                selectedFreeItemName={selectedFreeItemName}
                onOpenFreeItemDialog={() => setFreeItemDialogVisible(true)}
                getCartItemDisplayName={getPosCartItemDisplayName}
                isFreePromotionItem={(item) => selectedFreeItemId === item.id && freeItemPromotion?.item.id === item.id}
                creatingOrder={creatingOrder}
                smartpayPreparing={smartpayPreparing}
                smartpayProcessing={smartpayProcessing}
                handleClearCart={handleClearCart}
                openCheckout={openCheckout}
                openInstorePaymentPrompt={openInstorePaymentPrompt}
                handleCheckout={openInstorePaymentPrompt}
                smartpayPaired={smartpayPaired}
                handleSmartpayInstoreCheckout={handleSmartpayInstoreCheckout}
              />
            )
          ) : (
            <View style={[styles.menuPane, styles.menuPaneCompact]}>
              <PosMenuPane
                  quickItemNotes={quickItemNotes}
                  layout={posLayout} layoutCategoryId={activeLayoutCategory?.categoryId}
                isPhoneLayout={isPhoneLayout}
                onOpenCart={() => setPhoneViewTab('cart')}
                menuLevel={menuLevel}
                  groupQuery={groupQuery} onGroupQueryChange={setGroupQuery}
                  productQuery={productQuery} onProductQueryChange={setProductQuery}
                  groupScrollOffset={groupScrollOffset} groupColumns={gridColumns}
                  getProductGroupName={(product) => categories.find((category) => category.id === product.sub_category_id || category.id === product.sale_category_id)?.name || 'Menu'}
                  hasAddons={(productId) => Boolean(catalog?.customizableIds.has(productId))}
                  itemFeedback={itemFeedback} hasEditorDraft={Boolean(selectedProduct)} onResumeDraft={() => setMenuLevel('addons')}
                  editorQuantity={editorQuantity} onEditorQuantityChange={changeEditorQuantity}
                  editorNote={editorNote} onEditorNoteChange={changeEditorNote}
                  editorError={editorError} editingItem={Boolean(editingItemId)}
                  onConfirmEditor={confirmEditor} onCancelEditor={cancelEditor}
                gridColumns={gridColumns}
                quickListColumns={quickListColumns}
                addonOptionWidth={addonOptionWidth}
                layoutTopLevelCategories={layoutTopLevelCategories}
                topSellers={topSellers.filter(product => isPosTileVisible(findPosProductConfig(posLayout, product.id)))}
                loadingTopSellers={loadingTopSellers}
                quickQuantityForProduct={quickQuantityForProduct}
                openCategory={openCategory}
                quickAddProduct={quickAddProduct}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                searchResults={searchResults}
                loadingSearchProducts={loadingSearchProducts}
                backToGroups={backToGroups}
                activeParentCategoryName={activeParentCategoryName}
                childCategoriesForSelectedGroup={childCategoriesForSelectedGroup}
                activeLayoutCategory={activeLayoutCategory ? {
                  color: activeLayoutCategory.color,
                  title: activeLayoutCategory.title,
                  showProductsOnTopLevel: activeLayoutCategory.showProductsOnTopLevel,
                } : null}
                openSubcategory={openSubcategory}
                activeCategoryName={activeCategoryName}
                layoutProducts={layoutProducts}
                loadingProducts={loadingProducts}
                itemsBackAction={itemsBackAction}
                itemsBackLabel={itemsBackLabel}
                selectedParentCatId={selectedParentCatId}
                setQuickListVisible={setQuickListVisible}
                quickAccessProducts={quickAccessProducts}
                productButtonColor={productButtonColor}
                productTilePalette={productTilePalette}
                selectedProduct={selectedProduct}
                backToItems={backToItems}
                editorRemovableIngredients={editorRemovableIngredients}
                editorRemovedIngredientIds={editorRemovedIngredientIds}
                toggleRemovedIngredient={toggleRemovedIngredient}
                editorAddonGroups={editorAddonGroups}
                loadingAddons={loadingAddons}
                editorAddonQuantities={editorAddonQuantities}
                changeAddonQuantity={changeEditorAddonQuantity}
                addonGroupPalette={addonGroupPalette}
                addonSelectionCount={addonSelectionCount}
                addonSelectionTotal={addonSelectionTotal}
                openCheckout={openCheckout}
                customerLookupStatus={customerLookupStatus}
                customerPhone={customerPhone}
                onChangeCustomerPhone={handleCustomerPhoneChange}
                customerName={customerName}
                onChangeCustomerName={handleCustomerNameChange}
                customerLookupError={customerLookupError}
                selectedCustomer={selectedCustomer}
                onSelectCustomer={handleSelectCustomer}
                onClearCustomer={handleClearCustomer}
                onResetToDefaultInstore={handleResetToDefaultInstore}
                rewardPointsEnabled={rewardPointsSettings.enabled}
                rewardPointsBalance={rewardPointsBalance}
                rewardPointsDollarValue={rewardPointsDollarValue}
                rewardPointsApplied={rewardPointsToUse > 0}
                appliedRewardPointsValue={rewardPointsValue}
                onToggleRewardPoints={handleToggleRewardPoints}
                totals={totals}
                freeItemPromotionTitle={freeItemPromotionTitle}
                freeItemSelectionRequired={freeItemSelectionRequired}
                selectedFreeItemName={selectedFreeItemName}
                onOpenFreeItemDialog={() => setFreeItemDialogVisible(true)}
                discountLabel={discountLabel}
                discountAmount={discountAmount}
                activeDiscountPercent={activeDiscountPercent}
                selectDiscountPreset={applyPresetDiscount}
                openDiscountDialog={() => setDiscountDialogVisible(true)}
                cartItemsCount={cartItems.length}
                isPreOrder={isPreOrder}
                setIsPreOrder={setIsPreOrder}
                scheduledPickupAt={scheduledPickupAt}
                setScheduledPickupAt={setScheduledPickupAt}
                defaultPickupTime={defaultPickupTime}
                formatPickupTime={formatPickupTime}
                openPickupPicker={openPickupPicker}
                showPickupPicker={showPickupPicker}
                pickupPickerMode={pickupPickerMode}
                handlePickupPickerChange={handlePickupPickerChange}
                thirdPartyOrderAt={thirdPartyOrderAt}
                formatOrderTime={formatOrderTime}
                openThirdPartyOrderAtPicker={openThirdPartyOrderAtPicker}
                showThirdPartyOrderAtPicker={showThirdPartyOrderAtPicker}
                thirdPartyOrderAtPickerMode={thirdPartyOrderAtPickerMode}
                handleThirdPartyOrderAtPickerChange={handleThirdPartyOrderAtPickerChange}
                orderNoteText={orderNoteText}
                setOrderNoteText={setOrderNoteText}
                creatingOrder={creatingOrder}
                smartpayPreparing={smartpayPreparing}
                smartpayProcessing={smartpayProcessing}
                orderId={orderId}
                checkoutPrimaryLabel={checkoutPrimaryLabel}
                handleCheckout={handleCheckoutWithEditPaymentPrompt}
                smartpayPaired={smartpayPaired}
                handleInstoreCheckout={handleInstoreCheckout}
                handleSmartpayInstoreCheckout={handleSmartpayInstoreCheckout}
                handleDeliveryCheckout={handleDeliveryCheckout}
                thirdPartySource={thirdPartySource}
                setThirdPartySource={handleThirdPartySourceChange}
                thirdPartyCustomerName={thirdPartyCustomerName}
                setThirdPartyCustomerName={setThirdPartyCustomerName}
                thirdPartyExternalOrderId={thirdPartyExternalOrderId}
                setThirdPartyExternalOrderId={handleThirdPartyExternalOrderIdChange}
                handleThirdPartyCheckout={handleThirdPartyCheckout}
                initialCheckoutTab={initialCheckoutTab}
              />
            </View>
          )
        ) : (
          <>
            <View style={[styles.menuPane, isCompactLayout ? styles.menuPaneCompact : null]}>
              <PosMenuPane
                  quickItemNotes={quickItemNotes}
                  layout={posLayout} layoutCategoryId={activeLayoutCategory?.categoryId}
                isPhoneLayout={isPhoneLayout}
                onOpenCart={() => setPhoneViewTab('cart')}
                menuLevel={menuLevel}
                  groupQuery={groupQuery} onGroupQueryChange={setGroupQuery}
                  productQuery={productQuery} onProductQueryChange={setProductQuery}
                  groupScrollOffset={groupScrollOffset} groupColumns={gridColumns}
                  getProductGroupName={(product) => categories.find((category) => category.id === product.sub_category_id || category.id === product.sale_category_id)?.name || 'Menu'}
                  hasAddons={(productId) => Boolean(catalog?.customizableIds.has(productId))}
                  itemFeedback={itemFeedback} hasEditorDraft={Boolean(selectedProduct)} onResumeDraft={() => setMenuLevel('addons')}
                  editorQuantity={editorQuantity} onEditorQuantityChange={changeEditorQuantity}
                  editorNote={editorNote} onEditorNoteChange={changeEditorNote}
                  editorError={editorError} editingItem={Boolean(editingItemId)}
                  onConfirmEditor={confirmEditor} onCancelEditor={cancelEditor}
                gridColumns={gridColumns}
                quickListColumns={quickListColumns}
                addonOptionWidth={addonOptionWidth}
                layoutTopLevelCategories={layoutTopLevelCategories}
                topSellers={topSellers.filter(product => isPosTileVisible(findPosProductConfig(posLayout, product.id)))}
                loadingTopSellers={loadingTopSellers}
                quickQuantityForProduct={quickQuantityForProduct}
                openCategory={openCategory}
                quickAddProduct={quickAddProduct}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                searchResults={searchResults}
                loadingSearchProducts={loadingSearchProducts}
                backToGroups={backToGroups}
                activeParentCategoryName={activeParentCategoryName}
                childCategoriesForSelectedGroup={childCategoriesForSelectedGroup}
                activeLayoutCategory={activeLayoutCategory ? {
                  color: activeLayoutCategory.color,
                  title: activeLayoutCategory.title,
                  showProductsOnTopLevel: activeLayoutCategory.showProductsOnTopLevel,
                } : null}
                openSubcategory={openSubcategory}
                activeCategoryName={activeCategoryName}
                layoutProducts={layoutProducts}
                loadingProducts={loadingProducts}
                itemsBackAction={itemsBackAction}
                itemsBackLabel={itemsBackLabel}
                selectedParentCatId={selectedParentCatId}
                setQuickListVisible={setQuickListVisible}
                quickAccessProducts={quickAccessProducts}
                productButtonColor={productButtonColor}
                productTilePalette={productTilePalette}
                selectedProduct={selectedProduct}
                backToItems={backToItems}
                editorRemovableIngredients={editorRemovableIngredients}
                editorRemovedIngredientIds={editorRemovedIngredientIds}
                toggleRemovedIngredient={toggleRemovedIngredient}
                editorAddonGroups={editorAddonGroups}
                loadingAddons={loadingAddons}
                editorAddonQuantities={editorAddonQuantities}
                changeAddonQuantity={changeEditorAddonQuantity}
                addonGroupPalette={addonGroupPalette}
                addonSelectionCount={addonSelectionCount}
                addonSelectionTotal={addonSelectionTotal}
                openCheckout={openCheckout}
                customerLookupStatus={customerLookupStatus}
                customerPhone={customerPhone}
                onChangeCustomerPhone={handleCustomerPhoneChange}
                customerName={customerName}
                onChangeCustomerName={handleCustomerNameChange}
                customerLookupError={customerLookupError}
                selectedCustomer={selectedCustomer}
                onSelectCustomer={handleSelectCustomer}
                onClearCustomer={handleClearCustomer}
                onResetToDefaultInstore={handleResetToDefaultInstore}
                rewardPointsEnabled={rewardPointsSettings.enabled}
                rewardPointsBalance={rewardPointsBalance}
                rewardPointsDollarValue={rewardPointsDollarValue}
                rewardPointsApplied={rewardPointsToUse > 0}
                appliedRewardPointsValue={rewardPointsValue}
                onToggleRewardPoints={handleToggleRewardPoints}
                totals={totals}
                freeItemPromotionTitle={freeItemPromotionTitle}
                freeItemSelectionRequired={freeItemSelectionRequired}
                selectedFreeItemName={selectedFreeItemName}
                onOpenFreeItemDialog={() => setFreeItemDialogVisible(true)}
                discountLabel={discountLabel}
                discountAmount={discountAmount}
                activeDiscountPercent={activeDiscountPercent}
                selectDiscountPreset={applyPresetDiscount}
                openDiscountDialog={() => setDiscountDialogVisible(true)}
                cartItemsCount={cartItems.length}
                isPreOrder={isPreOrder}
                setIsPreOrder={setIsPreOrder}
                scheduledPickupAt={scheduledPickupAt}
                setScheduledPickupAt={setScheduledPickupAt}
                defaultPickupTime={defaultPickupTime}
                formatPickupTime={formatPickupTime}
                openPickupPicker={openPickupPicker}
                showPickupPicker={showPickupPicker}
                pickupPickerMode={pickupPickerMode}
                handlePickupPickerChange={handlePickupPickerChange}
                thirdPartyOrderAt={thirdPartyOrderAt}
                formatOrderTime={formatOrderTime}
                openThirdPartyOrderAtPicker={openThirdPartyOrderAtPicker}
                showThirdPartyOrderAtPicker={showThirdPartyOrderAtPicker}
                thirdPartyOrderAtPickerMode={thirdPartyOrderAtPickerMode}
                handleThirdPartyOrderAtPickerChange={handleThirdPartyOrderAtPickerChange}
                orderNoteText={orderNoteText}
                setOrderNoteText={setOrderNoteText}
                creatingOrder={creatingOrder}
                smartpayPreparing={smartpayPreparing}
                smartpayProcessing={smartpayProcessing}
                orderId={orderId}
                checkoutPrimaryLabel={checkoutPrimaryLabel}
                handleCheckout={handleCheckoutWithEditPaymentPrompt}
                smartpayPaired={smartpayPaired}
                handleInstoreCheckout={handleInstoreCheckout}
                handleSmartpayInstoreCheckout={handleSmartpayInstoreCheckout}
                handleDeliveryCheckout={handleDeliveryCheckout}
                thirdPartySource={thirdPartySource}
                setThirdPartySource={handleThirdPartySourceChange}
                thirdPartyCustomerName={thirdPartyCustomerName}
                setThirdPartyCustomerName={setThirdPartyCustomerName}
                thirdPartyExternalOrderId={thirdPartyExternalOrderId}
                setThirdPartyExternalOrderId={handleThirdPartyExternalOrderIdChange}
                handleThirdPartyCheckout={handleThirdPartyCheckout}
                initialCheckoutTab={initialCheckoutTab}
              />
            </View>

            <PosCartPane
                expandedReview={reviewingCart}
                lockedItemId={selectedProduct ? editingItemId : null}
                cartWidth={workspace.cartWidth}
                getGroupName={(item) => item.pos_group_name || categories.find((category) => { const product = catalog?.productsById.get(item.product_id || ''); return category.id === product?.sale_category_id || category.id === product?.sub_category_id; })?.name || 'Menu'}
              isCompactLayout={isCompactLayout}
              isPhoneLayout={isPhoneLayout}
              onBackToMenu={() => setPhoneViewTab('menu')}
              orderId={orderId}
              editingOrderNumber={editingOrder?.order_number}
              cartItems={cartItems}
              quickOrderNote={quickOrderNote}
              setSaltOptionDialogVisible={setSaltOptionDialogVisible}
              activeCartItemId={activeCartItemId}
              openCartItemEditor={openCartItemEditor}
              updateQuantity={updateQuantity}
              openNoteEditor={openNoteEditor}
              removeCartItem={removeCartItem}
              totals={totals}
              freeItemPromotionTitle={freeItemPromotionTitle}
              freeItemSelectionRequired={freeItemSelectionRequired}
              selectedFreeItemName={selectedFreeItemName}
              onOpenFreeItemDialog={() => setFreeItemDialogVisible(true)}
              getCartItemDisplayName={getPosCartItemDisplayName}
              isFreePromotionItem={(item) => selectedFreeItemId === item.id && freeItemPromotion?.item.id === item.id}
              creatingOrder={creatingOrder}
              smartpayPreparing={smartpayPreparing}
              smartpayProcessing={smartpayProcessing}
              handleClearCart={handleClearCart}
              openCheckout={openCheckout}
              openInstorePaymentPrompt={openInstorePaymentPrompt}
              handleCheckout={openInstorePaymentPrompt}
              smartpayPaired={smartpayPaired}
              handleSmartpayInstoreCheckout={handleSmartpayInstoreCheckout}
            />
          </>
        )}
      </View>


      {isPhoneLayout && phoneViewTab === 'menu' && menuLevel !== 'checkout' && <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Open cart, ${cartItems.length} lines, $${totals.total.toFixed(2)}`} disabled={!cartItems.length} onPress={() => setPhoneViewTab('cart')} style={{ position: 'absolute', bottom: 12, left: 16, right: 16, backgroundColor: tokens.color.primary, opacity: cartItems.length ? 1 : 0.45, minHeight: 56, borderRadius: 10, padding: 16, flexDirection: 'row', justifyContent: 'space-between', zIndex: 2 }}><Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{cartItems.length ? `Order · ${cartItems.reduce((n, i) => n + i.quantity, 0)} qty` : 'Order is empty'}</Text><Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>${totals.total.toFixed(2)} →</Text></TouchableOpacity>}
      <EditorSheet visible={clearDraftVisible} title="Clear this draft?" size="confirm" onDismiss={() => setClearDraftVisible(false)} footer={<><Button mode="outlined" onPress={() => setClearDraftVisible(false)}>Cancel</Button><Button mode="outlined" textColor={tokens.color.danger} onPress={clearDraft}>Clear draft</Button></>}><View style={{ alignItems: 'center', paddingVertical: 16, gap: 16 }}><Text style={{ fontSize: 28, color: tokens.color.primary }}>⚠</Text><Text style={{ color: tokens.color.muted, textAlign: 'center' }}>Remove all draft items from this local order? This cannot be undone.</Text></View></EditorSheet>

        <PosSearchSheet layout={posLayout} visible={searchVisible} onClose={() => setSearchVisible(false)} query={searchQuery} onQueryChange={setSearchQuery} groups={layoutTopLevelCategories} products={searchResults} onGroup={(id) => { setSearchVisible(false); openCategory(id); }} onProduct={(product) => void quickAddProduct(product)} quantity={quickQuantityForProduct} hasAddons={(id) => !!catalog?.customizableIds.has(id)} groupName={(product) => categories.find((category) => category.id === product.sale_category_id || category.id === product.sub_category_id)?.name || 'Menu'} accent={(id) => productButtonColor(id) || tokens.color.primary} feedback={itemFeedback} />
        <PosDialogs
          cashTenderMode={cashTenderMode}
          total={pendingInstoreSmartpayOrder?.total ?? totals.total}
        onCancelCashTender={() => {
          cashTenderConfirmedRef.current = false;
          setCashTenderMode(null);
        }}
        onConfirmCashTender={handleCashTenderConfirm}
        smartpayProcessing={smartpayProcessing}
        smartpayPaired={smartpayPaired}
        smartpayOrderNumber={getSmartpayDisplayOrderNumber(pendingInstoreSmartpayOrder)}
        smartpayProgressStage={smartpayProgressStage}
        smartpayDialogMinimized={smartpayDialogMinimized}
        confirmDismissSmartpayLock={confirmDismissSmartpayLock}
        saltOptionDialogVisible={saltOptionDialogVisible}
        setSaltOptionDialogVisible={setSaltOptionDialogVisible}
        quickOrderNotes={quickOrderNotes}
        quickOrderNote={quickOrderNote}
        setQuickOrderNote={setQuickOrderNote}
        quickItemNotes={quickItemNotes}
        noteItemId={noteItemId}
        closeNoteEditor={closeNoteEditor}
        noteDraft={noteDraft}
        setNoteDraft={setNoteDraft}
        saveNote={saveNote}
        instorePaymentDialogVisible={instorePaymentDialogVisible}
        setInstorePaymentDialogVisible={setInstorePaymentDialogVisible}
        isEditingOrder={Boolean(orderId)}
        onChooseInstorePayment={handleChooseInstorePayment}
        freeItemDialogVisible={freeItemDialogVisible}
        setFreeItemDialogVisible={setFreeItemDialogVisible}
        eligibleFreeItemProducts={eligibleFreeItemProducts}
        onSelectFreeItem={handleSelectFreeItem}
        discountDialogVisible={discountDialogVisible}
        setDiscountDialogVisible={setDiscountDialogVisible}
        discountLabel={discountLabel}
        discountAmount={discountAmount}
        cartSubtotal={totals.subtotal}
        selectedCustomer={selectedCustomer ? { id: selectedCustomer.id, email: selectedCustomer.email } : null}
        onApplyPresetDiscount={applyPresetDiscount}
        onApplyCustomPercentDiscount={applyCustomPercentDiscount}
        onApplyCustomFixedDiscount={applyCustomFixedDiscount}
        onApplyCouponDiscount={(coupon, amount, autoCustomer) => {
          setDiscountConfig({
            kind: 'coupon',
            code: coupon.code,
            couponId: coupon.id,
            amount,
            title: coupon.title,
          });

          if (autoCustomer) {
            const normalizedAutoPhone = autoCustomer.phone ? normalizeAuPhone(autoCustomer.phone) : '';
            setSelectedCustomer({ ...autoCustomer, phone: normalizedAutoPhone });
            if (normalizedAutoPhone) setCustomerPhone(normalizedAutoPhone);
            if (autoCustomer.name) setCustomerName(autoCustomer.name);
            setCustomerLookupStatus('found');
          }
        }}
        onClearDiscount={() => setDiscountConfig(EMPTY_DISCOUNT)}
      />

    </PosWorkspaceFrame>
  );
}

function PosWorkspaceFrame({ children, bottomInset }: { children: React.ReactNode; bottomInset: number }) {
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.container, { minWidth: 0, paddingBottom: bottomInset }]}>{children}</KeyboardAvoidingView>;
}
