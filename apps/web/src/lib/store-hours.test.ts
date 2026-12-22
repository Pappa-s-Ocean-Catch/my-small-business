import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node test runner uses source extensions.
import { getCustomStoreHoursOverrides, getPickupTimeSlots, getStoreHoursForDate, isPickupTimeWithinHours } from './store-hours.ts';

test('slots use Melbourne dates even on a UTC server and exclude elapsed slots', () => {
  const slots = getPickupTimeSlots({ '4': { open: '10:00', close: '21:00' } }, new Date('2026-10-08T00:00:00Z'), { numDays: 1 });
  assert.equal(slots[0].date, '2026-10-08');
  assert.equal(slots[0].slots[0].value, '2026-10-08T00:15:00.000Z');
});
test('overnight slots land on the following calendar day', () => {
  const slots = getPickupTimeSlots({ '4': { open: '22:00', close: '02:00' } }, new Date('2026-10-07T13:00:00Z'), { numDays: 2 });
  assert.equal(slots.flatMap((day: { slots: { label: string; value: string }[] }) => day.slots).find((slot: { label: string }) => slot.label === '00:00')?.value, '2026-10-08T13:00:00.000Z');
});
test('after midnight uses the previous day overnight opening hours', () => {
  assert.equal(isPickupTimeWithinHours({ '4': { open: '22:00', close: '02:00' }, '5': null }, '2026-10-08T14:00:00Z'), true);
});
test('invalid scheduled dates are rejected safely', () => {
  assert.equal(isPickupTimeWithinHours({}, 'invalid'), false);
});
test('winter pickup slots use Melbourne standard time', () => {
  const days = getPickupTimeSlots({ '4': { open: '10:00', close: '21:00' } }, new Date('2026-07-08T14:00:00Z'), { numDays: 1 });
  assert.equal(days[0].slots[0].value, '2026-07-09T00:00:00.000Z');
});
test('daylight-saving jump does not offer slots at or after closing', () => {
  const days = getPickupTimeSlots({ '0': { open: '01:00', close: '03:00' } }, new Date('2026-10-03T14:00:00Z'), { numDays: 1 });
  assert.ok(days[0].slots.length > 0);
  assert.ok(days[0].slots.every((slot: { value: string }) => isPickupTimeWithinHours({ '0': { open: '01:00', close: '03:00' } }, slot.value)));
  assert.equal(days[0].slots.at(-1)?.label, '01:45');
});
test('delivery slots begin 15 minutes after opening and never before that', async () => {
  // @ts-expect-error Node runner uses source extensions.
  const { getDeliveryTimeSlots, isDeliveryTimeWithinHours } = await import('./store-hours.ts');
  const hours = { '4': { open: '10:00', close: '21:00' } };
  const days = getDeliveryTimeSlots(hours, new Date('2026-10-07T13:00:00Z'), { numDays: 1 });
  assert.equal(days[0].slots[0].label, '10:15');
  assert.equal(days[0].slots[0].value, '2026-10-07T23:15:00.000Z');
  assert.equal(isDeliveryTimeWithinHours(hours, '2026-10-07T23:10:00Z'), false);
  assert.equal(isDeliveryTimeWithinHours(hours, '2026-10-07T23:15:00Z'), true);
  assert.equal(isDeliveryTimeWithinHours(hours, '2026-10-08T10:00:00Z'), false);
});

test('custom date override closes an ordinarily open weekday and excludes its slots', () => {
  const hours = {
    '4': { open: '10:00', close: '21:00' }, // Thursday
    '5': { open: '10:00', close: '21:00' }, // Friday
    '2026-10-08': null, // Closed Thursday 8 Oct
  };
  assert.equal(getStoreHoursForDate(hours, '2026-10-08', 4), null);
  assert.equal(isPickupTimeWithinHours(hours, '2026-10-08T01:00:00Z'), false); // Noon Melbourne on Oct 8
  const days = getPickupTimeSlots(hours, new Date('2026-10-07T14:00:00Z'), { numDays: 2 });
  assert.equal(days.some((d: { date: string }) => d.date === '2026-10-08'), false);
  assert.equal(days[0]?.date, '2026-10-09');
});

test('custom date override replaces default hours on that specific date', () => {
  const hours = {
    '4': null, // Thursday normally closed
    '2026-10-08': { open: '12:00', close: '15:00' }, // Open special hours
    '2026-12-25': null,
  };
  assert.equal(isPickupTimeWithinHours(hours, '2026-10-08T00:30:00Z'), false); // 11:30 Melbourne
  assert.equal(isPickupTimeWithinHours(hours, '2026-10-08T01:30:00Z'), true); // 12:30 Melbourne
  assert.equal(isPickupTimeWithinHours(hours, '2026-10-08T04:30:00Z'), false); // 15:30 Melbourne
  assert.deepEqual(
    getCustomStoreHoursOverrides(hours).map((o: { date: string }) => o.date),
    ['2026-10-08', '2026-12-25']
  );
});
