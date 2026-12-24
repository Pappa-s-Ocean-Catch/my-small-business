import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { buildCogsReport, type CogsCatalog } from '../lib/cogs-report';
import type { Order } from '@my-small-business/types';

// Render the native component's JSX with controlled data/hooks, following the
// existing chart-render tests. No network or native runtime is needed.
function render(catalog: CogsCatalog | null, error: string | null = null, view = 'expanded') {
  const file = ts.createSourceFile('CogsReport.tsx', readFileSync('components/CogsReport.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = file.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'CogsReport')!;
  const code = ts.transpileModule(`const render = ${component.getText(file).replace('export ', '')}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const states = [catalog, error, 0, view, '', false, false, false];
  const env = {
    useRouter: () => ({ push: () => {} }), useState: () => [states.shift(), () => {}],
    useEffect: () => {}, useMemo: (fn: () => unknown) => fn(), buildCogsReport,
    money: (n: number) => `$${n.toFixed(2)}`, count: String, s: {}, t: { color: {} },
    Panel: 'Panel', ActivityIndicator: 'ActivityIndicator', Text: 'Text', Button: 'Button', View: 'View',
    MetricCard: 'MetricCard', ChoiceTabs: 'ChoiceTabs', FormField: 'FormField', ScrollView: 'ScrollView', SectionHeader: 'SectionHeader',
  };
  const jsx = (type: string, props: any) => ({ type, props });
  const componentRender = new Function('require', ...Object.keys(env), `const exports = {}; ${code}; return render;`)(() => ({ jsx, jsxs: jsx, Fragment: 'Fragment' }), ...Object.values(env));
  const tree = componentRender({ orders: [{ payment_status: 'paid', order_status: 'completed', created_at: '2026-12-24T01:00:00Z', items: [{ product_id: 'flake', product_name: 'Flake', quantity: 2 }] }] as Order[], range: { start: '2026-12-24', end: '2026-12-24' } });
  const nodes = (node: any): any[] => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  return { nodes: nodes(tree), text: JSON.stringify(tree) };
}

test('COGS renders incomplete cost as a known subtotal and makes setup available', () => {
  const result = render({ products: [{ id: 'flake', name: 'Flake' }], includes: [], ingredients: [], inventory: [] });
  assert.equal(result.nodes.find(node => node.type === 'MetricCard' && node.props.label === 'Known cost subtotal')?.props.value, '$0.00');
  assert.match(result.text, /\$0\.00 \+ unknown/);
  assert.match(result.text, /Set up ingredients & pack contents/);
  assert.match(result.text, /Cost setup needs attention/);
  assert.match(result.text, /In packs/);
});

test('cost-data loading and failures never render a zero-cost report', () => {
  const loading = render(null);
  assert.match(loading.text, /Loading recipes/);
  assert.equal(loading.nodes.filter(node => node.type === 'MetricCard').length, 0);
  const failed = render(null, 'Recipe service unavailable');
  assert.match(failed.text, /Cost data unavailable/);
  assert.match(failed.text, /Recipe service unavailable/);
  assert.equal(failed.nodes.filter(node => node.type === 'MetricCard').length, 0);
});
