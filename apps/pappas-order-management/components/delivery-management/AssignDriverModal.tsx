import { appDialog as Alert } from '@/lib/app-dialog';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { AsyncState, EditorSheet } from '@/components/ui';
import { designTokens as t } from '@/lib/redesign';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Divider, RadioButton, Surface, Text } from 'react-native-paper';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { assignDeliveryOrder, getDeliveryOrderEstimates } from '../../lib/delivery-management';
import {
  estimateSelectionKey,
  partitionDeliveryEstimates,
  pickDefaultEstimateKey,
} from '../../lib/delivery-management-state';
import type { DeliveryQuoteOption, ShipdayDeliveryRecord } from '../../../../libs/types/delivery-management';

type Props = {
  visible: boolean;
  order: ShipdayDeliveryRecord | null;
  onDismiss: () => void;
  onAssigned?: () => void;
};

function formatEtaLabel(quote: DeliveryQuoteOption): string | null {
  const parts: string[] = [];
  if (quote.pickupMinutes !== null && Number.isFinite(quote.pickupMinutes)) {
    parts.push(`Pickup ~${Math.round(quote.pickupMinutes)} min`);
  } else if (quote.pickupAt) {
    const dt = new Date(quote.pickupAt);
    if (!Number.isNaN(dt.getTime())) {
      parts.push(`Pickup ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    }
  }

  if (quote.deliveryMinutes !== null && Number.isFinite(quote.deliveryMinutes)) {
    parts.push(`Dropoff ~${Math.round(quote.deliveryMinutes)} min`);
  } else if (quote.deliveryAt) {
    const dt = new Date(quote.deliveryAt);
    if (!Number.isNaN(dt.getTime())) {
      parts.push(`Dropoff ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    }
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

export function AssignDriverModal({ visible, order, onDismiss, onAssigned }: Props) {
  const queryClient = useQueryClient();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const orderId = order?.id ?? '';

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['delivery-order-estimates', orderId],
    queryFn: () => getDeliveryOrderEstimates(orderId),
    enabled: visible && Boolean(orderId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const { available, unavailable } = useMemo(
    () => partitionDeliveryEstimates(data?.quotes ?? []),
    [data?.quotes]
  );

  useEffect(() => {
    if (!visible) {
      setSelectedKey(null);
      return;
    }
    if (available.length === 0) {
      setSelectedKey(null);
      return;
    }
    const stillValid = available.some((q, idx) => estimateSelectionKey(q, idx) === selectedKey);
    if (!stillValid) {
      setSelectedKey(pickDefaultEstimateKey(available));
    }
  }, [visible, available, selectedKey]);

  const chosenQuote = useMemo(() => {
    if (!selectedKey) return null;
    return available.find((q, idx) => estimateSelectionKey(q, idx) === selectedKey) ?? null;
  }, [available, selectedKey]);

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!order || !chosenQuote) {
        throw new Error('Please choose a delivery quote first.');
      }
      return assignDeliveryOrder(order.id, chosenQuote, order.reference);
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['delivery-orders-live'] });
      void queryClient.invalidateQueries({ queryKey: ['delivery-orders'] });
      if (order) {
        void queryClient.invalidateQueries({ queryKey: ['delivery-detail', order.id, order.reference] });
      }
      const refLabel = order?.reference || result.shipdayOrderId;
      onAssigned?.();
      onDismiss();
      Alert.alert('Driver Assigned', `Assigned ${result.provider} to delivery ${refLabel}.`);
    },
    onError: (err: unknown) => {
      Alert.alert(
        'Assignment Failed',
        err instanceof Error ? err.message : 'Unable to assign driver for this order.'
      );
    },
  });

  return (
    <EditorSheet
      visible={visible}
      title={order ? `Assign driver · ${order.reference}` : 'Assign driver'}
      subtitle={order?.deliveryAddress || undefined}
      pending={assignMutation.isPending}
      onDismiss={onDismiss}
      footer={(requestDismiss) => (
        <>
          <Button mode="outlined" onPress={requestDismiss} disabled={assignMutation.isPending}>
            Cancel
          </Button>
          <Button
            mode="contained"
            icon="truck-fast-outline"
            onPress={() => assignMutation.mutate()}
            disabled={!chosenQuote || isFetching || assignMutation.isPending}
            loading={assignMutation.isPending}
          >
            {chosenQuote ? `Assign ${chosenQuote.provider} ($${chosenQuote.fee.toFixed(2)})` : 'Assign driver'}
          </Button>
        </>
      )}
    >
      {order && (
        <Surface style={styles.summaryBox} elevation={0}>
          <Text variant="labelLarge" style={styles.summaryTitle}>
            Customer: {order.customerName || 'Guest'}
            {order.customerPhone ? ` · ${order.customerPhone}` : ''}
          </Text>
          {order.deliveryAddress ? (
            <Text variant="bodySmall" style={styles.mutedText}>
              Dropoff: {order.deliveryAddress}
            </Text>
          ) : null}
        </Surface>
      )}

      <View style={styles.quotesHeader}>
        <Text variant="titleSmall" style={styles.sectionHeading}>
          Available 3rd-party quotes
        </Text>
        <Button
          mode="text"
          icon="refresh"
          compact
          onPress={() => void refetch()}
          disabled={isFetching || assignMutation.isPending}
        >
          Refresh quotes
        </Button>
      </View>

      {isLoading || isFetching ? (
        <AsyncState loading title="Fetching delivery quotes from Shipday..." />
      ) : isError ? (
        <AsyncState
          icon="alert-outline"
          title="Couldn’t get delivery quotes"
          description={error instanceof Error ? error.message : 'Check Shipday connection and try again.'}
          retryLabel="Try again"
          retryMode="contained"
          onRetry={() => void refetch()}
        />
      ) : available.length === 0 ? (
        <Surface style={styles.emptyBox} elevation={0}>
          <Text variant="bodyMedium" style={{ fontWeight: '600', color: t.color.text }}>
            No quotes available right now
          </Text>
          <Text variant="bodySmall" style={styles.mutedText}>
            No on-demand delivery providers returned an active quote for this order.
          </Text>
        </Surface>
      ) : (
        <View style={styles.quoteList}>
          {available.map((quote, idx) => {
            const key = estimateSelectionKey(quote, idx);
            const selected = key === selectedKey;
            const etaLabel = formatEtaLabel(quote);
            return (
              <Pressable
                key={key}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setSelectedKey(key)}
                style={[styles.quoteCard, selected && styles.quoteCardSelected]}
              >
                <RadioButton
                  value={key}
                  status={selected ? 'checked' : 'unchecked'}
                  onPress={() => setSelectedKey(key)}
                  color={t.color.primary}
                />
                <View style={styles.quoteInfo}>
                  <Text variant="titleMedium" style={styles.providerName}>
                    {quote.provider}
                  </Text>
                  {etaLabel ? (
                    <Text variant="bodySmall" style={styles.mutedText}>
                      {etaLabel}
                    </Text>
                  ) : null}
                </View>
                <Text variant="titleMedium" style={styles.feeText}>
                  ${quote.fee.toFixed(2)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {!isLoading && !isFetching && unavailable.length > 0 && (
        <View style={styles.unavailableSection}>
          <Divider style={{ marginBottom: 12 }} />
          <Text variant="labelMedium" style={styles.unavailableHeading}>
            Unavailable providers
          </Text>
          {unavailable.map((quote, idx) => (
            <View key={`unavail-${quote.provider}-${idx}`} style={styles.unavailableRow}>
              <Text variant="bodySmall" style={{ fontWeight: '600', color: t.color.muted }}>
                {quote.provider.trim() || 'Provider'}
              </Text>
              <Text variant="bodySmall" style={styles.mutedText}>
                {quote.errorMessage || 'Not available for this address'}
              </Text>
            </View>
          ))}
        </View>
      )}
    </EditorSheet>
  );
}

const styles = StyleSheet.create({
  summaryBox: {
    padding: 12,
    borderRadius: t.radius.card,
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    gap: 4,
  },
  summaryTitle: {
    fontWeight: '700',
    color: t.color.text,
  },
  quotesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  sectionHeading: {
    fontWeight: '700',
    color: t.color.text,
  },
  quoteList: {
    gap: 10,
  },
  quoteCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: t.radius.card,
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    gap: 8,
  },
  quoteCardSelected: {
    borderColor: t.color.primary,
    backgroundColor: t.color.primaryTint,
  },
  quoteInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  providerName: {
    fontWeight: '700',
    color: t.color.text,
  },
  feeText: {
    fontWeight: '700',
    color: t.color.text,
    fontVariant: ['tabular-nums'],
  },
  mutedText: {
    color: t.color.muted,
  },
  emptyBox: {
    padding: 16,
    borderRadius: t.radius.card,
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    gap: 4,
  },
  unavailableSection: {
    marginTop: 4,
    gap: 6,
  },
  unavailableHeading: {
    color: t.color.muted,
    fontWeight: '700',
  },
  unavailableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 4,
  },
});
