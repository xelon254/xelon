import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  getRequestId,
  toErrorResponse,
} from "@/lib/payments/http";
import { getNowPaymentsService } from "@/lib/payments/nowpayments/instance";
import { createLogger } from "@/lib/payments/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Public NOWPayments IPN endpoint. This is the only payment route exempt from
 * session auth/CSRF checks; every request is authenticated by the
 * x-nowpayments-sig HMAC-SHA512 signature before any database work.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.nowpayments.webhook",
    requestId,
  });

  try {
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return apiErrorResponse(
        413,
        "VALIDATION_ERROR",
        "Webhook payload is too large.",
        requestId,
      );
    }

    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return apiErrorResponse(
        400,
        "VALIDATION_ERROR",
        "Webhook body could not be read.",
        requestId,
      );
    }
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return apiErrorResponse(
        413,
        "VALIDATION_ERROR",
        "Webhook payload is too large.",
        requestId,
      );
    }

    const service = getNowPaymentsService();
    const result = await service.handleIpn(
      {
        rawBody,
        signature: request.headers.get("x-nowpayments-sig"),
      },
      { requestId },
    );

    logger.info("nowpayments.ipn_processed", {
      requestId,
      paymentId: result.paymentId,
      outcome: result.outcome,
      status: result.status,
      transition: result.transition,
      duplicate: result.duplicate,
    });

    return NextResponse.json(
      { received: true },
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
