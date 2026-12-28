import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

import { PaymentConfigurationError } from "../errors";
import { createLogger } from "../logger";
import { NowPaymentsClient } from "./client";
import { isNowPaymentsEnabled, loadNowPaymentsConfig } from "./config";
import { SupabaseNowPaymentsRepository } from "./repository";
import { NowPaymentsService } from "./service";

let service: NowPaymentsService | null = null;

/**
 * Lazy runtime wiring for NOWPayments route handlers. The feature stays
 * disabled unless NOWPAYMENTS_ENABLED=true; missing config then fails with a
 * generic configuration error instead of crashing unrelated pages.
 */
export function getNowPaymentsService(): NowPaymentsService {
  if (service) {
    return service;
  }
  if (!isNowPaymentsEnabled()) {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_ENABLED",
      "Crypto deposits are not enabled.",
    );
  }

  const config = loadNowPaymentsConfig(process.env);

  let supabase;
  try {
    supabase = createServiceClient();
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      throw new PaymentConfigurationError(
        "SUPABASE_SERVICE_ROLE_KEY",
        "Crypto deposits are not available.",
      );
    }
    throw error;
  }

  const gateway = new NowPaymentsClient(config);
  const repository = new SupabaseNowPaymentsRepository(supabase);
  service = new NowPaymentsService({
    config,
    gateway,
    repository,
    logger: createLogger({ component: "payments.nowpayments" }),
  });
  return service;
}

export function resetNowPaymentsServiceForTests(): void {
  service = null;
}
