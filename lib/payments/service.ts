import { randomUUID } from "node:crypto";

import type { PaymentConfig } from "./config";
import { isPayHeroCallbackPayload, parsePayHeroCallback } from "./callback";
import { PayHeroApiError, PaymentError } from "./errors";
import { createLogger } from "./logger";
import { maskPhone } from "./phone";
import type { PaymentRepository } from "./repository";
import type {
  CallbackResult,
  FinalizeDepositOutcome,
  LogFields,
  Logger,
  PayHeroGateway,
  Payment,
  PaymentTerminalPatch,
  ReconcileResult,
  ReconcileStaleSummary,
  RequestContext,
  StkPushOutcome,
} from "./types";
import {
  hashStkPushPayload,
  validateStkPushInput,
} from "./validation";

export type PaymentServiceDeps = {
  config: PaymentConfig;
  payhero: PayHeroGateway;
  repository: PaymentRepository;
  clock?: () => number;
  logger?: Logger;
};

type InitiateContext = RequestContext & {
  userId?: string | null;
};

type TerminalUpdate = {
  payment: Payment;
  changed: boolean;
};

function generateExternalReference(): string {
  return `xel_${randomUUID().replace(/-/g, "")}`;
}

export class PaymentService {
  private readonly config: PaymentConfig;
  private readonly payhero: PayHeroGateway;
  private readonly repository: PaymentRepository;
  private readonly clock: () => number;
  private readonly logger: Logger;

