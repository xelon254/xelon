export type CryptoCurrencyMeta = {
  code: string;
  label: string;
  network: string;
};

const KNOWN_CURRENCIES: Record<string, { label: string; network: string }> = {
  usdttrc20: { label: "USDT", network: "TRON (TRC-20)" },
  usdterc20: { label: "USDT", network: "Ethereum (ERC-20)" },
  usdtbsc: { label: "USDT", network: "BNB Smart Chain (BEP-20)" },
  usdtmatic: { label: "USDT", network: "Polygon" },
  usdc: { label: "USDC", network: "Ethereum (ERC-20)" },
  usdcsol: { label: "USDC", network: "Solana" },
  btc: { label: "Bitcoin", network: "Bitcoin" },
  eth: { label: "Ethereum", network: "Ethereum" },
  ltc: { label: "Litecoin", network: "Litecoin" },
  trx: { label: "TRON", network: "TRON" },
  sol: { label: "Solana", network: "Solana" },
  xrp: { label: "XRP", network: "XRP Ledger" },
  doge: { label: "Dogecoin", network: "Dogecoin" },
};

export const DEFAULT_CRYPTO_CURRENCIES = ["usdttrc20", "usdc"] as const;

export function describeCryptoCurrency(code: string): CryptoCurrencyMeta {
  const normalized = code.trim().toLowerCase();
  const known = KNOWN_CURRENCIES[normalized];
  return {
    code: normalized,
    label: known?.label ?? normalized.toUpperCase(),
    network: known?.network ?? "its native network",
  };
}

export type CryptoDepositOptions = {
  enabled: boolean;
  currencies: CryptoCurrencyMeta[];
  minUsd: number;
  maxUsd: number;
};
