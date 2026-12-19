import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCashDrawerKickBytes,
  DEFAULT_CASH_DRAWER_SETTINGS,
  normalizeCashDrawerSettings,
  resolveCashDrawerPrinter,
  shouldAutoOpenCashDrawer,
} from '../lib/cash-drawer';
import { createSunmiSavedPrinter, type SavedPrinter } from '../lib/printer-types';
import { createSettingsBackup, parseSettingsBackup } from '../lib/settings-backup';

const rj11TcpPrinter: SavedPrinter = {
  target: 'TCP:192.168.1.50',
  deviceName: 'Till Printer',
  driver: 'rawTcp',
  ipAddress: '192.168.1.50',
  port: 9100,
  deviceType: 'TYPE_PRINTER',
};

test('buildCashDrawerKickBytes generates standard ESC p pulses for Pin 2, Pin 5, and Both', () => {
  assert.deepEqual(Array.from(buildCashDrawerKickBytes('pin2')), [0x1b, 0x70, 0x00, 0x19, 0xfa]);
  assert.deepEqual(Array.from(buildCashDrawerKickBytes('pin5')), [0x1b, 0x70, 0x01, 0x19, 0xfa]);
  assert.deepEqual(
    Array.from(buildCashDrawerKickBytes('both')),
    [0x1b, 0x70, 0x00, 0x19, 0xfa, 0x1b, 0x70, 0x01, 0x19, 0xfa]
  );
});

test('normalizeCashDrawerSettings, resolveCashDrawerPrinter, shouldAutoOpenCashDrawer, and backup round-trip', () => {
  const sunmi = createSunmiSavedPrinter();
  const sim: SavedPrinter = {
    target: 'SIMULATOR:Receipt simulator',
    deviceName: 'Receipt simulator',
    driver: 'simulator',
  };

  assert.deepEqual(normalizeCashDrawerSettings(null), DEFAULT_CASH_DRAWER_SETTINGS);

  const normalized = normalizeCashDrawerSettings({
    cashDrawerEnabled: true,
    cashDrawerAutoOpenOnCash: true,
    cashDrawerPrinterTarget: ' TCP:192.168.1.50 ',
    cashDrawerPin: 'pin5',
  });
  assert.equal(normalized.cashDrawerEnabled, true);
  assert.equal(normalized.cashDrawerPrinterTarget, 'TCP:192.168.1.50');
  assert.equal(normalized.cashDrawerPin, 'pin5');

  const settingsWithPrinters = {
    ...normalized,
    printerSaved: [sim, sunmi, rj11TcpPrinter],
  };

  assert.deepEqual(resolveCashDrawerPrinter(settingsWithPrinters), rj11TcpPrinter);
  assert.equal(
    resolveCashDrawerPrinter({ ...settingsWithPrinters, cashDrawerPrinterTarget: sim.target }),
    null,
    'Simulator cannot be used as physical cash drawer target'
  );
  assert.equal(
    resolveCashDrawerPrinter({ ...settingsWithPrinters, cashDrawerEnabled: false }),
    null
  );

  assert.equal(shouldAutoOpenCashDrawer(settingsWithPrinters, 'paid', 'Cash'), true);
  assert.equal(shouldAutoOpenCashDrawer(settingsWithPrinters, 'paid', 'cash'), true);
  assert.equal(shouldAutoOpenCashDrawer(settingsWithPrinters, 'paid', 'Card'), false);
  assert.equal(shouldAutoOpenCashDrawer(settingsWithPrinters, 'paid', 'SmartPay'), false);
  assert.equal(shouldAutoOpenCashDrawer(settingsWithPrinters, 'pending', 'Cash'), false);
  assert.equal(
    shouldAutoOpenCashDrawer(
      { ...settingsWithPrinters, cashDrawerAutoOpenOnCash: false },
      'paid',
      'Cash'
    ),
    false
  );

  const backedUp = parseSettingsBackup(JSON.stringify(createSettingsBackup(normalized)));
  assert.deepEqual(normalizeCashDrawerSettings(backedUp), normalized);
});