  constructor(deps: PaymentServiceDeps) {
    this.config = deps.config;
    this.payhero = deps.payhero;
    this.repository = deps.repository;
    this.clock = deps.clock ?? Date.now;
    this.logger =
      deps.logger ?? createLogger({ component: "payments.service" });
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private logFor(context?: RequestContext): Logger {
    return context?.logger ?? this.logger;
  }

  private fields(
    context: RequestContext | undefined,
    fields: LogFields,
  ): LogFields {
    return context?.requestId
      ? { requestId: context.requestId, ...fields }
      : fields;
  }

  private describeError(error: unknown): LogFields {
    if (error instanceof PaymentError) {
      return {
        code: error.code,
        message: error.message,
        ...(error instanceof PayHeroApiError && error.errorCode
          ? { providerCode: error.errorCode }
          : {}),
        ...(error instanceof PayHeroApiError && error.providerStatus
          ? { providerStatus: error.providerStatus }
          : {}),
        ...(error instanceof PayHeroApiError && error.ambiguous
          ? { ambiguous: true }
          : {}),
      };
    }
    if (error instanceof Error) {
      return { name: error.name, message: error.message };
    }
    return { message: "Unknown error" };
  }

  async initiateStkPush(
    rawInput: unknown,
    context: InitiateContext = {},
  ): Promise<StkPushOutcome> {
    const input = validateStkPushInput(rawInput);
    const requestHash = hashStkPushPayload(input);

    const existing = await this.repository.getIdempotencyRecord(
      input.idempotencyKey,
    );
    if (existing) {
      return this.replayExisting(existing, requestHash, context);
    }

    const createdAt = this.nowIso();
    const externalReference = generateExternalReference();
    const payment = await this.repository.createPayment({
      userId: context.userId ?? null,
      externalReference,
      phone: input.phone,
      amount: input.amount,
      accountRef: input.accountRef,
      description: input.description,
      createdAt,
    });

    let reserved = false;
    try {
      reserved = await this.repository.reserveIdempotencyKey(
        input.idempotencyKey,
        requestHash,
        payment.id,
      );
    } catch (error) {
      await this.repository
        .deletePaymentIfUnclaimed(payment.id)
        .catch(() => undefined);
      throw error;
    }

    if (!reserved) {
      await this.repository
        .deletePaymentIfUnclaimed(payment.id)
        .catch(() => undefined);
      const raced = await this.repository.getIdempotencyRecord(
        input.idempotencyKey,
      );
      if (!raced) {
        throw new PaymentError(
          "INTERNAL_ERROR",
          500,
          "Could not resolve the idempotency key. Please retry.",
        );
      }
      return this.replayExisting(raced, requestHash, context);
    }

    let payheroResponse;
    try {
      payheroResponse = await this.payhero.stkPush({
        phone: input.phone,
        amount: input.amount,
        externalReference,
      });
      if (!payheroResponse.reference.trim()) {
        throw new PayHeroApiError(
          "PayHero STK Push response was missing the payment reference.",
          {
            errorCode: "INVALID_RESPONSE",
            retryable: true,
            ambiguous: true,
          },
        );
      }
    } catch (error) {
      const failure =
        error instanceof PaymentError
          ? error
          : new PaymentError(
              "INTERNAL_ERROR",
              500,
              "Could not start the payment.",
            );
      const ambiguous =
        failure instanceof PayHeroApiError && failure.ambiguous;
      if (!ambiguous) {
        await this.markInitiationFailed(payment.id, failure, context);
      }
      this.logFor(context).warn(
        ambiguous ? "stk_push.ambiguous_failure" : "stk_push.failed",
        this.fields(context, {
          paymentId: payment.id,
          amount: input.amount,
          phone: maskPhone(input.phone),
          ...this.describeError(failure),
        }),
      );
      throw failure;
    }

    let updated: Payment;
    try {
      updated = await this.repository.attachProviderReference(
        payment.id,
        payheroResponse.reference,
        this.nowIso(),
        payheroResponse.checkoutRequestId ?? null,
      );
    } catch (error) {
      this.logFor(context).error(
        "stk_push.persist_reference_failed",
        this.fields(context, {
          paymentId: payment.id,
          providerReference: payheroResponse.reference,
          ...this.describeError(error),
        }),
      );
      throw new PaymentError(
        "INTERNAL_ERROR",
        500,
        "The M-Pesa prompt was sent, but its payment reference could not be saved. Reuse the same idempotency key to inspect the payment.",
      );
    }

    this.logFor(context).info(
      "stk_push.accepted",
      this.fields(context, {
        paymentId: updated.id,
        providerReference: updated.providerReference,
        ...(payheroResponse.checkoutRequestId
          ? { checkoutRequestId: payheroResponse.checkoutRequestId }
          : {}),
        amount: updated.amount,
        phone: maskPhone(updated.phone),
      }),
    );

    return { payment: updated, replayed: false };
  }

  private async replayExisting(
    existing: { requestHash: string; paymentId: string },
    requestHash: string,
    context: RequestContext,
  ): Promise<StkPushOutcome> {
    if (existing.requestHash !== requestHash) {
      this.logFor(context).warn(
        "stk_push.idempotency_conflict",
        this.fields(context, { paymentId: existing.paymentId }),
      );
      throw new PaymentError(
        "IDEMPOTENCY_CONFLICT",
        409,
        "Idempotency key was already used with a different request payload.",
      );
    }

    const payment = await this.repository.getPayment(existing.paymentId);
    if (!payment) {
      throw new PaymentError(
        "INTERNAL_ERROR",
        500,
        "The payment for this idempotency key could not be found.",
      );
    }

    this.logFor(context).info(
      "stk_push.idempotent_replay",
      this.fields(context, {
        paymentId: payment.id,
        providerReference: payment.providerReference,
        status: payment.status,
      }),
    );
    return { payment, replayed: true };
  }

  private async markInitiationFailed(
    paymentId: string,
    failure: PaymentError,
    context?: RequestContext,
  ): Promise<void> {
    try {
      await this.repository.updatePaymentIfPending(paymentId, {
        status: "FAILED",
        resultDesc: failure.message.slice(0, 500),
        mpesaReceipt: null,
        rawCallback: null,
        updatedAt: this.nowIso(),
      });
    } catch (error) {
      this.logFor(context).error(
        "stk_push.mark_failed_error",
        this.fields(context, {
          paymentId,
          ...this.describeError(error),
        }),
      );
    }
  }

  async getPayment(id: string): Promise<Payment> {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new PaymentError("NOT_FOUND", 404, "Payment not found.");
    }
    const payment = await this.repository.getPayment(id);
    if (!payment) {
      throw new PaymentError("NOT_FOUND", 404, "Payment not found.");
    }
    return payment;
  }

  async getPaymentByProviderReference(
    providerReference: string,
  ): Promise<Payment | null> {
    return this.repository.getPaymentByProviderReference(providerReference);
  }

  private async updateTerminal(
    payment: Payment,
    patch: PaymentTerminalPatch,
  ): Promise<TerminalUpdate> {
    const updated = await this.repository.updatePaymentIfPending(
      payment.id,
      patch,
    );
    if (updated) {
      return { payment: updated, changed: true };
    }
    const latest = await this.repository.getPayment(payment.id);
    if (!latest) {
      throw new Error("Payment disappeared during status update.");
    }
    return { payment: latest, changed: false };
  }

