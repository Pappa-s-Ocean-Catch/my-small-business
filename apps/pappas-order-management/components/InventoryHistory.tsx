import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { ActionButton as Button } from './ui/ActionButton';
import { Panel } from './ui';
import { designTokens as t } from '@/lib/redesign';
import { inventoryCount, inventoryMoney, type InventoryMovement } from '@/lib/inventory-domain';
import { loadInventoryMovements } from '@/lib/inventory';

export function InventoryHistory({ productId }: { productId?: string }) {
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offsetRef = useRef(0);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const load = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true; setLoading(true); setError(null);
    try {
      const result = await loadInventoryMovements(offsetRef.current, productId);
      if (!mounted.current) return;
      offsetRef.current += result.rows.length;
      setMovements(current => [...current, ...result.rows.filter(row => !current.some(previous => previous.id === row.id))]);
      setHasMore(result.hasMore);
    } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'Unable to load movements.'); }
    finally { busyRef.current = false; if (mounted.current) setLoading(false); }
  }, [productId]);
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, [load]);
  return <View style={{ gap: 12 }}>
    <Text style={s.hint}>Newest first · {movements.length} loaded. Quantities are in the product’s base units. Stocktake records show the counted difference.</Text>
    {movements.map(row => <Panel key={row.id}>
      <View style={s.heading}><Text style={s.title}>{row.product?.name || 'Inventory product'}</Text><Text style={[s.delta, { color: row.quantity_change >= 0 ? t.color.success : t.color.danger }]}>{row.quantity_change > 0 ? '+' : ''}{inventoryCount(row.quantity_change)}</Text></View>
      <Text style={s.hint}>{({ received: 'Received', consume: 'Used / wasted', adjustment: 'Stock adjustment' } as Record<string, string>)[row.movement_type] || row.movement_type} · {new Date(row.movement_date).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne' })}</Text>
      <Text style={s.hint}>{inventoryCount(row.previous_quantity)} → {inventoryCount(row.new_quantity)} · {row.actor?.email || 'Previous system record'}</Text>
      {row.reason && <Text style={s.title}>{row.reason}</Text>}
      {row.reference && <Text style={s.hint}>Reference: {row.reference}</Text>}
      {row.notes && <Text style={s.hint}>{row.notes}</Text>}
      <Text style={s.hint}>Estimated movement cost: {row.total_cost == null ? 'Not recorded' : inventoryMoney(row.total_cost)}</Text>
    </Panel>)}
    {!movements.length && !loading && !error && <Panel><Text style={s.title}>No stock movements yet</Text><Text style={s.hint}>Receive stock or save a stocktake to start a history.</Text></Panel>}
    {error && <Panel><Text accessibilityRole="alert" style={{ color: t.color.danger }}>{error}</Text><Button onPress={() => void load()}>Retry history</Button></Panel>}
    {loading && <ActivityIndicator color={t.color.primary} />}
    {hasMore && !error && <Button mode="outlined" disabled={loading} onPress={() => void load()}>Load older movements</Button>}
  </View>;
}
const s = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 15, fontWeight: '700', color: t.color.text },
  hint: { color: t.color.muted, fontSize: 14, lineHeight: 21 },
  delta: { fontSize: 20, fontWeight: '700' },
});
