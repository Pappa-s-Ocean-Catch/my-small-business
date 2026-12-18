import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
(globalThis as any).window = dom.window;
(globalThis as any).document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const React = require('react');
const { render, fireEvent, waitFor, act, cleanup } = require('@testing-library/react');
let cookies = 'session=restored';
let reads = 0;
let saves: any[] = [];
let portalMessage: (event: any) => void;
const FakeWebView = React.forwardRef((props: any, ref: any) => {
  portalMessage = props.onMessage;
  React.useImperativeHandle(ref, () => ({ reload() {} }));
  return React.createElement('div', { 'data-testid': 'portal' });
});
const originalLoad = (Module as any)._load;
(Module as any)._load = (request: string, parent: any, isMain: boolean) => {
  if (parent?.filename.endsWith('/components/MarketplaceLoginModal.js')) {
    if (request === 'react-native') return {
      View: 'div', ScrollView: 'div', Platform: { OS: 'android' },
      StyleSheet: { create: (styles: unknown) => styles }, Keyboard: { dismiss() {} },
      NativeModules: {}, TurboModuleRegistry: { get: () => ({}) }, UIManager: {},
    };
    if (request === 'react-native-paper') return { Text: 'p', ActivityIndicator: () => null };
    if (request === 'react-native-webview') return { WebView: FakeWebView };
    if (request === '@/components/ui/FullScreenModal') return { FullScreenModal: (props: any) => React.createElement('div', null, props.children, props.footer) };
    if (request === '@/components/ui/ActionButton') return { ActionButton: (props: any) => React.createElement('button', { disabled: props.disabled, onClick: props.onPress }, props.children) };
    if (request === '@/components/ui') return { FormField: (props: any) => React.createElement(props.multiline ? 'textarea' : 'input', { 'aria-label': props.label, value: props.value, disabled: props.disabled, onChange: (event: any) => props.onChangeText(event.target.value) }) };
    if (request === '@/lib/redesign') return { designTokens: { color: {} } };
    if (request === '@/lib/marketplace-login') return require('../lib/marketplace-login');
    if (request === '@/lib/marketplace') return { syncMarketplaceLoginSession: async (_provider: string, payload: unknown) => { saves.push(payload); throw new Error('Candidate validation failed; existing session unchanged'); } };
    if (request === '@preeternal/react-native-cookie-manager') return { default: { getCookieHeader: async () => { reads++; return cookies; } } };
  }
  return originalLoad(request, parent, isMain);
};
// Isolate the native component's JSX from Metro-only modules in this Node test.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = path.resolve(__dirname, '../../../../components/MarketplaceLoginModal.tsx');
const componentFilename = path.resolve(__dirname, '../components/MarketplaceLoginModal.js');
const componentModule = new (Module as any)(componentFilename, module);
componentModule.filename = componentFilename;
componentModule.paths = (Module as any)._nodeModulePaths(path.dirname(componentFilename));
componentModule._compile(ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, componentFilename);
const { MarketplaceLoginModal } = componentModule.exports;
const props = { provider: 'doordash' as const, providerConfig: { businessId: 12, storeId: 34, ddAttKey: 'saved-key' }, onClose() {}, onSaved() { throw new Error('Rejected candidates must not finish sync'); } };
const emitKey = (key: string) => portalMessage({ nativeEvent: { url: 'https://www.doordash.com/merchant/orders', data: JSON.stringify({ type: 'marketplace-session', url: 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/get_orders', ddAttKey: key }) } });

test('restored sessions can be reviewed and manually overridden without a new login', async () => {
  cookies = 'session=restored'; saves = []; reads = 0;
  const ui = render(React.createElement(MarketplaceLoginModal, props));
  try {
    act(() => emitKey('captured-key'));
    assert.equal(saves.length, 0);
    fireEvent.click(ui.getByText('Review session'));
    await waitFor(() => assert.equal(ui.getByLabelText('DD ATT Key').value, 'captured-key'));
    assert.equal(ui.getByLabelText('Cookie header value').value, 'session=restored');
    fireEvent.change(ui.getByLabelText('DD ATT Key'), { target: { value: 'manual.+/%2B=Token' } });
    fireEvent.change(ui.getByLabelText('Cookie header value'), { target: { value: 'session=override' } });
    act(() => emitKey('rotated-in-background'));
    assert.equal(ui.getByLabelText('DD ATT Key').value, 'manual.+/%2B=Token');
    fireEvent.click(ui.getByText('Validate and sync'));
    await waitFor(() => assert.equal(saves.length, 1));
    assert.equal(saves[0].cookies, 'session=override');
    assert.equal(saves[0].providerConfig.ddAttKey, 'manual.+/%2B=Token');
    assert.equal(reads, 1, 'sync must not silently recapture over manual edits');
    await waitFor(() => assert.ok(ui.getByText('Candidate validation failed; existing session unchanged')));
    assert.equal(ui.getByLabelText('DD ATT Key').value, 'manual.+/%2B=Token');
  } finally { ui.unmount(); cleanup(); }
});

test('capture again explicitly replaces reviewed values with the latest browser session', async () => {
  cookies = 'session=restored'; saves = []; reads = 0;
  const ui = render(React.createElement(MarketplaceLoginModal, props));
  try {
    fireEvent.click(ui.getByText('Review session'));
    await waitFor(() => assert.equal(ui.getByLabelText('DD ATT Key').value, 'saved-key'));
    cookies = 'session=fresh';
    act(() => emitKey('fresh-key'));
    fireEvent.click(ui.getByText('Capture again'));
    await waitFor(() => assert.equal(ui.getByLabelText('DD ATT Key').value, 'fresh-key'));
    assert.equal(ui.getByLabelText('Cookie header value').value, 'session=fresh');
    assert.equal(saves.length, 0);
    assert.equal(reads, 2);
  } finally { ui.unmount(); cleanup(); }
});
