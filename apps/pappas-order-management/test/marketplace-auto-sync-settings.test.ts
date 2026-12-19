import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS,
  buildMarketplaceApiUrl,
  formatMarketplaceFetchModeLabel,
  getMarketplaceProviderCustomServerUrl,
  getMarketplaceProviderFetchMode,
  normalizeMarketplaceAutoSyncSettings,
  parseMarketplaceCustomServerUrl,
  resolveMarketplaceProviderApiUrl,
} from '../lib/marketplace-auto-sync-settings';

test('defaults marketplace auto-sync to enabled per tablet with per-provider settings', () => {
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceAutoSyncEnabled, true);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceSyncIntervalSec, 30);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceDoorDashSyncEnabled, true);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceDoorDashSyncIntervalSec, 30);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceUberSyncEnabled, true);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceUberSyncIntervalSec, 30);
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceSyncStartTime, '11:00');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceSyncEndTime, '20:30');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceFetchMode, 'api');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceDoorDashFetchMode, 'api');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceDoorDashCustomServerUrl, '');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceUberFetchMode, 'api');
  assert.equal(DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS.marketplaceUberCustomServerUrl, '');
});

test('migrates legacy marketplaceAutoSyncEnabled and marketplaceFetchMode preferences to both providers', () => {
  const normalizedDisabled = normalizeMarketplaceAutoSyncSettings({
    marketplaceAutoSyncEnabled: false,
    marketplaceSyncIntervalSec: 60,
    marketplaceFetchMode: 'local',
  });
  assert.equal(normalizedDisabled.marketplaceDoorDashSyncEnabled, false);
  assert.equal(normalizedDisabled.marketplaceDoorDashSyncIntervalSec, 60);
  assert.equal(normalizedDisabled.marketplaceUberSyncEnabled, false);
  assert.equal(normalizedDisabled.marketplaceUberSyncIntervalSec, 60);
  assert.equal(normalizedDisabled.marketplaceAutoSyncEnabled, false);
  assert.equal(normalizedDisabled.marketplaceDoorDashFetchMode, 'local');
  assert.equal(normalizedDisabled.marketplaceUberFetchMode, 'local');
  assert.equal(normalizedDisabled.marketplaceFetchMode, 'local');

  const normalizedEnabled = normalizeMarketplaceAutoSyncSettings({
    marketplaceAutoSyncEnabled: true,
  });
  assert.equal(normalizedEnabled.marketplaceDoorDashSyncEnabled, true);
  assert.equal(normalizedEnabled.marketplaceUberSyncEnabled, true);
  assert.equal(normalizedEnabled.marketplaceAutoSyncEnabled, true);
  assert.equal(normalizedEnabled.marketplaceDoorDashFetchMode, 'api');
  assert.equal(normalizedEnabled.marketplaceUberFetchMode, 'api');
});

test('allows independent sync and request mode configuration for DoorDash and Uber Eats', () => {
  const normalized = normalizeMarketplaceAutoSyncSettings({
    marketplaceDoorDashSyncEnabled: true,
    marketplaceDoorDashSyncIntervalSec: 5,
    marketplaceDoorDashFetchMode: 'custom',
    marketplaceDoorDashCustomServerUrl: 'http://192.168.1.50:3001/',
    marketplaceUberSyncEnabled: false,
    marketplaceUberSyncIntervalSec: 120,
    marketplaceUberFetchMode: 'local',
    marketplaceUberCustomServerUrl: 'https://uber-proxy.example.com/',
  });

  assert.equal(normalized.marketplaceDoorDashSyncEnabled, true);
  assert.equal(normalized.marketplaceDoorDashSyncIntervalSec, 5);
  assert.equal(normalized.marketplaceDoorDashFetchMode, 'custom');
  assert.equal(normalized.marketplaceDoorDashCustomServerUrl, 'http://192.168.1.50:3001');
  assert.equal(normalized.marketplaceUberSyncEnabled, false);
  assert.equal(normalized.marketplaceUberSyncIntervalSec, 120);
  assert.equal(normalized.marketplaceUberFetchMode, 'local');
  assert.equal(normalized.marketplaceUberCustomServerUrl, 'https://uber-proxy.example.com');
  assert.equal(normalized.marketplaceAutoSyncEnabled, true);
  assert.equal(normalized.marketplaceSyncIntervalSec, 5);

  assert.equal(getMarketplaceProviderFetchMode(normalized, 'doordash'), 'custom');
  assert.equal(getMarketplaceProviderFetchMode(normalized, 'uber_eats'), 'local');
  assert.equal(getMarketplaceProviderCustomServerUrl(normalized, 'doordash'), 'http://192.168.1.50:3001');
  assert.equal(getMarketplaceProviderCustomServerUrl(normalized, 'uber_eats'), 'https://uber-proxy.example.com');
});

