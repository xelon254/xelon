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

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const logger = createLogger({
    component: "payments.api.payment",
    requestId,
  });

  try {
    const caller = await authenticateCaller(request);
    if (!caller) {
      return apiErrorResponse(
        401,
        "UNAUTHORIZED",
        "Sign in or provide a valid API key to read a payment.",
        requestId,
      );
    }

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return apiErrorResponse(404, "NOT_FOUND", "Payment not found.", requestId);
    }

    const service = getPaymentService();
    const payment = await service.getPayment(id);
    if (!caller.viaApiKey && payment.userId !== caller.userId) {
      return apiErrorResponse(404, "NOT_FOUND", "Payment not found.", requestId);
    }

    return NextResponse.json(serializePayment(payment), {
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
