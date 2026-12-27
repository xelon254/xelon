import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { consumeRateLimit } from "@/lib/payments/rate-limit";
import {
  apiErrorResponse,
  authenticateCaller,
  getRequestId,
  readJsonBody,
  toErrorResponse,
} from "@/lib/payments/http";
import { getPaymentService } from "@/lib/payments/instance";
import { createLogger } from "@/lib/payments/logger";
import { serializePayment } from "@/lib/payments/presentation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60_000;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.stk_push",
    requestId,
  });

  try {
    const caller = await authenticateCaller(request);
    if (!caller) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "Sign in or provide a valid API key to start a payment.",
        requestId,
      );
    }

    const callerKey = caller.viaApiKey
      ? "api-key"
      : `user:${caller.userId ?? "unknown"}`;
    const limit = consumeRateLimit(`stk-push:${callerKey}`, {
      limit: RATE_LIMIT_MAX,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    if (!limit.allowed) {
      logger.warn("stk_push.rate_limited", {
        requestId,
        caller: callerKey,
      });
      return apiErrorResponse(
        429,
        "RATE_LIMITED",
        "Too many STK Push requests. Try again shortly.",
        requestId,
        {
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const body = await readJsonBody(request);
    const service = getPaymentService();
    const result = await service.initiateStkPush(body, {
      requestId,
      userId: caller.userId,
    });

    return NextResponse.json(serializePayment(result.payment), {
      status: result.replayed ? 200 : 201,
      headers: {
        "x-request-id": requestId,
        "Idempotent-Replayed": result.replayed ? "true" : "false",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return toErrorResponse(error, requestId, logger);
  }
}
