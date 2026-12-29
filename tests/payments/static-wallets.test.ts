import { describe, expect, it } from "vitest";

import {
  DISABLED_STATIC_CRYPTO_OPTIONS,
  MAX_CRYPTO_QR_DATA_URL_LENGTH,
  STATIC_CRYPTO_WALLETS,
  getStaticCryptoWalletMeta,
  isValidCryptoQrDataUrl,
  normalizeCryptoAsset,
  normalizeCryptoNetwork,
  normalizeCryptoTransactionHash,
  normalizeExplorerTxBaseUrl,
} from "../../lib/crypto/static-wallets";

const VALID_HASH =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("static crypto wallet catalog", () => {
  it("lists the three built-in asset/network pairs", () => {
    expect(STATIC_CRYPTO_WALLETS.map((wallet) => wallet.code)).toEqual([
      "usdt_trc20",
      "usdc_polygon",
      "btc",
    ]);
  });

  it("uses USDC on Polygon (PoS) instead of ERC-20 / BEP-20", () => {
    expect(getStaticCryptoWalletMeta("usdc_polygon")).toEqual({
      code: "usdc_polygon",
      asset: "USDC",
      network: "Polygon (PoS)",
      explorerTxBaseUrl: "https://polygonscan.com/tx/",
    });
    expect(getStaticCryptoWalletMeta("usdc_erc20")).toBeNull();
    expect(getStaticCryptoWalletMeta("usdt_bep20")).toBeNull();
  });

  it("looks up explorer metadata by code", () => {
    expect(getStaticCryptoWalletMeta("usdt_trc20")?.explorerTxBaseUrl).toBe(
      "https://tronscan.org/#/transaction/",
    );
    expect(getStaticCryptoWalletMeta("btc")?.explorerTxBaseUrl).toBe(
      "https://mempool.space/tx/",
    );
    expect(getStaticCryptoWalletMeta("btc")?.network).toBe("Bitcoin");
    expect(getStaticCryptoWalletMeta("unknown")).toBeNull();
  });

  it("starts disabled until wallets are configured", () => {
    expect(DISABLED_STATIC_CRYPTO_OPTIONS.enabled).toBe(false);
    expect(DISABLED_STATIC_CRYPTO_OPTIONS.wallets).toEqual([]);
  });
});

describe("normalizeCryptoAsset", () => {
  it("trims, collapses spaces, and uppercases symbols", () => {
    expect(normalizeCryptoAsset("  sol ")).toBe("SOL");
    expect(normalizeCryptoAsset("usd   coin")).toBe("USD COIN");
    expect(normalizeCryptoAsset("a".repeat(20))).toBe("A".repeat(20));
  });

  it("rejects empty, overly long, or unsafe values", () => {
    expect(normalizeCryptoAsset("")).toBe("");
    expect(normalizeCryptoAsset("   ")).toBe("");
    expect(normalizeCryptoAsset("a".repeat(21))).toBe("");
    expect(normalizeCryptoAsset("USDT<script>")).toBe("");
    expect(normalizeCryptoAsset(null)).toBe("");
    expect(normalizeCryptoAsset(42)).toBe("");
  });
});

describe("normalizeCryptoNetwork", () => {
  it("trims and collapses spaces while preserving casing", () => {
    expect(normalizeCryptoNetwork("  Polygon   (PoS) ")).toBe("Polygon (PoS)");
    expect(normalizeCryptoNetwork("Arbitrum One")).toBe("Arbitrum One");
    expect(normalizeCryptoNetwork("A".repeat(64))).toBe("A".repeat(64));
  });

  it("rejects empty, too short, too long, or unsafe values", () => {
    expect(normalizeCryptoNetwork("")).toBe("");
    expect(normalizeCryptoNetwork("A")).toBe("");
    expect(normalizeCryptoNetwork("A".repeat(65))).toBe("");
    expect(normalizeCryptoNetwork("Polygon <PoS>")).toBe("");
    expect(normalizeCryptoNetwork(undefined)).toBe("");
  });
});

describe("normalizeExplorerTxBaseUrl", () => {
  it("treats empty values as no explorer link", () => {
    expect(normalizeExplorerTxBaseUrl(null)).toEqual({ ok: true, value: null });
    expect(normalizeExplorerTxBaseUrl(undefined)).toEqual({
      ok: true,
      value: null,
    });
    expect(normalizeExplorerTxBaseUrl("   ")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("accepts https prefixes and adds a trailing slash when missing", () => {
    expect(normalizeExplorerTxBaseUrl("https://polygonscan.com/tx/")).toEqual({
      ok: true,
      value: "https://polygonscan.com/tx/",
    });
    expect(normalizeExplorerTxBaseUrl(" https://etherscan.io/tx ")).toEqual({
      ok: true,
      value: "https://etherscan.io/tx/",
    });
    expect(
      normalizeExplorerTxBaseUrl("https://etherscan.io/tx/{tx}"),
    ).toEqual({
      ok: true,
      value: "https://etherscan.io/tx/",
    });
    expect(normalizeExplorerTxBaseUrl("https://example.com/tx?hash=")).toEqual({
      ok: true,
      value: "https://example.com/tx?hash=",
    });
  });

  it("rejects non-https, spaced, or overly long values", () => {
    expect(normalizeExplorerTxBaseUrl("http://polygonscan.com/tx/").ok).toBe(
      false,
    );
    expect(normalizeExplorerTxBaseUrl("https://polygonscan.com/tx /").ok).toBe(
      false,
    );
    expect(
      normalizeExplorerTxBaseUrl(`https://example.com/${"a".repeat(300)}`).ok,
    ).toBe(false);
    expect(normalizeExplorerTxBaseUrl(123).ok).toBe(false);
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
