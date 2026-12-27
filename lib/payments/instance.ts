import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

import { PaymentConfigurationError } from "./errors";
import { createLogger } from "./logger";
import { PayHeroClient } from "./payhero-client";
import { SupabasePaymentRepository } from "./repository";
import { PaymentService } from "./service";
import { loadPaymentConfig } from "./config";

let service: PaymentService | null = null;

/**
 * Lazy runtime wiring for route handlers and server actions. Missing env vars
 * fail with PaymentConfigurationError instead of crashing the build.
 */
export function getPaymentService(): PaymentService {
  if (service) {
    return service;
  }

  const config = loadPaymentConfig(process.env);

  let supabase;
  try {
    supabase = createServiceClient();
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      throw new PaymentConfigurationError(
        "SUPABASE_SERVICE_ROLE_KEY",
        "Payment service is not configured: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
      );
    }
    throw error;
  }

  const payhero = new PayHeroClient(config);
  const repository = new SupabasePaymentRepository(supabase);
  service = new PaymentService({
    config,
    payhero,
    repository,
    logger: createLogger({ component: "payments.service" }),
  });
  return service;
}
