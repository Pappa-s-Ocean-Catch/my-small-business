import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
function render(isAdmin: boolean) {
  const file = ts.createSourceFile('inventory.tsx', readFileSync('app/(drawer)/inventory.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = file.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'InventoryScreen')!;
  const code = ts.transpileModule(`const render = ${component.getText(file).replace('export default ', '')}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const env = { useInventoryAdmin: () => isAdmin, View: 'View', WorkspaceHeader: 'WorkspaceHeader', Panel: 'Panel', Text: 'Text', InventoryWorkspace: 'InventoryWorkspace', s: {} };
  const jsx = (type: string, props: any) => ({ type, props });
  return new Function('require', ...Object.keys(env), `const exports = {}; ${code}; return render();`)(() => ({ jsx, jsxs: jsx }), ...Object.values(env));
}
test('inventory route does not mount the workspace or its cost data without verified admin access', () => {
  const result = render(false);
  assert.match(JSON.stringify(result), /Admin access required/);
  assert.doesNotMatch(JSON.stringify(result), /InventoryWorkspace/);
});
test('verified admins can mount the inventory workspace', () => {
  assert.equal(render(true).type, 'InventoryWorkspace');
});
