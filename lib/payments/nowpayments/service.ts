import { createHash, randomUUID } from "node:crypto";

import { PaymentError, validationError } from "../errors";
import { createLogger } from "../logger";
import type { LogFields, Logger, RequestContext } from "../types";
import type { NowPaymentsConfig } from "./config";
import {
  compareDecimals,
  decimalsEqual,
  normalizeDecimal,
} from "./decimal";
import { verifyNowPaymentsSignature } from "./signature";
import type {
  CreateCryptoOrderInput,
  CreatedCryptoDeposit,
  CryptoOrder,
  CryptoOrderStatus,
  CryptoOrderStatusView,
  IpnOutcome,
  IpnResult,
  MarkFinalStatusInput,
  MarkReviewInput,
  NowPaymentsGateway,
  NowPaymentsRepository,
  ProviderStatusUpdateInput,
} from "./types";

const MAX_IPN_AGE_MS = 5 * 60 * 1000;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const STATUS_PATTERN = /^[a-z0-9_]{1,60}$/;

const PENDING_PROVIDER_STATUSES = new Set([
  "waiting",
  "confirming",
  "confirmed",
  "sending",
]);

const FINAL_NON_PAID_STATUSES = new Set([
  "failed",
  "expired",
  "refunded",
  "cancelled",
]);

export type NowPaymentsServiceDeps = {
  config: NowPaymentsConfig;
  gateway: NowPaymentsGateway;
  repository: NowPaymentsRepository;
  clock?: () => number;
  logger?: Logger;
};

export type CreateDepositContext = RequestContext & {
  userId: string;
};

type ProviderFields = Omit<ProviderStatusUpdateInput, "orderId">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readIdText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function normalizeProviderStatus(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase().replace(/\s+/g, "_");
  return STATUS_PATTERN.test(normalized) ? normalized : null;
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) return null;
      return numeric < 1e12 ? Math.round(numeric * 1000) : Math.round(numeric);
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function readLowerString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim().toLowerCase()
    : null;
}

function decimalOrNull(value: unknown, maxFractionDigits: number): string | null {
  return value === null || value === undefined
    ? null
    : normalizeDecimal(value, maxFractionDigits);
}

function generateOrderId(): string {
  return `ord_${randomUUID().replace(/-/g, "")}`;
}

function hashPayload(rawBody: string): string {
  return createHash("sha256").update(rawBody, "utf8").digest("hex");
}

function makeIdempotencyKey(
  paymentId: string,
  providerStatus: string,
  rawPayloadHash: string,
): string {
  return createHash("sha256")
    .update(`${paymentId}|${providerStatus}|${rawPayloadHash}`, "utf8")
    .digest("hex");
}

function serializeForLog(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string" && value.length > 120) {
    return `${value.slice(0, 120)}…`;
  }
  return value;
}

export class NowPaymentsService {
  private readonly config: NowPaymentsConfig;
  private readonly gateway: NowPaymentsGateway;
  private readonly repository: NowPaymentsRepository;
  private readonly clock: () => number;
  private readonly logger: Logger;

