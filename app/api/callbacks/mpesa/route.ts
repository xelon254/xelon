import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  getRequestId,
  toErrorResponse,
} from "@/lib/payments/http";
import { getPaymentService } from "@/lib/payments/instance";
import { createLogger } from "@/lib/payments/logger";
import { isCallbackTokenValid } from "@/lib/payments/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public Safaricom Daraja STK callback. Safaricom calls no signature header;
 * set DARAJA_CALLBACK_SECRET to require the secret ?token=... query parameter
 * that loadPaymentConfig appends to the CallBackURL sent with each prompt.
 * Processing is idempotent: duplicate callbacks never double-credit.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.callback",
    requestId,
  });

  if (!isCallbackTokenValid(request.nextUrl.toString())) {
    logger.warn("callback.invalid_token", { requestId });
    return apiErrorResponse(
      401,
      "UNAUTHORIZED",
      "Invalid callback token.",
      requestId,
    );
  }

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
      { ResultCode: 0, ResultDesc: "Accepted" },
      {
        status: 200,
        headers: {
          "x-request-id": requestId,
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    const response = toErrorResponse(error, requestId, logger);
    // Safaricom retries non-2xx deliveries; internal/transient failures stay
    // non-2xx so the callback can be retried and reconciliation can catch it.
    return response;
  }
}
