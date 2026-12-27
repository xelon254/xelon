import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  getRequestId,
  toErrorResponse,
} from "@/lib/payments/http";
import { getPaymentService } from "@/lib/payments/instance";
import { createLogger } from "@/lib/payments/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public PayHero payment callback. PayHero sends no documented signature, so
 * processing relies on the unguessable external_reference persisted before
 * initiation, response shape validation, exact amount checks, and idempotent
 * terminal transitions. Duplicate callbacks never double-credit.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.callback",
    requestId,
  });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiErrorResponse(
      400,
      "VALIDATION_ERROR",
      "Callback body must be valid JSON.",
      requestId,
    );
  }

  try {
    const service = getPaymentService();
    const result = await service.handleCallback(payload, { requestId });
    logger.info("callback.acknowledged", {
      requestId,
      outcome: result.outcome,
      paymentId: result.payment?.id ?? null,
      duplicate: result.duplicate,
    });
    return NextResponse.json(
      { success: true },
      {
        status: 200,
        headers: {
          "x-request-id": requestId,
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error, requestId, logger);
  }
}