test('escposOpenCashDrawer opens Sunmi native drawer port and falls back to ESC p raw bytes for OTA builds', async () => {
  const Module = require('node:module') as any;
  const originalLoad = Module._load;
  const events: Array<{ method: string; bytes?: number[] }> = [];
  let exposeNativeOpenDrawer = true;

  delete require.cache[require.resolve('../lib/escpos-printer')];

  Module._load = function (id: string, ...args: unknown[]) {
    if (id === 'react-native') return { Platform: { OS: 'android' } };
    if (id === 'expo-modules-core') {
      return {
        requireNativeModule: (name: string) => {
          assert.equal(name, 'SunmiPrinter');
          return exposeNativeOpenDrawer
            ? {
                openDrawer: async () => {
                  events.push({ method: 'openDrawer' });
                },
                printRaw: async (bytes: number[]) => {
                  events.push({ method: 'printRaw', bytes });
                },
              }
            : {
                printRaw: async (bytes: number[]) => {
                  events.push({ method: 'printRaw', bytes });
                },
              };
        },
      };
    }
    return originalLoad.call(this, id, ...args);
  };

  try {
    const { escposOpenCashDrawer } = require('../lib/escpos-printer');
    const sunmi = createSunmiSavedPrinter();

    await escposOpenCashDrawer(sunmi, 'pin2');
    exposeNativeOpenDrawer = false;
    await escposOpenCashDrawer(sunmi, 'pin5');

    assert.deepEqual(events, [
      { method: 'openDrawer' },
      { method: 'printRaw', bytes: [0x1b, 0x70, 0x01, 0x19, 0xfa] },
    ]);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../lib/escpos-printer')];
  }
});

test('escposOpenCashDrawer sends RJ11 ESC p bytes over Raw TCP and addPulse over Epson SDK', async () => {
  const Module = require('node:module') as any;
  const originalLoad = Module._load;
  const tcpCalls: Array<{ host: string; port: number; bytes: number[] }> = [];
  const epsonCalls: Array<{ fn: string; arg?: unknown }> = [];

  delete require.cache[require.resolve('../lib/escpos-printer')];
  delete require.cache[require.resolve('../lib/raw-tcp-native')];

  Module._load = function (id: string, ...args: unknown[]) {
    if (id === 'react-native') return { Platform: { OS: 'android' } };
    if (id === 'expo-modules-core') return { requireNativeModule: () => ({}) };
    if (id === '@my-small-business/native-raw-tcp-printer') {
      return {
        getNativeRawTcpPrinter: () => ({
          print: async () => ({ ok: true }),
          printRaw: async (opts: { host: string; port: number; bytes: number[] }) => {
            tcpCalls.push({ host: opts.host, port: opts.port, bytes: opts.bytes });
            return { ok: true, sent: true };
          },
        }),
      };
    }
    if (id === 'react-native-esc-pos-printer') {
      class FakeEpsonPrinter {
        async init() {}
        async connect() {}
        async disconnect() {}
        async addPulse(arg: unknown) {
          epsonCalls.push({ fn: 'addPulse', arg });
        }
        async sendData() {
          epsonCalls.push({ fn: 'sendData' });
        }
      }
      return {
        Printer: FakeEpsonPrinter,
        PrinterModelLang: { MODEL_ANK: 0 },
        PrinterConstants: { DRAWER_2PIN: 0, DRAWER_5PIN: 1 },
      };
    }
    return originalLoad.call(this, id, ...args);
  };

  try {
    const { escposOpenCashDrawer } = require('../lib/escpos-printer');

    await escposOpenCashDrawer(rj11TcpPrinter, 'both');
    assert.deepEqual(tcpCalls, [
      {
        host: '192.168.1.50',
        port: 9100,
        bytes: [0x1b, 0x70, 0x00, 0x19, 0xfa, 0x1b, 0x70, 0x01, 0x19, 0xfa],
      },
    ]);

    const epsonPrinter: SavedPrinter = {
      target: 'TCP:192.168.1.60',
      deviceName: 'Epson TM-T82',
      driver: 'epsonSdk',
      ipAddress: '192.168.1.60',
      deviceType: 'TYPE_PRINTER',
    };
    await escposOpenCashDrawer(epsonPrinter, 'pin2');
    assert.deepEqual(epsonCalls, [
      { fn: 'addPulse', arg: { drawer: 0 } },
      { fn: 'sendData' },
    ]);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../lib/escpos-printer')];
    delete require.cache[require.resolve('../lib/raw-tcp-native')];
  }
});

