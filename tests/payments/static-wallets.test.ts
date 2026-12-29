import { describe, expect, it } from "vitest";

import {
  DISABLED_STATIC_CRYPTO_OPTIONS,
  MAX_CRYPTO_QR_DATA_URL_LENGTH,
  STATIC_CRYPTO_WALLETS,
  getStaticCryptoWalletMeta,
  isValidCryptoQrDataUrl,
  normalizeCryptoTransactionHash,
} from "../../lib/crypto/static-wallets";

const VALID_HASH =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("static crypto wallet catalog", () => {
  it("lists the four supported asset/network pairs", () => {
    expect(STATIC_CRYPTO_WALLETS.map((wallet) => wallet.code)).toEqual([
      "usdt_trc20",
      "usdt_bep20",
      "usdc_erc20",
      "btc",
    ]);
  });

  it("looks up explorer metadata by code", () => {
    expect(getStaticCryptoWalletMeta("usdt_trc20")?.explorerTxBaseUrl).toBe(
      "https://tronscan.org/#/transaction/",
    );
    expect(getStaticCryptoWalletMeta("btc")?.network).toBe("Bitcoin");
    expect(getStaticCryptoWalletMeta("unknown")).toBeNull();
  });

  it("starts disabled until wallets are configured", () => {
    expect(DISABLED_STATIC_CRYPTO_OPTIONS.enabled).toBe(false);
    expect(DISABLED_STATIC_CRYPTO_OPTIONS.wallets).toEqual([]);
  });
});

describe("normalizeCryptoTransactionHash", () => {
  it("accepts a bare 64-character hash in either case", () => {
    expect(normalizeCryptoTransactionHash(VALID_HASH.toUpperCase())).toBe(
      VALID_HASH,
    );
  });

  it("accepts an optional 0x prefix and strips it", () => {
    expect(normalizeCryptoTransactionHash(`0x${VALID_HASH}`)).toBe(VALID_HASH);
  });

  it("extracts a hash from a pasted explorer URL", () => {
    expect(
      normalizeCryptoTransactionHash(
        `https://etherscan.io/tx/0x${VALID_HASH}?tab=overview`,
      ),
    ).toBe(VALID_HASH);
    expect(
      normalizeCryptoTransactionHash(`  https://bscscan.com/tx/${VALID_HASH}  `),
    ).toBe(VALID_HASH);
  });

  it("rejects empty, short, or non-hex values", () => {
    expect(normalizeCryptoTransactionHash("")).toBe("");
    expect(normalizeCryptoTransactionHash("   ")).toBe("");
    expect(normalizeCryptoTransactionHash("abc123")).toBe("");
    expect(normalizeCryptoTransactionHash(`${VALID_HASH}zz`)).toBe("");
    expect(normalizeCryptoTransactionHash(null)).toBe("");
    expect(normalizeCryptoTransactionHash(123)).toBe("");
  });
});

describe("isValidCryptoQrDataUrl", () => {
  it("accepts png, jpeg, and webp base64 data URLs", () => {
    expect(isValidCryptoQrDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      true,
    );
    expect(isValidCryptoQrDataUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(isValidCryptoQrDataUrl("data:image/webp;base64,UklGRg==")).toBe(true);
  });

  it("rejects other formats, scripts, and oversized values", () => {
    expect(isValidCryptoQrDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(
      false,
    );
    expect(isValidCryptoQrDataUrl("javascript:alert(1)")).toBe(false);
    expect(isValidCryptoQrDataUrl("https://example.com/qr.png")).toBe(false);
    expect(
      isValidCryptoQrDataUrl(
        `data:image/png;base64,${"A".repeat(MAX_CRYPTO_QR_DATA_URL_LENGTH)}`,
      ),
    ).toBe(false);
  });
});
