import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  getRequestId,
  toErrorResponse,
} from "@/lib/payments/http";
import { getNowPaymentsService } from "@/lib/payments/nowpayments/instance";
import { getSessionUserId } from "@/lib/payments/nowpayments/route-utils";
import { consumeRateLimit } from "@/lib/payments/rate-limit";
import { createLogger } from "@/lib/payments/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_RATE_LIMIT = { limit: 120, windowMs: 60_000 };

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.nowpayments.status",
    requestId,
  });

  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "Sign in to read this order.",
        requestId,
      );
    }

    const limit = consumeRateLimit(`np-status:user:${userId}`, STATUS_RATE_LIMIT);
    if (!limit.allowed) {
      return apiErrorResponse(
        429,
        "RATE_LIMITED",
        "Too many status requests. Try again shortly.",
        requestId,
        { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }

    const { orderId } = await params;
    const service = getNowPaymentsService();
    const view = await service.getOrderStatus(userId, orderId);

    return NextResponse.json(view, {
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
