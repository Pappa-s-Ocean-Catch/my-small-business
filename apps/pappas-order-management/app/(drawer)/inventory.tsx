import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { ChoiceTabs } from '@/components/ui/ChoiceTabs';
import { EditorSheet } from '@/components/ui/EditorSheet';
import { FormField, HeaderIconButton, MetricCard, Panel, StatusBadge, WorkspaceHeader } from '@/components/ui';
import { InventoryProductEditor, InventoryStockEditor } from '@/components/InventoryEditors';
import { InventoryHistory } from '@/components/InventoryHistory';
import { useInventoryAdmin } from '@/hooks/useInventoryAdmin';
import { loadInventoryCatalog } from '@/lib/inventory';
import { inventoryCount, inventoryMoney, inventoryStatus, inventoryStockLabel, inventoryUnitLabel, type InventoryAction, type InventoryCatalog, type InventoryProduct } from '@/lib/inventory-domain';
import { designTokens as t } from '@/lib/redesign';

export default function InventoryScreen() {
  const isAdmin = useInventoryAdmin();
  // Unmount all forms and loaded cost data when the account loses admin access.
  if (!isAdmin) return <View style={s.screen}><WorkspaceHeader title="Inventory" /><Panel style={{ margin: 16 }}><Text style={s.title}>Admin access required</Text><Text style={s.hint}>Inventory management and purchase costs are available to admins. Access is checked when you sign in.</Text></Panel></View>;
  return <InventoryWorkspace />;
}

