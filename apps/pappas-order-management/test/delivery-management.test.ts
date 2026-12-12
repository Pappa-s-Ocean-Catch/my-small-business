import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addressKey,
  canSubmitDelivery,
  selectedQuote,
  needsDeliveryRecovery,
  deliveryRequestMessage,
  dateRangeBounds,
  canAssignShipdayDriver,
  partitionDeliveryEstimates,
  pickDefaultEstimateKey,
  estimateSelectionKey,
  formatShipdayStatusLabel,
  shipdayStatusTone,
  currentMonthDateStrings,
  previousMonthDateStrings,
  summarizeDeliveryFees,
} from '../lib/delivery-management-state';
import type { DeliveryRequest, DeliveryJobAddress, ShipdayDeliveryRecord, DeliveryQuoteOption } from '../../../libs/types/delivery-management';

const address: DeliveryJobAddress = { address_line1: '12 Main Street', city: 'Melton', state: 'VIC', postcode: '3337', country: 'AU' };
const request: DeliveryRequest = { id: 'q1', reference: 'DOD-1', state: 'quoted', shipdayOrderId: null, orderId: null, quotes: [{ id: 'a', provider: 'Courier A', fee: 12, currency: 'AUD', pickupAt: null, deliveryAt: null, pickupMinutes: 5, deliveryMinutes: 20 }, { id: 'b', provider: 'Courier B', fee: 14, currency: 'AUD', pickupAt: null, deliveryAt: null, pickupMinutes: 8, deliveryMinutes: 25 }], expiresAt: '2099-01-01T00:00:00Z', error: null, trackingUrl: null };

test('address details, coordinates and instructions invalidate quotes', () => {
  for (const change of [{ address_line1: '13 Main Street' }, { address_line2: 'Unit 2' }, { delivery_instructions: 'Side door' }, { latitude: -37 }]) {
    assert.notEqual(addressKey(address), addressKey({ ...address, ...change }));
  }
  assert.equal(addressKey(address), addressKey({ ...address }));
});
test('only a current explicitly selected provider quote can be submitted', () => {
  assert.equal(selectedQuote(request, null), null);
  assert.equal(selectedQuote(request, 1)?.provider, 'Courier B');
  assert.equal(selectedQuote(request, 4), null);
  assert.equal(canSubmitDelivery(request, 1, false), true);
  assert.equal(canSubmitDelivery(request, null, false), false);
  assert.equal(canSubmitDelivery(request, 1, true), false);
  assert.equal(canSubmitDelivery({ ...request, expiresAt: '2000-01-01T00:00:00Z' }, 1, false), false);
  assert.equal(canSubmitDelivery({ ...request, state: 'needs_confirmation' }, 0, false), true);
});
test('in-flight and uncertain requests require read recovery and cannot be resubmitted', () => {
  for (const state of ['creating', 'created', 'assigning', 'creation_uncertain', 'assignment_uncertain'] as const) {
    assert.equal(needsDeliveryRecovery(state), true);
    assert.equal(canSubmitDelivery({ ...request, state }, 0, false), false);
  }
  assert.equal(canSubmitDelivery({ ...request, state: 'requested' }, 0, false), false);
  assert.match(deliveryRequestMessage('creation_uncertain'), /check/i);
  assert.match(deliveryRequestMessage('needs_confirmation'), /quote/i);
});
test('date bounds include the whole local end date and reject impossible dates', () => {
  const bounds = dateRangeBounds('2026-09-01', '2026-09-07');
  assert.equal(new Date(bounds.from).getDate(), 1);
  assert.equal(new Date(bounds.to).getDate(), 8);
  assert.throws(() => dateRangeBounds('2026-02-30', '2026-09-07'));
  assert.throws(() => dateRangeBounds('2026-09-08', '2026-09-07'));
});

