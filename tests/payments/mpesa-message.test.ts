import { describe, expect, it } from "vitest";

import { parseMpesaDepositMessage } from "../../lib/payments/mpesa-message";

describe("parseMpesaDepositMessage", () => {
  it("extracts amount and code from a Till confirmation SMS", () => {
    expect(
      parseMpesaDepositMessage(
        "QGH7XXXXX Confirmed. Ksh500.00 paid to MALIHUB ENTERPRISES on 29/12/25 at 12:34 PM. New M-PESA balance is Ksh1,234.56. Transaction cost, Ksh0.00.",
      ),
    ).toEqual({ ok: true, receipt: "QGH7XXXXX", amount: 500 });
  });

  it("extracts amounts with commas and ignores the later balance and cost", () => {
    expect(
      parseMpesaDepositMessage(
        "SFE4ABCDE Confirmed. Ksh1,500.00 sent to MALIHUB ENTERPRISES on 29/12/25 at 1:05 PM. New M-PESA balance is Ksh5,000.00. Transaction cost, Ksh0.00.",
      ),
    ).toEqual({ ok: true, receipt: "SFE4ABCDE", amount: 1500 });
  });

  it("handles whitespace, line breaks, lowercase input, KES, and a code after a prefix", () => {
    expect(
      parseMpesaDepositMessage(
        "  M-PESA:  tca9efgh12\nconfirmed.  KES 250 paid to MALIHUB ENTERPRISES",
      ),
    ).toEqual({ ok: true, receipt: "TCA9EFGH12", amount: 250 });
  });

  it("keeps decimal amounts for the caller to validate", () => {
    expect(
      parseMpesaDepositMessage(
        "QGH7XXXXX Confirmed. Ksh500.50 paid to MALIHUB ENTERPRISES.",
      ),
    ).toEqual({ ok: true, receipt: "QGH7XXXXX", amount: 500.5 });
  });

  it("rejects empty input", () => {
    expect(parseMpesaDepositMessage("   ")).toEqual({
      ok: false,
      error: "Paste the full M-Pesa confirmation message.",
    });
    expect(parseMpesaDepositMessage(null)).toEqual({
      ok: false,
      error: "Paste the full M-Pesa confirmation message.",
    });
  });

  it("rejects a message without a receipt code", () => {
    expect(
      parseMpesaDepositMessage(
        "Confirmed. Ksh500.00 paid to MALIHUB ENTERPRISES.",
      ),
    ).toEqual({
      ok: false,
      error: "Could not find the M-Pesa receipt code in that message.",
    });
  });

  it("rejects a message without a KES amount", () => {
    expect(
      parseMpesaDepositMessage("QGH7XXXXX Confirmed. Payment received."),
    ).toEqual({
      ok: false,
      error: "Could not find the KES amount in that message.",
    });
  });
});