function InventoryWorkspace() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<InventoryCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState('stock');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('active');
  const [category, setCategory] = useState('');
  const [editor, setEditor] = useState<InventoryProduct | 'new' | null>(null);
  const [stockEditor, setStockEditor] = useState<{ product: InventoryProduct; action: InventoryAction } | null>(null);
  const [history, setHistory] = useState<InventoryProduct | null>(null);
  const [revision, setRevision] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const requestId = useRef(0);
  const columns = contentWidth / fontScale >= 1100 ? 3 : contentWidth / fontScale >= 720 ? 2 : 1;
  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true); setError(null);
    try {
      const data = await loadInventoryCatalog();
      if (current !== requestId.current) return;
      setCatalog(data); setRevision(value => value + 1);
    } catch (reason) { if (current === requestId.current) setError(reason instanceof Error ? reason.message : 'Unable to load inventory.'); }
    finally { if (current === requestId.current) setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); return () => { ++requestId.current; }; }, [load]));
  const saved = () => { setEditor(null); setStockEditor(null); setNotice('Inventory saved.'); void load(); };
  const active = catalog?.products.filter(product => product.is_active) || [];
  const low = active.filter(product => inventoryStatus(product) !== 'good');
  const value = active.reduce((sum, product) => sum + product.total_units * product.purchase_price / product.units_per_box, 0);
  const uncosted = active.filter(product => product.total_units > 0 && product.purchase_price <= 0).length;
  const products = useMemo(() => (catalog?.products || []).filter(product =>
    (filter === 'archived' ? !product.is_active : product.is_active) &&
    (filter !== 'low' || inventoryStatus(product) !== 'good') &&
    (!category || product.category_id === category) &&
    `${product.name} ${product.sku}`.toLowerCase().includes(search.trim().toLowerCase())
  ), [catalog, filter, category, search]);
  const categoryOptions = catalog?.categories || [];
  const heading = <View style={{ gap: 16, marginBottom: 16 }}>
    <View style={s.metrics}>
      <MetricCard style={s.metric} label="Active products" value={active.length} />
      <MetricCard style={s.metric} label="Low / critical stock" value={low.length} detail="Based on base-unit thresholds" />
      <MetricCard style={s.metric} label={uncosted ? 'Known stock value' : 'Estimated stock value'} value={inventoryMoney(value)} detail={uncosted ? `${uncosted} stocked product(s) have no cost set` : 'Current purchase prices × stock on hand'} />
    </View>
    <Panel><Text style={s.title}>Count in bags, boxes and loose units</Text><Text style={s.hint}>A bag of 50 potato cakes is 1 pack of 50 items. Receive or count packs plus loose items; the app converts them to base units for stock and COGS. Sales reports do not automatically deduct stock.</Text><Button mode="text" onPress={() => router.navigate('/menu-management')}>Link inventory to menu ingredients</Button></Panel>
    {notice && <Text accessibilityRole="alert" style={s.success}>{notice}</Text>}
    {error && <Panel><Text accessibilityRole="alert" style={s.error}>{error}</Text><Button onPress={() => void load()}>Retry inventory</Button></Panel>}
    <ChoiceTabs value={tab} onValueChange={setTab} buttons={[{ value: 'stock', label: 'Stock & products' }, { value: 'history', label: 'Movement history' }]} />
    {tab === 'stock' && <>
      <FormField label="Search inventory name or SKU" mode="outlined" value={search} onChangeText={setSearch} />
      <ChoiceTabs variant="choices" value={filter} onValueChange={setFilter} buttons={[{ value: 'active', label: 'Active' }, { value: 'low', label: 'Low stock' }, { value: 'archived', label: 'Archived' }]} />
      {categoryOptions.length > 0 && <ChoiceTabs value={category} onValueChange={setCategory} buttons={[{ value: '', label: 'All categories' }, ...categoryOptions.map(option => ({ value: option.id, label: option.name }))]} />}
      <Text style={s.hint}>{products.length} products · Purchase prices below are for a full bag / box.</Text>
    </>}
  </View>;
  const renderProduct = ({ item: product }: { item: InventoryProduct }) => {
    const status = inventoryStatus(product);
    return <Panel style={s.product}>
      <View style={s.cardHeading}><View style={{ flex: 1, minWidth: 0 }}><Text style={s.title}>{product.name}</Text><Text style={s.hint}>{product.sku}</Text></View><StatusBadge label={!product.is_active ? 'Archived' : status === 'critical' ? 'Critical' : status === 'warning' ? 'Low stock' : 'In stock'} tone={!product.is_active ? 'neutral' : status === 'critical' ? 'danger' : status === 'warning' ? 'warning' : 'success'} /></View>
      <Text style={s.stock}>{inventoryCount(product.total_units)} {inventoryUnitLabel(product.unit_type)}</Text>
      <Text style={s.hint}>{inventoryStockLabel(product)} · {inventoryCount(product.units_per_box)} per pack</Text>
      <Text style={s.hint}>Purchase / pack: {product.purchase_price > 0 ? inventoryMoney(product.purchase_price) : 'Not set'} · Per base unit: {product.purchase_price > 0 ? inventoryMoney(product.purchase_price / product.units_per_box) : 'Unknown'}</Text>
      <Text style={s.hint}>{categoryOptions.find(option => option.id === product.category_id)?.name || 'Uncategorised'} · {catalog?.suppliers.find(option => option.id === product.supplier_id)?.name || 'No supplier'}</Text>
      <View style={s.actions}>
        {product.is_active && <><Button mode="contained" onPress={() => setStockEditor({ product, action: 'received' })}>Receive</Button><Button mode="outlined" onPress={() => setStockEditor({ product, action: 'stocktake' })}>Stocktake</Button><Button mode="outlined" onPress={() => setStockEditor({ product, action: 'consume' })}>Use / waste</Button></>}
        <Button mode="text" onPress={() => setEditor(product)}>{product.is_active ? 'Edit' : 'Edit / restore'}</Button>
        <Button mode="text" onPress={() => setHistory(product)}>History</Button>
      </View>
    </Panel>;
  };
  return <View style={s.screen} onLayout={event => setContentWidth(event.nativeEvent.layout.width)}>
    <WorkspaceHeader title="Inventory" actions={<View style={s.actions}><HeaderIconButton icon="refresh" accessibilityLabel="Refresh inventory" disabled={loading} onPress={() => { setNotice(null); void load(); }} /><Button mode="contained" icon="plus" disabled={!catalog || loading} onPress={() => setEditor('new')}>{contentWidth / fontScale < 600 ? 'New' : 'New product'}</Button></View>} />
    {!catalog && loading ? <View style={s.loading}><ActivityIndicator color={t.color.primary} /><Text style={s.hint}>Loading inventory…</Text></View> : !catalog ? <Panel style={{ margin: 16 }}><Text style={s.title}>Inventory unavailable</Text><Text accessibilityRole="alert" style={s.error}>{error || 'Unable to load inventory.'}</Text><Button onPress={() => void load()}>Retry inventory</Button></Panel> : tab === 'stock' ? <FlatList
      key={columns} data={products} numColumns={columns} renderItem={renderProduct} keyExtractor={product => product.id}
      contentContainerStyle={s.content} columnWrapperStyle={columns > 1 ? { gap: 16 } : undefined}
      ListHeaderComponent={heading} ItemSeparatorComponent={() => <View style={{ height: 16 }} />}
      ListEmptyComponent={<Panel><Text style={s.title}>{catalog?.products.length ? 'No matching products' : 'Start your inventory'}</Text><Text style={s.hint}>Add an inventory product, set its purchase pack size and price, then link it in the menu product’s Ingredients tab.</Text></Panel>}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { setNotice(null); void load(); }} />}
    /> : <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}>{heading}{catalog && <InventoryHistory key={revision} />}</ScrollView>}
    {editor && catalog && <InventoryProductEditor key={editor === 'new' ? 'new' : editor.id} product={editor === 'new' ? undefined : editor} catalog={catalog} onDismiss={() => setEditor(null)} onSaved={saved} />}
    {stockEditor && <InventoryStockEditor key={`${stockEditor.product.id}:${stockEditor.action}`} {...stockEditor} onDismiss={() => setStockEditor(null)} onSaved={saved} />}
    {history && <EditorSheet visible title={`Movement history: ${history.name}`} onDismiss={() => setHistory(null)}><InventoryHistory productId={history.id} /></EditorSheet>}
  </View>;
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.color.background }, content: { padding: 16, paddingBottom: 32, gap: 0 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 }, metric: { flexGrow: 1, flexBasis: 210 },
  product: { flex: 1, minWidth: 0 }, cardHeading: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  title: { fontSize: 17, fontWeight: '700', color: t.color.text }, hint: { fontSize: 14, lineHeight: 21, color: t.color.muted },
  stock: { fontSize: 26, fontWeight: '700', color: t.color.text }, actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  loading: { padding: 32, alignItems: 'center', gap: 12 }, success: { color: t.color.success, padding: 12, backgroundColor: t.color.successTint, borderRadius: 10 },
  error: { color: t.color.danger },
});
