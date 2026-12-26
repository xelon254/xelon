// MOCK — replace with a real market-data feed.
// Prices are illustrative and do not represent live quotes from any venue.

export type MarketCategory = "Forex" | "Metals" | "Crypto" | "Synthetics";

export type Instrument = {
  symbol: string;
  name: string;
  category: MarketCategory;
  /** Reference bid used to seed the simulated feed. */
  bid: number;
  /** Absolute spread between bid and ask, in quote currency. */
  spread: number;
  /** Simulated 24h change at seed time. */
  changePct: number;
  /** Decimal places used to display the quote. */
  precision: number;
  /** Typical random-walk step for the simulated feed. */
  tick: number;
  /** Units per 1.00 lot. */
  contractSize: number;
  /** Price movement that counts as one pip. */
  pipSize: number;
  /** Priced by the internal simulation because no live venue feed exists yet. */
  simulated?: boolean;
};

export const instruments: Instrument[] = [
  {
    symbol: "EURUSD",
    name: "Euro / US Dollar",
    category: "Forex",
    bid: 1.08425,
    spread: 0,
    changePct: 0.11,
    precision: 5,
    tick: 0.00004,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "GBPUSD",
    name: "Pound / US Dollar",
    category: "Forex",
    bid: 1.27184,
    spread: 0,
    changePct: -0.08,
    precision: 5,
    tick: 0.00005,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "USDJPY",
    name: "US Dollar / Yen",
    category: "Forex",
    bid: 151.422,
    spread: 0,
    changePct: 0.23,
    precision: 3,
    tick: 0.006,
    contractSize: 100000,
    pipSize: 0.01,
  },
  {
    symbol: "AUDUSD",
    name: "Australian Dollar / US Dollar",
    category: "Forex",
    bid: 0.65842,
    spread: 0,
    changePct: 0.06,
    precision: 5,
    tick: 0.00004,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "USDCAD",
    name: "US Dollar / Canadian Dollar",
    category: "Forex",
    bid: 1.36712,
    spread: 0,
    changePct: 0.14,
    precision: 5,
    tick: 0.00005,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "USDCHF",
    name: "US Dollar / Swiss Franc",
    category: "Forex",
    bid: 0.88514,
    spread: 0,
    changePct: -0.05,
    precision: 5,
    tick: 0.00004,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "NZDUSD",
    name: "New Zealand Dollar / US Dollar",
    category: "Forex",
    bid: 0.60428,
    spread: 0,
    changePct: 0.09,
    precision: 5,
    tick: 0.00004,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "EURGBP",
    name: "Euro / Pound",
    category: "Forex",
    bid: 0.85248,
    spread: 0,
    changePct: 0.18,
    precision: 5,
    tick: 0.00004,
    contractSize: 100000,
    pipSize: 0.0001,
  },
  {
    symbol: "EURJPY",
    name: "Euro / Yen",
    category: "Forex",
    bid: 164.182,
    spread: 0,
    changePct: 0.31,
    precision: 3,
    tick: 0.007,
    contractSize: 100000,
    pipSize: 0.01,
  },
  {
    symbol: "GBPJPY",
    name: "Pound / Yen",
    category: "Forex",
    bid: 192.564,
    spread: 0,
    changePct: 0.27,
    precision: 3,
    tick: 0.009,
    contractSize: 100000,
    pipSize: 0.01,
  },
  {
    symbol: "XAUUSD",
    name: "Gold / US Dollar",
    category: "Metals",
    bid: 2418.32,
    spread: 0,
    changePct: 0.42,
    precision: 2,
    tick: 0.14,
    contractSize: 100,
    pipSize: 0.1,
  },
  {
    symbol: "XAGUSD",
    name: "Silver / US Dollar",
    category: "Metals",
    bid: 30.42,
    spread: 0,
    changePct: -0.31,
    precision: 3,
    tick: 0.008,
    contractSize: 100,
    pipSize: 0.01,
  },
  {
    symbol: "BTCUSD",
    name: "Bitcoin / US Dollar",
    category: "Crypto",
    bid: 97500,
    spread: 0,
    changePct: 1.35,
    precision: 2,
    tick: 25,
    contractSize: 1,
    pipSize: 1,
  },
  {
    symbol: "ETHUSD",
    name: "Ethereum / US Dollar",
    category: "Crypto",
    bid: 3420.4,
    spread: 0,
    changePct: 0.94,
    precision: 2,
    tick: 1.5,
    contractSize: 1,
    pipSize: 0.1,
  },
  {
    symbol: "R_10",
    name: "Volatility 10 Index",
    category: "Synthetics",
    bid: 6854.21,
    spread: 0,
    changePct: 0.72,
    precision: 2,
    tick: 1.2,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "R_25",
    name: "Volatility 25 Index",
    category: "Synthetics",
    bid: 2713.44,
    spread: 0,
    changePct: -0.35,
    precision: 2,
    tick: 0.8,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "R_50",
    name: "Volatility 50 Index",
    category: "Synthetics",
    bid: 245.113,
    spread: 0,
    changePct: 0.51,
    precision: 3,
    tick: 0.05,
    contractSize: 1,
    pipSize: 0.001,
  },
  {
    symbol: "R_75",
    name: "Volatility 75 Index",
    category: "Synthetics",
    bid: 94821.7,
    spread: 0,
    changePct: -0.84,
    precision: 2,
    tick: 40,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "1HZ75V",
    name: "Volatility 75 (1s) Index",
    category: "Synthetics",
    bid: 94821.7,
    spread: 0,
    changePct: -0.84,
    precision: 2,
    tick: 40,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "R_100",
    name: "Volatility 100 Index",
    category: "Synthetics",
    bid: 1712.05,
    spread: 0,
    changePct: 1.12,
    precision: 2,
    tick: 0.6,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "VOL_30",
    name: "Volatility 30 Index",
    category: "Synthetics",
    bid: 3240.5,
    spread: 0,
    changePct: 0.21,
    precision: 2,
    tick: 2.4,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "VOL_55",
    name: "Volatility 55 Index",
    category: "Synthetics",
    bid: 14520.8,
    spread: 0,
    changePct: -0.36,
    precision: 2,
    tick: 7,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "VOL_70",
    name: "Volatility 70 Index",
    category: "Synthetics",
    bid: 41260.3,
    spread: 0,
    changePct: 0.58,
    precision: 2,
    tick: 18,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "VOL_80",
    name: "Volatility 80 Index",
    category: "Synthetics",
    bid: 68250.4,
    spread: 0,
    changePct: 0.34,
    precision: 2,
    tick: 30,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "VOL_88",
    name: "Volatility 88 Index",
    category: "Synthetics",
    bid: 52140.2,
    spread: 0,
    changePct: -0.47,
    precision: 2,
    tick: 35,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "VOL_90",
    name: "Volatility 90 Index",
    category: "Synthetics",
    bid: 26410.6,
    spread: 0,
    changePct: -0.19,
    precision: 2,
    tick: 14,
    contractSize: 1,
    pipSize: 0.01,
    simulated: true,
  },
  {
    symbol: "BOOM1000",
    name: "Boom 1000 Index",
    category: "Synthetics",
    bid: 10875.4,
    spread: 0,
    changePct: 0.66,
    precision: 2,
    tick: 6,
    contractSize: 1,
    pipSize: 0.01,
  },
  {
    symbol: "CRASH500",
    name: "Crash 500 Index",
    category: "Synthetics",
    bid: 5230.8,
    spread: 0,
    changePct: -0.58,
    precision: 2,
    tick: 3,
    contractSize: 1,
    pipSize: 0.01,
  },
];

