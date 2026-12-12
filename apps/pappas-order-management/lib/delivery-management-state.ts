import type { DeliveryRequest, DeliveryJobAddress, DeliveryRequestState, DeliveryQuoteOption, ShipdayDeliveryRecord } from '../../../libs/types/delivery-management';

export function addressKey(address: DeliveryJobAddress): string {
  return JSON.stringify({
    address_line1: address.address_line1 || '',
    address_line2: address.address_line2 || '',
    city: address.city || '',
    state: address.state || '',
    postcode: address.postcode || '',
    country: address.country || '',
    latitude: address.latitude || null,
    longitude: address.longitude || null,
    delivery_instructions: address.delivery_instructions || '',
  });
}

export function selectedQuote(request: DeliveryRequest | null, indexOrId: number | string | null): DeliveryQuoteOption | null {
  if (!request) return null;
  if (indexOrId === null) return null;
  
  if (typeof indexOrId === 'number') {
    return request.quotes[indexOrId] || null;
  }
  
  return request.quotes.find(q => q.id === indexOrId) || null;
}

export function canSubmitDelivery(request: DeliveryRequest | null, quoteId: number | string | null, isSubmitting: boolean): boolean {
  if (isSubmitting) return false;
  if (!request) return false;
  
  const quote = selectedQuote(request, quoteId);
  if (!quote) return false;
  
  if (new Date(request.expiresAt) < new Date()) {
    return false;
  }
  
  const inFlightStates: DeliveryRequestState[] = ['creating', 'created', 'assigning', 'creation_uncertain', 'assignment_uncertain', 'requested'];
  if (inFlightStates.includes(request.state)) {
    return false;
  }
  
  return true;
}

export function needsDeliveryRecovery(state: DeliveryRequestState): boolean {
  return ['creating', 'created', 'assigning', 'creation_uncertain', 'assignment_uncertain'].includes(state);
}

export function deliveryRequestMessage(state: DeliveryRequestState): string {
  switch (state) {
    case 'creation_uncertain':
    case 'assignment_uncertain':
      return 'The delivery status is uncertain. Please check provider dashboard.';
    case 'needs_confirmation':
      return 'The delivery quote price changed and requires your confirmation.';
    case 'failed':
      return 'The delivery booking failed. Try again.';
    case 'requested':
      return 'Delivery successfully requested.';
    default:
      return '';
  }
}

export function dateRangeBounds(fromStr: string, toStr: string): { from: string; to: string } {
  // fromStr and toStr are like '2026-09-01'
  const fromDate = new Date(`${fromStr}T00:00:00`);
  const toDate = new Date(`${toStr}T00:00:00`);

  if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
    throw new Error('Invalid date');
  }

  // The test checks '2026-02-30' which is invalid but JS Date might parse it as March 2.
  // We need strict validation.
  const isStrictValidDate = (dateStr: string, parsedDate: Date) => {
    const [y, m, d] = dateStr.split('-');
    return parsedDate.getFullYear() === parseInt(y, 10) && 
           parsedDate.getMonth() + 1 === parseInt(m, 10) && 
           parsedDate.getDate() === parseInt(d, 10);
  };

  if (!isStrictValidDate(fromStr, fromDate) || !isStrictValidDate(toStr, toDate)) {
    throw new Error('Invalid date');
  }

  if (fromDate > toDate) {
    throw new Error('from date must be before or equal to to date');
  }

  // to is the whole local end date, so add 1 day
  const toDateExclusive = new Date(toDate);
  toDateExclusive.setDate(toDateExclusive.getDate() + 1);

  return {
    from: fromDate.toISOString(),
    to: toDateExclusive.toISOString()
  };
}

const NON_ASSIGNABLE_SHIPDAY_STATUSES = new Set([
  'STARTED',
  'PICKED_UP',
  'READY_TO_DELIVER',
  'IN_TRANSIT',
  'ON_THE_WAY',
  'ALREADY_DELIVERED',
  'DELIVERED',
  'COMPLETED',
  'FAILED_DELIVERY',
  'INCOMPLETE',
  'CANCELLED',
  'CANCELED',
]);

export function canAssignShipdayDriver(order: ShipdayDeliveryRecord): boolean {
  if (!order?.id) return false;
  if (order.driverName && order.driverName.trim().length > 0) return false;
  const normalizedStatus = (order.status || '').trim().toUpperCase();
  if (NON_ASSIGNABLE_SHIPDAY_STATUSES.has(normalizedStatus)) return false;
  return true;
}

export function estimateSelectionKey(quote: DeliveryQuoteOption, _index?: number): string {
  return quote.id ? quote.id : `${quote.provider.trim()}::${quote.fee}`;
}

export function partitionDeliveryEstimates(quotes: DeliveryQuoteOption[]): {
  available: DeliveryQuoteOption[];
  unavailable: DeliveryQuoteOption[];
} {
  const available: DeliveryQuoteOption[] = [];
  const unavailable: DeliveryQuoteOption[] = [];
  for (const quote of quotes) {
    if (quote.error || !quote.provider?.trim() || !Number.isFinite(quote.fee) || quote.fee < 0) {
      unavailable.push(quote);
    } else {
      available.push(quote);
    }
  }
  return { available, unavailable };
}