  private async safeMarkDepositFailed(
    providerReference: string | null,
    reason: string,
    context?: RequestContext,
    accountRef?: string,
  ): Promise<void> {
    try {
      await this.repository.markDepositFailed(
        providerReference,
        reason,
        accountRef,
      );
    } catch (error) {
      this.logFor(context).error(
        "deposit.mark_failed_error",
        this.fields(context, {
          providerReference,
          ...this.describeError(error),
        }),
      );
    }
  }

  private async safeFinalizeDeposit(
    payment: Payment,
    receipt: string,
    amount: number,
  ): Promise<FinalizeDepositOutcome> {
    // Any repository/SQL failure propagates so the callback can be retried and
    // reconcile can try again; finalize_deposit itself is idempotent.
    return this.repository.finalizeDeposit({
      providerReference: payment.providerReference,
      receipt,
      amount,
      accountRef: payment.accountRef,
    });
  }

  async handleCallback(
    rawPayload: unknown,
    context: RequestContext = {},
  ): Promise<CallbackResult> {
    if (!isPayHeroCallbackPayload(rawPayload)) {
      throw new PaymentError(
        "VALIDATION_ERROR",
        400,
        "Invalid PayHero callback payload.",
      );
    }

    const callback = parsePayHeroCallback(rawPayload);
    const externalReference = callback.externalReference;
    const receivedAt = this.nowIso();
    const payment =
      await this.repository.getPaymentByExternalReference(externalReference);

    if (!payment) {
      await this.repository.insertCallbackEvent({
        paymentId: null,
        externalReference,
        providerReference: callback.receipt,
        payload: rawPayload,
        receivedAt,
        processedAt: receivedAt,
      });
      this.logFor(context).warn(
        "callback.unknown_reference",
        this.fields(context, { externalReference }),
      );
      return { outcome: "unknown_reference", payment: null, duplicate: false };
    }

    const eventId = await this.repository.insertCallbackEvent({
      paymentId: payment.id,
      externalReference,
      providerReference: callback.receipt,
      payload: rawPayload,
      receivedAt,
      processedAt: null,
    });

    const log = this.logFor(context);
    const baseFields = (extra: LogFields = {}) =>
      this.fields(context, {
        paymentId: payment.id,
        providerReference: payment.providerReference,
        callbackStatus: callback.status,
        ...extra,
      });

    if (payment.status !== "PENDING") {
      let current = payment;
      if (
        payment.status === "SUCCESS" &&
        callback.status &&
        callback.receipt &&
        !payment.mpesaReceipt
      ) {
        await this.repository.storeLateReceipt(
          payment.id,
          payment.providerReference,
          payment.accountRef,
          callback.receipt,
          this.nowIso(),
        );
        current = {
          ...payment,
          mpesaReceipt: callback.receipt,
          updatedAt: this.nowIso(),
        };
        log.info("callback.late_receipt_stored", baseFields());
      }
      await this.repository.markCallbackEventProcessed(eventId, this.nowIso());
      log.info("callback.duplicate", baseFields({ status: current.status }));
      return { outcome: "duplicate", payment: current, duplicate: true };
    }

    if (callback.status) {
      if (callback.amount === null || !callback.receipt) {
        const reason = !callback.receipt
          ? "Callback missing M-Pesa receipt number."
          : "Callback missing payment amount.";
        const update = await this.updateTerminal(payment, {
          status: "FAILED",
          resultDesc: reason,
          mpesaReceipt: null,
          rawCallback: rawPayload,
          updatedAt: this.nowIso(),
        });
        await this.safeMarkDepositFailed(
          payment.providerReference,
          reason,
          context,
          payment.accountRef,
        );
        await this.repository.markCallbackEventProcessed(
          eventId,
          this.nowIso(),
        );
        log.warn(
          "callback.incomplete_success",
          baseFields({ status: update.payment.status }),
        );
        return {
          outcome: "failed",
          payment: update.payment,
          duplicate: false,
        };
      }

      if (callback.amount !== payment.amount) {
        const reason = `Amount mismatch: callback reported KES ${callback.amount}, expected KES ${payment.amount}.`;
        const update = await this.updateTerminal(payment, {
          status: "FAILED",
          resultDesc: reason,
          mpesaReceipt: null,
          rawCallback: rawPayload,
          updatedAt: this.nowIso(),
        });
        await this.safeMarkDepositFailed(
          payment.providerReference,
          reason,
          context,
          payment.accountRef,
        );
        await this.repository.markCallbackEventProcessed(
          eventId,
          this.nowIso(),
        );
        log.warn(
          "callback.amount_mismatch",
          baseFields({
            expectedAmount: payment.amount,
            callbackAmount: callback.amount,
          }),
        );
        return {
          outcome: "failed",
          payment: update.payment,
          duplicate: false,
        };
      }

      const outcome = await this.safeFinalizeDeposit(
        payment,
        callback.receipt,
        callback.amount,
      );
      if (outcome === "mismatch") {
        const reason =
          "Payment amount did not match the stored deposit intent.";
        const update = await this.updateTerminal(payment, {
          status: "FAILED",
          resultDesc: reason,
          mpesaReceipt: null,
          rawCallback: rawPayload,
          updatedAt: this.nowIso(),
        });
        await this.repository.markCallbackEventProcessed(
          eventId,
          this.nowIso(),
        );
        log.warn(
          "callback.deposit_mismatch",
          baseFields({ status: update.payment.status }),
        );
        return {
          outcome: "failed",
          payment: update.payment,
          duplicate: false,
        };
      }

      const update = await this.updateTerminal(payment, {
        status: "SUCCESS",
        resultDesc: "Payment completed.",
        mpesaReceipt: callback.receipt,
        rawCallback: rawPayload,
        updatedAt: this.nowIso(),
      });
      await this.repository.markCallbackEventProcessed(eventId, this.nowIso());

      if (!update.changed && update.payment.status !== "SUCCESS") {
        log.error(
          "callback.concurrent_terminal_state",
          baseFields({
            status: update.payment.status,
            depositOutcome: outcome,
          }),
        );
        return {
          outcome: "failed",
          payment: update.payment,
          duplicate: false,
        };
      }

      log.info(
        "callback.success",
        baseFields({
          status: update.payment.status,
          receipt: callback.receipt,
          depositOutcome: outcome,
          duplicate: !update.changed,
        }),
      );
      return {
        outcome: update.changed ? "success" : "duplicate",
        payment: update.payment,
        duplicate: !update.changed,
      };
    }

    const reason = "Payment was not completed.";
    const update = await this.updateTerminal(payment, {
      status: "FAILED",
      resultDesc: reason,
      mpesaReceipt: null,
      rawCallback: rawPayload,
      updatedAt: this.nowIso(),
    });

    if (update.payment.status !== "SUCCESS") {
      await this.safeMarkDepositFailed(
        payment.providerReference,
        reason,
        context,
        payment.accountRef,
      );
    }
    await this.repository.markCallbackEventProcessed(eventId, this.nowIso());

    log.info(
      "callback.terminal_failure",
      baseFields({
        status: update.payment.status,
        changed: update.changed,
      }),
    );
    return {
      outcome: update.payment.status === "SUCCESS" ? "duplicate" : "failed",
      payment: update.payment,
      duplicate: !update.changed,
    };
  }

