import { describe, expect, it } from "vitest";

import {
  buildDarajaPassword,
  formatDarajaTimestamp,
  hashStkPushPayload,
  truncateForDaraja,
  validateStkPushInput,
} from "../../lib/payments/validation";
import { normalizeKenyanPhone, maskPhone } from "../../lib/payments/phone";
import { PaymentError } from "../../lib/payments/errors";

describe("normalizeKenyanPhone", () => {
  it.each([
    ["254712345678", "254712345678"],
    ["+254712345678", "254712345678"],
    ["254112345678", "254112345678"],
    ["0712345678", "254712345678"],
    ["0112345678", "254112345678"],
    ["712345678", "254712345678"],
    ["112345678", "254112345678"],
    ["0712 345 678", "254712345678"],
    ["+254 712-345-678", "254712345678"],
    ["(0712) 345.678", "254712345678"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeKenyanPhone(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "0612345678", // not a valid Kenyan mobile prefix
    "25471234567", // too short
    "2547123456789", // too long
    "12345",
    "071234567a",
    "+44712345678",
    null,
    undefined,
    712345678,
  ])("rejects %p", (input) => {
    expect(normalizeKenyanPhone(input)).toBeNull();
  });

  it("masks phone numbers for logs", () => {
    expect(maskPhone("254712345678")).toBe("254****678");
  });
});

describe("validateStkPushInput", () => {
  const valid = {
    phone: "0712 345 678",
    amount: 100,
    accountRef: "INV-001",
    description: "Xelon deposit",
    idempotencyKey: "key-001",
  };

  it("normalizes a valid request", () => {
    expect(validateStkPushInput(valid)).toEqual({
      phone: "254712345678",
      amount: 100,
      accountRef: "INV-001",
      description: "Xelon deposit",
      idempotencyKey: "key-001",
    });
  });

  it.each([0, -1, 1.5, 250_001, "100", null, undefined, Number.NaN])(
    "rejects invalid amount %p",
    (amount) => {
      expect(() =>
        validateStkPushInput({ ...valid, amount }),
      ).toThrowError(PaymentError);
      try {
        validateStkPushInput({ ...valid, amount });
      } catch (error) {
        expect(error).toBeInstanceOf(PaymentError);
        expect((error as PaymentError).code).toBe("VALIDATION_ERROR");
        expect((error as PaymentError).details).toEqual({ field: "amount" });
      }
    },
  );

  it("accepts boundary amounts 1 and 250000", () => {
    expect(validateStkPushInput({ ...valid, amount: 1 }).amount).toBe(1);
    expect(validateStkPushInput({ ...valid, amount: 250_000 }).amount).toBe(
      250_000,
    );
  });

  it("rejects an invalid phone", () => {
    try {
      validateStkPushInput({ ...valid, phone: "12345" });
      throw new Error("expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(PaymentError);
      expect((error as PaymentError).code).toBe("VALIDATION_ERROR");
      expect((error as PaymentError).details).toEqual({ field: "phone" });
    }
  });

  it("requires accountRef, description, and idempotencyKey", () => {
    for (const field of [
      "accountRef",
      "description",
      "idempotencyKey",
    ] as const) {
      expect(() =>
        validateStkPushInput({ ...valid, [field]: "   " }),
      ).toThrowError(PaymentError);
    }
  });

  it("rejects non-object bodies and control characters", () => {
    expect(() => validateStkPushInput(null)).toThrowError(PaymentError);
    expect(() => validateStkPushInput([])).toThrowError(PaymentError);
    expect(() =>
      validateStkPushInput({ ...valid, accountRef: "INV\n001" }),
    ).toThrowError(PaymentError);
  });

  it("hashes normalized payloads consistently", () => {
    const a = validateStkPushInput(valid);
    const b = validateStkPushInput({ ...valid, phone: "+254712345678" });
    expect(hashStkPushPayload(a)).toBe(hashStkPushPayload(b));
    expect(
      hashStkPushPayload({ ...a, amount: a.amount + 1 }),
    ).not.toBe(hashStkPushPayload(a));
  });
});

describe("Daraja timestamp and password", () => {
  it("formats timestamps in East Africa Time", () => {
    expect(formatDarajaTimestamp(new Date("2026-01-15T10:20:30Z"))).toBe(
      "20260115132030",
    );
    expect(formatDarajaTimestamp(new Date("2026-12-31T22:05:09Z"))).toBe(
      "20270101010509",
    );
  });

  it("builds Base64(shortcode + passkey + timestamp)", () => {
    const timestamp = "20260115132030";
    const password = buildDarajaPassword(
      "174379",
      "test-passkey-value",
      timestamp,
    );
    expect(password).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(password, "base64").toString("utf8")).toBe(
      `174379test-passkey-value${timestamp}`,
    );
  });

  it("truncates Daraja limited fields", () => {
    expect(truncateForDaraja("  ABCDEFGHIJKLMNO  ", 12)).toBe("ABCDEFGHIJKL");
    expect(truncateForDaraja("Xelon deposit", 13)).toBe("Xelon deposit");
    expect(truncateForDaraja("Xelon deposit long", 13)).toBe("Xelon deposit");
  });
});
