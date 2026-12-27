#!/usr/bin/env node
/**
 * Xelon Market — background M-Pesa reconciliation job.
 *
 * Periodically calls POST /api/payments/reconcile-pending so PENDING STK Push
 * payments older than CALLBACK_TIMEOUT_SECONDS are queried directly at PayHero
 * when the callback was missed. Needs PAYMENTS_API_KEY (and optionally PORT,
 * PAYMENTS_APP_URL, PAYMENT_RECONCILE_INTERVAL_MS) from .env.local / .env or
 * the process environment.
 *
 *   node scripts/payments-reconciler.mjs
 *   node scripts/payments-reconciler.mjs --once
 *   pm2 start scripts/payments-reconciler.mjs --name xelon-reconciler
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

const API_KEY = process.env.PAYMENTS_API_KEY?.trim();
if (!API_KEY) {
  console.error("[reconciler] Missing PAYMENTS_API_KEY.");
  process.exit(1);
}

const PORT = process.env.PORT?.trim() || "3000";
const APP_URL = (
  process.env.PAYMENTS_APP_URL?.trim() || `http://127.0.0.1:${PORT}`
).replace(/\/+$/, "");
const ENDPOINT = `${APP_URL}/api/payments/reconcile-pending`;

function readIntervalMs() {
  const raw = process.env.PAYMENT_RECONCILE_INTERVAL_MS?.trim();
  if (!raw) return 15_000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1_000) return 15_000;
  return parsed;
}

const INTERVAL_MS = readIntervalMs();
const ONCE = process.argv.includes("--once");
const REQUEST_TIMEOUT_MS = 60_000;

function log(level, event, fields = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: "payments.reconciler",
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

async function runOnce() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let body = null;
    try {
      body = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok) {
      log("warn", "reconcile.request_failed", {
        status: response.status,
        code: body?.error?.code ?? null,
        message: body?.error?.message ?? text.slice(0, 200),
      });
      return false;
    }
    log("info", "reconcile.completed", {
      summary: body?.summary ?? body ?? null,
    });
    return true;
  } catch (error) {
    log("warn", "reconcile.request_error", {
      message:
        error instanceof Error && error.name === "AbortError"
          ? "Reconciliation request timed out."
          : error instanceof Error
            ? error.message
            : "Unknown error",
    });
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

let stopped = false;
let timer = null;

function schedule() {
  if (stopped) return;
  timer = setTimeout(async () => {
    await runOnce();
    schedule();
  }, INTERVAL_MS);
}

function shutdown(signal) {
  if (stopped) return;
  stopped = true;
  if (timer) clearTimeout(timer);
  log("info", "reconcile.stopped", { signal });
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

if (ONCE) {
  const ok = await runOnce();
  process.exit(ok ? 0 : 1);
}

log("info", "reconcile.started", {
  endpoint: ENDPOINT,
  intervalMs: INTERVAL_MS,
});
await runOnce();
schedule();