  constructor(deps: NowPaymentsServiceDeps) {
    this.config = deps.config;
    this.gateway = deps.gateway;
    this.repository = deps.repository;
    this.clock = deps.clock ?? Date.now;
    this.logger =
      deps.logger ?? createLogger({ component: "payments.nowpayments" });
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private logFor(context?: RequestContext): Logger {
    return context?.logger ?? this.logger;
  }

  private logFields(
    context: RequestContext | undefined,
    fields: LogFields,
  ): LogFields {
    return context?.requestId
      ? { requestId: context.requestId, ...fields }
      : fields;
  }

  private describeError(error: unknown): LogFields {
    if (error instanceof PaymentError) {
      const providerStatus = (error as { providerStatus?: unknown }).providerStatus;
      const providerCode = (error as { errorCode?: unknown }).errorCode;
      return {
        code: error.code,
        ...(typeof providerStatus === "number" ? { providerStatus } : {}),
        ...(error.details?.ambiguous ? { ambiguous: true } : {}),
        ...(typeof providerCode === "string"
          ? { providerCode: serializeForLog(providerCode) }
          : {}),
      };
    }
    if (error instanceof Error) {
      return { name: error.name };
    }
    return { name: "UnknownError" };
  }

  async createDeposit(
    rawInput: unknown,
    context: CreateDepositContext,
  ): Promise<CreatedCryptoDeposit> {
    const logger = this.logFor(context);
    if (!isRecord(rawInput)) {
      throw validationError("Request body must be a valid JSON object.");
    }
    if (typeof context.userId !== "string" || context.userId.length === 0) {
      throw new PaymentError("UNAUTHORIZED", 401, "Sign in to start a deposit.");
    }

    const amount = normalizeDecimal(rawInput.amount, 2);
    if (amount === null || Number(amount) <= 0) {
      throw validationError(
        "Enter a valid USD deposit amount (up to 2 decimal places).",
        "amount",
      );
    }
    if (compareDecimals(amount, this.config.minUsd) === -1) {
      throw validationError(
        `Minimum crypto deposit is $${this.config.minUsd}.`,
        "amount",
      );
    }
    if (compareDecimals(amount, this.config.maxUsd) === 1) {
      throw validationError(
        `Maximum crypto deposit is $${this.config.maxUsd}.`,
        "amount",
      );
    }

    const payCurrency =
      typeof rawInput.payCurrency === "string"
        ? rawInput.payCurrency.trim().toLowerCase()
        : "";
    if (!this.config.payCurrencies.includes(payCurrency)) {
      throw validationError("Choose a supported crypto asset.", "payCurrency");
    }

    const orderId = generateOrderId();
    const createdAt = this.nowIso();
    const createInput: CreateCryptoOrderInput = {
      orderId,
      userId: context.userId,
      priceAmount: amount,
      priceCurrency: "usd",
      payCurrency,
      createdAt,
    };
    await this.repository.createOrder(createInput);

    let payment;
    try {
      payment = await this.gateway.createPayment({
        priceAmount: amount,
        priceCurrency: "usd",
        payCurrency,
        orderId,
        orderDescription: "Xelon Market deposit",
        ipnCallbackUrl: this.config.ipnCallbackUrl,
      });
    } catch (error) {
      const ambiguous =
        error instanceof PaymentError &&
        error.details?.ambiguous === true;
      logger.warn(
        "nowpayments.create_failed",
        this.logFields(context, {
          orderId,
          ambiguous,
          ...this.describeError(error),
        }),
      );
      try {
        await this.repository.markOrderFailed(
          orderId,
          ambiguous ? "provider_request_ambiguous" : "provider_rejected",
          this.nowIso(),
        );
      } catch (markError) {
        logger.error(
          "nowpayments.create_failure_mark_failed",
          this.logFields(context, {
            orderId,
            ...this.describeError(markError),
          }),
        );
      }
      if (error instanceof PaymentError) {
        throw error;
      }
      throw new PaymentError(
        "NOWPAYMENTS_ERROR",
        502,
        "Could not create a crypto deposit. Please try again.",
      );
    }

    const payAmount = normalizeDecimal(payment.payAmount, 12);
    const validResponse =
      IDENTIFIER_PATTERN.test(payment.paymentId) &&
      payment.payAddress.length > 0 &&
      payment.payAddress.length <= 255 &&
      payAmount !== null &&
      payAmount !== "0" &&
      payment.payCurrency.toLowerCase() === payCurrency &&
      (payment.priceAmount === null ||
        decimalsEqual(payment.priceAmount, amount)) &&
      (payment.priceCurrency === null || payment.priceCurrency === "usd");

    if (!validResponse) {
      logger.warn(
        "nowpayments.create_invalid_response",
        this.logFields(context, { orderId }),
      );
      try {
        await this.repository.markOrderFailed(
          orderId,
          "provider_response_invalid",
          this.nowIso(),
        );
      } catch (markError) {
        logger.error(
          "nowpayments.create_failure_mark_failed",
          this.logFields(context, {
            orderId,
            ...this.describeError(markError),
          }),
        );
      }
      throw new PaymentError(
        "NOWPAYMENTS_ERROR",
        502,
        "Could not create a crypto deposit. Please try again.",
      );
    }

    const attached = await this.repository.attachProviderPayment({
      orderId,
      paymentId: payment.paymentId,
      payAddress: payment.payAddress,
      expectedAmount: payAmount,
      providerStatus: payment.paymentStatus,
      validUntil: payment.validUntil,
      updatedAt: this.nowIso(),
    });

    logger.info(
      "nowpayments.order_created",
      this.logFields(context, {
        orderId,
        paymentId: attached.paymentId,
        status: attached.status,
        providerStatus: attached.providerStatus,
      }),
    );

    return {
      orderId: attached.orderId,
      paymentId: payment.paymentId,
      payAddress: payment.payAddress,
      payAmount,
      payCurrency,
    };
  }

  async getOrderStatus(
    userId: string,
    identifier: string,
  ): Promise<CryptoOrderStatusView> {
    if (typeof userId !== "string" || userId.length === 0) {
      throw new PaymentError("UNAUTHORIZED", 401, "Sign in to view this order.");
    }
    const trimmed = typeof identifier === "string" ? identifier.trim() : "";
    if (!IDENTIFIER_PATTERN.test(trimmed)) {
      throw new PaymentError("NOT_FOUND", 404, "Order not found.");
    }
    const order = await this.repository.getOrderForUser(userId, trimmed);
    if (!order) {
      throw new PaymentError("NOT_FOUND", 404, "Order not found.");
    }
    return {
      orderId: order.orderId,
      paymentId: order.paymentId,
      status: order.status,
      providerStatus: order.providerStatus,
      priceAmount: order.priceAmount,
      priceCurrency: order.priceCurrency,
      payCurrency: order.payCurrency,
      expectedAmount: order.expectedAmount,
      actuallyPaid: order.actuallyPaid,
      validUntil: order.validUntil,
      reason: order.reviewReason ?? order.failureReason,
    };
  }

  async handleIpn(
    input: { rawBody: string; signature: string | null },
    context: RequestContext = {},
  ): Promise<IpnResult> {
    const logger = this.logFor(context);
    const requestFields = (fields: LogFields) =>
      this.logFields(context, fields);

    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody);
    } catch {
      throw validationError("Webhook body must be valid JSON.");
    }
    if (!isRecord(payload)) {
      throw validationError("Webhook payload must be a JSON object.");
    }

