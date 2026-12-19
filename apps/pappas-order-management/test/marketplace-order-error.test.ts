import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';
import { MarketplaceRequestError, marketplaceDiagnostics } from '@my-small-business/marketplace';

const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
(globalThis as any).window = dom.window;
(globalThis as any).document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const React = require('react');
const { render, fireEvent, cleanup } = require('@testing-library/react');
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/components/MarketplaceOrderError.js')) {
    if (request === 'react-native') return { View: (props: any) => React.createElement('div', null, props.children), StyleSheet: { create: (styles: unknown) => styles } };
    if (request === 'react-native-paper') return { Text: (props: any) => React.createElement('p', { role: props.accessibilityRole, 'aria-label': props.accessibilityLabel }, props.children) };
    if (request === '@/lib/redesign') return { designTokens: { color: {} } };
    if (request === '@/components/ui/ActionButton') return { ActionButton: (props: any) => React.createElement('button', { onClick: props.onPress }, props.children) };
  }
  return originalLoad(request, parent, isMain);
};
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const componentFilename = path.resolve(__dirname, '../components/MarketplaceOrderError.js');
const loaded = new (Module as any)(componentFilename, module);
loaded.filename = componentFilename;
loaded.paths = (Module as any)._nodeModulePaths(path.dirname(componentFilename));
loaded._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../../../../components/MarketplaceOrderError.tsx'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, componentFilename);
const { MarketplaceOrderError } = loaded.exports;

test('staff see a friendly 401 and can retry; only admins see sanitized diagnostics', () => {
  const diagnostics = marketplaceDiagnostics('https://merchant-portal.doordash.com/orders_details/', { method: 'POST', headers: { Cookie: 'secret-cookie', 'dd-att-key': 'secret-key' } }, new Response('{}', { status: 401 }), 'json-authentication', { message: 'Unauthorized', consumer: 'private customer' });
  const error = new MarketplaceRequestError('private raw error', 401, diagnostics);
  let retries = 0;
  const ui = render(React.createElement(MarketplaceOrderError, { error, admin: false, onRetry: () => { retries++; } }));
  try {
    assert.ok(ui.getByText('Marketplace HTTP status: 401'));
    assert.match(ui.getByRole('alert').textContent, /admin/);
    assert.equal(ui.queryByText('Request and response details'), null);
    fireEvent.click(ui.getByText('Retry'));
    assert.equal(retries, 1);
    ui.rerender(React.createElement(MarketplaceOrderError, { error, admin: true, onRetry() {} }));
    assert.ok(ui.getByText('Request and response details'));
    assert.match(ui.container.textContent, /secret-key/);
    assert.doesNotMatch(ui.container.textContent, /secret-cookie|private raw|private customer/);
    ui.rerender(React.createElement(MarketplaceOrderError, { error, admin: false, onRetry() {} }));
    assert.equal(ui.queryByText('Request and response details'), null);
    assert.doesNotMatch(ui.container.textContent, /secret-key/);
  } finally { ui.unmount(); cleanup(); }
});