  async reconcileByProviderReference(
    providerReference: string,
    context: RequestContext = {},
  ): Promise<ReconcileResult | null> {
    const payment =
      await this.repository.getPaymentByProviderReference(providerReference);
    if (!payment) {
      return null;
    }
    return this.reconcilePayment(payment.id, context);
  }

  async reconcilePayment(
    paymentId: string,
    context: RequestContext = {},
  ): Promise<ReconcileResult> {
    const payment = await this.getPayment(paymentId);
    const log = this.logFor(context);

    if (payment.status !== "PENDING") {
      return { payment, changed: false, queryState: "TERMINAL" };
    }
    if (!payment.providerReference) {
      throw new PaymentError(
        "PAYMENT_NOT_READY",
        409,
        "Payment has no PayHero reference to query yet.",
      );
    }

    const query = await this.payhero.transactionStatus(
      payment.providerReference,
    );
    if (query.state === "PENDING") {
      log.info(
        "payment.reconcile_pending",
        this.fields(context, {
          paymentId: payment.id,
          providerReference: payment.providerReference,
        }),
      );
      return { payment, changed: false, queryState: "PENDING" };
    }

    if (query.state === "SUCCESS") {
      if (
        query.externalReference &&
        payment.externalReference &&
        query.externalReference !== payment.externalReference
      ) {
        throw new PayHeroApiError(
          "PayHero status response did not match this payment.",
          {
            providerStatus: 200,
            errorCode: "REFERENCE_MISMATCH",
          },
        );
      }

      if (query.amount !== null && query.amount !== payment.amount) {
        const reason = `Amount mismatch: PayHero reported KES ${query.amount}, expected KES ${payment.amount}.`;
        const update = await this.updateTerminal(payment, {
          status: "FAILED",
          resultDesc: reason,
          mpesaReceipt: null,
          rawCallback: null,
          updatedAt: this.nowIso(),
        });
        await this.safeMarkDepositFailed(
          payment.providerReference,
          reason,
          context,
          payment.accountRef,
        );
        log.warn(
          "payment.reconcile_amount_mismatch",
          this.fields(context, {
            paymentId: payment.id,
            providerReference: payment.providerReference,
            expectedAmount: payment.amount,
            providerAmount: query.amount,
          }),
        );
        return {
          payment: update.payment,
          changed: update.changed,
          queryState: "FAILED",
        };
      }

      const receipt = query.receipt?.trim() || null;
      const outcome = await this.safeFinalizeDeposit(
        payment,
        receipt ?? "",
        payment.amount,
      );

      const resultDesc = query.resultDesc.trim() || "Payment completed.";

      if (outcome === "mismatch") {
        const reason =
          "Payment amount did not match the stored deposit intent.";
        const update = await this.updateTerminal(payment, {
          status: "FAILED",
          resultDesc: reason,
          mpesaReceipt: null,
          rawCallback: null,
          updatedAt: this.nowIso(),
        });
        log.warn(
          "payment.reconcile_mismatch",
          this.fields(context, {
            paymentId: payment.id,
            providerReference: payment.providerReference,
            status: update.payment.status,
          }),
        );
        return {
          payment: update.payment,
          changed: update.changed,
          queryState: "FAILED",
        };
      }

      const update = await this.updateTerminal(payment, {
        status: "SUCCESS",
        resultDesc,
        mpesaReceipt: receipt,
        rawCallback: null,
        updatedAt: this.nowIso(),
      });
      if (!update.changed && update.payment.status !== "SUCCESS") {
        log.error(
          "payment.reconcile_terminal_conflict",
          this.fields(context, {
            paymentId: payment.id,
            status: update.payment.status,
            depositOutcome: outcome,
          }),
        );
      } else {
        log.info(
          "payment.reconciled",
          this.fields(context, {
            paymentId: payment.id,
            providerReference: payment.providerReference,
            queryState: "SUCCESS",
            changed: update.changed,
          }),
        );
      }
      return {
        payment: update.payment,
        changed: update.changed,
        queryState: "SUCCESS",
      };
    }

    const resultDesc = query.resultDesc.trim() || "Payment was not completed.";
    const update = await this.updateTerminal(payment, {
      status: "FAILED",
      resultDesc,
      mpesaReceipt: null,
      rawCallback: null,
      updatedAt: this.nowIso(),
    });
    if (update.payment.status !== "SUCCESS") {
      await this.safeMarkDepositFailed(
        payment.providerReference,
        resultDesc,
        context,
        payment.accountRef,
      );
    }
    log.info(
      "payment.reconciled",
      this.fields(context, {
        paymentId: payment.id,
        providerReference: payment.providerReference,
        queryState: "FAILED",
        changed: update.changed,
      }),
    );
    return {
      payment: update.payment,
      changed: update.changed,
      queryState: "FAILED",
    };
  }

