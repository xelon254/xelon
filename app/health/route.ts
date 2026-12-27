import { NextResponse } from "next/server";

import { loadPaymentConfig } from "@/lib/payments/config";
import { PaymentError } from "@/lib/payments/errors";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const timestamp = new Date().toISOString();
  const environment =
    process.env.DARAJA_ENV === "production"
      ? "production"
      : process.env.DARAJA_ENV === "sandbox"
        ? "sandbox"
        : "unknown";

  let configOk = true;
  let configError: string | null = null;
  try {
    loadPaymentConfig(process.env);
  } catch (error) {
    configOk = false;
    configError =
      error instanceof PaymentError
        ? error.message
        : "Payment configuration is invalid.";
  }

  let databaseOk = false;
  let databaseError: string | null = null;
  try {
    const supabase = createServiceClient();
    const { error } = await supabase.from("payments").select("id").limit(1);
    if (error) {
      databaseError = error.message;
    } else {
      databaseOk = true;
    }
  } catch (error) {
    databaseError =
      error instanceof Error
        ? error.message
        : "Database connection is not configured.";
  }

  const ok = configOk && databaseOk;
  return NextResponse.json(
    {
      status: ok ? "ok" : "degraded",
      service: "xelon-payments",
      environment,
      timestamp,
      checks: {
        config: configOk ? "ok" : "error",
        database: databaseOk ? "ok" : "error",
      },
      ...(ok
        ? {}
        : {
            errors: {
              ...(configError ? { config: configError } : {}),
              ...(databaseError ? { database: databaseError } : {}),
            },
          }),
    },
    {
      status: ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
