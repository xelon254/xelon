const DEFAULT_USD_TO_KES = 129;

function parseRate(raw: string | undefined): number {
  const parsed = Number.parseFloat(raw ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_USD_TO_KES;
}

/** Fixed display/accounting rate; override with NEXT_PUBLIC_USD_KES_RATE. */
export const USD_TO_KES_RATE = parseRate(process.env.NEXT_PUBLIC_USD_KES_RATE);

/** Smallest deposit accepted, expressed in USD. */
export const MIN_DEPOSIT_USD = 5;

/** Largest live M-Pesa deposit accepted per transaction, in KES. */
export const MAX_DEPOSIT_KES = 150_000;

/** The same minimum in KES, rounded up so it never falls below $5. */
export function minKesDeposit(): number {
  return Math.ceil(MIN_DEPOSIT_USD * USD_TO_KES_RATE);
}

export function kesFromUsd(usd: number): number {
  return usd * USD_TO_KES_RATE;
}

export function usdFromKes(kes: number): number {
  return Math.round((kes / USD_TO_KES_RATE) * 100) / 100;
}

export function formatKes(value: number, fractionDigits = 0): string {
  return `KES ${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value)}`;
}
