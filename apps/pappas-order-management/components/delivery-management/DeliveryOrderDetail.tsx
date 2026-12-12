import { ActionButton as PaperButton } from '@/components/ui/ActionButton';
import { AsyncState, StatusBadge } from '@/components/ui';
import { FullScreenModal } from '@/components/ui/FullScreenModal';
import { designTokens as t } from '@/lib/redesign';
import { getFriendlyOrderNumber } from '@/utils/orderNumber';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useQuery } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Divider, Surface } from 'react-native-paper';
import type { ShipdayDeliveryRecord } from '../../../../libs/types/delivery-management';
import { getDeliveryOrderDetail } from '../../lib/delivery-management';
import {
  canAssignShipdayDriver,
  formatShipdayStatusLabel,
  shipdayStatusTone,
} from '../../lib/delivery-management-state';
import { AssignDriverModal } from './AssignDriverModal';
import { DriverTrackingModal } from './DriverTrackingModal';

type Props = {
  visible?: boolean;
  id: string;
  reference: string;
  initialOrder?: ShipdayDeliveryRecord | null;
  onBack: () => void;
};

type ParsedShipdayItem = {
  name: string;
  quantity: number;
  unitPrice: number | null;
  addOns: string[];
  detail: string | null;
};

type TimelineEntry = {
  label: string;
  timestamp: string;
};

function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number.parseFloat(String(val));
  return Number.isFinite(n) ? n : null;
}

