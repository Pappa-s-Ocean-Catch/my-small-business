const TRUNK_ZERO_COUNTRY_CODES = [
  "353", "351",
  "61", "64", "44", "84", "60", "62", "63", "65", "66",
  "81", "82", "86", "91", "92", "94", "27", "33", "49",
  "31", "32", "41", "43", "45", "46", "47", "48", "34", "30",
  "1",
];

export function normalizeAuPhone(phone: string): string {
  if (!phone) return "";
  const trimmed = phone.trim();
  if (!trimmed) return "";

  const withoutParenZero = trimmed.replace(/\(\s*0\s*\)/g, "");
  const digits = withoutParenZero.replace(/\D/g, "");
  if (!digits) return trimmed;

  if (digits.startsWith("0061")) {
    const subscriber = digits.slice(4).replace(/^0+/, "");
    if (subscriber) return `+61${subscriber}`;
  }

  if (withoutParenZero.startsWith("+")) {
    for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
      if (digits.startsWith(cc) && digits.length > cc.length) {
        const subscriber = digits.slice(cc.length).replace(/^0+/, "");
        if (subscriber) return `+${cc}${subscriber}`;
      }
    }
    return `+${digits}`;
  }

  if (/^610+[23478]\d{8}$/.test(digits)) {
    return `+61${digits.slice(2).replace(/^0+/, "")}`;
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

export function buildFallbackOrderEmail(phone: string): string {
  const normalizedDigits = normalizeAuPhone(phone).replace(/\D/g, "");
  return `phone-${normalizedDigits}@no-email.local`;
}

/** True when profile has no real email (phone OTP / fallback-only). Changing phone then requires re-verification. */
export function isPlaceholderCustomerEmail(email: string | undefined | null): boolean {
  if (!email || !email.trim()) {
    return true;
  }
  return /^phone-\d+@no-email\.local$/i.test(email.trim());
}

export function mapPhoneAuthError(errorMessage: string): string {
  const normalized = errorMessage.toLowerCase();

  if (normalized.includes("unsupported phone provider")) {
    return "Phone login is not enabled in Supabase yet. Please configure Phone Auth provider in Supabase Auth settings (or enable the SMS hook provider) and try again.";
  }

  if (
    normalized.includes("sms") &&
    (normalized.includes("not configured") || normalized.includes("provider"))
  ) {
    return "SMS provider is not fully configured. Please check Supabase Phone Auth provider settings and your SMS hook endpoint configuration.";
  }

  if (normalized.includes("rate limit") || normalized.includes("too many requests")) {
    return "Too many requests. Please wait a few minutes before trying again.";
  }

  if (normalized.includes("invalid format") || normalized.includes("invalid phone")) {
    return "Please enter a valid mobile number (e.g., +61 4XX XXX XXX).";
  }
  
  if (normalized.includes("token has expired or is invalid")) {
    return "Verification code is invalid or has expired. Please try again.";
  }

  return "Could not verify phone number. Please try again or use another login method.";
}
