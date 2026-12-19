import {
  DEFAULT_MARKETPLACE_SYNC_INTERVAL_SEC,
  normalizeMarketplaceSyncIntervalSec,
} from './marketplace-sync-interval';
import {
  normalizeMarketplaceSyncWindow,
} from './marketplace-sync-window';

export type MarketplaceFetchMode = 'api' | 'local' | 'custom';
export type MarketplaceRoutingProvider = 'uber_eats' | 'doordash';

export type MarketplaceAutoSyncSettings = {
  marketplaceAutoSyncEnabled: boolean;
  marketplaceSyncIntervalSec: number;
  marketplaceDoorDashSyncEnabled: boolean;
  marketplaceDoorDashSyncIntervalSec: number;
  marketplaceUberSyncEnabled: boolean;
  marketplaceUberSyncIntervalSec: number;
  marketplaceSyncStartTime: string;
  marketplaceSyncEndTime: string;
  marketplaceFetchMode: MarketplaceFetchMode;
  marketplaceDoorDashFetchMode: MarketplaceFetchMode;
  marketplaceDoorDashCustomServerUrl: string;
  marketplaceUberFetchMode: MarketplaceFetchMode;
  marketplaceUberCustomServerUrl: string;
};

export const DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS: MarketplaceAutoSyncSettings = {
  marketplaceAutoSyncEnabled: true,
  marketplaceSyncIntervalSec: DEFAULT_MARKETPLACE_SYNC_INTERVAL_SEC,
  marketplaceDoorDashSyncEnabled: true,
  marketplaceDoorDashSyncIntervalSec: DEFAULT_MARKETPLACE_SYNC_INTERVAL_SEC,
  marketplaceUberSyncEnabled: true,
  marketplaceUberSyncIntervalSec: DEFAULT_MARKETPLACE_SYNC_INTERVAL_SEC,
  marketplaceSyncStartTime: '11:00',
  marketplaceSyncEndTime: '20:30',
  marketplaceFetchMode: 'api',
  marketplaceDoorDashFetchMode: 'api',
  marketplaceDoorDashCustomServerUrl: '',
  marketplaceUberFetchMode: 'api',
  marketplaceUberCustomServerUrl: '',
};

export type MarketplaceCustomServerUrlParseResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

function parseFetchMode(value: unknown): MarketplaceFetchMode | null {
  if (value === 'local' || value === 'api' || value === 'custom') {
    return value;
  }
  return null;
}

export function normalizeMarketplaceCustomServerUrlInput(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\/+$/, '');
}

export function parseMarketplaceCustomServerUrl(raw: string): MarketplaceCustomServerUrlParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Enter a custom server URL or IP address (for example http://localhost:3001 or 192.168.1.50:3001).',
    };
  }

  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      error: 'Custom server URL cannot contain spaces.',
    };
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error: 'Custom server URL must use http:// or https://.',
    };
  }

  const candidate = hasScheme ? trimmed : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid server URL or IP address (for example http://localhost:3001 or 192.168.1.50:3001).',
    };
  }

  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return {
      ok: false,
      error: 'Enter a valid http:// or https:// server URL or IP address.',
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      error: 'Custom server URL should not include query parameters or fragments.',
    };
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    url: `${parsed.origin}${pathname}`,
  };
}

export function buildMarketplaceApiUrl(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = `/${path.replace(/^\/+/, '')}`;

  if (!base) {
    return normalizedPath;
  }

  if (base.endsWith('/api') && normalizedPath.startsWith('/api/')) {
    return `${base}${normalizedPath.slice(4)}`;
  }

  return `${base}${normalizedPath}`;
}

export function getMarketplaceProviderFetchMode(
  settings: Pick<
    MarketplaceAutoSyncSettings,
    'marketplaceFetchMode' | 'marketplaceDoorDashFetchMode' | 'marketplaceUberFetchMode'
  >,
  provider: MarketplaceRoutingProvider,
): MarketplaceFetchMode {
  return provider === 'doordash'
    ? (parseFetchMode(settings.marketplaceDoorDashFetchMode) ?? parseFetchMode(settings.marketplaceFetchMode) ?? 'api')
    : (parseFetchMode(settings.marketplaceUberFetchMode) ?? parseFetchMode(settings.marketplaceFetchMode) ?? 'api');
}

export function getMarketplaceProviderCustomServerUrl(
  settings: Pick<
    MarketplaceAutoSyncSettings,
    'marketplaceDoorDashCustomServerUrl' | 'marketplaceUberCustomServerUrl'
  >,
  provider: MarketplaceRoutingProvider,
): string {
  return provider === 'doordash'
    ? normalizeMarketplaceCustomServerUrlInput(settings.marketplaceDoorDashCustomServerUrl)
    : normalizeMarketplaceCustomServerUrlInput(settings.marketplaceUberCustomServerUrl);
}

