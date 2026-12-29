import { afterEach, describe, expect, it } from "vitest";

import { hashKycIdNumber } from "../../lib/kyc/id-hash";

const original = {
  KYC_ID_HASH_SECRET: process.env.KYC_ID_HASH_SECRET,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

afterEach(() => {
  if (original.KYC_ID_HASH_SECRET === undefined) {
    delete process.env.KYC_ID_HASH_SECRET;
  } else {
    process.env.KYC_ID_HASH_SECRET = original.KYC_ID_HASH_SECRET;
  }
  if (original.SUPABASE_SERVICE_ROLE_KEY === undefined) {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  } else {
    process.env.SUPABASE_SERVICE_ROLE_KEY =
      original.SUPABASE_SERVICE_ROLE_KEY;
  }
});

describe("hashKycIdNumber", () => {
  it("normalizes separators and produces a stable hex digest", () => {
    process.env.KYC_ID_HASH_SECRET = "test-secret";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const first = hashKycIdNumber("12-34 5678");
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(hashKycIdNumber("12345678")).toBe(first);
  });

  it("falls back to the service role key when no dedicated secret is set", () => {
    delete process.env.KYC_ID_HASH_SECRET;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";

    expect(hashKycIdNumber("12345678")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects missing secret configuration", () => {
    delete process.env.KYC_ID_HASH_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    expect(() => hashKycIdNumber("12345678")).toThrow(
      /KYC_ID_HASH_SECRET or SUPABASE_SERVICE_ROLE_KEY/,
    );
  });
});
