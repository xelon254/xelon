/**
 * Accepts Kenyan mobile numbers written as 2547XXXXXXXX, 2541XXXXXXXX,
 * 07XXXXXXXX, 01XXXXXXXX, 7XXXXXXXX or 1XXXXXXXX. Spaces, dashes, dots,
 * parentheses and a leading + are tolerated. Returns the 254-prefixed
 * 12-digit form, or null for anything else.
 */
export function normalizeKenyanPhone(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  let digits = raw.trim().replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) {
    digits = digits.slice(1);
  }

  if (/^254[71]\d{8}$/.test(digits)) {
    return digits;
  }
  if (/^0[71]\d{8}$/.test(digits)) {
    return `254${digits.slice(1)}`;
  }
  if (/^[71]\d{8}$/.test(digits)) {
    return `254${digits}`;
  }
  return null;
}

export function isValidKenyanPhone(raw: unknown): boolean {
  return normalizeKenyanPhone(raw) !== null;
}

export function maskPhone(phone: string): string {
  return phone.replace(/(\d{3})\d+(\d{3})/, "$1****$2");
}
