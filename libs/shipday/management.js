"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeShipdayPhone = normalizeShipdayPhone;
exports.getDeliveryStoreAddress = getDeliveryStoreAddress;
exports.getDeliveryAddressText = getDeliveryAddressText;
exports.getShipdayManagementClient = getShipdayManagementClient;
const getShipdayApiKey = () => process.env.SHIPDAY_API_KEY || '';
const TRUNK_ZERO_COUNTRY_CODES = [
    '353', '351',
    '61', '64', '44', '84', '60', '62', '63', '65', '66',
    '81', '82', '86', '91', '92', '94', '27', '33', '49',
    '31', '32', '41', '43', '45', '46', '47', '48', '34', '30',
    '1',
];
function normalizeShipdayPhone(phone) {
    if (!phone)
        return '';
    const trimmed = phone.trim();
    if (!trimmed)
        return '';
    const withoutParenZero = trimmed.replace(/\(\s*0\s*\)/g, '');
    const digits = withoutParenZero.replace(/\D/g, '');
    if (!digits)
        return trimmed;
    if (digits.startsWith('0061')) {
        const subscriber = digits.slice(4).replace(/^0+/, '');
        if (subscriber)
            return `+61${subscriber}`;
    }
    if (withoutParenZero.startsWith('+')) {
        for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
            if (digits.startsWith(cc) && digits.length > cc.length) {
                const subscriber = digits.slice(cc.length).replace(/^0+/, '');
                if (subscriber)
                    return `+${cc}${subscriber}`;
            }
        }
        return `+${digits}`;
    }
    if (/^610+[23478]\d{8}$/.test(digits)) {
        return `+61${digits.slice(2).replace(/^0+/, '')}`;
    }
    if (/^61[23478]\d{8}$/.test(digits)) {
        return `+${digits}`;
    }
    if (/^0[23478]\d{8}$/.test(digits)) {
        return `+61${digits.slice(1)}`;
    }
    if (/^4\d{8}$/.test(digits)) {
        return `+61${digits}`;
    }
    return trimmed;
}
function getDeliveryStoreAddress() {
    return {
        address_line1: '123 Fake Street',
        city: 'Sydney',
        state: 'NSW',
        postcode: '2000',
        country: 'AU'
    };
}
function getDeliveryAddressText(address) {
    const parts = [
        address.address_line1,
        address.address_line2,
        address.city,
        address.state,
        address.postcode
    ].filter(Boolean);
    return parts.join(', ');
}
async function fetchWithTimeout(url, options, timeoutMs = 15000) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        return response;
    }
    finally {
        clearTimeout(id);
    }
}
function getShipdayManagementClient() {
    const apiKey = getShipdayApiKey();
    const headers = {
        'Authorization': `Basic ${apiKey}`,
        'Content-Type': 'application/json'
    };
    const baseUrl = 'https://api.shipday.com';
    const parseNullableNumber = (value) => {
        if (value === null || value === undefined || value === '')
            return null;
        const num = typeof value === 'number' ? value : parseFloat(String(value));
        return Number.isFinite(num) ? num : null;
    };
    const mapOrderRecord = (o) => {
        const carrier = o.carrier || o.assignedCarrier || null;
        const rawFee = o.deliveryFee ??
            o.costing?.deliveryFee ??
            o.thirdPartyDeliveryOrder?.fee ??
            null;
        return {
            id: String(o.orderId ?? o.id ?? ''),
            reference: o.orderNumber || String(o.orderId ?? o.id ?? ''),
            status: o.orderStatus?.orderState
                || o.orderState
                || (typeof o.orderStatus === 'string' ? o.orderStatus : '')
                || 'UNKNOWN',
            customerName: o.customer?.name || '',
            customerPhone: o.customer?.phoneNumber || '',
            pickupAddress: o.restaurant?.address || '',
            deliveryAddress: o.customer?.address || '',
            createdAt: o.activityLog?.placementTime || o.createdDate || o.createdAt || null,
            driverName: carrier?.name || null,
            driverPhone: carrier?.phoneNumber || carrier?.phone || null,
            trackingUrl: o.trackingLink || o.trackingUrl || null,
            deliveryFee: parseNullableNumber(rawFee),
            raw: o,
        };
    };
    const mapQuoteOption = (quote, includeId) => {
        const rawId = includeId ? (quote.id ?? quote.estimateReference ?? null) : null;
        const fee = parseNullableNumber(quote.fee) ?? 0;
        const pickupMinutes = parseNullableNumber(quote.pickupMinutes ?? quote.pickupDuration);
        const deliveryMinutes = parseNullableNumber(quote.deliveryMinutes ?? quote.deliveryDuration);
        return {
            id: typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null,
            provider: String(quote.name || quote.provider || 'Provider'),
            fee,
            currency: quote.currency || 'AUD',
            pickupAt: quote.pickupTime || null,
            deliveryAt: quote.deliveryTime || null,
            pickupMinutes,
            deliveryMinutes,
            error: Boolean(quote.error),
            errorMessage: typeof quote.errorMessage === 'string' && quote.errorMessage.trim()
                ? quote.errorMessage.trim()
                : null,
        };
    };
    return {
        async listActiveOrders() {
            const response = await fetchWithTimeout(`${baseUrl}/orders`, {
                headers,
            });
            if (!response.ok)
                throw new Error(`Failed to list active orders: ${response.statusText}`);
            const data = await response.json();
            const rawOrders = Array.isArray(data) ? data : (data?.orders || []);
            const terminalStates = new Set(['ALREADY_DELIVERED', 'FAILED_DELIVERY', 'INCOMPLETE']);
            const activeOrders = rawOrders
                .map(mapOrderRecord)
                .filter((record) => Boolean(record.id) && !terminalStates.has(record.status));
            return {
                orders: activeOrders,
                page: 1,
                hasMore: false,
            };
        },
        async listOrders({ status, from, to, page }) {
            const BATCH_SIZE = 100;
            const MAX_AUTO_BATCHES = 10;
            const fetchBatch = async (startCursor) => {
                const cursorQuery = page > 1 ? `?cursor=${page}` : '';
                const response = await fetchWithTimeout(`${baseUrl}/orders/query${cursorQuery}`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        startTime: from,
                        endTime: to,
                        ...(status ? { orderStatus: status } : {}),
                        ...(typeof startCursor === 'number' && startCursor > 0 ? { startCursor } : {}),
                    }),
                });
                if (!response.ok)
                    throw new Error(`Failed to list orders: ${response.statusText}`);
                return response.json();
            };
            const firstData = await fetchBatch(page > 1 ? (page - 1) * BATCH_SIZE : undefined);
            const firstRaw = Array.isArray(firstData) ? firstData : (firstData?.orders || []);
            const combinedRaw = [...firstRaw];
            // Auto-paginate when page === 1 and Shipday returns a full 100-record batch
            if (page === 1 && Array.isArray(firstData) && firstRaw.length === BATCH_SIZE) {
                for (let batchIdx = 1; batchIdx < MAX_AUTO_BATCHES; batchIdx++) {
                    const nextData = await fetchBatch(batchIdx * BATCH_SIZE);
                    const nextRaw = Array.isArray(nextData) ? nextData : (nextData?.orders || []);
                    if (nextRaw.length === 0)
                        break;
                    combinedRaw.push(...nextRaw);
                    if (nextRaw.length < BATCH_SIZE)
                        break;
                }
            }
            const seenIds = new Set();
            let allOrders = [];
            for (const rawItem of combinedRaw) {
                const mapped = mapOrderRecord(rawItem);
                if (mapped.id && seenIds.has(mapped.id))
                    continue;
                if (mapped.id)
                    seenIds.add(mapped.id);
                allOrders.push(mapped);
            }
            if (status) {
                allOrders = allOrders.filter((o) => o.status === status);
            }
            return {
                orders: allOrders,
                page,
                hasMore: Boolean(!Array.isArray(firstData) && firstData?.nextCursor),
            };
        },
        async getOrderDetail(id, reference) {
            const response = await fetchWithTimeout(`${baseUrl}/orders/${reference}`, {
                headers
            });
            if (!response.ok)
                throw new Error(`Failed to get order detail: ${response.statusText}`);
            const data = await response.json();
            const ordersArray = Array.isArray(data) ? data : [data];
            const match = ordersArray.find((o) => String(o.orderId) === id);
            if (!match)
                throw new Error('Order ID mismatch for reference');
            let onDemand = null;
            let onDemandError = undefined;
            try {
                const detailsResponse = await fetchWithTimeout(`${baseUrl}/on-demand/details/${id}`, {
                    headers
                });
                if (detailsResponse.ok) {
                    onDemand = await detailsResponse.json();
                }
                else {
                    onDemandError = 'Failed to load on-demand details';
                }
            }
            catch (e) {
                onDemandError = e.message;
            }
            return {
                order: mapOrderRecord(match),
                onDemand,
                onDemandError
            };
        },
        async findOrderByReference(reference) {
            try {
                const response = await fetchWithTimeout(`${baseUrl}/orders/${reference}`, {
                    headers
                });
                if (!response.ok)
                    return null;
                const data = await response.json();
                const ordersArray = Array.isArray(data) ? data : [data];
                if (ordersArray.length === 0)
                    return null;
                const match = ordersArray[0];
                return mapOrderRecord(match);
            }
            catch {
                return null;
            }
        },
        async getQuotes(address) {
            const storeAddress = getDeliveryStoreAddress();
            const response = await fetchWithTimeout(`${baseUrl}/on-demand/availability`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    pickupAddress: getDeliveryAddressText(storeAddress),
                    dropoffAddress: getDeliveryAddressText(address)
                })
            });
            if (!response.ok)
                throw new Error(`Failed to get quotes: ${response.statusText}`);
            const data = await response.json();
            const rawQuotes = Array.isArray(data) ? data : (data?.options || []);
            return rawQuotes.map((quote) => mapQuoteOption(quote, false));
        },
        async createOrder(params) {
            const storeAddress = getDeliveryStoreAddress();
            const response = await fetchWithTimeout(`${baseUrl}/orders`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    orderNumber: params.reference,
                    customerName: params.recipient.name,
                    customerAddress: getDeliveryAddressText(params.address),
                    customerPhoneNumber: normalizeShipdayPhone(params.recipient.phone),
                    customerEmail: params.recipient.email || '',
                    restaurantName: 'Pappas Ocean Catch',
                    restaurantAddress: getDeliveryAddressText(storeAddress),
                    deliveryInstruction: params.address.delivery_instructions || ''
                })
            });
            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`Failed to create order: ${errText}`);
            }
            const data = await response.json();
            if (!data || !data.orderId)
                throw new Error('Order created but no orderId returned');
            return String(data.orderId);
        },
        async getEstimates(id) {
            const response = await fetchWithTimeout(`${baseUrl}/on-demand/estimate/${id}`, {
                headers
            });
            if (!response.ok)
                throw new Error(`Failed to get estimates: ${response.statusText}`);
            const data = await response.json();
            const rawQuotes = Array.isArray(data) ? data : (data?.options || []);
            return rawQuotes.map((quote) => mapQuoteOption(quote, true));
        },
        async assignDelivery(id, quote) {
            const orderId = parseInt(id, 10);
            if (!Number.isFinite(orderId) || orderId <= 0) {
                throw new Error('Invalid Shipday orderId');
            }
            if (!quote.provider || !quote.provider.trim()) {
                throw new Error('Cannot assign delivery without a provider name');
            }
            if (quote.error) {
                throw new Error(quote.errorMessage || 'Cannot assign an unavailable delivery quote');
            }
            const response = await fetchWithTimeout(`${baseUrl}/on-demand/assign`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    name: quote.provider.trim(),
                    orderId,
                    ...(quote.id ? { estimateReference: quote.id } : {}),
                })
            });
            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`Failed to assign delivery: ${errText}`);
            }
            return await response.json().catch(() => ({}));
        },
        async getOnDemandDetails(id) {
            try {
                const response = await fetchWithTimeout(`${baseUrl}/on-demand/details/${id}`, {
                    headers
                });
                if (!response.ok)
                    return null;
                return await response.json();
            }
            catch {
                return null;
            }
        }
    };
}
