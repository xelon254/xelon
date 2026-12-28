import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  apiErrorResponse,
  getRequestId,
  readJsonBody,
  toErrorResponse,
} from "@/lib/payments/http";
import { getNowPaymentsService } from "@/lib/payments/nowpayments/instance";
import {
  getClientIp,
  getSessionUserId,
  isSameOriginRequest,
} from "@/lib/payments/nowpayments/route-utils";
import { consumeRateLimit } from "@/lib/payments/rate-limit";
import { createLogger } from "@/lib/payments/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USER_RATE_LIMIT = { limit: 5, windowMs: 60_000 };
const IP_RATE_LIMIT = { limit: 10, windowMs: 60_000 };

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.nowpayments.create",
    requestId,
  });

  try {
    if (!isSameOriginRequest(request)) {
      logger.warn("nowpayments.create_cross_origin_blocked", { requestId });
      return apiErrorResponse(
        403,
        "FORBIDDEN",
        "Request origin is not allowed.",
        requestId,
      );
    }

    const userId = await getSessionUserId();
    if (!userId) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "Sign in to start a crypto deposit.",
        requestId,
      );
    }

    const ip = getClientIp(request);
    const userLimit = consumeRateLimit(`np-create:user:${userId}`, USER_RATE_LIMIT);
    const ipLimit = consumeRateLimit(`np-create:ip:${ip}`, IP_RATE_LIMIT);
    if (!userLimit.allowed || !ipLimit.allowed) {
      const retryAfterSeconds = userLimit.allowed
        ? ipLimit.retryAfterSeconds
        : userLimit.retryAfterSeconds;
      logger.warn("nowpayments.create_rate_limited", {
        requestId,
        userPrefix: userId.slice(0, 8),
      });
      return apiErrorResponse(
        429,
        "RATE_LIMITED",
        "Too many crypto deposit requests. Try again shortly.",
        requestId,
        { headers: { "Retry-After": String(retryAfterSeconds) } },
      );
    }

    const body = await readJsonBody(request);
    const service = getNowPaymentsService();
    const result = await service.createDeposit(body, { requestId, userId });

    return NextResponse.json(
      {
        payment_id: result.paymentId,
        pay_address: result.payAddress,
        pay_amount: result.payAmount,
        pay_currency: result.payCurrency,
      },
      {
        status: 201,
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
