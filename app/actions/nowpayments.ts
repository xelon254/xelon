"use server";

import {
  DEFAULT_NOWPAYMENTS_MAX_USD,
  DEFAULT_NOWPAYMENTS_MIN_USD,
  isNowPaymentsEnabled,
  loadNowPaymentsConfig,
} from "@/lib/payments/nowpayments/config";
import {
  describeCryptoCurrency,
  type CryptoDepositOptions,
} from "@/lib/payments/nowpayments/currencies";
import { getSessionUserId } from "@/lib/payments/nowpayments/route-utils";

const DISABLED_OPTIONS: CryptoDepositOptions = {
  enabled: false,
  currencies: [],
  minUsd: DEFAULT_NOWPAYMENTS_MIN_USD,
  maxUsd: DEFAULT_NOWPAYMENTS_MAX_USD,
};

/**
 * Returns only public checkout metadata. API keys and IPN secrets never leave
 * the server; `enabled` is false when the flag is off or config is invalid.
 */
export async function getCryptoDepositOptions(): Promise<CryptoDepositOptions> {
  const userId = await getSessionUserId();
  if (!userId) {
    return DISABLED_OPTIONS;
  }
  if (!isNowPaymentsEnabled()) {
    return DISABLED_OPTIONS;
  }
  try {
    const config = loadNowPaymentsConfig(process.env);
    return {
      enabled: true,
      currencies: config.payCurrencies.map(describeCryptoCurrency),
      minUsd: config.minUsd,
      maxUsd: config.maxUsd,
    };
  } catch {
    return DISABLED_OPTIONS;
  }
}
