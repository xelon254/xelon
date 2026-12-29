import { createHmac } from "node:crypto";

import { normalizeIdNumber } from "./shared";

/**
 * Stable HMAC used to detect reused National ID numbers after the raw number
 * has been removed by the retention cleanup. Falls back to the service-role
 * key so no extra secret is required; keep the chosen secret stable.
 */
export function hashKycIdNumber(value: string): string {
  const secret =
    process.env.KYC_ID_HASH_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) {
    throw new Error(
      "KYC_ID_HASH_SECRET or SUPABASE_SERVICE_ROLE_KEY is required to hash KYC ID numbers.",
    );
  }

  return createHmac("sha256", secret)
    .update(normalizeIdNumber(value))
    .digest("hex");
}
