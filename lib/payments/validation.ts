import { createHash } from "node:crypto";

import { validationError } from "./errors";
import { normalizeKenyanPhone } from "./phone";
import type { NormalizedStkPushRequest } from "./types";

export const MIN_AMOUNT_KES = 1;
export const MAX_AMOUNT_KES = 250_000;
export const MAX_ACCOUNT_REF_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 100;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function readBoundedString(
  value: unknown,
  field: string,
  label: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    throw validationError(`${label} is required.`, field);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw validationError(`${label} is required.`, field);
  }
  if (trimmed.length > maxLength) {
    throw validationError(
      `${label} must be at most ${maxLength} characters.`,
      field,
    );
  }
  if (hasControlCharacters(trimmed)) {
    throw validationError(`${label} contains invalid characters.`, field);
  }
  return trimmed;
}

export function validateStkPushInput(raw: unknown): NormalizedStkPushRequest {
  if (!isRecord(raw)) {
    throw validationError("Request body must be a JSON object.");
  }

  const phone = normalizeKenyanPhone(raw.phone);
  if (!phone) {
    throw validationError(
      "Enter a valid Kenyan phone number (e.g. 2547XXXXXXXX or 07XXXXXXXX).",
      "phone",
    );
  }

  if (
    typeof raw.amount !== "number" ||
    !Number.isInteger(raw.amount) ||
    raw.amount < MIN_AMOUNT_KES ||
    raw.amount > MAX_AMOUNT_KES
  ) {
    throw validationError(
      `Amount must be an integer between ${MIN_AMOUNT_KES} and ${MAX_AMOUNT_KES} KES.`,
      "amount",
    );
  }

  const accountRef = readBoundedString(
    raw.accountRef,
    "accountRef",
    "accountRef",
    MAX_ACCOUNT_REF_LENGTH,
  );
  const description = readBoundedString(
    raw.description,
    "description",
    "description",
    MAX_DESCRIPTION_LENGTH,
  );
  const idempotencyKey = readBoundedString(
    raw.idempotencyKey,
    "idempotencyKey",
    "idempotencyKey",
    MAX_IDEMPOTENCY_KEY_LENGTH,
  );

  return {
    phone,
    amount: raw.amount,
    accountRef,
    description,
    idempotencyKey,
  };
}

/**
 * Stable SHA-256 of the normalized request fields. The idempotency key is not
 * included; formatting differences (spaces in a phone number, surrounding
 * whitespace) hash the same.
 */
export function hashStkPushPayload(
  input: Pick<
    NormalizedStkPushRequest,
    "phone" | "amount" | "accountRef" | "description"
  >,
): string {
  const canonical = JSON.stringify({
    phone: input.phone,
    amount: input.amount,
    accountRef: input.accountRef,
    description: input.description,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
