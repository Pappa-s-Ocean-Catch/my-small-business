import { resolveCashDrawerPrinter, shouldAutoOpenCashDrawer } from './cash-drawer';
import { escposOpenCashDrawer, formatPrinterError } from './escpos-printer';
import { loadAppSettings, type AppSettings } from './settings';

async function resolveEffectiveSettings(fallback?: AppSettings | null): Promise<AppSettings | null> {
  try {
    return await loadAppSettings();
  } catch {
    return fallback ?? null;
  }
}

export async function openConfiguredCashDrawer(fallbackSettings?: AppSettings | null): Promise<void> {
  const settings = await resolveEffectiveSettings(fallbackSettings);
  if (!settings) {
    throw new Error('Unable to load cash drawer settings.');
  }
  const printer = resolveCashDrawerPrinter(settings);
  if (!printer) {
    throw new Error('Enable Cash drawer and choose a Sunmi or RJ11 printer in Settings first.');
  }
  await escposOpenCashDrawer(printer, settings.cashDrawerPin);
}

export async function autoOpenCashDrawerIfEligible(
  paymentStatus: string | null | undefined,
  paymentMethodDetail: string | null | undefined,
  fallbackSettings?: AppSettings | null
): Promise<void> {
  try {
    const settings = await resolveEffectiveSettings(fallbackSettings);
    if (!settings) return;
    if (!shouldAutoOpenCashDrawer(settings, paymentStatus, paymentMethodDetail)) return;
    const printer = resolveCashDrawerPrinter(settings);
    if (!printer) return;
    await escposOpenCashDrawer(printer, settings.cashDrawerPin);
  } catch (error) {
    console.warn('[CashDrawer] Failed to auto-open cash drawer:', formatPrinterError(error));
  }
}

export async function autoOpenCashDrawerOnCashTender(
  fallbackSettings?: AppSettings | null
): Promise<void> {
  await autoOpenCashDrawerIfEligible('paid', 'Cash', fallbackSettings);
}
