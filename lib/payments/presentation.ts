import type { Payment } from "./types";

/** Public payment representation. Never includes raw callback payloads or secrets. */
export function serializePayment(payment: Payment) {
  return {
    id: payment.id,
    status: payment.status,
    amount: payment.amount,
    phone: payment.phone,
    accountRef: payment.accountRef,
    description: payment.description,
    merchantRequestId: payment.merchantRequestId,
    checkoutRequestId: payment.checkoutRequestId,
    mpesaReceiptNumber: payment.mpesaReceipt,
    resultCode: payment.resultCode,
    resultDescription: payment.resultDesc,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}