    if (
      !verifyNowPaymentsSignature(
        payload,
        input.signature,
        this.config.ipnSecret,
      )
    ) {
      logger.warn("nowpayments.ipn_invalid_signature", requestFields({}));
      throw new PaymentError(
        "INVALID_SIGNATURE",
        401,
        "Invalid webhook signature.",
      );
    }

    const paymentId = readIdText(payload.payment_id);
    const orderId = readIdText(payload.order_id);
    const providerStatus = normalizeProviderStatus(payload.payment_status);
    if (
      !paymentId ||
      !IDENTIFIER_PATTERN.test(paymentId) ||
      !orderId ||
      !ORDER_ID_PATTERN.test(orderId) ||
      !providerStatus
    ) {
      throw validationError("Webhook payload is invalid.");
    }

    const statusTimestamp = parseTimestamp(
      payload.updated_at ?? payload.created_at,
    );
    const nowMs = this.clock();
    if (
      statusTimestamp === null ||
      nowMs - statusTimestamp > MAX_IPN_AGE_MS ||
      statusTimestamp - nowMs > MAX_IPN_AGE_MS
    ) {
      logger.warn(
        "nowpayments.ipn_stale",
        requestFields({
          paymentId,
          providerStatus,
          hasTimestamp: statusTimestamp !== null,
        }),
      );
      throw new PaymentError("STALE_EVENT", 400, "Webhook event is stale.");
    }

    const now = new Date(nowMs).toISOString();
    const rawPayloadHash = hashPayload(input.rawBody);
    const idempotencyKey = makeIdempotencyKey(
      paymentId,
      providerStatus,
      rawPayloadHash,
    );

    const eventResult = await this.repository.createWebhookEvent({
      idempotencyKey,
      paymentId,
      orderId,
      paymentStatus: providerStatus,
      rawPayloadHash,
      payload,
      receivedAt: now,
    });
    const event = eventResult.event;

    if (!eventResult.created && event.processedAt !== null) {
      logger.info(
        "nowpayments.ipn_duplicate",
        requestFields({ paymentId, providerStatus }),
      );
      return {
        outcome: "duplicate",
        duplicate: true,
        paymentId,
        status: null,
        transition: null,
      };
    }

