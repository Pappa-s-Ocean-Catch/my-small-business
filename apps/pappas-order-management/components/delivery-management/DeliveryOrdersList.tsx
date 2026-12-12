import { ActionButton as Button } from '@/components/ui/ActionButton';
import {
  AsyncState,
  EditorSheet,
  FormField,
  SearchField as Searchbar,
  StatusBadge,
} from '@/components/ui';
import { ChoiceTabs } from '@/components/ui/ChoiceTabs';
import { designTokens as t } from '@/lib/redesign';
import { formatDateToLocalISO } from '@/utils/orderUtils';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useQuery } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { IconButton, Surface, Text } from 'react-native-paper';
import type { ShipdayDeliveryRecord } from '../../../../libs/types/delivery-management';
import { getDeliveryOrders, getLiveDeliveryOrders } from '../../lib/delivery-management';
import {
  canAssignShipdayDriver,
  currentMonthDateStrings,
  dateRangeBounds,
  formatShipdayStatusLabel,
  previousMonthDateStrings,
  shipdayStatusTone,
  summarizeDeliveryFees,
} from '../../lib/delivery-management-state';
import { AssignDriverModal } from './AssignDriverModal';

type Props = {
  onSelectOrder: (order: ShipdayDeliveryRecord) => void;
  onNewDelivery?: () => void;
};

type TabMode = 'live' | 'completed';
type DateFilterMode = 'today' | 'week' | 'month' | 'range';

