export type PaymentStatus = "PENDING" | "SUCCESS" | "FAILED" | "CANCELLED";
export type TerminalPaymentStatus = Exclude<PaymentStatus, "PENDING">;

export type Payment = {
  id: string;
  userId: string | null;
  externalReference: string | null;
  providerReference: string | null;
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
  status: PaymentStatus;
  resultDesc: string | null;
  mpesaReceipt: string | null;
  rawCallback: unknown | null;
  createdAt: string;
  updatedAt: string;
};

export type IdempotencyRecord = {
  key: string;
  requestHash: string;
  paymentId: string;
  createdAt: string;
};

export type CreatePaymentRecord = {
  userId: string | null;
  externalReference: string;
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
  createdAt: string;
};

export type PaymentTerminalPatch = {
  status: TerminalPaymentStatus;
  resultDesc: string | null;
  mpesaReceipt: string | null;
  rawCallback: unknown | null;
  updatedAt: string;
};

export type FinalizeDepositOutcome =
  | "completed"
  | "already_completed"
  | "mismatch"
  | "not_found";

export type StkPushRequest = {
  phone: string;
  amount: number;
  externalReference: string;
};

export type PayHeroStkPushResponse = {
  reference: string;
  status: string;
  checkoutRequestId?: string;
};

export type PayHeroQueryResult =
  | { state: "PENDING" }
  | {
      state: "SUCCESS";
      resultDesc: string;
      receipt: string | null;
      amount: number | null;
      externalReference: string | null;
    }
  | {
      state: "FAILED";
      resultDesc: string;
    };

export interface PayHeroGateway {
  stkPush(input: StkPushRequest): Promise<PayHeroStkPushResponse>;
  transactionStatus(reference: string): Promise<PayHeroQueryResult>;
}

export type NormalizedStkPushRequest = {
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
  idempotencyKey: string;
};

export type StkPushOutcome = {
  payment: Payment;
  replayed: boolean;
};

export type CallbackOutcome =
  | "success"
  | "failed"
  | "duplicate"
  | "ignored"
  | "unknown_reference";

export type CallbackResult = {
  outcome: CallbackOutcome;
  payment: Payment | null;
  duplicate: boolean;
};

export type ReconcileQueryState = "PENDING" | "SUCCESS" | "FAILED" | "TERMINAL";

export type ReconcileResult = {
  payment: Payment;
  changed: boolean;
  queryState: ReconcileQueryState;
};

export type ReconcileStaleSummary = {
  checked: number;
  updated: number;
  pending: number;
  skipped: number;
  errors: number;
  timeoutSeconds: number;
};

export type LogFields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export type RequestContext = {
  requestId?: string;
  logger?: Logger;
};
