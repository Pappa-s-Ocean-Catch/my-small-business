import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Switch, Text } from 'react-native-paper';
import { ActionButton as Button } from './ui/ActionButton';
import { ChoiceTabs } from './ui/ChoiceTabs';
import { EditorSheet } from './ui/EditorSheet';
import { FormField, Panel } from './ui';
import { designTokens as t } from '@/lib/redesign';
import { inventoryCount, inventoryForm, inventoryMoney, inventoryStockInput, inventoryStockLabel, inventoryUnitLabel, validateInventoryProduct, type InventoryAction, type InventoryCatalog, type InventoryOption, type InventoryProduct, type InventoryProductForm, type InventoryUnit } from '@/lib/inventory-domain';
import { recordInventoryStock, saveInventoryProduct } from '@/lib/inventory';

function OptionPicker({ label, options, value, onChange }: { label: string; options: InventoryOption[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  return <View style={{ gap: 8 }}>
    <Button mode="outlined" onPress={() => setOpen(!open)}>{label}: {options.find(option => option.id === value)?.name || 'None'} {open ? '▴' : '▾'}</Button>
    {open && <>
      <FormField label={`Search ${label.toLowerCase()}`} value={search} onChangeText={setSearch} />
      <Button onPress={() => { onChange(''); setOpen(false); }}>None</Button>
      {options.filter(option => option.name.toLowerCase().includes(search.toLowerCase())).slice(0, 30).map(option => <Button key={option.id} mode={value === option.id ? 'contained' : 'text'} onPress={() => { onChange(option.id); setOpen(false); }}>{option.name}</Button>)}
    </>}
  </View>;
}

export function InventoryProductEditor({ product, catalog, onDismiss, onSaved }: { product?: InventoryProduct; catalog: InventoryCatalog; onDismiss: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(() => inventoryForm(product));
  const [openingPacks, setOpeningPacks] = useState('0');
  const [openingLoose, setOpeningLoose] = useState('0');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const update = <K extends keyof InventoryProductForm>(key: K, value: InventoryProductForm[K]) => setForm(current => ({ ...current, [key]: value }));
  const numeric = (key: 'units_per_box' | 'purchase_price' | 'reorder_level' | 'warning_threshold' | 'alert_threshold', label: string) => <FormField mode="outlined" label={label} keyboardType="decimal-pad" value={form[key]} onChangeText={value => update(key, value)} />;
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError(null);
    try {
      const input = validateInventoryProduct(form);
      const initial = product ? 0 : inventoryStockInput({ units_per_box: input.units_per_box, unit_type: input.unit_type, total_units: 0 } as InventoryProduct, 'stocktake', openingPacks, openingLoose).total;
      await saveInventoryProduct({ ...form, initial_units: String(initial) }, product);
      onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save product.'); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const unit = inventoryUnitLabel(form.unit_type);
  return <EditorSheet visible title={product ? 'Edit inventory product' : 'New inventory product'} subtitle="Use base units for ingredients; bags and boxes are purchase packs." onDismiss={onDismiss} pending={saving} dirty={JSON.stringify(form) !== JSON.stringify(inventoryForm(product)) || openingPacks !== '0' || openingLoose !== '0'} footer={<><Button mode="outlined" disabled={saving} onPress={onDismiss}>Cancel</Button><Button mode="contained" loading={saving} disabled={saving} onPress={() => void save()}>Save product</Button></>}>
    {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    <FormField mode="outlined" label="Product name" value={form.name} onChangeText={value => update('name', value)} />
    <FormField mode="outlined" label="SKU (unique code)" autoCapitalize="characters" value={form.sku} onChangeText={value => update('sku', value)} />
    <Text style={s.label}>Base unit{product ? ' (fixed for existing products)' : ''}</Text>
    <ChoiceTabs variant="choices" value={form.unit_type} onValueChange={value => update('unit_type', value as InventoryUnit)} buttons={[{ value: 'item', label: 'Items' }, { value: 'piece', label: 'Pieces' }, { value: 'kg', label: 'Kilograms' }, { value: 'litre', label: 'Litres' }].map(button => ({ ...button, disabled: Boolean(product) }))} />
    {numeric('units_per_box', `${unit} per pack (bag / box)`)}
    {numeric('purchase_price', 'Purchase price for one full pack ($)')}
    <Text style={s.hint}>Enter 0 if the purchase price is unknown. COGS will mark it as needing cost setup.</Text>
    <Text style={s.hint}>Example: a bag of 50 potato cakes costs $25 → 50 items per pack, $25 per pack, $0.50 per item. The menu ingredient quantity is 1 item.</Text>
    {Number(form.units_per_box) > 0 && Number(form.purchase_price) > 0 && <Text style={s.label}>Cost per base unit: {inventoryMoney(Number(form.purchase_price) / Number(form.units_per_box))}</Text>}
    {product && <Text style={s.hint}>Changing pack size preserves {inventoryCount(product.total_units)} {unit} of stock. Use Receive or Stocktake to change the actual quantity.</Text>}
    {!product && <Panel>
      <Text style={s.label}>Opening stock</Text>
      <FormField mode="outlined" label="Full packs (bags / boxes)" keyboardType="number-pad" value={openingPacks} onChangeText={setOpeningPacks} />
      <FormField mode="outlined" label={`Loose ${unit} (less than one pack)`} keyboardType="decimal-pad" value={openingLoose} onChangeText={setOpeningLoose} />
      <Text style={s.hint}>For single items with a pack size of 1, enter the number of items in Full packs and leave Loose at 0.</Text>
    </Panel>}
    <Text style={s.label}>Stock alerts (in {unit}, not packs)</Text>
    {numeric('reorder_level', 'Reorder level')}
    {numeric('warning_threshold', 'Low-stock warning')}
    {numeric('alert_threshold', 'Critical-stock alert')}
    <OptionPicker label="Category" options={catalog.categories} value={form.category_id} onChange={value => update('category_id', value)} />
    <OptionPicker label="Supplier" options={catalog.suppliers} value={form.supplier_id} onChange={value => update('supplier_id', value)} />
    <View style={s.switchRow}><View style={{ flex: 1 }}><Text style={s.label}>Active product</Text><Text style={s.hint}>Turn off to archive. Stock and history are retained.</Text></View><Switch accessibilityLabel="Active inventory product" value={form.is_active} onValueChange={value => update('is_active', value)} /></View>
  </EditorSheet>;
}

export function InventoryStockEditor({ product, action, onDismiss, onSaved }: { product: InventoryProduct; action: InventoryAction; onDismiss: () => void; onSaved: () => void }) {
  const [packs, setPacks] = useState(action === 'stocktake' ? String(product.full_boxes) : '0');
  const [loose, setLoose] = useState(action === 'stocktake' ? String(product.loose_units) : '0');
  const [reason, setReason] = useState(action === 'stocktake' ? 'Stocktake' : action === 'received' ? 'Stock received' : '');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const title = { received: 'Receive stock', consume: 'Use / waste stock', stocktake: 'Stocktake' }[action];
  let preview: ReturnType<typeof inventoryStockInput> | null = null;
  try { preview = inventoryStockInput(product, action, packs, loose); } catch { /* Show validation on save; keep empty inputs editable. */ }
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError(null);
    try { await recordInventoryStock(product, action, packs, loose, reason, reference, notes); onSaved(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save stock change.'); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const unit = inventoryUnitLabel(product.unit_type);
  return <EditorSheet visible title={`${title}: ${product.name}`} subtitle={`Current: ${inventoryStockLabel(product)} · ${inventoryCount(product.total_units)} ${unit}`} onDismiss={onDismiss} pending={saving} dirty={packs !== (action === 'stocktake' ? String(product.full_boxes) : '0') || loose !== (action === 'stocktake' ? String(product.loose_units) : '0') || reason !== (action === 'stocktake' ? 'Stocktake' : action === 'received' ? 'Stock received' : '') || Boolean(reference || notes)} footer={<><Button mode="outlined" disabled={saving} onPress={onDismiss}>Cancel</Button><Button mode="contained" loading={saving} disabled={saving} onPress={() => void save()}>{action === 'stocktake' ? 'Save counted stock' : 'Record movement'}</Button></>}>
    {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    <Text style={s.hint}>{action === 'stocktake' ? 'Enter what is physically left. This replaces the stock count and records the difference.' : action === 'received' ? 'Enter the stock delivered. This adds to the current count.' : 'Enter stock used, damaged or wasted. This subtracts from the current count; include the reason.'}</Text>
    <Text style={s.label}>1 pack = {inventoryCount(product.units_per_box)} {unit}</Text>
    <FormField mode="outlined" label={product.units_per_box === 1 && ['item', 'piece'].includes(product.unit_type) ? 'Number of items' : 'Full packs (bags / boxes)'} keyboardType="number-pad" value={packs} onChangeText={setPacks} />
    {!(product.units_per_box === 1 && ['item', 'piece'].includes(product.unit_type)) && <FormField mode="outlined" label={`Loose ${unit} (less than ${inventoryCount(product.units_per_box)})`} keyboardType="decimal-pad" value={loose} onChangeText={setLoose} />}
    {preview && <Panel><Text style={s.label}>New stock: {inventoryCount(preview.total)} {unit}</Text><Text style={s.hint}>Change: {preview.difference >= 0 ? '+' : ''}{inventoryCount(preview.difference)} {unit}</Text></Panel>}
    <FormField mode="outlined" label="Reason (required)" value={reason} onChangeText={setReason} />
    <FormField mode="outlined" label="Reference / invoice number" value={reference} onChangeText={setReference} />
    <FormField mode="outlined" label="Notes" multiline value={notes} onChangeText={setNotes} />
    <Text style={s.hint}>The current purchase price is used for the movement estimate. Edit the product to update its purchase price. Sales reports do not automatically deduct stock.</Text>
  </EditorSheet>;
}
const s = StyleSheet.create({
  label: { fontSize: 15, fontWeight: '700', color: t.color.text },
  hint: { fontSize: 14, color: t.color.muted, lineHeight: 21 },
  error: { padding: 12, backgroundColor: t.color.dangerTint, color: t.color.danger, borderRadius: 10, lineHeight: 22 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
