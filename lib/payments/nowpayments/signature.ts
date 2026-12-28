import { createHmac, timingSafeEqual } from "node:crypto";

const HMAC_HEX_PATTERN = /^[0-9a-f]{128}$/;

/**
 * Recursively sorts object keys alphabetically while preserving arrays and
 * scalar values. NOWPayments signs JSON.stringify() of this canonical form.
 */
export function sortNowPaymentsPayloadKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortNowPaymentsPayloadKeys(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] === undefined) {
        continue;
      }
      sorted[key] = sortNowPaymentsPayloadKeys(record[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalizeNowPaymentsPayload(payload: unknown): string {
  return JSON.stringify(sortNowPaymentsPayloadKeys(payload));
}

export function computeNowPaymentsSignature(
  payload: unknown,
  ipnSecret: string,
): string {
  return createHmac("sha512", ipnSecret)
    .update(canonicalizeNowPaymentsPayload(payload), "utf8")
    .digest("hex");
}

export function verifyNowPaymentsSignature(
  payload: unknown,
  providedSignature: string | null | undefined,
  ipnSecret: string,
): boolean {
  if (!ipnSecret || typeof providedSignature !== "string") {
    return false;
  }
  const normalized = providedSignature.trim().toLowerCase();
  if (!HMAC_HEX_PATTERN.test(normalized)) {
    return false;
  }
  const expected = computeNowPaymentsSignature(payload, ipnSecret);
  const expectedBuffer = Buffer.from(expected, "hex");
  const providedBuffer = Buffer.from(normalized, "hex");
  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }
  return timingSafeEqual(expectedBuffer, providedBuffer);
}
