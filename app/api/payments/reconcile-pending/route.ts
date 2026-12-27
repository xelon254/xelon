import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  authenticateCaller,
  getRequestId,
  toErrorResponse,
} from "@/lib/payments/http";
import { getPaymentService } from "@/lib/payments/instance";
import { createLogger } from "@/lib/payments/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal job endpoint called by scripts/payments-reconciler.mjs. Requires
 * PAYMENTS_API_KEY; regular browser sessions cannot trigger a global sweep.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.reconcile_job",
    requestId,
  });

  try {
    const caller = await authenticateCaller(request);
    if (!caller) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "API key required.",
        requestId,
      );
    }
    if (!caller.viaApiKey) {
      return apiErrorResponse(
        403,
        "FORBIDDEN",
        "This endpoint requires the server API key.",
        requestId,
      );
    }

    const service = getPaymentService();
    const summary = await service.reconcileStalePayments({ requestId });

    return NextResponse.json(summary, {
      status: 200,
      headers: {
        "x-request-id": requestId,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return toErrorResponse(error, requestId, logger);
  }
}
