const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const DECIMAL_SCALE = 12;

/**
 * Canonical decimal string comparison: strips insignificant zeros and rejects
 * malformed values. Keeps crypto amounts exact (no floating point rounding).
 */
export function normalizeDecimal(
  value: unknown,
  maxFractionDigits = DECIMAL_SCALE,
): string | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    return normalizeDecimal(value.toFixed(DECIMAL_SCALE), maxFractionDigits);
  }
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!DECIMAL_PATTERN.test(trimmed)) {
    return null;
  }
  const [rawWhole, rawFraction = ""] = trimmed.split(".");
  const whole = rawWhole.replace(/^0+(?=\d)/, "");
  const fraction = rawFraction.replace(/0+$/, "");
  if (fraction.length > maxFractionDigits) {
    return null;
  }
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

function toScaled(value: unknown): bigint | null {
  const normalized = normalizeDecimal(value, DECIMAL_SCALE);
  if (normalized === null) {
    return null;
  }
  const [whole, fraction = ""] = normalized.split(".");
  const padded = (fraction + "0".repeat(DECIMAL_SCALE)).slice(0, DECIMAL_SCALE);
  return BigInt(whole) * 10n ** BigInt(DECIMAL_SCALE) + BigInt(padded);
}

export function decimalsEqual(a: unknown, b: unknown): boolean {
  const left = toScaled(a);
  const right = toScaled(b);
  return left !== null && right !== null && left === right;
}

/** Returns -1, 0, or 1, or null when either value is not a valid decimal. */
export function compareDecimals(a: unknown, b: unknown): number | null {
  const left = toScaled(a);
  const right = toScaled(b);
  if (left === null || right === null) {
    return null;
  }
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
