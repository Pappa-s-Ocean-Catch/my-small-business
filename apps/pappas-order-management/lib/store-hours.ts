import type { StoreHours, StoreHoursDay } from '@my-small-business/types';
import { supabase } from './supabase';

const DEFAULT_TZ = 'Australia/Melbourne';
const DATE_OVERRIDE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const STORE_HOURS_DAYS: Array<{ key: string; label: string; shortLabel: string }> = [
  { key: '1', label: 'Monday', shortLabel: 'Mon' },
  { key: '2', label: 'Tuesday', shortLabel: 'Tue' },
  { key: '3', label: 'Wednesday', shortLabel: 'Wed' },
  { key: '4', label: 'Thursday', shortLabel: 'Thu' },
  { key: '5', label: 'Friday', shortLabel: 'Fri' },
  { key: '6', label: 'Saturday', shortLabel: 'Sat' },
  { key: '0', label: 'Sunday', shortLabel: 'Sun' },
];

export interface StoreHoursSettingsPayload {
  storeHours: StoreHours;
  showOpeningHours: boolean;
}

export function buildDefaultStoreHours(open = '10:00', close = '21:00'): StoreHours {
  const day: StoreHoursDay = { open, close };
  const hours: StoreHours = {};
  for (let i = 0; i <= 6; i++) {
    hours[String(i)] = { ...day };
  }
  return hours;
}

export function isDateOverrideKey(key: string): boolean {
  return DATE_OVERRIDE_RE.test(key);
}

export function isValidTimeString(value: string): boolean {
  return TIME_RE.test(value.trim());
}

export function isValidDateString(value: string): boolean {
  if (!DATE_OVERRIDE_RE.test(value.trim())) return false;
  const [y, m, d] = value.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function getStoreHoursForDate(
  storeHours: StoreHours,
  dateStr: string,
  dayOfWeek: number
): StoreHoursDay | null {
  if (Object.prototype.hasOwnProperty.call(storeHours, dateStr)) {
    return storeHours[dateStr] ?? null;
  }
  return storeHours[String(dayOfWeek)] ?? null;
}

export function getCustomStoreHoursOverrides(
  storeHours: StoreHours
): Array<{ date: string; hours: StoreHoursDay | null }> {
  return Object.keys(storeHours)
    .filter(isDateOverrideKey)
    .sort()
    .map((date) => ({ date, hours: storeHours[date] ?? null }));
}

export function formatStoreHoursTime(time: string): string {
  const [hStr, mStr] = time.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function getStoreDateContext(
  date: Date = new Date(),
  timezone: string = DEFAULT_TZ
): { dateStr: string; dayOfWeek: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { dateStr, dayOfWeek };
}

export function summarizeTodayStoreHours(
  storeHours: StoreHours,
  showOpeningHours: boolean,
  now: Date = new Date()
): string {
  const { dateStr, dayOfWeek } = getStoreDateContext(now);
  const today = getStoreHoursForDate(storeHours, dateStr, dayOfWeek);
  const customCount = getCustomStoreHoursOverrides(storeHours).filter((o) => o.date >= dateStr).length;
  const todayLabel = today
    ? `Today ${formatStoreHoursTime(today.open)}–${formatStoreHoursTime(today.close)}`
    : 'Closed today';
  const parts = [todayLabel, showOpeningHours ? 'Shown on home' : 'Hidden on home'];
  if (customCount > 0) parts.push(`${customCount} custom ${customCount === 1 ? 'date' : 'dates'}`);
  return parts.join(' • ');
}

export async function fetchStoreHoursSettings(): Promise<StoreHoursSettingsPayload> {
  const [{ data: hoursRow, error: hoursError }, { data: defaultsRow }, { data: flagsRow }] = await Promise.all([
    supabase.from('settings').select('value').eq('key', 'store_hours').maybeSingle(),
    supabase.from('settings').select('value').eq('key', 'defaults').maybeSingle(),
    supabase.from('settings').select('value').eq('key', 'feature_flags').maybeSingle(),
  ]);

  if (hoursError) throw hoursError;

  const defaults = (defaultsRow?.value as { store_open_time?: string; store_close_time?: string } | undefined) ?? {};
  const rawHours = hoursRow?.value as StoreHours | undefined;
  const storeHours =
    rawHours && typeof rawHours === 'object'
      ? rawHours
      : buildDefaultStoreHours(defaults.store_open_time ?? '10:00', defaults.store_close_time ?? '21:00');

  const rawFlags = (flagsRow?.value as { show_opening_hours?: boolean } | undefined) ?? {};
  const showOpeningHours = rawFlags.show_opening_hours !== false;

  return { storeHours, showOpeningHours };
}

export async function saveStoreHoursSettings(
  storeHours: StoreHours,
  showOpeningHours: boolean
): Promise<StoreHoursSettingsPayload> {
  const { data: existingFlagsRow, error: flagsReadError } = await supabase
    .from('settings')
    .select('value')
    .eq('key', 'feature_flags')
    .maybeSingle();

  if (flagsReadError) throw flagsReadError;

  const existingFlags = (existingFlagsRow?.value as Record<string, unknown> | undefined) ?? {
    enable_pickup_order: true,
    enable_online_payment: true,
    enable_instore_payment: true,
    enable_online_delivery: false,
  };

  const [{ error: hoursError }, { error: flagsError }] = await Promise.all([
    supabase.from('settings').upsert({ key: 'store_hours', value: storeHours }, { onConflict: 'key' }),
    supabase
      .from('settings')
      .upsert(
        { key: 'feature_flags', value: { ...existingFlags, show_opening_hours: showOpeningHours } },
        { onConflict: 'key' }
      ),
  ]);

  if (hoursError) throw hoursError;
  if (flagsError) throw flagsError;

  return { storeHours, showOpeningHours };
}
