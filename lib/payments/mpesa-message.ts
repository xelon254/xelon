import { isValidMpesaReceipt, normalizeMpesaReceipt } from "../utils";

export type ParsedMpesaDepositMessage =
  | { ok: true; receipt: string; amount: number }
  | { ok: false; error: string };

const RECEIPT_CODE_PATTERN = /^[A-Z0-9]{8,12}$/;

function isMpesaReceipt(value: string): boolean {
  return (
    RECEIPT_CODE_PATTERN.test(value) &&
    /[A-Z]/.test(value) &&
    /\d/.test(value) &&
    isValidMpesaReceipt(value)
  );
}

/**
 * Extracts the transaction amount (KES) and M-Pesa receipt code from a full
 * Safaricom confirmation SMS. Everything else in the message is ignored.
 */
export function parseMpesaDepositMessage(
  value: unknown,
): ParsedMpesaDepositMessage {
  const message =
    typeof value === "string"
      ? value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()
      : "";

  if (!message) {
    return { ok: false, error: "Paste the full M-Pesa confirmation message." };
  }

  const confirmedMatch = message.match(
    /(?:^|\s)([A-Z0-9]{8,12})\s+confirmed\b/i,
  );
  let receipt = confirmedMatch
    ? normalizeMpesaReceipt(confirmedMatch[1])
    : "";
  if (!isMpesaReceipt(receipt)) {
    const startMatch = message.match(/^([A-Z0-9]{8,12})(?=\s|$)/i);
    receipt = startMatch ? normalizeMpesaReceipt(startMatch[1]) : "";
  }
  if (!isMpesaReceipt(receipt)) {
    return {
      ok: false,
      error: "Could not find the M-Pesa receipt code in that message.",
    };
  }

  const confirmedIndex = message.search(/confirmed\b/i);
  const amountSource =
    confirmedIndex >= 0 ? message.slice(confirmedIndex) : message;
  const amountMatch = amountSource.match(
    /(?:Ksh\.?|KES)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  if (!amountMatch) {
    return { ok: false, error: "Could not find the KES amount in that message." };
  }

  const amount = Number(amountMatch[1].replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Could not find the KES amount in that message." };
  }

  return { ok: true, receipt, amount };
}