function formatDateTime(iso?: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DeliveryOrderDetail({
  visible = true,
  id,
  reference,
  initialOrder = null,
  onBack,
}: Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 920;
  const isLandscapeTablet = width >= 920;
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showTrackingModal, setShowTrackingModal] = useState(false);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['delivery-detail', id, reference],
    queryFn: () => getDeliveryOrderDetail(id, reference),
    enabled: visible && Boolean(id) && Boolean(reference),
  });

  const order = data?.order ?? initialOrder;
  const onDemand = data?.onDemand ?? null;

  const raw = (order?.raw ?? {}) as Record<string, any>;
  const costing = (raw.costing ?? {}) as Record<string, any>;
  const activityLog = (raw.activityLog ?? {}) as Record<string, any>;
  const customerRaw = (raw.customer ?? {}) as Record<string, any>;
  const restaurantRaw = (raw.restaurant ?? {}) as Record<string, any>;
  const carrierRaw = (raw.carrier ?? raw.assignedCarrier ?? {}) as Record<string, any>;

  const statusLabel = formatShipdayStatusLabel(order?.status);
  const statusTone = shipdayStatusTone(order?.status);
  const assignable = order ? canAssignShipdayDriver(order) : false;

  const providerName = useMemo(() => {
    const rawThirdParty = raw.thirdPartyDeliveryOrder as Record<string, any> | undefined;
    const candidate =
      onDemand?.provider ??
      onDemand?.name ??
      rawThirdParty?.provider ??
      rawThirdParty?.name ??
      null;
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
  }, [onDemand, raw.thirdPartyDeliveryOrder]);

  const thirdPartyStatus = useMemo(() => {
    const candidate = onDemand?.status ?? raw.thirdPartyDeliveryOrder?.status ?? null;
    return typeof candidate === 'string' && candidate.trim()
      ? formatShipdayStatusLabel(candidate)
      : null;
  }, [onDemand, raw.thirdPartyDeliveryOrder]);

  const thirdPartyFee = useMemo(
    () => parseNullableNumber(onDemand?.fee ?? raw.thirdPartyDeliveryOrder?.fee),
    [onDemand, raw.thirdPartyDeliveryOrder]
  );

  const trackingUrl = useMemo(() => {
    const url =
      order?.trackingUrl ||
      (typeof onDemand?.trackingUrl === 'string' ? onDemand.trackingUrl : null) ||
      (typeof raw.trackingLink === 'string' ? raw.trackingLink : null);
    return url && url.trim() ? url.trim() : null;
  }, [order?.trackingUrl, onDemand, raw.trackingLink]);

  const items = useMemo<ParsedShipdayItem[]>(() => {
    const rawItems = Array.isArray(raw.orderItem) ? raw.orderItem : [];
    return rawItems
      .filter((it: any) => it && (it.name || it.itemName))
      .map((it: any) => ({
        name: String(it.name || it.itemName || 'Item'),
        quantity: parseNullableNumber(it.quantity) ?? 1,
        unitPrice: parseNullableNumber(it.unitPrice ?? it.price),
        addOns: Array.isArray(it.addOns)
          ? it.addOns.map((a: any) => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
          : [],
        detail: typeof it.detail === 'string' && it.detail.trim() ? it.detail.trim() : null,
      }));
  }, [raw.orderItem]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const candidates: Array<[string, unknown]> = [
      ['Order placed', activityLog.placementTime || order?.createdAt],
      ['Driver assigned', activityLog.assignedTime],
      ['Heading to store', activityLog.startTime],
      ['Ready to deliver', activityLog.readyToDeliverTime],
      ['Picked up', activityLog.pickedUpTime],
      ['Delivered', activityLog.deliveryTime],
      ['Failed delivery', activityLog.failedDeliveryTime],
    ];
    const entries: TimelineEntry[] = [];
    for (const [label, rawTs] of candidates) {
      if (typeof rawTs === 'string') {
        const formatted = formatDateTime(rawTs);
        if (formatted) {
          entries.push({ label, timestamp: formatted });
        }
      }
    }
    return entries;
  }, [activityLog, order?.createdAt]);

  const expectedDropoff = formatDateTime(
    onDemand?.deliveryTime || activityLog.expectedDeliveryTime || null
  );
  const deliveryInstructions =
    typeof raw.deliveryInstruction === 'string' && raw.deliveryInstruction.trim()
      ? raw.deliveryInstruction.trim()
      : null;
  const customerEmail =
    typeof customerRaw.emailAddress === 'string' && customerRaw.emailAddress.trim()
      ? customerRaw.emailAddress.trim()
      : null;
  const pickupName =
    typeof restaurantRaw.name === 'string' && restaurantRaw.name.trim()
      ? restaurantRaw.name.trim()
      : null;
  const vehicleInfo =
    typeof carrierRaw.vehicleDescription === 'string' && carrierRaw.vehicleDescription.trim()
      ? carrierRaw.vehicleDescription.trim()
      : null;

  const orderTotalCost = parseNullableNumber(costing.totalCost);
  const taxAmount = parseNullableNumber(costing.tax);
  const tipAmount = parseNullableNumber(costing.tip);
  const discountAmount = parseNullableNumber(costing.discountAmount);

  const friendlyRef = order?.reference
    ? getFriendlyOrderNumber(order.reference) || order.reference
    : getFriendlyOrderNumber(reference) || reference;

  const subtitleText = order
    ? `${order.customerName || 'Customer'} · ${statusLabel}`
    : 'Loading delivery details';

  return (
    <FullScreenModal
      visible={visible}
      title={`Delivery #${friendlyRef}`}
      subtitle={subtitleText}
      onClose={onBack}
      closeLabel="Close delivery details"
      footer={
        <Surface style={styles.actionBar} elevation={0}>
          <View style={styles.secondaryActions}>
            <PaperButton
              mode="outlined"
              icon="refresh"
              onPress={() => void refetch()}
              loading={isFetching}
              disabled={isFetching}
              style={styles.actionButton}
              contentStyle={styles.actionButtonContent}
              compact={!isWide}
            >
              Refresh
            </PaperButton>
            {trackingUrl && (
              <PaperButton
                mode="outlined"
                icon="map-marker-outline"
                onPress={() => setShowTrackingModal(true)}
                style={styles.actionButton}
                contentStyle={styles.actionButtonContent}
                compact={!isWide}
              >
                Track Driver
              </PaperButton>
            )}
          </View>
          {assignable && order && (
            <PaperButton
              mode="contained"
              icon="truck-fast-outline"
              onPress={() => setShowAssignModal(true)}
              style={styles.primaryActionButton}
              contentStyle={styles.primaryActionButtonContent}
            >
              Assign Driver
            </PaperButton>
          )}
        </Surface>
      }
    >
      {isLoading && !order ? (
        <AsyncState loading title="Loading delivery details..." />
      ) : isError && !order ? (
        <AsyncState
          icon="alert-outline"
          title="Couldn’t load delivery details"
          description={error instanceof Error ? error.message : 'Check your connection and try again.'}
          retryLabel="Try again"
          retryMode="contained"
          onRetry={() => void refetch()}
        />
      ) : order ? (
        <ScrollView
          style={styles.scrollContent}
          contentContainerStyle={[
            styles.scrollContainer,
            width < 600 && { padding: 14, paddingBottom: 24 },
          ]}
        >
          <View style={styles.headerSub}>
            <StatusBadge label={statusLabel} tone={statusTone} />
            {providerName ? <StatusBadge label={providerName} tone="primary" /> : null}
            {order.createdAt ? (
              <Text style={styles.timeText}>{formatDateTime(order.createdAt)}</Text>
            ) : null}
            {isFetching ? <ActivityIndicator size="small" color={t.color.primary} /> : null}
          </View>

          {expectedDropoff && statusTone !== 'success' && statusTone !== 'danger' ? (
            <View style={styles.scheduledInfo}>
              <MaterialCommunityIcons name="clock-outline" size={16} color={t.color.warning} />
              <Text style={styles.scheduledText}>Estimated Dropoff: {expectedDropoff}</Text>
            </View>
          ) : null}

          <View
            style={[
              styles.orderDetailContent,
              isLandscapeTablet && styles.orderDetailContentLandscape,
            ]}
          >
            {/* Right column on landscape tablet, bottom/stacked on mobile — matches OrderDetailModal */}
            <View
              style={[
                styles.summaryGrid,
                isWide && !isLandscapeTablet && styles.summaryGridWide,
                isLandscapeTablet && styles.summaryGridLandscape,
              ]}
            >
              <View style={styles.infoPanel}>
                <Text style={styles.panelTitle}>Customer</Text>
                <Text style={styles.customerName}>{order.customerName || 'Guest'}</Text>
                {order.customerPhone ? (
                  <Text style={styles.contactText}>{order.customerPhone}</Text>
                ) : null}
                {customerEmail ? <Text style={styles.contactText}>{customerEmail}</Text> : null}
              </View>

              <View style={styles.infoPanel}>
                <View style={styles.panelTitleRow}>
                  <Text style={styles.panelTitle}>Driver & dispatch</Text>
                  <MaterialCommunityIcons
                    name="truck-delivery-outline"
                    size={20}
                    color={t.color.muted}
                  />
                </View>

                <View style={styles.dispatchBadges}>
                  <StatusBadge label={statusLabel} tone={statusTone} />
                  {thirdPartyStatus && thirdPartyStatus !== statusLabel ? (
                    <StatusBadge label={`${providerName || 'Courier'}: ${thirdPartyStatus}`} tone="primary" />
                  ) : null}
                </View>

                {order.driverName ? (
                  <View style={styles.driverDetails}>
                    <Text style={styles.deliveryDetailText}>Driver: {order.driverName}</Text>
                    {order.driverPhone ? (
                      <Text style={styles.deliveryDetailText}>Phone: {order.driverPhone}</Text>
                    ) : null}
                    {vehicleInfo ? (
                      <Text style={styles.deliveryDetailText}>Vehicle: {vehicleInfo}</Text>
                    ) : null}
                  </View>
                ) : (
                  <Text style={styles.unassignedText}>
                    {assignable
                      ? 'No driver assigned yet. Use Assign Driver below to view live 3rd-party quotes.'
                      : 'No driver details recorded for this delivery.'}
                  </Text>
                )}

                {providerName ? (
                  <Text style={styles.deliveryMetaText}>3rd-party provider: {providerName}</Text>
                ) : null}

                {trackingUrl ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setShowTrackingModal(true)}
                    style={styles.trackingLinkButton}
                  >
                    <MaterialCommunityIcons
                      name="map-marker-path"
                      size={16}
                      color={t.color.primary}
                    />
                    <Text style={styles.deliveryTrackingLink}>Track driver in app</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.infoPanel}>
                <Text style={styles.panelTitle}>Delivery summary</Text>
                <View style={styles.totalRows}>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>Order reference</Text>
                    <Text style={styles.totalValue}>{order.reference}</Text>
                  </View>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>Shipday ID</Text>
                    <Text style={styles.totalValue}>#{order.id}</Text>
                  </View>
                  {providerName ? (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Courier service</Text>
                      <Text style={styles.totalValue}>{providerName}</Text>
                    </View>
                  ) : null}
                  {thirdPartyFee !== null ? (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Courier quote</Text>
                      <Text style={styles.totalValue}>${thirdPartyFee.toFixed(2)}</Text>
                    </View>
                  ) : null}
                  {taxAmount !== null && taxAmount > 0 ? (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Tax</Text>
                      <Text style={styles.totalValue}>${taxAmount.toFixed(2)}</Text>
                    </View>
                  ) : null}
                  {discountAmount !== null && discountAmount > 0 ? (
                    <View style={styles.totalRow}>
                      <Text style={[styles.totalLabel, { color: t.color.primary }]}>Discount</Text>
                      <Text style={[styles.totalValue, { color: t.color.primary }]}>
                        -${discountAmount.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}
                  {tipAmount !== null && tipAmount > 0 ? (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Tip</Text>
                      <Text style={styles.totalValue}>${tipAmount.toFixed(2)}</Text>
                    </View>
                  ) : null}
                  {orderTotalCost !== null && orderTotalCost > 0 ? (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Order total</Text>
                      <Text style={styles.totalValue}>${orderTotalCost.toFixed(2)}</Text>
                    </View>
                  ) : null}

                  <Divider style={styles.totalDivider} />
                  <View style={styles.finalTotalRow}>
                    <Text style={styles.finalTotalLabel}>Delivery Fee</Text>
                    <Text style={styles.finalTotalValue}>
                      {order.deliveryFee !== null ? `$${order.deliveryFee.toFixed(2)}` : '—'}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Primary left column on landscape tablet */}
            <View
              style={[
                styles.orderDetailPrimary,
                isLandscapeTablet && styles.orderDetailPrimaryLandscape,
              ]}
            >
              <View style={styles.infoPanel}>
                <Text style={styles.panelTitle}>Route & addresses</Text>

                <View style={styles.routeStop}>
                  <View style={[styles.stopIconCircle, { backgroundColor: t.color.navyTint }]}>
                    <MaterialCommunityIcons
                      name="storefront-outline"
                      size={18}
                      color={t.color.navy}
                    />
                  </View>
                  <View style={styles.stopCopy}>
                    <Text style={styles.stopCaption}>PICKUP</Text>
                    {pickupName ? <Text style={styles.stopTitle}>{pickupName}</Text> : null}
                    <Text style={styles.stopAddress}>
                      {order.pickupAddress || 'Store pickup address'}
                    </Text>
                  </View>
                </View>

                <Divider style={styles.routeDivider} />

                <View style={styles.routeStop}>
                  <View style={[styles.stopIconCircle, { backgroundColor: t.color.primaryTint }]}>
                    <MaterialCommunityIcons
                      name="map-marker-outline"
                      size={18}
                      color={t.color.primary}
                    />
                  </View>
                  <View style={styles.stopCopy}>
                    <Text style={styles.stopCaption}>DROPOFF</Text>
                    {order.customerName ? (
                      <Text style={styles.stopTitle}>{order.customerName}</Text>
                    ) : null}
                    <Text style={styles.stopAddress}>
                      {order.deliveryAddress || 'No dropoff address recorded'}
                    </Text>
                  </View>
                </View>

                {deliveryInstructions ? (
                  <View style={styles.instructionsBox}>
                    <MaterialCommunityIcons
                      name="note-text-outline"
                      size={18}
                      color={t.color.navy}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.instructionsLabel}>Delivery instructions</Text>
                      <Text style={styles.instructionsText}>{deliveryInstructions}</Text>
                    </View>
                  </View>
                ) : null}
              </View>

              {items.length > 0 ? (
                <View style={styles.infoPanel}>
                  <Text style={styles.panelTitle}>
                    Items · {items.reduce((sum, item) => sum + item.quantity, 0)}
                  </Text>
                  <View>
                    {items.map((item, index) => (
                      <View key={`${item.name}-${index}`} style={styles.itemRow}>
                        <View style={styles.itemHeader}>
                          <Text style={styles.itemName}>
                            {item.quantity}x {item.name}
                          </Text>
                          {item.unitPrice !== null ? (
                            <Text style={styles.itemPrice}>
                              ${(item.unitPrice * item.quantity).toFixed(2)}
                            </Text>
                          ) : null}
                        </View>
                        {item.detail ? (
                          <Text style={styles.itemComment}>Note: {item.detail}</Text>
                        ) : null}
                        {item.addOns.length > 0 ? (
                          <View style={styles.addonsList}>
                            {item.addOns.map((addon, aIdx) => (
                              <Text key={`addon-${aIdx}`} style={styles.addonText}>
                                + {addon}
                              </Text>
                            ))}
                          </View>
                        ) : null}
                        {index < items.length - 1 ? <Divider style={styles.divider} /> : null}
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {timeline.length > 0 ? (
                <View style={styles.infoPanel}>
                  <Text style={styles.panelTitle}>Status timeline</Text>
                  <View style={styles.timelineList}>
                    {timeline.map((entry, idx) => (
                      <React.Fragment key={`${entry.label}-${idx}`}>
                        <View style={styles.timelineRow}>
                          <View style={styles.timelineLabelGroup}>
                            <View style={styles.timelineDot} />
                            <Text style={styles.timelineLabel}>{entry.label}</Text>
                          </View>
                          <Text style={styles.timelineTime}>{entry.timestamp}</Text>
                        </View>
                        {idx < timeline.length - 1 ? (
                          <Divider style={styles.timelineDivider} />
                        ) : null}
                      </React.Fragment>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        </ScrollView>
      ) : null}

      <AssignDriverModal
        visible={showAssignModal}
        order={order}
        onDismiss={() => setShowAssignModal(false)}
        onAssigned={() => void refetch()}
      />

      <DriverTrackingModal
        visible={showTrackingModal}
        url={trackingUrl}
        title={`Track Delivery #${friendlyRef}`}
        subtitle={
          order?.driverName
            ? `Driver: ${order.driverName}${providerName ? ` · ${providerName}` : ''}`
            : providerName || 'Live courier location'
        }
        onClose={() => setShowTrackingModal(false)}
      />
    </FullScreenModal>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flex: 1,
  },
  scrollContainer: {
    padding: 18,
    paddingBottom: 24,
  },
  headerSub: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 16,
    gap: 8,
  },
  timeText: {
    fontSize: 14,
    color: t.color.muted,
  },
  scheduledInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 14,
    gap: 6,
  },
  scheduledText: {
    fontSize: 14,
    fontWeight: '700',
    color: t.color.warning,
  },
  orderDetailContent: {
    gap: 16,
    flexDirection: 'column',
  },
  orderDetailContentLandscape: {
    flexDirection: 'row-reverse',
    alignItems: 'flex-start',
    gap: 20,
  },
  summaryGrid: {
    gap: 14,
  },
  summaryGridWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 14,
  },
  summaryGridLandscape: {
    width: '38%',
    flexShrink: 0,
    flexDirection: 'column',
  },
  orderDetailPrimary: {
    gap: 14,
  },
  orderDetailPrimaryLandscape: {
    flex: 1,
    minWidth: 0,
  },
  infoPanel: {
    backgroundColor: '#fff',
    borderRadius: t.radius.card,
    borderWidth: 1,
    borderColor: t.color.border,
    padding: 18,
    gap: 10,
  },
  panelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  panelTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: t.color.text,
  },
  customerName: {
    fontSize: 18,
    fontWeight: '700',
    color: t.color.text,
  },
  contactText: {
    fontSize: 14,
    color: t.color.muted,
  },
  dispatchBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  driverDetails: {
    gap: 4,
    marginTop: 2,
  },
  deliveryDetailText: {
    fontSize: 14,
    color: '#1f2937',
    fontWeight: '600',
  },
  deliveryMetaText: {
    fontSize: 13,
    color: t.color.muted,
  },
  unassignedText: {
    fontSize: 14,
    color: t.color.muted,
    lineHeight: 20,
  },
  trackingLinkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  deliveryTrackingLink: {
    fontSize: 14,
    color: t.color.primary,
    fontWeight: '700',
  },
  totalRows: {
    gap: 8,
    marginTop: 2,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  totalLabel: {
    fontSize: 14,
    color: t.color.muted,
  },
  totalValue: {
    fontSize: 14,
    color: t.color.text,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  totalDivider: {
    marginVertical: 6,
  },
  finalTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  finalTotalLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: t.color.text,
  },
  finalTotalValue: {
    fontSize: 28,
    fontWeight: '700',
    color: t.color.text,
    fontVariant: ['tabular-nums'],
  },
  routeStop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 4,
  },
  stopIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  stopCopy: {
    flex: 1,
    gap: 2,
  },
  stopCaption: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: t.color.muted,
  },
  stopTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: t.color.text,
  },
  stopAddress: {
    fontSize: 15,
    color: t.color.text,
    lineHeight: 21,
  },
  routeDivider: {
    marginVertical: 6,
  },
  instructionsBox: {
    marginTop: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#F7F9F8',
    borderWidth: 1,
    borderColor: t.color.border,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  instructionsLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: t.color.navy,
  },
  instructionsText: {
    fontSize: 14,
    color: t.color.muted,
    lineHeight: 20,
  },
  itemRow: {
    paddingVertical: 10,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  itemName: {
    fontSize: 16,
    fontWeight: '600',
    color: t.color.text,
    flex: 1,
  },
  itemPrice: {
    fontSize: 16,
    fontWeight: '700',
    color: t.color.text,
    fontVariant: ['tabular-nums'],
  },
  itemComment: {
    fontSize: 14,
    color: '#b45309',
    fontStyle: 'italic',
    marginTop: 4,
  },
  addonsList: {
    marginTop: 4,
    paddingLeft: 12,
    gap: 2,
  },
  addonText: {
    fontSize: 13,
    color: t.color.muted,
  },
  divider: {
    marginTop: 12,
  },
  timelineList: {
    marginTop: 2,
  },
  timelineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  timelineLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: t.color.primary,
  },
  timelineLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: t.color.text,
  },
  timelineTime: {
    fontSize: 13,
    color: t.color.muted,
    fontVariant: ['tabular-nums'],
  },
  timelineDivider: {
    backgroundColor: t.color.border,
  },
  actionBar: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: t.color.surface,
    borderTopWidth: 1,
    borderTopColor: t.color.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  secondaryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionButton: {
    borderRadius: 12,
    borderColor: t.color.border,
    backgroundColor: '#fff',
  },
  actionButtonContent: {
    minHeight: 48,
  },
  primaryActionButton: {
    borderRadius: t.radius.control,
    backgroundColor: t.color.primary,
  },
  primaryActionButtonContent: {
    height: 48,
  },
});
