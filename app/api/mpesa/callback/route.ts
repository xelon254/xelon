import { createHmac, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { createServiceClient } from "@/lib/supabase/service";
import { getZetuPayWebhookSecret } from "@/lib/zetupay/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SIGNATURE_AGE_SECONDS = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function ok(): NextResponse {
  return new NextResponse("OK", { status: 200 });
}

/**
 * ZetuPay signs each webhook in x-zetupay-signature:
 * t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>"> keyed with the
 * wallet's live Secret Key. Verify over the raw bytes before parsing JSON.
 */
function hasValidSignature(
  header: string | null,
  rawBody: string,
  secret: string,
): boolean {
  if (!header) return false;

  let timestamp = "";
  let signature = "";
  for (const part of header.split(",")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === "t") timestamp = value;
    else if (key === "v1") signature = value;
  }

  const seconds = Number(timestamp);
  if (!signature || !Number.isFinite(seconds)) return false;
  if (Math.abs(Date.now() / 1000 - seconds) > MAX_SIGNATURE_AGE_SECONDS) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  const provided = Buffer.from(signature, "utf8");
  const computed = Buffer.from(expected, "utf8");
  if (provided.length !== computed.length) return false;
  return timingSafeEqual(provided, computed);
}

/**
 * Public ZetuPay webhook for successful STK Push payments.
 *
 * Security: verify the HMAC signature and timestamp over the raw body, match
 * the payload reference to a deposit intent, then finalize idempotently via
 * finalize_deposit(). Failed/cancelled prompts send no webhook and are picked
 * up by checkDepositStatus polling.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  let secret: string;
  try {
    secret = getZetuPayWebhookSecret();
  } catch {
    console.error("[zetupay] webhook secret is not configured");
    return new NextResponse(null, { status: 500 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  if (
    !hasValidSignature(
      request.headers.get("x-zetupay-signature"),
      rawBody,
      secret,
    )
  ) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.warn("[zetupay] webhook body was not valid JSON");
    return ok();
  }
  if (!isRecord(payload)) {
    return ok();
  }

  // Subscription events share this URL and arrive as { event, data }.
  if (typeof payload.event === "string") {
    return ok();
  }

  if (readString(payload.status) !== "success") {
    return ok();
  }

  const reference = readString(payload.reference);
  const amount = readNumber(payload.amount);
  const receipt = readString(payload.receiptNumber);
  const waveTransactionId = readString(payload.waveTransactionId);

  if (!reference) {
    console.warn("[zetupay] payment webhook missing reference");
    return ok();
  }

  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("deposit_intents")
      .select("id, status, amount, checkout_request_id")
      .eq("invoice_id", reference)
      .maybeSingle();

    if (error) throw new Error(error.message);

    const intent: unknown = data;
    if (!isRecord(intent) || typeof intent.id !== "string") {
      console.warn(`[zetupay] no deposit intent for reference ${reference}`);
      return ok();
    }

    if (intent.status === "completed") {
      return ok();
    }

    if (!Number.isFinite(amount) || !receipt) {
      const reason = !receipt
        ? "Webhook missing M-Pesa receipt"
        : "Webhook missing amount";
      const { error: metaError } = await service
        .from("deposit_intents")
        .update({ status: "mismatch", failure_reason: reason })
        .eq("id", intent.id);
      if (metaError) throw new Error(metaError.message);
      console.warn(`[zetupay] ${reference}: ${reason}`);
      return ok();
    }

    // checkout_request_id stores the ZetuPay paymentKey; fall back to the
    // waveTransactionId (also accepted by the status endpoint) if it is absent.
    let paymentKey =
      typeof intent.checkout_request_id === "string" &&
      intent.checkout_request_id.length > 0
        ? intent.checkout_request_id
        : null;
    if (!paymentKey) {
      if (!waveTransactionId) {
        const { error: keyError } = await service
          .from("deposit_intents")
          .update({
            status: "mismatch",
            failure_reason: "Webhook missing payment identifier",
          })
          .eq("id", intent.id);
        if (keyError) throw new Error(keyError.message);
        console.warn(`[zetupay] ${reference}: webhook missing payment identifier`);
        return ok();
      }
      paymentKey = waveTransactionId;
      const { error: keyError } = await service
        .from("deposit_intents")
        .update({ checkout_request_id: paymentKey })
        .eq("id", intent.id);
      if (keyError) throw new Error(keyError.message);
    }

    const { data: outcome, error: rpcError } = await service.rpc(
      "finalize_deposit",
      {
        p_checkout_request_id: paymentKey,
        p_receipt: receipt,
        p_amount: amount,
      },
    );
    if (rpcError) throw new Error(rpcError.message);

    const label = typeof outcome === "string" ? outcome : "unknown";
    if (label === "mismatch") {
      console.warn(`[zetupay] amount mismatch for ${reference}; not credited`);
    } else {
      console.info(`[zetupay] ${reference} -> ${label}`);
    }

    return ok();
  } catch (error) {
    // Return 500 so ZetuPay retries; finalize_deposit is idempotent.
    console.error(
      "[zetupay] webhook handling failed",
      error instanceof Error ? error.message : "unknown error",
    );
    return new NextResponse("Webhook handling failed", { status: 500 });
  }
}
