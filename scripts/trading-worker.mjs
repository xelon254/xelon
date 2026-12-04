#!/usr/bin/env node
/**
 * Xelon Market — live trading worker.
 *
 * Streams Deriv ticks, writes the latest bid/ask to public.market_quotes and
 * asks Postgres to fill pending orders, apply take-profits/stop-losses and run
 * the stop-out rule. Needs NEXT_PUBLIC_SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY (from .env.local / .env or the environment).
 *
 *   node scripts/trading-worker.mjs
 *   pm2 start scripts/trading-worker.mjs --name xelon-worker
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createClient } from "@supabase/supabase-js";

// Deriv's public market-data WebSocket (no auth or app id required).
const DERIV_WS_URL =
  process.env.DERIV_WS_URL ??
  "wss://api.derivws.com/trading/v1/options/ws/public";
const TICK_FLUSH_MS = 2000;
const INSTRUMENT_REFRESH_MS = 10 * 60 * 1000;
const MAX_BACKOFF_MS = 30_000;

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

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error(
    "[worker] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** @type {Map<string, {symbol: string, deriv: string, spread: number, precision: number}>} */
const instruments = new Map();
const firstBid = new Map();
const latest = new Map();
const subs = new Map(); // deriv symbol -> symbol

function derivSymbolFor(category, symbol) {
  if (category === "Synthetics") return symbol;
  if (category === "Crypto") return `cry${symbol}`;
  return `frx${symbol}`;
}

function round(value, precision) {
  return Number(value.toFixed(precision));
}

async function loadInstruments() {
  const { data, error } = await supabase
    .from("instruments")
    .select("symbol, category, spread, precision");

  if (error) {
    console.error("[worker] instruments:", error.message);
    return false;
  }

  instruments.clear();
  subs.clear();
  for (const row of data ?? []) {
    const deriv = derivSymbolFor(row.category, row.symbol);
    instruments.set(row.symbol, {
      symbol: row.symbol,
      deriv,
      spread: Number(row.spread ?? 0),
      precision: Number(row.precision ?? 5),
    });
    subs.set(deriv, row.symbol);
  }
  console.log(`[worker] ${instruments.size} instruments loaded`);
  return true;
}

let socket = null;
let failures = 0;
let reconnectTimer = null;
let stopped = false;
let flushTimer = null;
const loggedErrors = new Set();

function connect() {
  if (stopped) return;

  console.log("[worker] connecting to Deriv");
  let ws;
  try {
    ws = new WebSocket(DERIV_WS_URL);
  } catch (error) {
    console.error("[worker] socket:", error.message);
    scheduleReconnect();
    return;
  }
  socket = ws;

  ws.onopen = () => {
    failures = 0;
    loggedErrors.clear();
    console.log("[worker] connected");
    // Deriv subscribes one symbol per ticks request.
    for (const deriv of subs.keys()) {
      ws.send(JSON.stringify({ ticks: deriv, subscribe: 1 }));
    }
  };

  ws.onmessage = (event) => {
    let payload;
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (payload?.error) {
      const code = payload.error.code ?? "unknown_error";
      if (!loggedErrors.has(code)) {
        loggedErrors.add(code);
        console.error(`[worker] deriv: ${payload.error.message ?? code}`);
      }
      return;
    }
    const tick = payload?.tick;
    if (!tick || typeof tick.symbol !== "string" || typeof tick.quote !== "number") {
      return;
    }
    const symbol = subs.get(tick.symbol);
    if (!symbol) return;
    const meta = instruments.get(symbol);
    if (!meta) return;

    const bid = tick.quote;
    if (!firstBid.has(symbol)) firstBid.set(symbol, bid);
    const first = firstBid.get(symbol) || bid;
    latest.set(symbol, {
      symbol,
      bid: round(bid, meta.precision),
      ask: round(bid + meta.spread, meta.precision),
      change_pct: first > 0 ? Number((((bid - first) / first) * 100).toFixed(3)) : 0,
      updated_at: new Date().toISOString(),
    });
  };

  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      // ignore
    }
  };

  ws.onclose = () => {
    if (socket === ws) socket = null;
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (stopped) return;
  failures += 1;
  const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures - 1, 5));
  console.warn(`[worker] reconnecting in ${delay}ms`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

async function flush() {
  if (latest.size === 0) return;
  const rows = Array.from(latest.values());
  const { error } = await supabase
    .from("market_quotes")
    .upsert(rows, { onConflict: "symbol" });
  if (error) {
    console.error("[worker] quotes:", error.message);
    return;
  }

  const { data, error: tickError } = await supabase.rpc("process_live_ticks");
  if (tickError) {
    console.error("[worker] process:", tickError.message);
    return;
  }
  if (typeof data === "number" && data > 0) {
    console.log(`[worker] processed ${data} trading action(s)`);
  }
}

async function main() {
  const ready = await loadInstruments();
  if (!ready) process.exit(1);

  connect();
  flushTimer = setInterval(() => {
    void flush();
  }, TICK_FLUSH_MS);
  setInterval(() => {
    void loadInstruments();
  }, INSTRUMENT_REFRESH_MS).unref();

  console.log("[worker] running");
}

function shutdown() {
  stopped = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (flushTimer) clearInterval(flushTimer);
  if (socket) {
    try {
      socket.close();
    } catch {
      // ignore
    }
  }
  console.log("[worker] stopped");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await main();
