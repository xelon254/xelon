#!/usr/bin/env node
/**
 * Imports provider-sourced historical OHLCV candles into
 * public.historical_candles without touching the live worker candles.
 *
 *   node scripts/import-market-history.mjs --symbols BTCUSD,ETHUSD --years 3
 *   npm run history:import -- --symbols BTCUSD --timeframes H1,H4,D --years 5
 *
 * Requires the table from supabase/historical-market-data.sql and the same
 * Supabase env vars as the trading worker.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createClient } from "@supabase/supabase-js";

const DEFAULT_BASE_URL = "https://data-api.binance.vision";
const PAGE_LIMIT = 1000;
const UPSERT_BATCH_SIZE = 1000;
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_RETRIES = 6;

const TIMEFRAME_SECONDS = {
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D: 86400,
};

const PROVIDERS = {
  binance: {
    label: "Binance",
    instruments: {
      BTCUSD: "BTCUSDT",
      ETHUSD: "ETHUSDT",
    },
    intervals: {
      M1: "1m",
      M5: "5m",
      M15: "15m",
      M30: "30m",
      H1: "1h",
      H4: "4h",
      D: "1d",
    },
  },
};

function loadEnvFile(name) {
  try {
    const text = readFileSync(resolve(process.cwd(), name), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      if (process.env[key] !== undefined) continue;
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch {
    // File absent: rely on the process environment.
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

function usage() {
  console.log(`Usage: node scripts/import-market-history.mjs [options]

Options:
  --provider <name>     Provider adapter (default: binance)
  --symbols <list>      Existing app symbols, comma separated
                        (default: all provider-supported symbols)
  --timeframes <list>   M1,M5,M15,M30,H1,H4,D (default: all)
  --years <number>      Years of history ending now (default: 3)
  --end <YYYY-MM-DD>    End date (UTC); defaults to now
  --dry-run             Fetch and validate without writing to Supabase
  --help                Show this message

Supported provider instruments:
  binance: BTCUSD, ETHUSD`);
}

function parseArgs(argv) {
  const options = {
    provider: "binance",
    symbols: null,
    timeframes: null,
    years: 3,
    end: null,
    dryRun: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    const next = argv[index + 1];
    if (arg === "--provider" && next) {
      options.provider = next.toLowerCase();
      index += 1;
    } else if (arg === "--symbols" && next) {
      options.symbols = next.split(",");
      index += 1;
    } else if (arg === "--timeframes" && next) {
      options.timeframes = next.split(",");
      index += 1;
    } else if (arg === "--years" && next) {
      options.years = Number(next);
      index += 1;
    } else if (arg === "--end" && next) {
      options.end = next;
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`);
    }
  }
  if (!Number.isFinite(options.years) || options.years < 2) {
    throw new Error("--years must be a number of at least 2.");
  }
  if (options.end && !/^\d{4}-\d{2}-\d{2}$/.test(options.end)) {
    throw new Error("--end must use YYYY-MM-DD.");
  }
  return options;
}

function normalizeList(value) {
  return value
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
}

function unique(values) {
  return Array.from(new Set(values));
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function formatIso(ms) {
  return new Date(ms).toISOString();
}

async function fetchJson(url, attempt = 0) {
  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "User-Agent": "XelonMarketHistoryImporter/1.0" },
    });
  } catch (error) {
    if (attempt < MAX_RETRIES) {
      const delay = Math.min(30_000, 1000 * 2 ** attempt);
      await sleep(delay);
      return fetchJson(url, attempt + 1);
    }
    throw new Error(`Request failed: ${url} (${error?.message ?? error})`);
  }

  if (response.status === 429 || response.status === 418 || response.status >= 500) {
    if (attempt < MAX_RETRIES) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(30_000, 1000 * 2 ** attempt);
      await sleep(delay);
      return fetchJson(url, attempt + 1);
    }
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Provider returned HTTP ${response.status} for ${url}${body ? `: ${body.slice(0, 180)}` : ""}`,
    );
  }
  return response.json();
}

function parseKline({
  kline,
  symbol,
  interval,
  source,
  provider,
  intervalMs,
  nowMs,
}) {
  if (!Array.isArray(kline) || kline.length < 7) {
    throw new Error(`${provider} returned a malformed kline for ${symbol} ${interval}.`);
  }
  const openTime = Number(kline[0]);
  const closeTime = Number(kline[6]);
  if (!Number.isFinite(openTime) || !Number.isFinite(closeTime)) {
    throw new Error(`${provider} returned an invalid timestamp for ${symbol} ${interval}.`);
  }
  if (closeTime > nowMs) {
    return null;
  }
  const open = Number(kline[1]);
  const high = Number(kline[2]);
  const low = Number(kline[3]);
  const close = Number(kline[4]);
  const volume = Number(kline[5]);
  const prices = [open, high, low, close];
  if (
    !prices.every((value) => Number.isFinite(value) && value > 0) ||
    !Number.isFinite(volume) ||
    volume < 0 ||
    high < Math.max(open, close) ||
    low > Math.min(open, close) ||
    high < low
  ) {
    throw new Error(
      `${provider} returned invalid OHLCV for ${symbol} ${interval} at ${formatIso(openTime)}.`,
    );
  }
  if (openTime % intervalMs !== 0) {
    throw new Error(
      `${provider} returned an unaligned ${symbol} ${interval} timestamp at ${formatIso(openTime)}.`,
    );
  }
  return {
    symbol,
    interval,
    open_time: formatIso(openTime),
    open,
    high,
    low,
    close,
    volume,
    source,
  };
}

async function importTimeframe({
  supabase,
  provider,
  baseUrl,
  symbol,
  providerSymbol,
  interval,
  providerInterval,
  startMs,
  endMs,
  nowMs,
  dryRun,
}) {
  const intervalMs = TIMEFRAME_SECONDS[interval] * 1000;
  const source = provider;
  let cursor = Math.floor(startMs / intervalMs) * intervalMs;
  let fetched = 0;
  let inserted = 0;
  let skippedOpen = 0;
  let gaps = 0;
  let previousOpenTime = null;
  let firstOpenTime = null;
  let lastOpenTime = null;
  let lastReported = 0;

  while (cursor <= endMs) {
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: providerInterval,
      startTime: String(cursor),
      endTime: String(endMs),
      limit: String(PAGE_LIMIT),
    });
    const klines = await fetchJson(
      `${baseUrl}/api/v3/klines?${params.toString()}`,
    );
    if (!Array.isArray(klines)) {
      throw new Error(
        `${provider} returned an unexpected payload for ${symbol} ${interval}.`,
      );
    }
    if (klines.length === 0) {
      break;
    }

    const rows = [];
    let pageLastOpen = cursor - 1;
    for (const kline of klines) {
      const openTime = Number(kline[0]);
      if (Number.isFinite(openTime) && openTime > pageLastOpen) {
        pageLastOpen = openTime;
      }
      const row = parseKline({
        kline,
        symbol,
        interval,
        source,
        provider,
        intervalMs,
        nowMs,
      });
      if (!row) {
        skippedOpen += 1;
        continue;
      }
      const rowMs = new Date(row.open_time).getTime();
      if (previousOpenTime !== null) {
        if (rowMs === previousOpenTime) {
          continue;
        }
        if (rowMs < previousOpenTime) {
          throw new Error(
            `${provider} returned out-of-order bars for ${symbol} ${interval}.`,
          );
        }
        if (rowMs - previousOpenTime > intervalMs) {
          gaps += 1;
        }
      }
      previousOpenTime = rowMs;
      if (firstOpenTime === null) {
        firstOpenTime = rowMs;
      }
      lastOpenTime = rowMs;
      rows.push(row);
    }
    fetched += rows.length;

    if (!dryRun && rows.length > 0) {
      for (let index = 0; index < rows.length; index += UPSERT_BATCH_SIZE) {
        const batch = rows.slice(index, index + UPSERT_BATCH_SIZE);
        const { error } = await supabase
          .from("historical_candles")
          .upsert(batch, { onConflict: "symbol,interval,open_time" });
        if (error) {
          throw new Error(
            `Supabase upsert failed for ${symbol} ${interval}: ${error.message}`,
          );
        }
      }
      inserted += rows.length;
    }

    if (fetched - lastReported >= 100_000) {
      lastReported = fetched;
      console.log(
        `[history] ${symbol} ${interval}: ${fetched.toLocaleString()} bars` +
          (lastOpenTime ? ` through ${formatIso(lastOpenTime)}` : ""),
      );
    }

    if (klines.length < PAGE_LIMIT) {
      break;
    }
    if (!Number.isFinite(pageLastOpen) || pageLastOpen < cursor) {
      throw new Error(
        `${provider} pagination stalled for ${symbol} ${interval}.`,
      );
    }
    const nextCursor = pageLastOpen + intervalMs;
    if (nextCursor <= cursor) {
      throw new Error(
        `${provider} pagination did not advance for ${symbol} ${interval}.`,
      );
    }
    cursor = nextCursor;
  }

  return {
    symbol,
    interval,
    fetched,
    inserted,
    skippedOpen,
    gaps,
    firstOpenTime,
    lastOpenTime,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const providerName = options.provider;
  const provider = PROVIDERS[providerName];
  if (!provider) {
    throw new Error(`Unsupported provider: ${providerName}`);
  }

  const availableSymbols = Object.keys(provider.instruments);
  const symbols = unique(
    options.symbols ? normalizeList(options.symbols) : availableSymbols,
  );
  for (const symbol of symbols) {
    if (!provider.instruments[symbol]) {
      throw new Error(
        `${provider.label} does not have a genuine OHLCV source for ${symbol}. ` +
          `Supported symbols: ${availableSymbols.join(", ")}.`,
      );
    }
  }

  const allTimeframes = Object.keys(TIMEFRAME_SECONDS);
  const timeframes = options.timeframes
    ? unique(normalizeList(options.timeframes))
    : allTimeframes;
  for (const timeframe of timeframes) {
    if (!TIMEFRAME_SECONDS[timeframe]) {
      throw new Error(
        `Unsupported timeframe: ${timeframe}. Expected ${allTimeframes.join(", ")}.`,
      );
    }
    if (!provider.intervals[timeframe]) {
      throw new Error(
        `${provider.label} does not provide the ${timeframe} timeframe.`,
      );
    }
  }

  const nowMs = Date.now();
  const endMs = options.end
    ? Date.parse(`${options.end}T23:59:59.999Z`)
    : nowMs;
  if (!Number.isFinite(endMs)) {
    throw new Error("Invalid --end date.");
  }
  if (endMs > nowMs) {
    throw new Error("--end cannot be in the future.");
  }
  const startMs = Math.floor(endMs - options.years * 365.25 * 86400 * 1000);
  const baseUrl = process.env.BINANCE_BASE_URL || DEFAULT_BASE_URL;

  console.log(
    `[history] ${provider.label} import: ${symbols.join(", ")} · ` +
      `${timeframes.join(", ")} · ${options.years} years ` +
      `(${formatIso(startMs)} -> ${formatIso(endMs)})` +
      (options.dryRun ? " · dry run" : ""),
  );

  let supabase = null;
  if (!options.dryRun) {
    const SUPABASE_URL =
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error(
        "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
      );
    }
    supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await supabase
      .from("historical_candles")
      .select("symbol")
      .limit(1);
    if (error) {
      throw new Error(
        `public.historical_candles is unavailable (${error.message}). ` +
          "Apply supabase/historical-market-data.sql first.",
      );
    }
  }

  const summary = [];
  for (const symbol of symbols) {
    const providerSymbol = provider.instruments[symbol];
    for (const interval of timeframes) {
      const result = await importTimeframe({
        supabase,
        provider: providerName,
        baseUrl,
        symbol,
        providerSymbol,
        interval,
        providerInterval: provider.intervals[interval],
        startMs,
        endMs,
        nowMs,
        dryRun: options.dryRun,
      });
      summary.push(result);
      console.log(
        `[history] ${symbol} ${interval}: ${options.dryRun ? "fetched" : "upserted"} ` +
          `${result.fetched.toLocaleString()} bars` +
          (result.firstOpenTime
            ? ` (${formatIso(result.firstOpenTime)} -> ${formatIso(result.lastOpenTime)})`
            : " (no closed bars)") +
          (result.gaps ? ` · ${result.gaps} gaps` : "") +
          (result.skippedOpen ? ` · ${result.skippedOpen} open bars skipped` : ""),
      );
    }
  }

  const total = summary.reduce(
    (accumulator, item) =>
      accumulator + (options.dryRun ? item.fetched : item.inserted),
    0,
  );
  const gapTotal = summary.reduce((accumulator, item) => accumulator + item.gaps, 0);
  console.log(
    `[history] done: ${total.toLocaleString()} bars ` +
      `${options.dryRun ? "validated" : "written"} across ` +
      `${summary.length} symbol/timeframe pairs` +
      (gapTotal ? ` (${gapTotal} provider gaps preserved)` : ""),
  );
}

main().catch((error) => {
  console.error(`[history] ${error?.message ?? error}`);
  process.exit(1);
});