test('canAssignShipdayDriver allows unassigned live orders and blocks assigned or terminal orders', () => {
  const baseOrder: ShipdayDeliveryRecord = {
    id: '501',
    reference: 'ORD-501',
    status: 'NOT_ASSIGNED',
    customerName: 'Alice',
    customerPhone: '+61404123456',
    pickupAddress: '2/87 Unitt St',
    deliveryAddress: '10 High St',
    createdAt: '2026-12-13T00:00:00Z',
    driverName: null,
    driverPhone: null,
    trackingUrl: null,
    deliveryFee: 9.5,
    raw: {},
  };

  assert.equal(canAssignShipdayDriver(baseOrder), true);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'NOT_ACCEPTED' }), true);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'NOT_STARTED_YET' }), true);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'ACTIVE' }), true);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, driverName: 'Bob', status: 'STARTED' }), false);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'PICKED_UP' }), false);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'ALREADY_DELIVERED' }), false);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'FAILED_DELIVERY' }), false);
  assert.equal(canAssignShipdayDriver({ ...baseOrder, status: 'INCOMPLETE' }), false);
});

test('partitionDeliveryEstimates separates available and unavailable quotes and picks cheapest default', () => {
  const quotes: DeliveryQuoteOption[] = [
    { id: 'est-1', provider: 'Uber', fee: 14.5, currency: 'AUD', pickupAt: null, deliveryAt: null, pickupMinutes: 10, deliveryMinutes: 25 },
    { id: 'est-2', provider: 'DoorDash', fee: 10.25, currency: 'AUD', pickupAt: null, deliveryAt: null, pickupMinutes: 8, deliveryMinutes: 22 },
    { id: null, provider: ' Stuart', fee: 0, currency: 'AUD', pickupAt: null, deliveryAt: null, pickupMinutes: null, deliveryMinutes: null, error: true, errorMessage: 'Out of zone' },
  ];

  const { available, unavailable } = partitionDeliveryEstimates(quotes);
  assert.equal(available.length, 2);
  assert.equal(unavailable.length, 1);
  assert.equal(pickDefaultEstimateKey(available), estimateSelectionKey(quotes[1], 1));
});

test('formatShipdayStatusLabel and shipdayStatusTone map Shipday states to readable badges', () => {
  assert.equal(formatShipdayStatusLabel('NOT_ASSIGNED'), 'Unassigned');
  assert.equal(shipdayStatusTone('NOT_ASSIGNED'), 'warning');
  assert.equal(formatShipdayStatusLabel('PICKED_UP'), 'Picked up');
  assert.equal(shipdayStatusTone('PICKED_UP'), 'primary');
  assert.equal(formatShipdayStatusLabel('ALREADY_DELIVERED'), 'Delivered');
  assert.equal(shipdayStatusTone('ALREADY_DELIVERED'), 'success');
  assert.equal(formatShipdayStatusLabel('FAILED_DELIVERY'), 'Failed delivery');
  assert.equal(shipdayStatusTone('FAILED_DELIVERY'), 'danger');
});

test('currentMonthDateStrings, previousMonthDateStrings, and summarizeDeliveryFees compute range bounds and fee totals', () => {
  assert.deepEqual(currentMonthDateStrings('2026-12-13'), {
    fromDateStr: '2026-12-01',
    toDateStr: '2026-12-13',
  });
  assert.deepEqual(previousMonthDateStrings('2026-01-15'), {
    fromDateStr: '2025-12-01',
    toDateStr: '2025-12-31',
  });

  const sample: ShipdayDeliveryRecord[] = [
    {
      id: '1',
      reference: 'A1',
      status: 'ALREADY_DELIVERED',
      customerName: 'A',
      customerPhone: '',
      pickupAddress: '',
      deliveryAddress: '',
      createdAt: null,
      driverName: 'Bob',
      driverPhone: null,
      trackingUrl: null,
      deliveryFee: 9.95,
      raw: {},
    },
    {
      id: '2',
      reference: 'A2',
      status: 'ALREADY_DELIVERED',
      customerName: 'B',
      customerPhone: '',
      pickupAddress: '',
      deliveryAddress: '',
      createdAt: null,
      driverName: 'Sam',
      driverPhone: null,
      trackingUrl: null,
      deliveryFee: 12.3,
      raw: {},
    },
    {
      id: '3',
      reference: 'A3',
      status: 'FAILED_DELIVERY',
      customerName: 'C',
      customerPhone: '',
      pickupAddress: '',
      deliveryAddress: '',
      createdAt: null,
      driverName: null,
      driverPhone: null,
      trackingUrl: null,
      deliveryFee: 8.5,
      raw: {},
    },
  ];

  assert.deepEqual(summarizeDeliveryFees(sample), {
    totalOrders: 3,
    deliveredOrders: 2,
    totalFee: 30.75,
    deliveredFee: 22.25,
  });
});
