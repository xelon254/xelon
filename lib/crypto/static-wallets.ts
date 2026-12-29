export const MIN_STATIC_CRYPTO_USD = 5;
export const MAX_STATIC_CRYPTO_USD = 10_000;
export const MAX_CRYPTO_QR_DATA_URL_LENGTH = 600_000;

export type StaticCryptoWalletCode = "usdt_trc20" | "usdc_polygon" | "btc";

export type StaticCryptoWalletMeta = {
  code: StaticCryptoWalletCode;
  asset: string;
  network: string;
  explorerTxBaseUrl: string;
};

export const STATIC_CRYPTO_WALLETS: readonly StaticCryptoWalletMeta[] = [
  {
    code: "usdt_trc20",
    asset: "USDT",
    network: "TRON (TRC-20)",
    explorerTxBaseUrl: "https://tronscan.org/#/transaction/",
  },
  {
    code: "usdc_polygon",
    asset: "USDC",
    network: "Polygon (PoS)",
    explorerTxBaseUrl: "https://polygonscan.com/tx/",
  },
  {
    code: "btc",
    asset: "BTC",
    network: "Bitcoin",
    explorerTxBaseUrl: "https://mempool.space/tx/",
  },
] as const;

const WALLET_BY_CODE = new Map(
  STATIC_CRYPTO_WALLETS.map((wallet) => [wallet.code, wallet]),
);

export function getStaticCryptoWalletMeta(
  code: string,
): StaticCryptoWalletMeta | null {
  return WALLET_BY_CODE.get(code as StaticCryptoWalletCode) ?? null;
}

export type StaticCryptoWalletOption = {
  id: string;
  code: string;
  asset: string;
  network: string;
  address: string;
  qrImage: string | null;
};

export type StaticCryptoDepositOptions = {
  enabled: boolean;
  wallets: StaticCryptoWalletOption[];
  minUsd: number;
  maxUsd: number;
};

export const DISABLED_STATIC_CRYPTO_OPTIONS: StaticCryptoDepositOptions = {
  enabled: false,
  wallets: [],
  minUsd: MIN_STATIC_CRYPTO_USD,
  maxUsd: MAX_STATIC_CRYPTO_USD,
};

const TX_HASH_DIRECT_PATTERN = /^(?:0x)?([0-9a-fA-F]{64})$/;
const TX_HASH_EMBEDDED_PATTERN =
  /(?:^|[^0-9a-fA-F])(?:0x)?([0-9a-fA-F]{64})(?:$|[^0-9a-fA-F])/;
const ASSET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,19}$/;
const NETWORK_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ()._/-]{1,63}$/;

/**
 * Accepts a bare 64-character transaction hash (0x optional) or a pasted block
 * explorer URL containing one. Returns lowercase hex without 0x, or "" if the
 * value does not contain a valid 32-byte transaction hash.
 */
export function normalizeCryptoTransactionHash(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const direct = trimmed.match(TX_HASH_DIRECT_PATTERN);
  if (direct) {
    return direct[1].toLowerCase();
  }
  if (!trimmed.includes("/")) {
    return "";
  }
  const embedded = trimmed.match(TX_HASH_EMBEDDED_PATTERN);
  return embedded ? embedded[1].toLowerCase() : "";
}

export function isValidCryptoQrDataUrl(value: string): boolean {
  return (
    value.length <= MAX_CRYPTO_QR_DATA_URL_LENGTH &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)
  );
}

/** Normalizes an admin-entered coin symbol/name, or returns "" if invalid. */
export function normalizeCryptoAsset(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim().replace(/\s+/g, " ");
  return ASSET_PATTERN.test(trimmed) ? trimmed.toUpperCase() : "";
}

/** Normalizes an admin-entered network name, or returns "" if invalid. */
export function normalizeCryptoNetwork(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim().replace(/\s+/g, " ");
  return NETWORK_PATTERN.test(trimmed) ? trimmed : "";
}

export type ExplorerTxBaseUrlResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

/**
 * Validates an optional explorer transaction URL prefix (the part before the
 * hash). Accepts an optional trailing `{tx}` placeholder and adds a trailing
 * slash when missing. Empty input becomes null.
 */
export function normalizeExplorerTxBaseUrl(
  value: unknown,
): ExplorerTxBaseUrlResult {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      error: "Explorer URL must be a valid https:// link.",
    };
  }
  let trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  trimmed = trimmed.replace(/\{tx\}$/i, "");
  if (
    trimmed.length > 300 ||
    /\s/.test(trimmed) ||
    !/^https:\/\/[^/\s]+/i.test(trimmed)
  ) {
    return {
      ok: false,
      error:
        "Explorer URL must start with https:// and contain no spaces (max 300 characters).",
    };
  }
  if (!/[\/?&=]$/.test(trimmed)) {
    trimmed += "/";
  }
  return { ok: true, value: trimmed };
}
