export type MpesaCallbackItem = {
  Name: string;
  Value: string | number;
};

export type MpesaCallbackBody = {
  Body: {
    stkCallback: {
      MerchantRequestID: string;
      CheckoutRequestID: string;
      ResultCode: number;
      ResultDesc: string;
      CallbackMetadata?: { Item: MpesaCallbackItem[] };
    };
  };
};

export type ParsedCallbackMetadata = {
  amount: number | null;
  receipt: string | null;
  phone: string | null;
  transactionDate: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCallbackItem(value: unknown): value is MpesaCallbackItem {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.Name === "string" &&
    (typeof value.Value === "string" || typeof value.Value === "number")
  );
}

/** Validates the standard Safaricom STK callback JSON shape. */
export function isMpesaCallbackPayload(
  value: unknown,
): value is MpesaCallbackBody {
  if (!isRecord(value) || !isRecord(value.Body)) {
    return false;
  }
  const callback = value.Body.stkCallback;
  if (!isRecord(callback)) {
    return false;
  }
  if (
    typeof callback.MerchantRequestID !== "string" ||
    typeof callback.CheckoutRequestID !== "string" ||
    typeof callback.ResultCode !== "number" ||
    !Number.isFinite(callback.ResultCode) ||
    typeof callback.ResultDesc !== "string"
  ) {
    return false;
  }
  if (callback.CallbackMetadata === undefined) {
    return true;
  }
  const metadata = callback.CallbackMetadata;
  return (
    isRecord(metadata) &&
    Array.isArray(metadata.Item) &&
    metadata.Item.every(isCallbackItem)
  );
}

export function parseCallbackMetadata(
  callback: MpesaCallbackBody["Body"]["stkCallback"],
): ParsedCallbackMetadata {
  const metadata: ParsedCallbackMetadata = {
    amount: null,
    receipt: null,
    phone: null,
    transactionDate: null,
  };

  const items = callback.CallbackMetadata?.Item;
  if (!Array.isArray(items)) {
    return metadata;
  }

  for (const item of items) {
    if (item.Name === "Amount") {
      const value =
        typeof item.Value === "number" ? item.Value : Number(item.Value);
      if (Number.isFinite(value)) {
        metadata.amount = value;
      }
    } else if (item.Name === "MpesaReceiptNumber") {
      const value = String(item.Value).trim();
      if (value.length > 0) {
        metadata.receipt = value;
      }
    } else if (item.Name === "PhoneNumber") {
      metadata.phone = String(item.Value).trim();
    } else if (item.Name === "TransactionDate") {
      metadata.transactionDate = String(item.Value).trim();
    }
  }

  return metadata;
}

export function statusFromResultCode(resultCode: number): "SUCCESS" | "CANCELLED" | "FAILED" {
  if (resultCode === 0) {
    return "SUCCESS";
  }
  if (resultCode === 1032) {
    return "CANCELLED";
  }
  return "FAILED";
}
