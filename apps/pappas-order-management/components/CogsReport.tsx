import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import type { Order } from '@my-small-business/types';
import { ActionButton as Button } from './ui/ActionButton';
import { ChoiceTabs } from './ui/ChoiceTabs';
import { FormField, MetricCard, Panel, SectionHeader } from './ui';
import { buildCogsReport, type CogsCatalog, type CogsRow } from '@/lib/cogs-report';
import { loadCogsCatalog } from '@/lib/cogs-catalog';
import { designTokens as t } from '@/lib/redesign';

const money = (value: number) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const count = (value: number) => value.toLocaleString('en-AU', { maximumFractionDigits: 3 });

export function CogsReport({ orders, range }: { orders: Order[]; range: { start: string; end: string } }) {
  const router = useRouter();
  const [catalog, setCatalog] = useState<CogsCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState('expanded');
  const [search, setSearch] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [showMethod, setShowMethod] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  useEffect(() => {
    let active = true;
    setCatalog(null);
    setError(null);
    loadCogsCatalog().then(data => { if (active) setCatalog(data); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load cost data.'); });
    return () => { active = false; };
  }, [orders, retry]);
  const report = useMemo(() => catalog ? buildCogsReport(orders, catalog) : null, [orders, catalog]);
  const days = useMemo(() => {
    if (!report) return [];
    const result = [];
    const date = new Date(`${range.start}T12:00:00Z`);
    while (date.toISOString().slice(0, 10) <= range.end) {
      const key = date.toISOString().slice(0, 10);
      result.push(report.days.find(day => day.date === key) || { date: key, quantity: 0, knownCost: 0, incomplete: false });
      date.setUTCDate(date.getUTCDate() + 1);
    }
    return result;
  }, [report, range.start, range.end]);
  if (error) return <Panel><Text style={s.title}>Cost data unavailable</Text><Text style={s.body}>{error}</Text><Button onPress={() => setRetry(value => value + 1)}>Retry</Button></Panel>;
  if (!report) return <Panel><ActivityIndicator color={t.color.primary} /><Text style={s.body}>Loading recipes and inventory costs…</Text></Panel>;
  const rows = (view === 'expanded' ? report.expanded : report.sold).filter(row => (!missingOnly || row.incomplete) && row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const costLabel = (cost: number, missing: boolean) => missing ? `${money(cost)} + unknown` : money(cost);
  const renderRow = (row: CogsRow) => <View key={row.id} style={s.row}>
    <View style={s.product}><Text style={s.productName}>{row.name}</Text>{row.preparation && <Text style={s.small}>Extra recipe cost only; contents listed separately</Text>}</View>
    {view === 'expanded' && <><Text style={s.number}>{count(row.direct)}</Text><Text style={s.number}>{count(row.inPacks)}</Text></>}
    <Text style={s.number}>{count(row.quantity)}</Text>
    <Text style={s.cost}>{costLabel(row.knownCost, row.incomplete)}</Text>
  </View>;
  return <>
    <View style={s.metrics}>
      <MetricCard style={s.metric} label="Products sold" value={count(report.soldQuantity)} detail="Order quantities, including packs" />
      <MetricCard style={s.metric} label="Items after pack expansion" value={count(report.expandedQuantity)} detail="Individual items + pack contents" />
      <MetricCard style={s.metric} label={report.incomplete ? 'Known cost subtotal' : 'Estimated COGS'} value={money(report.knownCost)} detail={report.incomplete ? 'Incomplete — some costs are unknown' : 'Based on current recipes and prices'} />
      <MetricCard style={s.metric} label="Products needing setup" value={report.sold.filter(row => row.incomplete).length} detail="Sold products with incomplete costing" />
    </View>
    <Panel>
      <Text style={s.title}>Estimated costs from current recipes</Text>
      <Button mode="text" onPress={() => setShowMethod(value => !value)}>{showMethod ? 'Hide calculation details' : 'How costs are calculated'}</Button>
      {showMethod && <>
      <Text style={s.body}>Paid sales only; cancelled and refunded orders are excluded. Packs expand automatically, including nested packs. Ingredient cost = purchase price ÷ inventory pack size × recipe quantity.</Text>
      <Text style={s.body}>These are estimates using current recipes, pack contents, and purchase prices, including for past dates. Add-on costs, waste, labour, and overheads are excluded. Zero purchase prices are treated as unset. Pack recipes add preparation cost on top of their contents; avoid repeating the contents in the pack’s Ingredients tab.</Text>
      </>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Button mode="outlined" onPress={() => router.push('/menu-management')}>Set up ingredients & pack contents</Button>
        <Button mode="outlined" onPress={() => router.push('/inventory')}>Set up inventory & purchase prices</Button>
      </View>
    </Panel>
    {report.issues.length > 0 && <Panel style={s.warning}>
      <Text style={s.title}>Cost setup needs attention</Text>
      <Text style={s.body}>Unknown costs are excluded from the subtotal. In Menu catalogue, set each product’s Ingredients and each pack’s Bundle contents. Set purchase prices and units per box in inventory management.</Text>
      {(showAllIssues ? report.issues : report.issues.slice(0, 5)).map(issue => <Text key={issue} style={s.body}>• {issue}</Text>)}
      {report.issues.length > 5 && <Button mode="text" onPress={() => setShowAllIssues(value => !value)}>{showAllIssues ? 'Show fewer issues' : `Show all ${report.issues.length} issues`}</Button>}
    </Panel>}
    {range.start !== range.end && <Panel>
      <Text style={s.title}>Daily quantities & costs</Text>
      {days.map(day => <View key={day.date} style={s.dayRow}><Text style={s.day}>{day.date}</Text><Text style={s.number}>{count(day.quantity)} items</Text><Text style={s.cost}>{costLabel(day.knownCost, day.incomplete)}</Text></View>)}
    </Panel>}
    <SectionHeader title="Product quantities & costs" />
    <Panel>
      <ChoiceTabs value={view} onValueChange={setView} buttons={[{ value: 'expanded', label: 'Expanded items' }, { value: 'sold', label: 'Products sold' }]} />
      <Text style={s.body}>{view === 'expanded' ? 'Individual sales and pack contents tally together. Pack preparation rows show extra recipe costs and do not add to the item total.' : 'Quantities as ordered. Pack costs include their contents; use Expanded items to see the individual item tally.'}</Text>
      <View style={s.tableControls}>
        <FormField style={s.search} label="Search products" value={search} onChangeText={setSearch} mode="outlined" />
        <ChoiceTabs variant="choices" value={missingOnly ? 'missing' : 'all'} onValueChange={value => setMissingOnly(value === 'missing')} buttons={[{ value: 'all', label: 'All products' }, { value: 'missing', label: 'Needs cost setup' }]} />
      </View>
      <ScrollView horizontal style={s.tableScroll} contentContainerStyle={s.tableContent}>
        <View style={[s.table, { minWidth: view === 'expanded' ? 740 : 550 }]}>
          <View style={[s.row, s.tableHeader]}><Text style={[s.product, s.columnHeading]}>Product</Text>{view === 'expanded' && <><Text style={[s.number, s.columnHeading]}>Individual</Text><Text style={[s.number, s.columnHeading]}>In packs</Text></>}<Text style={[s.number, s.columnHeading]}>Quantity</Text><Text style={[s.cost, s.columnHeading]}>Estimated cost</Text></View>
          {rows.map(renderRow)}
          {!rows.length && <Text style={s.body}>{report.sold.length ? 'No products match these filters.' : 'No itemised paid sales for this period.'}</Text>}
        </View>
      </ScrollView>
    </Panel>
  </>;
}
const s = StyleSheet.create({
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexGrow: 1, flexBasis: 220 },
  title: { fontSize: 18, fontWeight: '700', color: t.color.text },
  body: { color: t.color.muted, fontSize: 14, lineHeight: 22, marginVertical: 8 },
  small: { color: t.color.muted, fontSize: 12, marginTop: 4 },
  warning: { backgroundColor: t.color.warningTint },
  tableControls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  search: { flexGrow: 1, flexBasis: 280 },
  tableScroll: { alignSelf: 'stretch', flexGrow: 0, borderWidth: 1, borderColor: t.color.border, borderRadius: 10, overflow: 'hidden' },
  tableContent: { flexGrow: 1 },
  table: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1, borderColor: t.color.border },
  tableHeader: { backgroundColor: t.color.background },
  columnHeading: { fontWeight: '700', color: t.color.muted },
  product: { flex: 1, minWidth: 210 },
  productName: { color: t.color.text, fontWeight: '600', fontSize: 15 },
  number: { width: 90, textAlign: 'right', color: t.color.text },
  cost: { width: 180, textAlign: 'right', color: t.color.text },
  dayRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: t.color.border },
  day: { flexGrow: 1, color: t.color.text },
});