export function resolveMarketplaceProviderApiUrl(
  provider: MarketplaceRoutingProvider,
  path: string,
  settings: Pick<
    MarketplaceAutoSyncSettings,
    | 'marketplaceFetchMode'
    | 'marketplaceDoorDashFetchMode'
    | 'marketplaceDoorDashCustomServerUrl'
    | 'marketplaceUberFetchMode'
    | 'marketplaceUberCustomServerUrl'
  >,
  defaultApiUrlResolver: (apiPath: string) => string,
): string {
  const fetchMode = getMarketplaceProviderFetchMode(settings, provider);
  if (fetchMode !== 'custom') {
    return defaultApiUrlResolver(path);
  }

  const providerLabel = provider === 'doordash' ? 'DoorDash' : 'Uber Eats';
  const rawUrl = getMarketplaceProviderCustomServerUrl(settings, provider);
  const parsed = parseMarketplaceCustomServerUrl(rawUrl);
  if (!parsed.ok) {
    throw new Error(`${providerLabel} custom server URL is invalid: ${parsed.error}`);
  }

  return buildMarketplaceApiUrl(parsed.url, path);
}

export function formatMarketplaceFetchModeLabel(
  mode: MarketplaceFetchMode,
  customServerUrl?: string,
): string {
  if (mode === 'local') return 'Local device';
  if (mode === 'custom') {
    const trimmed = normalizeMarketplaceCustomServerUrlInput(customServerUrl);
    return trimmed ? `Custom server (${trimmed})` : 'Custom server';
  }
  return 'Server';
}

export function normalizeMarketplaceAutoSyncSettings(
  input: unknown
): MarketplaceAutoSyncSettings {
  const parsed = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;

  const legacyEnabled = typeof parsed.marketplaceAutoSyncEnabled === 'boolean'
    ? parsed.marketplaceAutoSyncEnabled
    : true;
  const legacyInterval = normalizeMarketplaceSyncIntervalSec(parsed.marketplaceSyncIntervalSec);

  const marketplaceDoorDashSyncEnabled = typeof parsed.marketplaceDoorDashSyncEnabled === 'boolean'
    ? parsed.marketplaceDoorDashSyncEnabled
    : legacyEnabled;

  const marketplaceUberSyncEnabled = typeof parsed.marketplaceUberSyncEnabled === 'boolean'
    ? parsed.marketplaceUberSyncEnabled
    : legacyEnabled;

  const marketplaceDoorDashSyncIntervalSec = normalizeMarketplaceSyncIntervalSec(
    parsed.marketplaceDoorDashSyncIntervalSec ?? legacyInterval
  );

  const marketplaceUberSyncIntervalSec = normalizeMarketplaceSyncIntervalSec(
    parsed.marketplaceUberSyncIntervalSec ?? legacyInterval
  );

  const syncWindow = normalizeMarketplaceSyncWindow({
    startTime: typeof parsed.marketplaceSyncStartTime === 'string' ? parsed.marketplaceSyncStartTime : undefined,
    endTime: typeof parsed.marketplaceSyncEndTime === 'string' ? parsed.marketplaceSyncEndTime : undefined,
  });

  const legacyFetchMode: MarketplaceFetchMode = parseFetchMode(parsed.marketplaceFetchMode) ?? 'api';
  const marketplaceDoorDashFetchMode: MarketplaceFetchMode =
    parseFetchMode(parsed.marketplaceDoorDashFetchMode) ?? legacyFetchMode;
  const marketplaceUberFetchMode: MarketplaceFetchMode =
    parseFetchMode(parsed.marketplaceUberFetchMode) ?? legacyFetchMode;

  const legacyCustomServerUrl = normalizeMarketplaceCustomServerUrlInput(parsed.marketplaceCustomServerUrl);
  const marketplaceDoorDashCustomServerUrl = typeof parsed.marketplaceDoorDashCustomServerUrl === 'string'
    ? normalizeMarketplaceCustomServerUrlInput(parsed.marketplaceDoorDashCustomServerUrl)
    : legacyCustomServerUrl;
  const marketplaceUberCustomServerUrl = typeof parsed.marketplaceUberCustomServerUrl === 'string'
    ? normalizeMarketplaceCustomServerUrlInput(parsed.marketplaceUberCustomServerUrl)
    : legacyCustomServerUrl;

  const marketplaceFetchMode: MarketplaceFetchMode =
    marketplaceDoorDashFetchMode === marketplaceUberFetchMode
      ? marketplaceDoorDashFetchMode
      : legacyFetchMode;

  return {
    marketplaceAutoSyncEnabled: marketplaceDoorDashSyncEnabled || marketplaceUberSyncEnabled,
    marketplaceSyncIntervalSec: Math.min(marketplaceDoorDashSyncIntervalSec, marketplaceUberSyncIntervalSec),
    marketplaceDoorDashSyncEnabled,
    marketplaceDoorDashSyncIntervalSec,
    marketplaceUberSyncEnabled,
    marketplaceUberSyncIntervalSec,
    marketplaceSyncStartTime: syncWindow.startTime,
    marketplaceSyncEndTime: syncWindow.endTime,
    marketplaceFetchMode,
    marketplaceDoorDashFetchMode,
    marketplaceDoorDashCustomServerUrl,
    marketplaceUberFetchMode,
    marketplaceUberCustomServerUrl,
  };
}
