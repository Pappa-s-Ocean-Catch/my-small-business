import assert from 'node:assert/strict';
import test from 'node:test';

import { createMarketplaceClient } from '../lib/marketplace-client';
import {
  getMarketplaceProviderFetchMode,
  normalizeMarketplaceAutoSyncSettings,
  resolveMarketplaceProviderApiUrl,
  type MarketplaceFetchMode,
} from '../lib/marketplace-auto-sync-settings';

test('createMarketplaceClient routes each provider independently across local, server, and custom modes', async () => {
  const calls: string[] = [];
  const makeClient = (tag: string) => ({
    getActiveOrders: async (provider: 'uber_eats' | 'doordash') => {
      calls.push(`${tag}:active:${provider}`);
      return { provider, orders: [], nextCursor: null };
    },
    getHistory: async (provider: 'uber_eats' | 'doordash') => {
      calls.push(`${tag}:history:${provider}`);
      return { provider, orders: [], nextCursor: null };
    },
    getOrderDetail: async (provider: 'uber_eats' | 'doordash', workflowUuid: string) => {
      calls.push(`${tag}:detail:${provider}:${workflowUuid}`);
      return { provider, workflowUuid, orderId: '', orderUUID: '' };
    },
  });

  let modes: Record<'uber_eats' | 'doordash', MarketplaceFetchMode> = {
    uber_eats: 'local',
    doordash: 'custom',
  };

  const client = createMarketplaceClient({
    getMode: (provider) => modes[provider],
    api: makeClient('api'),
    local: makeClient('local'),
    custom: makeClient('custom'),
  });

  await client.getActiveOrders('uber_eats');
  await client.getActiveOrders('doordash');
  await client.getHistory('uber_eats');
  await client.getOrderDetail('doordash', 'wf-1');

  modes = { uber_eats: 'api', doordash: 'local' };
  await client.getActiveOrders('uber_eats');
  await client.getOrderDetail('doordash', 'wf-2');

  assert.deepEqual(calls, [
    'local:active:uber_eats',
    'custom:active:doordash',
    'local:history:uber_eats',
    'custom:detail:doordash:wf-1',
    'api:active:uber_eats',
    'local:detail:doordash:wf-2',
  ]);
});

test('routes DoorDash and Uber Eats independently between custom localhost/remote servers, local device, and default server', () => {
  const settings = normalizeMarketplaceAutoSyncSettings({
    marketplaceDoorDashFetchMode: 'custom',
    marketplaceDoorDashCustomServerUrl: '192.168.1.88:3001',
    marketplaceUberFetchMode: 'custom',
    marketplaceUberCustomServerUrl: 'https://uber-api.example.com/api/',
  });

  const defaultApiUrl = (path: string) => `https://default.example.com${path}`;

  assert.equal(getMarketplaceProviderFetchMode(settings, 'doordash'), 'custom');
  assert.equal(getMarketplaceProviderFetchMode(settings, 'uber_eats'), 'custom');

  assert.equal(
    resolveMarketplaceProviderApiUrl('doordash', '/api/marketplace/providers/doordash/active', settings, defaultApiUrl),
    'http://192.168.1.88:3001/api/marketplace/providers/doordash/active',
  );
  assert.equal(
    resolveMarketplaceProviderApiUrl('doordash', '/api/marketplace/providers/doordash/credentials', settings, defaultApiUrl),
    'http://192.168.1.88:3001/api/marketplace/providers/doordash/credentials',
  );
  assert.equal(
    resolveMarketplaceProviderApiUrl('doordash', '/api/marketplace/providers/doordash/session-sync', settings, defaultApiUrl),
    'http://192.168.1.88:3001/api/marketplace/providers/doordash/session-sync',
  );
  assert.equal(
    resolveMarketplaceProviderApiUrl('uber_eats', '/api/marketplace/providers/uber_eats/orders/wf-123?mode=live', settings, defaultApiUrl),
    'https://uber-api.example.com/api/marketplace/providers/uber_eats/orders/wf-123?mode=live',
  );
});
