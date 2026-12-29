export const MIN_STATIC_CRYPTO_USD = 5;
export const MAX_STATIC_CRYPTO_USD = 10_000;
export const MAX_CRYPTO_QR_DATA_URL_LENGTH = 600_000;

export type StaticCryptoWalletCode =
  | "usdt_trc20"
  | "usdt_bep20"
  | "usdc_erc20"
  | "btc";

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
    code: "usdt_bep20",
    asset: "USDT",
    network: "BNB Smart Chain (BEP-20)",
    explorerTxBaseUrl: "https://bscscan.com/tx/",
  },
  {
    code: "usdc_erc20",
    asset: "USDC",
    network: "Ethereum (ERC-20)",
    explorerTxBaseUrl: "https://etherscan.io/tx/",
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
  code: StaticCryptoWalletCode;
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
