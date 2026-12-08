const TRUNK_ZERO_COUNTRY_CODES = [
  '353', '351',
  '61', '64', '44', '84', '60', '62', '63', '65', '66',
  '81', '82', '86', '91', '92', '94', '27', '33', '49',
  '31', '32', '41', '43', '45', '46', '47', '48', '34', '30',
  '1',
];

export function normalizeAuPhone(phone: string): string {
  if (!phone) return '';
  const trimmed = phone.trim();
  if (!trimmed) return '';

  const withoutParenZero = trimmed.replace(/\(\s*0\s*\)/g, '');
  const digits = withoutParenZero.replace(/\D/g, '');
  if (!digits) return trimmed;

  if (digits.startsWith('0061')) {
    const subscriber = digits.slice(4).replace(/^0+/, '');
    if (subscriber) return `+61${subscriber}`;
  }

  if (withoutParenZero.startsWith('+')) {
    for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
      if (digits.startsWith(cc) && digits.length > cc.length) {
        const subscriber = digits.slice(cc.length).replace(/^0+/, '');
        if (subscriber) return `+${cc}${subscriber}`;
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

export function localAuPhone(phone: string): string | null {
  const normalized = normalizeAuPhone(phone);
  const digits = normalized.replace(/\D/g, '');
  if (digits.startsWith('61') && digits.length === 11) {
    return `0${digits.slice(2)}`;
  }
  return null;
}

export function legacyZeroPrefixedAuPhone(phone: string): string | null {
  const normalized = normalizeAuPhone(phone);
  const digits = normalized.replace(/\D/g, '');
  if (digits.startsWith('61') && digits.length === 11) {
    return `+610${digits.slice(2)}`;
  }
  return null;
}

export function getPhoneLookupValues(phone: string): string[] {
  const trimmed = phone.trim();
  const normalized = normalizeAuPhone(trimmed);
  const local = localAuPhone(normalized);
  const legacyZero = legacyZeroPrefixedAuPhone(normalized);
  return Array.from(new Set([trimmed, normalized, local, legacyZero].filter(Boolean) as string[]));
}

export function isValidPosPhone(phone: string): boolean {
  return /^\+61[23478]\d{8}$/.test(normalizeAuPhone(phone));
}

export function normalizePosOrderCustomerPhone<
  T extends { customer_phone?: string | null; order_channel?: string | null }
>(payload: T): T {
  if (!Object.prototype.hasOwnProperty.call(payload, 'customer_phone')) {
    return payload;
  }
  if (payload.order_channel === 'third_party') {
    return payload;
  }
  if (typeof payload.customer_phone !== 'string' || !payload.customer_phone.trim()) {
    return payload;
  }
  return {
    ...payload,
    customer_phone: normalizeAuPhone(payload.customer_phone),
  };
}
