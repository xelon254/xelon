export type PaymentErrorCode =
  | "VALIDATION_ERROR"
  | "CONFIGURATION_ERROR"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYHERO_ERROR"
  | "NOWPAYMENTS_ERROR"
  | "INVALID_SIGNATURE"
  | "STALE_EVENT"
  | "ORDER_MISMATCH"
  | "NOT_FOUND"
  | "PAYMENT_NOT_READY"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class PaymentError extends Error {
  readonly code: PaymentErrorCode;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;
  readonly retryable: boolean;

  constructor(
    code: PaymentErrorCode,
    httpStatus: number,
    message: string,
    options?: { details?: Record<string, unknown>; retryable?: boolean },
  ) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = options?.details;
    this.retryable = options?.retryable ?? false;
  }
}

export class PaymentConfigurationError extends PaymentError {
  readonly variable: string;

  constructor(variable: string, message?: string) {
    super(
      "CONFIGURATION_ERROR",
      503,
      message ?? `Payment service is not configured: set ${variable}.`,
    );
    this.name = "PaymentConfigurationError";
    this.variable = variable;
  }
}

export type PayHeroApiErrorOptions = {
  httpStatus?: number;
  providerStatus?: number;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
  ambiguous?: boolean;
  details?: Record<string, unknown>;
};

export class PayHeroApiError extends PaymentError {
  readonly providerStatus: number | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly ambiguous: boolean;

  constructor(message: string, options: PayHeroApiErrorOptions = {}) {
    super("PAYHERO_ERROR", options.httpStatus ?? 502, message, {
      retryable: options.retryable ?? false,
      details: {
        ...(options.errorCode ? { providerCode: options.errorCode } : {}),
        ...(options.ambiguous ? { ambiguous: true } : {}),
        ...(options.details ?? {}),
      },
    });
    this.name = "PayHeroApiError";
    this.providerStatus = options.providerStatus ?? null;
    this.errorCode = options.errorCode ?? null;
    this.errorMessage = options.errorMessage ?? null;
    this.ambiguous = options.ambiguous ?? false;
  }
}

export type NowPaymentsApiErrorOptions = {
  httpStatus?: number;
  providerStatus?: number;
  errorCode?: string;
  retryable?: boolean;
  ambiguous?: boolean;
};

/**
 * Provider failures are deliberately generic on the wire. Server logs may
 * include providerStatus/errorCode, never the provider response body.
 */
export class NowPaymentsApiError extends PaymentError {
  readonly providerStatus: number | null;
  readonly errorCode: string | null;
  readonly ambiguous: boolean;

  constructor(message: string, options: NowPaymentsApiErrorOptions = {}) {
    super("NOWPAYMENTS_ERROR", options.httpStatus ?? 502, message, {
      retryable: options.retryable ?? false,
      details: options.ambiguous ? { ambiguous: true } : undefined,
    });
    this.name = "NowPaymentsApiError";
    this.providerStatus = options.providerStatus ?? null;
    this.errorCode = options.errorCode ?? null;
    this.ambiguous = options.ambiguous ?? false;
  }
}

export function validationError(
  message: string,
  field?: string,
): PaymentError {
  return new PaymentError("VALIDATION_ERROR", 400, message, {
    details: field ? { field } : undefined,
  });
}
