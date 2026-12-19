import assert from 'node:assert/strict';
import test from 'node:test';
import { overrideDoorDashOrderDetailRequest } from '../lib/marketplace-request-override';

test('only development DoorDash details are redirected and credentials remain unchanged', () => {
  const request = { url: 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/orders_details/', init: { method: 'POST', headers: { Cookie: 'sid=fixture', 'dd-att-key': 'fixture-key' }, body: '{}' } };
  const target = 'http://10.0.2.2:3011/doordash/order-detail';
  assert.equal(overrideDoorDashOrderDetailRequest(request, target, true).url, target);
  assert.equal(overrideDoorDashOrderDetailRequest(request, target, true).init, request.init);
  assert.equal(overrideDoorDashOrderDetailRequest(request, target, false), request);
  assert.equal(overrideDoorDashOrderDetailRequest({ ...request, url: request.url.replace('orders_details/', 'get_orders') }, target, true).url.endsWith('get_orders'), true);
  assert.throws(() => overrideDoorDashOrderDetailRequest(request, 'ftp://localhost/dump', true));
  assert.throws(() => overrideDoorDashOrderDetailRequest(request, 'http://example.com/dump', true));
  assert.throws(() => overrideDoorDashOrderDetailRequest(request, 'http://127.attacker.example/dump', true));
});