  async reconcileStalePayments(
    context: RequestContext = {},
  ): Promise<ReconcileStaleSummary> {
    const timeoutSeconds = this.config.callbackTimeoutSeconds;
    const cutoffIso = new Date(
      this.clock() - timeoutSeconds * 1_000,
    ).toISOString();
    const payments =
      await this.repository.listPendingPaymentsOlderThan(cutoffIso, 50);
    const summary: ReconcileStaleSummary = {
      checked: payments.length,
      updated: 0,
      pending: 0,
      skipped: 0,
      errors: 0,
      timeoutSeconds,
    };
    const log = this.logFor(context);

    for (const payment of payments) {
      if (!payment.providerReference) {
        summary.skipped += 1;
        log.warn(
          "reconcile.job_skipped_no_reference",
          this.fields(context, { paymentId: payment.id }),
        );
        continue;
      }
      try {
        const result = await this.reconcilePayment(payment.id, context);
        if (result.changed) {
          summary.updated += 1;
        } else if (result.queryState === "PENDING") {
          summary.pending += 1;
        } else {
          summary.skipped += 1;
        }
      } catch (error) {
        summary.errors += 1;
        log.warn(
          "reconcile.job_item_failed",
          this.fields(context, {
            paymentId: payment.id,
            providerReference: payment.providerReference,
            ...this.describeError(error),
          }),
        );
      }
    }

    log.info("reconcile.job_completed", this.fields(context, { ...summary }));
    return summary;
  }
}