function formatShortDate(isoDateStr: string, includeYear = true): string {
  const dt = new Date(`${isoDateStr}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDateStr;
  return dt.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

function formatRangeLabel(fromStr: string, toStr: string): string {
  if (fromStr === toStr) {
    return formatShortDate(fromStr, true);
  }
  const sameYear = fromStr.slice(0, 4) === toStr.slice(0, 4);
  return `${formatShortDate(fromStr, !sameYear)} – ${formatShortDate(toStr, true)}`;
}

export function DeliveryOrdersList({ onSelectOrder, onNewDelivery }: Props) {
  const { width } = useWindowDimensions();
  const isCompact = width < 600;

  const [activeTab, setActiveTab] = useState<TabMode>('live');
  const [search, setSearch] = useState('');
  const [assigningOrder, setAssigningOrder] = useState<ShipdayDeliveryRecord | null>(null);

  const todayDate = formatDateToLocalISO(new Date());
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('today');
  const [customFromDate, setCustomFromDate] = useState<string>(todayDate);
  const [customToDate, setCustomToDate] = useState<string>(todayDate);

  // Range picker modal state
  const [showRangePicker, setShowRangePicker] = useState(false);
  const [editingBound, setEditingBound] = useState<'from' | 'to'>('from');
  const [androidPickerOpen, setAndroidPickerOpen] = useState(false);
  const [draftFromStr, setDraftFromStr] = useState<string>(todayDate);
  const [draftToStr, setDraftToStr] = useState<string>(todayDate);

  const activeDateStrings = useMemo(() => {
    if (dateFilterMode === 'today') {
      return { fromDateStr: todayDate, toDateStr: todayDate };
    }
    if (dateFilterMode === 'week') {
      const weekAgo = new Date(`${todayDate}T12:00:00`);
      weekAgo.setDate(weekAgo.getDate() - 6);
      return { fromDateStr: formatDateToLocalISO(weekAgo), toDateStr: todayDate };
    }
    if (dateFilterMode === 'month') {
      return currentMonthDateStrings(todayDate);
    }
    return { fromDateStr: customFromDate, toDateStr: customToDate };
  }, [dateFilterMode, todayDate, customFromDate, customToDate]);

  const { from, to } = useMemo(
    () => dateRangeBounds(activeDateStrings.fromDateStr, activeDateStrings.toDateStr),
    [activeDateStrings.fromDateStr, activeDateStrings.toDateStr]
  );

  const liveQuery = useQuery({
    queryKey: ['delivery-orders-live'],
    queryFn: getLiveDeliveryOrders,
  });

  const completedQuery = useQuery({
    queryKey: ['delivery-orders', from, to, 1],
    queryFn: () => getDeliveryOrders({ from, to, page: 1 }),
    enabled: activeTab === 'completed',
  });

  const activeQuery = activeTab === 'live' ? liveQuery : completedQuery;
  const orders = activeQuery.data?.orders ?? [];
  const liveCount = liveQuery.data?.orders?.length;

  const filteredOrders = useMemo(() => {
    if (!search.trim()) return orders;
    const lowerSearch = search.trim().toLowerCase();
    return orders.filter(
      (o) =>
        o.reference.toLowerCase().includes(lowerSearch) ||
        o.customerName?.toLowerCase().includes(lowerSearch) ||
        o.customerPhone?.toLowerCase().includes(lowerSearch) ||
        o.deliveryAddress?.toLowerCase().includes(lowerSearch) ||
        o.driverName?.toLowerCase().includes(lowerSearch)
    );
  }, [orders, search]);

  const feeSummary = useMemo(() => summarizeDeliveryFees(filteredOrders), [filteredOrders]);

  const isSingleDay = activeDateStrings.fromDateStr === activeDateStrings.toDateStr;
  const isNextDayDisabled = !isSingleDay || activeDateStrings.toDateStr >= todayDate;

  const openRangePicker = () => {
    setDraftFromStr(activeDateStrings.fromDateStr);
    setDraftToStr(activeDateStrings.toDateStr);
    setEditingBound('from');
    setAndroidPickerOpen(false);
    setShowRangePicker(true);
  };

  const navigateSingleDay = (direction: 'prev' | 'next') => {
    const baseStr = activeDateStrings.fromDateStr;
    const d = new Date(`${baseStr}T12:00:00`);
    if (direction === 'prev') {
      d.setDate(d.getDate() - 1);
    } else {
      d.setDate(d.getDate() + 1);
      if (formatDateToLocalISO(d) > todayDate) return;
    }
    const nextStr = formatDateToLocalISO(d);
    setCustomFromDate(nextStr);
    setCustomToDate(nextStr);
    setDateFilterMode(nextStr === todayDate ? 'today' : 'range');
  };

  const updateDraftBound = (bound: 'from' | 'to', nextStr: string) => {
    if (bound === 'from') {
      setDraftFromStr(nextStr);
      if (nextStr > draftToStr) {
        setDraftToStr(nextStr);
      }
    } else {
      setDraftToStr(nextStr);
      if (nextStr < draftFromStr) {
        setDraftFromStr(nextStr);
      }
    }
  };

  const onNativeDateChange = (event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS === 'android') {
      setAndroidPickerOpen(false);
    }
    if (event.type === 'set' && date) {
      updateDraftBound(editingBound, formatDateToLocalISO(date));
    }
  };

  const setDraftPreset = (preset: 'today' | 'yesterday' | 'week' | 'month' | 'prevMonth') => {
    if (preset === 'today') {
      setDraftFromStr(todayDate);
      setDraftToStr(todayDate);
      return;
    }
    if (preset === 'yesterday') {
      const y = new Date(`${todayDate}T12:00:00`);
      y.setDate(y.getDate() - 1);
      const yStr = formatDateToLocalISO(y);
      setDraftFromStr(yStr);
      setDraftToStr(yStr);
      return;
    }
    if (preset === 'week') {
      const w = new Date(`${todayDate}T12:00:00`);
      w.setDate(w.getDate() - 6);
      setDraftFromStr(formatDateToLocalISO(w));
      setDraftToStr(todayDate);
      return;
    }
    if (preset === 'month') {
      const m = currentMonthDateStrings(todayDate);
      setDraftFromStr(m.fromDateStr);
      setDraftToStr(m.toDateStr);
      return;
    }
    const pm = previousMonthDateStrings(todayDate);
    setDraftFromStr(pm.fromDateStr);
    setDraftToStr(pm.toDateStr);
  };

  const draftRangeValid = useMemo(() => {
    try {
      dateRangeBounds(draftFromStr, draftToStr);
      return true;
    } catch {
      return false;
    }
  }, [draftFromStr, draftToStr]);

  const applyDraftRange = () => {
    if (!draftRangeValid) return;
    setCustomFromDate(draftFromStr);
    setCustomToDate(draftToStr);
    if (draftFromStr === todayDate && draftToStr === todayDate) {
      setDateFilterMode('today');
    } else {
      const month = currentMonthDateStrings(todayDate);
      if (draftFromStr === month.fromDateStr && draftToStr === month.toDateStr) {
        setDateFilterMode('month');
      } else {
        setDateFilterMode('range');
      }
    }
    setAndroidPickerOpen(false);
    setShowRangePicker(false);
  };

  const activeRangeDisplay = useMemo(
    () => formatRangeLabel(activeDateStrings.fromDateStr, activeDateStrings.toDateStr),
    [activeDateStrings.fromDateStr, activeDateStrings.toDateStr]
  );

  const activeDraftPickerDate = useMemo(() => {
    const target = editingBound === 'from' ? draftFromStr : draftToStr;
    const parsed = new Date(`${target}T12:00:00`);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [editingBound, draftFromStr, draftToStr]);

  const renderItem = ({ item }: { item: ShipdayDeliveryRecord }) => {
    const showAssignButton = canAssignShipdayDriver(item);
    const createdLabel = item.createdAt
      ? new Date(item.createdAt).toLocaleString([], {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

    return (
      <Surface style={styles.card} elevation={0}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View delivery ${item.reference}`}
          onPress={() => onSelectOrder(item)}
          style={styles.cardPressable}
        >
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <Text variant="titleMedium" style={styles.referenceText}>
                {item.reference}
              </Text>
              {createdLabel ? (
                <Text variant="bodySmall" style={styles.mutedText}>
                  {createdLabel}
                </Text>
              ) : null}
            </View>
            <StatusBadge
              label={formatShipdayStatusLabel(item.status)}
              tone={shipdayStatusTone(item.status)}
            />
          </View>

          <View style={styles.cardBody}>
            <Text variant="bodyMedium" style={styles.primaryBodyText}>
              To: {item.customerName || 'Guest'}
              {item.customerPhone ? ` · ${item.customerPhone}` : ''}
            </Text>
            <Text variant="bodySmall" style={styles.mutedText}>
              Dropoff: {item.deliveryAddress || 'N/A'}
            </Text>
            {item.driverName ? (
              <Text variant="bodySmall" style={styles.driverText}>
                Driver: {item.driverName}
                {item.driverPhone ? ` · ${item.driverPhone}` : ''}
              </Text>
            ) : null}
          </View>
        </Pressable>

        <View style={styles.cardFooter}>
          <Text variant="labelMedium" style={styles.feeText}>
            {item.deliveryFee !== null ? `Fee: $${item.deliveryFee.toFixed(2)}` : 'Fee: —'}
          </Text>
          <View style={styles.cardActions}>
            <Button mode="outlined" compact onPress={() => onSelectOrder(item)}>
              View order
            </Button>
            {showAssignButton && (
              <Button
                mode="contained"
                compact
                icon="truck-fast-outline"
                onPress={() => setAssigningOrder(item)}
              >
                Assign driver
              </Button>
            )}
          </View>
        </View>
      </Surface>
    );
  };

  return (
    <View style={styles.container}>
      <View style={[styles.topControls, { padding: width >= 1100 ? 16 : 12 }]}>
        <ChoiceTabs
          value={activeTab}
          onValueChange={(val) => setActiveTab(val as TabMode)}
          buttons={[
            {
              value: 'live',
              label: typeof liveCount === 'number' ? `Live (${liveCount})` : 'Live',
            },
            {
              value: 'completed',
              label: 'Completed (All)',
            },
          ]}
        />

        <View style={[styles.searchRow, { flexDirection: isCompact ? 'column' : 'row' }]}>
          <Searchbar
            placeholder="Search order #, customer, phone, or address"
            onChangeText={setSearch}
            value={search}
            style={isCompact ? undefined : { flex: 1 }}
          />
          {onNewDelivery && (
            <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={onNewDelivery}>
              New delivery
            </Button>
          )}
        </View>

        {activeTab === 'completed' && (
          <>
            <View style={styles.dateFilterRow}>
              <View style={styles.presetButtons}>
                <Button
                  mode="outlined"
                  contentStyle={{ minHeight: 44 }}
                  style={{
                    backgroundColor:
                      dateFilterMode === 'today' ? t.color.primaryTint : t.color.surface,
                    borderColor: dateFilterMode === 'today' ? t.color.primary : t.color.border,
                  }}
                  onPress={() => {
                    setCustomFromDate(todayDate);
                    setCustomToDate(todayDate);
                    setDateFilterMode('today');
                  }}
                >
                  Today
                </Button>
                <Button
                  mode="outlined"
                  contentStyle={{ minHeight: 44 }}
                  style={{
                    backgroundColor:
                      dateFilterMode === 'week' ? t.color.primaryTint : t.color.surface,
                    borderColor: dateFilterMode === 'week' ? t.color.primary : t.color.border,
                  }}
                  onPress={() => setDateFilterMode('week')}
                >
                  Last 7 days
                </Button>
                <Button
                  mode="outlined"
                  contentStyle={{ minHeight: 44 }}
                  style={{
                    backgroundColor:
                      dateFilterMode === 'month' ? t.color.primaryTint : t.color.surface,
                    borderColor: dateFilterMode === 'month' ? t.color.primary : t.color.border,
                  }}
                  onPress={() => setDateFilterMode('month')}
                >
                  This month
                </Button>
              </View>

              <View style={styles.dateStepper}>
                {isSingleDay && (
                  <IconButton
                    icon="chevron-left"
                    accessibilityLabel="Previous day"
                    onPress={() => navigateSingleDay('prev')}
                    style={styles.dateArrow}
                  />
                )}
                <Button
                  mode="outlined"
                  icon="calendar-range"
                  accessibilityLabel="Filter by date range"
                  contentStyle={{ minHeight: 44 }}
                  style={{
                    backgroundColor:
                      dateFilterMode === 'range' ? t.color.primaryTint : t.color.surface,
                    borderColor: dateFilterMode === 'range' ? t.color.primary : t.color.border,
                  }}
                  onPress={openRangePicker}
                >
                  {activeRangeDisplay}
                </Button>
                {isSingleDay && (
                  <IconButton
                    icon="chevron-right"
                    accessibilityLabel="Next day"
                    onPress={() => navigateSingleDay('next')}
                    disabled={isNextDayDisabled}
                    style={styles.dateArrow}
                  />
                )}
              </View>
            </View>

            {!completedQuery.isLoading && !completedQuery.isError && (
              <View style={styles.summaryRow}>
                <View style={[styles.statBox, isCompact && styles.compactStatBox]}>
                  <Text style={styles.statLabel}>Deliveries</Text>
                  <Text style={[styles.statValue, isCompact && styles.compactStatValue]}>
                    {feeSummary.totalOrders}
                  </Text>
                </View>

                <View style={[styles.statBox, isCompact && styles.compactStatBox]}>
                  <Text style={styles.statLabel}>Delivered</Text>
                  <Text style={[styles.statValue, isCompact && styles.compactStatValue]}>
                    {feeSummary.deliveredOrders}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statBox,
                    styles.totalFeeStatBox,
                    isCompact && styles.compactStatBox,
                  ]}
                >
                  <Text style={styles.statLabel}>Total delivery fees</Text>
                  <Text
                    style={[
                      styles.statValue,
                      styles.totalFeeStatValue,
                      isCompact && styles.compactStatValue,
                    ]}
                  >
                    ${feeSummary.totalFee.toFixed(2)}
                  </Text>
                </View>
              </View>
            )}
          </>
        )}
      </View>

      {activeQuery.isLoading ? (
        <AsyncState
          loading
          title={activeTab === 'live' ? 'Loading live deliveries...' : 'Loading deliveries...'}
        />
      ) : activeQuery.isError ? (
        <AsyncState
          title="Deliveries couldn’t load"
          icon="alert-outline"
          description={
            activeQuery.error instanceof Error
              ? activeQuery.error.message
              : 'Check your connection and try again.'
          }
          retryLabel="Try again"
          retryMode="contained"
          onRetry={() => void activeQuery.refetch()}
        />
      ) : (
        <FlatList
          data={filteredOrders}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            <RefreshControl
              refreshing={activeQuery.isRefetching}
              onRefresh={() => void activeQuery.refetch()}
            />
          }
          ListEmptyComponent={
            <AsyncState
              icon={activeTab === 'live' ? 'truck-check-outline' : 'calendar-blank-outline'}
              title={
                search.trim()
                  ? 'No matching deliveries'
                  : activeTab === 'live'
                  ? 'No live Shipday orders'
                  : 'No deliveries for this period'
              }
              description={
                search.trim()
                  ? 'Try another order number, customer name, or address.'
                  : activeTab === 'live'
                  ? 'Active Shipday deliveries will appear here automatically.'
                  : 'Choose another date range or switch to This month.'
              }
              retryLabel={activeTab === 'completed' && !search.trim() ? 'Choose dates' : 'Refresh'}
              retryMode="outlined"
              onRetry={
                activeTab === 'completed' && !search.trim()
                  ? openRangePicker
                  : () => void activeQuery.refetch()
              }
            />
          }
          contentContainerStyle={styles.listContainer}
        />
      )}

      <AssignDriverModal
        visible={Boolean(assigningOrder)}
        order={assigningOrder}
        onDismiss={() => setAssigningOrder(null)}
      />

      <EditorSheet
        visible={showRangePicker}
        title="Filter by date range"
        subtitle={`${formatShortDate(draftFromStr)} – ${formatShortDate(draftToStr)}`}
        onDismiss={() => {
          setAndroidPickerOpen(false);
          setShowRangePicker(false);
        }}
        footer={
          <>
            <Button
              mode="outlined"
              onPress={() => {
                setAndroidPickerOpen(false);
                setShowRangePicker(false);
              }}
            >
              Cancel
            </Button>
            <Button mode="contained" onPress={applyDraftRange} disabled={!draftRangeValid}>
              Apply range
            </Button>
          </>
        }
      >
        <View style={styles.rangePresetRow}>
          <Button mode="outlined" compact onPress={() => setDraftPreset('today')}>
            Today
          </Button>
          <Button mode="outlined" compact onPress={() => setDraftPreset('yesterday')}>
            Yesterday
          </Button>
          <Button mode="outlined" compact onPress={() => setDraftPreset('week')}>
            Last 7 days
          </Button>
          <Button mode="outlined" compact onPress={() => setDraftPreset('month')}>
            This month
          </Button>
          <Button mode="outlined" compact onPress={() => setDraftPreset('prevMonth')}>
            Last month
          </Button>
        </View>

        {Platform.OS === 'web' ? (
          <View style={styles.rangeBoundsRow}>
            <FormField
              label="From (YYYY-MM-DD)"
              value={draftFromStr}
              onChangeText={(val) => setDraftFromStr(val.trim())}
              placeholder="2026-12-01"
              style={{ flex: 1 }}
            />
            <FormField
              label="To (YYYY-MM-DD)"
              value={draftToStr}
              onChangeText={(val) => setDraftToStr(val.trim())}
              placeholder={todayDate}
              style={{ flex: 1 }}
            />
          </View>
        ) : (
          <>
            <View style={styles.rangeBoundsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select From date"
                accessibilityState={{ selected: editingBound === 'from' }}
                onPress={() => {
                  setEditingBound('from');
                  if (Platform.OS === 'android') {
                    setAndroidPickerOpen(true);
                  }
                }}
                style={[
                  styles.boundSelectorCard,
                  editingBound === 'from' && styles.boundSelectorCardActive,
                ]}
              >
                <Text style={styles.boundCaption}>FROM</Text>
                <Text style={styles.boundValue}>{formatShortDate(draftFromStr)}</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select To date"
                accessibilityState={{ selected: editingBound === 'to' }}
                onPress={() => {
                  setEditingBound('to');
                  if (Platform.OS === 'android') {
                    setAndroidPickerOpen(true);
                  }
                }}
                style={[
                  styles.boundSelectorCard,
                  editingBound === 'to' && styles.boundSelectorCardActive,
                ]}
              >
                <Text style={styles.boundCaption}>TO</Text>
                <Text style={styles.boundValue}>{formatShortDate(draftToStr)}</Text>
              </Pressable>
            </View>

            {Platform.OS === 'android' ? (
              <>
                <Text style={styles.androidHintText}>
                  Tap From or To above to open the calendar picker.
                </Text>
                {androidPickerOpen && (
                  <DateTimePicker
                    value={activeDraftPickerDate}
                    mode="date"
                    display="default"
                    onChange={onNativeDateChange}
                    maximumDate={new Date()}
                  />
                )}
              </>
            ) : (
              showRangePicker && (
                <DateTimePicker
                  value={activeDraftPickerDate}
                  mode="date"
                  display="inline"
                  onChange={onNativeDateChange}
                  maximumDate={new Date()}
                />
              )
            )}
          </>
        )}
      </EditorSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.background,
  },
  topControls: {
    gap: 12,
    backgroundColor: t.color.background,
  },
  searchRow: {
    alignItems: 'stretch',
    gap: 8,
  },
  dateFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  presetButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dateStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dateArrow: {
    margin: 0,
    width: 44,
    height: 44,
  },
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statBox: {
    flex: 1,
    minWidth: 110,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: t.color.surface,
    borderRadius: t.radius.card,
    borderWidth: 1,
    borderColor: t.color.border,
    gap: 4,
  },
  totalFeeStatBox: {
    borderColor: t.color.primary,
    backgroundColor: t.color.primaryTint,
  },
  compactStatBox: {
    minWidth: 92,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  statLabel: {
    fontSize: 12,
    color: t.color.muted,
    fontWeight: '600',
  },
  statValue: {
    fontSize: 22,
    fontWeight: '700',
    color: t.color.text,
    fontVariant: ['tabular-nums'],
  },
  totalFeeStatValue: {
    color: t.color.primary,
  },
  compactStatValue: {
    fontSize: 17,
  },
  rangePresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  rangeBoundsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  boundSelectorCard: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: t.radius.card,
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    gap: 4,
  },
  boundSelectorCardActive: {
    borderColor: t.color.primary,
    backgroundColor: t.color.primaryTint,
  },
  boundCaption: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: t.color.muted,
  },
  boundValue: {
    fontSize: 16,
    fontWeight: '700',
    color: t.color.text,
  },
  androidHintText: {
    fontSize: 13,
    color: t.color.muted,
  },
  listContainer: {
    padding: 12,
    flexGrow: 1,
  },
  card: {
    marginBottom: 12,
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    borderRadius: t.radius.card,
    overflow: 'hidden',
  },
  cardPressable: {
    padding: 14,
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 8,
  },
  referenceText: {
    fontWeight: '700',
    color: t.color.text,
  },
  cardBody: {
    gap: 3,
  },
  primaryBodyText: {
    color: t.color.text,
    fontWeight: '500',
  },
  driverText: {
    color: t.color.primary,
    fontWeight: '600',
    marginTop: 2,
  },
  mutedText: {
    color: t.color.muted,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: t.color.border,
    backgroundColor: t.color.surface,
  },
  feeText: {
    color: t.color.text,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
});