test('autoOpenCashDrawerOnCashTender respects cashDrawerEnabled and cashDrawerAutoOpenOnCash', async () => {
  const Module = require('node:module') as any;
  const originalLoad = Module._load;
  const opened: Array<{ printer: SavedPrinter; pin: string }> = [];

  let activeSettings = {
    ...DEFAULT_CASH_DRAWER_SETTINGS,
    cashDrawerEnabled: true,
    cashDrawerAutoOpenOnCash: true,
    cashDrawerPrinterTarget: rj11TcpPrinter.target,
    cashDrawerPin: 'pin5' as const,
    printerSaved: [rj11TcpPrinter],
  };

  delete require.cache[require.resolve('../lib/cash-drawer-dispatch')];

  Module._load = function (id: string, ...args: unknown[]) {
    if (id === './settings') {
      return { loadAppSettings: async () => activeSettings };
    }
    if (id === './escpos-printer') {
      return {
        escposOpenCashDrawer: async (printer: SavedPrinter, pin: string) => {
          opened.push({ printer, pin });
        },
        formatPrinterError: (err: unknown) => String(err),
      };
    }
    return originalLoad.call(this, id, ...args);
  };

  try {
    const { autoOpenCashDrawerOnCashTender } = require('../lib/cash-drawer-dispatch');

    await autoOpenCashDrawerOnCashTender();
    assert.deepEqual(opened, [{ printer: rj11TcpPrinter, pin: 'pin5' }]);

    activeSettings = { ...activeSettings, cashDrawerEnabled: false };
    await autoOpenCashDrawerOnCashTender();
    assert.equal(opened.length, 1);

    activeSettings = { ...activeSettings, cashDrawerEnabled: true, cashDrawerAutoOpenOnCash: false };
    await autoOpenCashDrawerOnCashTender();
    assert.equal(opened.length, 1);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../lib/cash-drawer-dispatch')];
  }
});

test('cash drawer opens on CashTenderModal open and before order payment awaits without double-opening', () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');

  const cashTenderSource = read('components/CashTenderModal.tsx');
  assert.match(cashTenderSource, /wasVisibleRef/);
  assert.match(cashTenderSource, /const justOpened = visible && !wasVisibleRef\.current/);
  assert.match(cashTenderSource, /autoOpenCashDrawerOnCashTender\(\)/);

  const posSource = read('app/pos.tsx');
  assert.doesNotMatch(posSource, /autoOpenCashDrawerIfEligible/);

  const liveOrdersSource = read('app/(drawer)/(tabs)/live-orders.tsx');
  assert.match(
    liveOrdersSource,
    /handlePaymentStatusUpdate\(orderId,\s*'paid',\s*'Cash',\s*\{\s*skipAutoOpenCashDrawer:\s*true\s*\}\)/
  );

  const useOrderActionsSource = read('hooks/useOrderActions.ts');
  const completeCashOpenIdx = useOrderActionsSource.indexOf(
    "void autoOpenCashDrawerIfEligible('paid', 'Cash', appSettings)"
  );
  const completeUpdateIdx = useOrderActionsSource.indexOf(
    "await updateOrderStatus(order.id, 'completed', 'paid', paymentMethodDetail)"
  );
  assert.ok(completeCashOpenIdx !== -1 && completeUpdateIdx !== -1 && completeCashOpenIdx < completeUpdateIdx);

  const paymentCashOpenIdx = useOrderActionsSource.indexOf(
    "void autoOpenCashDrawerIfEligible('paid', paymentMethodDetail, appSettings)"
  );
  const paymentUpdateIdx = useOrderActionsSource.indexOf(
    'await updatePaymentStatus(orderId, newStatus, paymentMethodDetail)'
  );
  assert.ok(paymentCashOpenIdx !== -1 && paymentUpdateIdx !== -1 && paymentCashOpenIdx < paymentUpdateIdx);

  const controllerSource = read('components/OrderDetailController.tsx');
  const ctrlCompleteOpenIdx = controllerSource.indexOf(
    "void autoOpenCashDrawerIfEligible('paid', 'Cash')"
  );
  const ctrlCompleteUpdateIdx = controllerSource.indexOf(
    "await updateOrderStatus(selectedOrder.id, 'completed', 'paid', paymentMethodDetail)"
  );
  assert.ok(ctrlCompleteOpenIdx !== -1 && ctrlCompleteUpdateIdx !== -1 && ctrlCompleteOpenIdx < ctrlCompleteUpdateIdx);

  const ctrlPaymentOpenIdx = controllerSource.indexOf(
    "void autoOpenCashDrawerIfEligible('paid', paymentMethodDetail)"
  );
  const ctrlPaymentUpdateIdx = controllerSource.indexOf(
    'await updatePaymentStatus(targetOrderId, newStatus, paymentMethodDetail)'
  );
  assert.ok(ctrlPaymentOpenIdx !== -1 && ctrlPaymentUpdateIdx !== -1 && ctrlPaymentOpenIdx < ctrlPaymentUpdateIdx);
});