    const finishEvent = async (outcome: IpnOutcome) => {
      await this.repository.markWebhookEventProcessed(event.id, {
        processedAt: this.nowIso(),
        outcome,
      });
    };

    const order = await this.repository.getOrderByOrderId(orderId);
    if (!order) {
      await finishEvent("ignored");
      logger.warn(
        "nowpayments.ipn_orphan_rejected",
        requestFields({ paymentId, providerStatus }),
      );
      throw new PaymentError("NOT_FOUND", 404, "Order not found.");
    }

    const providerFields: ProviderFields = {
      providerStatus,
      actuallyPaid: decimalOrNull(payload.actually_paid, 12),
      actuallyPaidAtFiat: decimalOrNull(payload.actually_paid_at_fiat, 2),
      outcomeAmount: decimalOrNull(payload.outcome_amount, 12),
      outcomeCurrency: readLowerString(payload.outcome_currency),
      updatedAt: now,
    };

    const priceAmount = normalizeDecimal(payload.price_amount, 2);
    const priceCurrency = readLowerString(payload.price_currency);
    const payCurrency = readLowerString(payload.pay_currency);
    const payAmount = normalizeDecimal(payload.pay_amount, 12);

    let mismatchReason: string | null = null;
    if (!order.paymentId || order.paymentId !== paymentId) {
      await finishEvent("ignored");
      logger.warn(
        "nowpayments.ipn_payment_mismatch",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
        }),
      );
      throw new PaymentError(
        "ORDER_MISMATCH",
        400,
        "Webhook does not match order.",
      );
    }
    if (
      !priceAmount ||
      !priceCurrency ||
      !payCurrency ||
      !payAmount ||
      !decimalsEqual(priceAmount, order.priceAmount) ||
      priceCurrency !== order.priceCurrency ||
      payCurrency !== order.payCurrency ||
      !order.expectedAmount ||
      !decimalsEqual(payAmount, order.expectedAmount)
    ) {
      mismatchReason = "request_mismatch";
    }

    if (mismatchReason) {
      const review: MarkReviewInput = {
        orderId,
        ...providerFields,
        reason: mismatchReason,
      };
      await this.repository.markReview(review);
      await finishEvent("review");
      logger.warn(
        "nowpayments.ipn_order_mismatch",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
          toStatus: "review",
        }),
      );
      throw new PaymentError(
        "ORDER_MISMATCH",
        400,
        "Webhook does not match order.",
      );
    }

    const transition = `${order.status}->`;

    if (order.status === "paid") {
      if (providerStatus === "finished") {
        await finishEvent("already_paid");
        logger.info(
          "nowpayments.ipn_already_paid",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            toStatus: order.status,
          }),
        );
        return {
          outcome: "already_paid",
          duplicate: false,
          paymentId,
          status: "paid",
          transition: `${transition}paid`,
        };
      }
      await finishEvent("ignored");
      logger.warn(
        "nowpayments.ipn_ignored_paid_order",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
        }),
      );
      return {
        outcome: "ignored",
        duplicate: false,
        paymentId,
        status: order.status,
        transition: null,
      };
    }

    if (PENDING_PROVIDER_STATUSES.has(providerStatus)) {
      await this.repository.recordPendingStatus({
        orderId,
        ...providerFields,
      });
      await finishEvent("pending");
      logger.info(
        "nowpayments.ipn_pending",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
          toStatus: order.status,
        }),
      );
      return {
        outcome: "pending",
        duplicate: false,
        paymentId,
        status: order.status,
        transition: `${transition}${order.status}`,
      };
    }

    if (providerStatus === "partially_paid") {
      const partial: MarkReviewInput = {
        orderId,
        ...providerFields,
        reason: "underpayment",
      };
      await this.repository.markPartialPayment(partial);
      await finishEvent("partially_paid");
      logger.warn(
        "nowpayments.ipn_partially_paid",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
          toStatus: "partially_paid",
        }),
      );
      return {
        outcome: "partially_paid",
        duplicate: false,
        paymentId,
        status: "partially_paid",
        transition: `${transition}partially_paid`,
      };
    }

    if (providerStatus === "finished") {
      if (providerFields.actuallyPaid === null) {
        await this.repository.markReview({
          orderId,
          ...providerFields,
          reason: "amount_mismatch",
        });
        await finishEvent("review");
        logger.warn(
          "nowpayments.ipn_amount_missing",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            toStatus: "review",
          }),
        );
        return {
          outcome: "review",
          duplicate: false,
          paymentId,
          status: "review",
          transition: `${transition}review`,
        };
      }

      const fulfillment = await this.repository.fulfillOrder({
        orderId,
        paymentId,
        providerStatus,
        actuallyPaid: providerFields.actuallyPaid,
        actuallyPaidAtFiat: providerFields.actuallyPaidAtFiat,
        outcomeAmount: providerFields.outcomeAmount,
        outcomeCurrency: providerFields.outcomeCurrency,
      });

      if (fulfillment === "paid" || fulfillment === "already_paid") {
        await finishEvent(fulfillment);
        logger.info(
          "nowpayments.ipn_paid",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            toStatus: "paid",
          }),
        );
        return {
          outcome: fulfillment,
          duplicate: false,
          paymentId,
          status: "paid",
          transition: `${transition}paid`,
        };
      }

      if (fulfillment === "amount_mismatch") {
        await finishEvent("review");
        logger.warn(
          "nowpayments.ipn_amount_mismatch",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            toStatus: "review",
          }),
        );
        return {
          outcome: "review",
          duplicate: false,
          paymentId,
          status: "review",
          transition: `${transition}review`,
        };
      }

      if (
        fulfillment === "not_payable" ||
        fulfillment === "not_finished" ||
        fulfillment === "not_found"
      ) {
        await finishEvent("ignored");
        logger.warn(
          "nowpayments.ipn_not_payable",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            outcome: fulfillment,
          }),
        );
        return {
          outcome: "ignored",
          duplicate: false,
          paymentId,
          status: order.status,
          transition: null,
        };
      }

      if (fulfillment === "payment_mismatch") {
        await finishEvent("ignored");
        logger.warn(
          "nowpayments.ipn_payment_mismatch",
          requestFields({
            paymentId,
            orderId,
            providerStatus,
            fromStatus: order.status,
            outcome: fulfillment,
          }),
        );
        throw new PaymentError(
          "ORDER_MISMATCH",
          400,
          "Webhook does not match order.",
        );
      }

      logger.error(
        "nowpayments.ipn_fulfillment_failed",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          outcome: fulfillment,
        }),
      );
      throw new PaymentError(
        "INTERNAL_ERROR",
        500,
        "Could not apply crypto payment.",
      );
    }

    if (FINAL_NON_PAID_STATUSES.has(providerStatus)) {
      if (order.status !== "pending" && order.status !== "partially_paid") {
        await finishEvent("ignored");
        return {
          outcome: "ignored",
          duplicate: false,
          paymentId,
          status: order.status,
          transition: null,
        };
      }
      const finalInput: MarkFinalStatusInput = {
        orderId,
        ...providerFields,
        status: providerStatus as MarkFinalStatusInput["status"],
        reason: providerStatus,
      };
      await this.repository.markFinalStatus(finalInput);
      await finishEvent(providerStatus as IpnOutcome);
      logger.info(
        "nowpayments.ipn_final_status",
        requestFields({
          paymentId,
          orderId,
          providerStatus,
          fromStatus: order.status,
          toStatus: providerStatus,
        }),
      );
      return {
        outcome: providerStatus as IpnOutcome,
        duplicate: false,
        paymentId,
        status: providerStatus as CryptoOrderStatus,
        transition: `${transition}${providerStatus}`,
      };
    }

    // wrong_asset, wrong_asset_confirmed, or any unrecognized provider status:
    // hold for manual review and never credit automatically.
    await this.repository.markReview({
      orderId,
      ...providerFields,
      reason:
        providerStatus === "wrong_asset" ||
        providerStatus === "wrong_asset_confirmed"
          ? "wrong_asset"
          : "provider_status_review",
    });
    await finishEvent("review");
    logger.warn(
      "nowpayments.ipn_review",
      requestFields({
        paymentId,
        orderId,
        providerStatus,
        fromStatus: order.status,
        toStatus: "review",
      }),
    );
    return {
      outcome: "review",
      duplicate: false,
      paymentId,
      status: "review",
      transition: `${transition}review`,
    };
  }
}