export function pickDefaultEstimateKey(available: DeliveryQuoteOption[]): string | null {
  if (available.length === 0) return null;
  let cheapest = available[0];
  let cheapestIdx = 0;
  for (let i = 1; i < available.length; i++) {
    if (available[i].fee < cheapest.fee) {
      cheapest = available[i];
      cheapestIdx = i;
    }
  }
  return estimateSelectionKey(cheapest, cheapestIdx);
}

const SHIPDAY_STATUS_LABELS: Record<string, string> = {
  NOT_ASSIGNED: 'Unassigned',
  NOT_ACCEPTED: 'Awaiting driver',
  NOT_STARTED_YET: 'Assigned',
  ACTIVE: 'Active',
  PENDING: 'Pending',
  STARTED: 'Heading to store',
  READY_TO_DELIVER: 'Ready to deliver',
  PICKED_UP: 'Picked up',
  IN_TRANSIT: 'On the way',
  ON_THE_WAY: 'On the way',
  ALREADY_DELIVERED: 'Delivered',
  DELIVERED: 'Delivered',
  COMPLETED: 'Completed',
  FAILED_DELIVERY: 'Failed delivery',
  INCOMPLETE: 'Incomplete',
  CANCELLED: 'Cancelled',
  CANCELED: 'Cancelled',
};

export function formatShipdayStatusLabel(status?: string | null): string {
  const raw = (status || '').trim();
  if (!raw) return 'Unknown';
  const upper = raw.toUpperCase();
  if (SHIPDAY_STATUS_LABELS[upper]) {
    return SHIPDAY_STATUS_LABELS[upper];
  }
  return raw
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function shipdayStatusTone(
  status?: string | null
): 'neutral' | 'primary' | 'success' | 'warning' | 'danger' {
  const upper = (status || '').trim().toUpperCase();
  if (['ALREADY_DELIVERED', 'DELIVERED', 'COMPLETED'].includes(upper)) {
    return 'success';
  }
  if (['FAILED_DELIVERY', 'INCOMPLETE', 'CANCELLED', 'CANCELED'].includes(upper)) {
    return 'danger';
  }
  if (['NOT_ASSIGNED', 'NOT_ACCEPTED', 'PENDING'].includes(upper)) {
    return 'warning';
  }
  if (
    [
      'NOT_STARTED_YET',
      'ACTIVE',
      'STARTED',
      'READY_TO_DELIVER',
      'PICKED_UP',
      'IN_TRANSIT',
      'ON_THE_WAY',
    ].includes(upper)
  ) {
    return 'primary';
  }
  return 'neutral';
}

export function currentMonthDateStrings(todayStr: string): {
  fromDateStr: string;
  toDateStr: string;
} {
  const [y, m] = todayStr.split('-');
  if (!y || !m) {
    throw new Error('Invalid date');
  }
  return {
    fromDateStr: `${y}-${m.padStart(2, '0')}-01`,
    toDateStr: todayStr,
  };
}

export function previousMonthDateStrings(todayStr: string): {
  fromDateStr: string;
  toDateStr: string;
} {
  const [yStr, mStr] = todayStr.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    throw new Error('Invalid date');
  }
  // Day 0 of current month is the last day of the previous month
  const lastDayPrevMonth = new Date(year, month - 1, 0);
  const prevYear = lastDayPrevMonth.getFullYear();
  const prevMonth = String(lastDayPrevMonth.getMonth() + 1).padStart(2, '0');
  const prevLastDay = String(lastDayPrevMonth.getDate()).padStart(2, '0');
  return {
    fromDateStr: `${prevYear}-${prevMonth}-01`,
    toDateStr: `${prevYear}-${prevMonth}-${prevLastDay}`,
  };
}

export function summarizeDeliveryFees(orders: ShipdayDeliveryRecord[]): {
  totalOrders: number;
  deliveredOrders: number;
  totalFee: number;
  deliveredFee: number;
} {
  let deliveredOrders = 0;
  let totalFeeCents = 0;
  let deliveredFeeCents = 0;

  for (const order of orders) {
    const fee =
      typeof order.deliveryFee === 'number' && Number.isFinite(order.deliveryFee)
        ? order.deliveryFee
        : 0;
    const cents = Math.round(fee * 100);
    totalFeeCents += cents;

    const upper = (order.status || '').trim().toUpperCase();
    if (upper === 'ALREADY_DELIVERED' || upper === 'DELIVERED' || upper === 'COMPLETED') {
      deliveredOrders += 1;
      deliveredFeeCents += cents;
    }
  }

  return {
    totalOrders: orders.length,
    deliveredOrders,
    totalFee: totalFeeCents / 100,
    deliveredFee: deliveredFeeCents / 100,
  };
}