test('parses and normalizes custom server URLs and IPs including localhost and remote servers', () => {
  assert.deepEqual(parseMarketplaceCustomServerUrl('http://localhost:3001'), { ok: true, url: 'http://localhost:3001' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('localhost:3001'), { ok: true, url: 'http://localhost:3001' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('127.0.0.1:3001/'), { ok: true, url: 'http://127.0.0.1:3001' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('192.168.1.50:3000'), { ok: true, url: 'http://192.168.1.50:3000' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('192.168.1.50'), { ok: true, url: 'http://192.168.1.50' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('[::1]:3001'), { ok: true, url: 'http://[::1]:3001' });
  assert.deepEqual(parseMarketplaceCustomServerUrl('https://proxy.example.com/api/'), { ok: true, url: 'https://proxy.example.com/api' });

  assert.equal(parseMarketplaceCustomServerUrl('').ok, false);
  assert.equal(parseMarketplaceCustomServerUrl('   ').ok, false);
  assert.equal(parseMarketplaceCustomServerUrl('http://localhost:3001 with spaces').ok, false);
  assert.equal(parseMarketplaceCustomServerUrl('ftp://192.168.1.50:3001').ok, false);
  assert.equal(parseMarketplaceCustomServerUrl('http://192.168.1.50:3001?token=1').ok, false);
  assert.equal(parseMarketplaceCustomServerUrl('http://').ok, false);
});

test('builds and resolves per-provider marketplace API URLs without duplicating /api', () => {
  assert.equal(
    buildMarketplaceApiUrl('http://localhost:3001', '/api/marketplace/providers/doordash/active'),
    'http://localhost:3001/api/marketplace/providers/doordash/active',
  );
  assert.equal(
    buildMarketplaceApiUrl('https://proxy.example.com/api/', '/api/marketplace/providers/uber_eats/history?dateRange=TODAY'),
    'https://proxy.example.com/api/marketplace/providers/uber_eats/history?dateRange=TODAY',
  );

  const settings = normalizeMarketplaceAutoSyncSettings({
    marketplaceDoorDashFetchMode: 'custom',
    marketplaceDoorDashCustomServerUrl: 'localhost:3001',
    marketplaceUberFetchMode: 'api',
    marketplaceUberCustomServerUrl: 'https://unused.example.com',
  });

  const defaultResolver = (path: string) => `https://default-api.example.com${path}`;
  assert.equal(
    resolveMarketplaceProviderApiUrl('doordash', '/api/marketplace/providers/doordash/active', settings, defaultResolver),
    'http://localhost:3001/api/marketplace/providers/doordash/active',
  );
  assert.equal(
    resolveMarketplaceProviderApiUrl('uber_eats', '/api/marketplace/providers/uber_eats/active', settings, defaultResolver),
    'https://default-api.example.com/api/marketplace/providers/uber_eats/active',
  );

  const invalidCustom = normalizeMarketplaceAutoSyncSettings({
    marketplaceDoorDashFetchMode: 'custom',
    marketplaceDoorDashCustomServerUrl: '',
  });
  assert.throws(
    () => resolveMarketplaceProviderApiUrl('doordash', '/api/marketplace/providers/doordash/active', invalidCustom, defaultResolver),
    /DoorDash custom server URL is invalid/i,
  );

  assert.equal(formatMarketplaceFetchModeLabel('local'), 'Local device');
  assert.equal(formatMarketplaceFetchModeLabel('api'), 'Server');
  assert.equal(formatMarketplaceFetchModeLabel('custom', 'http://localhost:3001/'), 'Custom server (http://localhost:3001)');
});
