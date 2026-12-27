export type PayHeroCallbackResponse = {
  Transaction_Type?: unknown;
  Source?: unknown;
  Amount?: unknown;
  MPESA_Reference?: unknown;
  Transaction_Reference?: unknown;
  Payment_Method?: unknown;
  Account?: unknown;
  User_Reference?: unknown;
  Transaction_Date?: unknown;
  woocommerce_payment_status?: unknown;
  ServiceWalletBalance?: unknown;
  PaymentWalletBalance?: unknown;
  channel_id?: unknown;
  fee?: unknown;
};

export type PayHeroCallbackPayload = {
  status: boolean;
  response: PayHeroCallbackResponse;
  forward_url?: unknown;
  sent_at?: unknown;
};

export type ParsedPayHeroCallback = {
  status: boolean;
  externalReference: string;
  amount: number | null;
  receipt: string | null;
  transactionReference: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readAmount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Validates the PayHero payment callback JSON shape. */
export function isPayHeroCallbackPayload(
  value: unknown,
): value is PayHeroCallbackPayload {
  if (!isRecord(value) || typeof value.status !== "boolean") {
    return false;
  }
  const response = value.response;
  if (!isRecord(response)) {
    return false;
  }
  return readString(response.User_Reference) !== null;
}

export function parsePayHeroCallback(
  callback: PayHeroCallbackPayload,
): ParsedPayHeroCallback {
  const response = callback.response;
  const receipt =
    readString(response.MPESA_Reference) ??
    readString(response.Transaction_Reference);
  return {
    status: callback.status,
    externalReference: readString(response.User_Reference) ?? "",
    amount: readAmount(response.Amount),
    receipt,
    transactionReference: readString(response.Transaction_Reference),
  };
}
