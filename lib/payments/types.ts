export type PaymentStatus = "PENDING" | "SUCCESS" | "FAILED" | "CANCELLED";
export type TerminalPaymentStatus = Exclude<PaymentStatus, "PENDING">;

export type Payment = {
  id: string;
  userId: string | null;
  merchantRequestId: string | null;
  checkoutRequestId: string | null;
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
  status: PaymentStatus;
  resultCode: number | null;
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
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
  createdAt: string;
};

export type PaymentTerminalPatch = {
  status: TerminalPaymentStatus;
  resultCode: number | null;
  resultDesc: string | null;
  mpesaReceipt: string | null;
  rawCallback: unknown | null;
  updatedAt: string;
};

export type CallbackEventRecord = {
  id: string;
  paymentId: string | null;
  checkoutRequestId: string;
  payload: unknown;
  receivedAt: string;
  processedAt: string | null;
};

export type FinalizeDepositOutcome =
  | "completed"
  | "already_completed"
  | "mismatch"
  | "not_found";

export type StkPushRequest = {
  phone: string;
  amount: number;
  accountRef: string;
  description: string;
};

export type DarajaStkPushResponse = {
  merchantRequestId: string;
  checkoutRequestId: string;
  responseCode: string;
  responseDescription: string;
  customerMessage: string;
};

export type DarajaQueryResult =
  | { state: "PENDING" }
  | {
      state: "SUCCESS";
      resultCode: number;
      resultDesc: string;
      receipt: string | null;
    }
  | {
      state: "CANCELLED";
      resultCode: number;
      resultDesc: string;
    }
  | {
      state: "FAILED";
      resultCode: number | null;
      resultDesc: string;
    };

export interface DarajaGateway {
  stkPush(input: StkPushRequest): Promise<DarajaStkPushResponse>;
  stkQuery(checkoutRequestId: string): Promise<DarajaQueryResult>;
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
  | "cancelled"
  | "duplicate"
  | "ignored"
  | "unknown_checkout";

export type CallbackResult = {
  outcome: CallbackOutcome;
  payment: Payment | null;
  duplicate: boolean;
};

export type ReconcileQueryState =
  | "PENDING"
  | "SUCCESS"
  | "FAILED"
  | "CANCELLED"
  | "TERMINAL";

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
