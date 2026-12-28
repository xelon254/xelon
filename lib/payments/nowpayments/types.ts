export type CryptoOrderStatus =
  | "pending"
  | "paid"
  | "partially_paid"
  | "review"
  | "failed"
  | "expired"
  | "refunded"
  | "cancelled";

export type CryptoOrder = {
  id: string;
  orderId: string;
  userId: string;
  status: CryptoOrderStatus;
  providerStatus: string | null;
  priceAmount: string;
  priceCurrency: string;
  expectedAmount: string | null;
  payCurrency: string;
  paymentId: string | null;
  payAddress: string | null;
  validUntil: string | null;
  actuallyPaid: string | null;
  actuallyPaidAtFiat: string | null;
  outcomeAmount: string | null;
  outcomeCurrency: string | null;
  creditedAmount: string | null;
  creditedAt: string | null;
  reviewReason: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
};

export type CreateCryptoOrderInput = {
  orderId: string;
  userId: string;
  priceAmount: string;
  priceCurrency: "usd";
  payCurrency: string;
  createdAt: string;
};

export type AttachProviderPaymentInput = {
  orderId: string;
  paymentId: string;
  payAddress: string;
  expectedAmount: string;
  providerStatus: string;
  validUntil: string | null;
  updatedAt: string;
};

export type ProviderStatusUpdateInput = {
  orderId: string;
  providerStatus: string;
  actuallyPaid: string | null;
  actuallyPaidAtFiat: string | null;
  outcomeAmount: string | null;
  outcomeCurrency: string | null;
  updatedAt: string;
};

export type MarkReviewInput = ProviderStatusUpdateInput & {
  reason: string;
};

export type MarkFinalStatusInput = ProviderStatusUpdateInput & {
  status: "failed" | "expired" | "refunded" | "cancelled";
  reason: string;
};

export type CreateWebhookEventInput = {
  idempotencyKey: string;
  paymentId: string | null;
  orderId: string | null;
  paymentStatus: string | null;
  rawPayloadHash: string;
  payload: unknown;
  receivedAt: string;
};

export type CryptoWebhookEvent = {
  id: string;
  idempotencyKey: string;
  paymentId: string | null;
  orderId: string | null;
  paymentStatus: string | null;
  rawPayloadHash: string;
  payload: unknown;
  outcome: string | null;
  processingError: string | null;
  receivedAt: string;
  processedAt: string | null;
};

export type WebhookEventCreateResult = {
  event: CryptoWebhookEvent;
  created: boolean;
};

export type FulfillCryptoOrderInput = {
  orderId: string;
  paymentId: string;
  providerStatus: string;
  actuallyPaid: string;
  actuallyPaidAtFiat: string | null;
  outcomeAmount: string | null;
  outcomeCurrency: string | null;
};

export type FulfillCryptoOrderOutcome =
  | "paid"
  | "already_paid"
  | "amount_mismatch"
  | "payment_mismatch"
  | "not_finished"
  | "not_found"
  | "not_payable"
  | "profile_missing";

export type CreateProviderPaymentInput = {
  priceAmount: string;
  priceCurrency: "usd";
  payCurrency: string;
  orderId: string;
  orderDescription: string;
  ipnCallbackUrl: string;
};

export type ProviderPayment = {
  paymentId: string;
  payAddress: string;
  payAmount: string;
  payCurrency: string;
  paymentStatus: string;
  validUntil: string | null;
  priceAmount: string | null;
  priceCurrency: string | null;
};

export interface NowPaymentsGateway {
  createPayment(input: CreateProviderPaymentInput): Promise<ProviderPayment>;
}

export type CreatedCryptoDeposit = {
  orderId: string;
  paymentId: string;
  payAddress: string;
  payAmount: string;
  payCurrency: string;
};

export type CryptoOrderStatusView = {
  orderId: string;
  paymentId: string | null;
  status: CryptoOrderStatus;
  providerStatus: string | null;
  priceAmount: string;
  priceCurrency: string;
  payCurrency: string;
  expectedAmount: string | null;
  actuallyPaid: string | null;
  validUntil: string | null;
  reason: string | null;
};

export type IpnOutcome =
  | "pending"
  | "paid"
  | "already_paid"
  | "duplicate"
  | "partially_paid"
  | "review"
  | "failed"
  | "expired"
  | "refunded"
  | "cancelled"
  | "ignored";

export type IpnResult = {
  outcome: IpnOutcome;
  duplicate: boolean;
  paymentId: string | null;
  status: CryptoOrderStatus | null;
  transition: string | null;
};

export interface NowPaymentsRepository {
  createOrder(input: CreateCryptoOrderInput): Promise<CryptoOrder>;
  attachProviderPayment(
    input: AttachProviderPaymentInput,
  ): Promise<CryptoOrder>;
  markOrderFailed(
    orderId: string,
    reason: string,
    updatedAt: string,
  ): Promise<void>;
  getOrderForUser(
    userId: string,
    identifier: string,
  ): Promise<CryptoOrder | null>;
  getOrderByOrderId(orderId: string): Promise<CryptoOrder | null>;
  recordPendingStatus(input: ProviderStatusUpdateInput): Promise<void>;
  markPartialPayment(input: MarkReviewInput): Promise<void>;
  markReview(input: MarkReviewInput): Promise<void>;
  markFinalStatus(input: MarkFinalStatusInput): Promise<void>;
  fulfillOrder(
    input: FulfillCryptoOrderInput,
  ): Promise<FulfillCryptoOrderOutcome>;
  createWebhookEvent(
    input: CreateWebhookEventInput,
  ): Promise<WebhookEventCreateResult>;
  markWebhookEventProcessed(
    eventId: string,
    input: {
      processedAt: string;
      outcome: string;
      processingError?: string | null;
    },
  ): Promise<void>;
}
