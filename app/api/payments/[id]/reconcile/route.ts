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
import { serializePayment } from "@/lib/payments/presentation";
import { consumeRateLimit } from "@/lib/payments/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.reconcile",
    requestId,
  });

  try {
    const caller = await authenticateCaller(request);
    if (!caller) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "Sign in or provide a valid API key to reconcile a payment.",
        requestId,
      );
    }

    const callerKey = caller.viaApiKey
      ? "api-key"
      : `user:${caller.userId ?? "unknown"}`;
    const limit = consumeRateLimit(`reconcile:${callerKey}`, {
      limit: 10,
      windowMs: 60_000,
    });
    if (!limit.allowed) {
      return apiErrorResponse(
        429,
        "RATE_LIMITED",
        "Too many reconcile requests. Try again shortly.",
        requestId,
        { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return apiErrorResponse(404, "NOT_FOUND", "Payment not found.", requestId);
    }

    const service = getPaymentService();
    const existing = await service.getPayment(id);
    if (!caller.viaApiKey && existing.userId !== caller.userId) {
      return apiErrorResponse(404, "NOT_FOUND", "Payment not found.", requestId);
    }

    const result = await service.reconcilePayment(id, { requestId });

    return NextResponse.json(serializePayment(result.payment), {
      status: 200,
      headers: {
        "x-request-id": requestId,
        "X-Reconcile-Changed": result.changed ? "true" : "false",
        "X-Reconcile-State": result.queryState,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return toErrorResponse(error, requestId, logger);
  }
}
