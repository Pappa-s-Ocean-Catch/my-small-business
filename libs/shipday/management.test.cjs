const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Compile the TS file on the fly to require it
const tsPath = path.join(__dirname, 'management.ts');
execSync(`npx tsc ${tsPath} --target es2022 --module commonjs --skipLibCheck --types node`);
const { getShipdayManagementClient, getDeliveryStoreAddress } = require('./management.js');

test('Shipday Management Client', async (t) => {
  const originalFetch = global.fetch;
  t.afterEach(() => {
    global.fetch = originalFetch;
  });

  await t.test('listOrders uses top-level startTime/endTime, cursor and parses array or object response', async () => {
    let parsedBody = null;
    global.fetch = async (url, options) => {
      assert.ok(url.includes('/orders/query?cursor=2'), 'cursor appended correctly');
      assert.strictEqual(options.headers['Authorization'], 'Basic ');
      parsedBody = JSON.parse(options.body);
      
      return {
        ok: true,
        json: async () => ([
          { orderId: 123, orderNumber: 'REF-1', orderStatus: { orderState: 'ACTIVE' } },
          { orderId: 124, orderNumber: 'REF-2', orderStatus: { orderState: 'ALREADY_DELIVERED' } }
        ])
      };
    };

    const client = getShipdayManagementClient();
    const result = await client.listOrders({ status: 'ALREADY_DELIVERED', from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z', page: 2 });
    assert.strictEqual(parsedBody.startTime, '2026-12-01T00:00:00Z');
    assert.strictEqual(parsedBody.endTime, '2026-12-02T00:00:00Z');
    assert.strictEqual(result.orders.length, 1);
    assert.strictEqual(result.orders[0].id, '124');
    assert.strictEqual(result.orders[0].reference, 'REF-2');
    assert.strictEqual(result.page, 2);
  });

  await t.test('listActiveOrders calls GET /orders and maps active records including assignedCarrier', async () => {
    global.fetch = async (url, options) => {
      assert.strictEqual(url, 'https://api.shipday.com/orders');
      assert.strictEqual(options.method || 'GET', 'GET');
      return {
        ok: true,
        json: async () => ([
          {
            orderId: 501,
            orderNumber: 'ORD-501',
            orderStatus: { orderState: 'NOT_ASSIGNED' },
            customer: { name: 'Alice', phoneNumber: '+61404123456', address: '10 High St' },
            restaurant: { address: '2/87 Unitt St' },
            costing: { deliveryFee: '9.50' },
          },
          {
            orderId: 502,
            orderNumber: 'ORD-502',
            orderStatus: { orderState: 'STARTED' },
            assignedCarrier: { name: 'Bob', phoneNumber: '+61400111222' },
            trackingLink: 'https://track.shipday.com/502',
          },
          {
            orderId: 503,
            orderNumber: 'ORD-503',
            orderStatus: { orderState: 'ALREADY_DELIVERED' },
          },
        ]),
      };
    };

    const client = getShipdayManagementClient();
    const result = await client.listActiveOrders();
    assert.strictEqual(result.orders.length, 2);
    assert.strictEqual(result.orders[0].id, '501');
    assert.strictEqual(result.orders[0].status, 'NOT_ASSIGNED');
    assert.strictEqual(result.orders[0].driverName, null);
    assert.strictEqual(result.orders[0].deliveryFee, 9.5);
    assert.strictEqual(result.orders[1].id, '502');
    assert.strictEqual(result.orders[1].driverName, 'Bob');
  });

  await t.test('createOrder sends correct mapped address and references', async () => {
    let requestBody = null;
    global.fetch = async (url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ orderId: 999 })
      };
    };

    const client = getShipdayManagementClient();
    const result = await client.createOrder({
      reference: 'ORDER-123',
      address: {
        address_line1: '1 Main St',
        city: 'Sydney',
        state: 'NSW',
        postcode: '2000'
      },
      recipient: {
        name: 'John Doe',
        phone: '555-1234'
      }
    });

    assert.strictEqual(result, '999');
    assert.strictEqual(requestBody.orderNumber, 'ORDER-123');
    assert.strictEqual(requestBody.customerName, 'John Doe');
    assert.strictEqual(requestBody.customerAddress, '1 Main St, Sydney, NSW, 2000');
  });

  await t.test('createOrder strips zero prefix after country code in recipient phone', async () => {
    const sentPhones = [];
    global.fetch = async (_url, options) => {
      sentPhones.push(JSON.parse(options.body).customerPhoneNumber);
      return {
        ok: true,
        json: async () => ({ orderId: 1000 })
      };
    };

    const client = getShipdayManagementClient();
    for (const phone of ['+610404123456', '+61 0404 123 456', '610404123456', '0404123456']) {
      await client.createOrder({
        reference: 'ORDER-PHONE',
        address: { address_line1: '1 Main St', city: 'Melton', state: 'VIC', postcode: '3337' },
        recipient: { name: 'Jane Doe', phone }
      });
    }

    assert.deepStrictEqual(sentPhones, [
      '+61404123456',
      '+61404123456',
      '+61404123456',
      '+61404123456',
    ]);
  });

  await t.test('createOrder rejects on failure', async () => {
    global.fetch = async () => ({
      ok: false,
      statusText: 'Bad Request',
      text: async () => 'Invalid address'
    });
    
    const client = getShipdayManagementClient();
    await assert.rejects(client.createOrder({
      reference: 'ORDER-123',
      address: { address_line1: '1', city: 'S', state: 'N', postcode: '2' },
      recipient: { name: 'J', phone: '1' }
    }), /Invalid address/);
  });
  
  await t.test('getEstimates maps id or estimateReference, durations, and provider errors', async () => {
    global.fetch = async (url) => {
      assert.ok(url.endsWith('/on-demand/estimate/501'));
      return {
        ok: true,
        json: async () => ([
          {
            id: 'est-dd-1',
            name: 'DoorDash',
            fee: '11.25',
            currency: 'AUD',
            pickupDuration: 12,
            deliveryDuration: 28,
            error: false,
          },
          {
            name: 'Uber',
            fee: 0,
            error: true,
            errorMessage: 'No couriers nearby',
          },
        ]),
      };
    };

    const client = getShipdayManagementClient();
    const quotes = await client.getEstimates('501');
    assert.strictEqual(quotes.length, 2);
    assert.strictEqual(quotes[0].id, 'est-dd-1');
    assert.strictEqual(quotes[0].provider, 'DoorDash');
    assert.strictEqual(quotes[0].fee, 11.25);
    assert.strictEqual(quotes[0].pickupMinutes, 12);
    assert.strictEqual(quotes[0].deliveryMinutes, 28);
    assert.strictEqual(quotes[0].error, false);
    assert.strictEqual(quotes[1].provider, 'Uber');
    assert.strictEqual(quotes[1].error, true);
    assert.strictEqual(quotes[1].errorMessage, 'No couriers nearby');
  });

  await t.test('assignDelivery sends required provider name, integer orderId, and estimateReference', async () => {
    global.fetch = async (url, options) => {
      assert.ok(url.endsWith('/on-demand/assign'));
      const body = JSON.parse(options.body);
      assert.strictEqual(body.name, 'Uber');
      assert.strictEqual(body.orderId, 123);
      assert.strictEqual(body.estimateReference, 'est-abc');
      return {
        ok: true,
        json: async () => ({ success: true })
      };
    };
    
    const client = getShipdayManagementClient();
    const result = await client.assignDelivery('123', {
      id: 'est-abc',
      provider: 'Uber',
      fee: 10,
      currency: 'AUD',
      pickupAt: null, deliveryAt: null, pickupMinutes: null, deliveryMinutes: null
    });
    
    assert.strictEqual(result.success, true);
  });

});