export const watchlistSymbols = instruments.map((instrument) => instrument.symbol);

export const tickerSymbols = watchlistSymbols;

export function getInstrument(symbol: string): Instrument {
  const instrument = instruments.find((item) => item.symbol === symbol);
  if (!instrument) {
    throw new Error(`Unknown instrument: ${symbol}`);
  }
  return instrument;
}

export function isKnownSymbol(symbol: string | null | undefined): boolean {
  return Boolean(symbol) && instruments.some((item) => item.symbol === symbol);
}

export function getInitialChangePct(symbol: string): number {
  return getInstrument(symbol).changePct;
}

/**
 * Deriv tick-symbol prefix used when streaming live quotes. Forex and metals
 * use `frx`, crypto uses `cry`, and synthetic indices use their raw symbol.
 */
export function derivSymbolFor(instrument: Instrument): string {
  if (instrument.category === "Synthetics") {
    return instrument.symbol;
  }
  if (instrument.category === "Crypto") {
    return `cry${instrument.symbol}`;
  }
  return `frx${instrument.symbol}`;
}

export function instrumentFromDerivSymbol(value: string): Instrument | null {
  const direct = instruments.find((item) => item.symbol === value);
  if (direct) {
    return direct;
  }
  if (value.startsWith("frx") || value.startsWith("cry")) {
    const code = value.slice(3);
    return instruments.find((item) => item.symbol === code) ?? null;
  }
  return null;
}
