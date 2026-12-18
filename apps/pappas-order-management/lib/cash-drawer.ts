import { isSimulatorPrinter, type SavedPrinter } from './printer-types';

export type CashDrawerPin = 'pin2' | 'pin5' | 'both';

export type CashDrawerSettings = {
  cashDrawerEnabled: boolean;
  cashDrawerAutoOpenOnCash: boolean;
  cashDrawerPrinterTarget: string | null;
  cashDrawerPin: CashDrawerPin;
};

export const DEFAULT_CASH_DRAWER_SETTINGS: CashDrawerSettings = {
  cashDrawerEnabled: false,
  cashDrawerAutoOpenOnCash: true,
  cashDrawerPrinterTarget: null,
  cashDrawerPin: 'pin2',
};

// Standard ESC/POS Drawer Kick command: ESC p m t1 t2
// t1 = 25 (50ms ON pulse), t2 = 250 (500ms OFF interval)
const ESC_P_PIN2 = [0x1b, 0x70, 0x00, 0x19, 0xfa] as const;
const ESC_P_PIN5 = [0x1b, 0x70, 0x01, 0x19, 0xfa] as const;

export function normalizeCashDrawerPin(value: unknown): CashDrawerPin {
  if (value === 'pin5' || value === 'both') return value;
  return 'pin2';
}

export function normalizeCashDrawerSettings(value: unknown): CashDrawerSettings {
  const raw = value as Partial<CashDrawerSettings> | null;
  const printerTarget =
    typeof raw?.cashDrawerPrinterTarget === 'string'
      ? raw.cashDrawerPrinterTarget.trim() || null
      : null;

  return {
    cashDrawerEnabled: raw?.cashDrawerEnabled === true,
    cashDrawerAutoOpenOnCash:
      typeof raw?.cashDrawerAutoOpenOnCash === 'boolean'
        ? raw.cashDrawerAutoOpenOnCash
        : DEFAULT_CASH_DRAWER_SETTINGS.cashDrawerAutoOpenOnCash,
    cashDrawerPrinterTarget: printerTarget,
    cashDrawerPin: normalizeCashDrawerPin(raw?.cashDrawerPin),
  };
}

export function buildCashDrawerKickBytes(pin: CashDrawerPin = 'pin2'): Uint8Array {
  if (pin === 'pin5') {
    return new Uint8Array(ESC_P_PIN5);
  }
  if (pin === 'both') {
    return new Uint8Array([...ESC_P_PIN2, ...ESC_P_PIN5]);
  }
  return new Uint8Array(ESC_P_PIN2);
}

export function resolveCashDrawerPrinter(
  settings: Pick<CashDrawerSettings, 'cashDrawerEnabled' | 'cashDrawerPrinterTarget'> & {
    printerSaved: SavedPrinter[];
  }
): SavedPrinter | null {
  if (!settings.cashDrawerEnabled || !settings.cashDrawerPrinterTarget) {
    return null;
  }
  const match =
    settings.printerSaved.find((printer) => printer.target === settings.cashDrawerPrinterTarget) ||
    null;
  if (!match || isSimulatorPrinter(match)) {
    return null;
  }
  return match;
}

export function shouldAutoOpenCashDrawer(
  settings: CashDrawerSettings & { printerSaved: SavedPrinter[] },
  paymentStatus: string | null | undefined,
  paymentMethodDetail: string | null | undefined
): boolean {
  if (!settings.cashDrawerAutoOpenOnCash) return false;
  if (paymentStatus !== 'paid') return false;
  if ((paymentMethodDetail || '').trim().toLowerCase() !== 'cash') return false;
  return resolveCashDrawerPrinter(settings) !== null;
}
