#!/usr/bin/env node
/**
 * Xelon Market — daily KYC retention cleanup.
 *
 * Backfills id_number_hash for existing submissions, then removes readable PII
 * and remaining document bytes for approved/rejected submissions older than
 * KYC_RETENTION_HOURS (default 24). Status, timestamps, document hashes and
 * id_number_hash stay for history and duplicate protection.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local / .env or the environment. Run supabase/kyc-retention.sql first.
 *
 *   node scripts/kyc-cleanup.mjs
 *   pm2 start scripts/kyc-cleanup.mjs --name xelon-kyc-cleanup --cron "0 3 * * *" --no-autorestart
 */

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createClient } from "@supabase/supabase-js";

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
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error(
    "[kyc-cleanup] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
  );
  process.exit(1);
}

function readRetentionHours() {
  const raw = process.env.KYC_RETENTION_HOURS?.trim();
  if (!raw) return 24;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 24;
  return parsed;
}

const RETENTION_HOURS = readRetentionHours();
const HASH_SECRET =
  process.env.KYC_ID_HASH_SECRET?.trim() || SERVICE_KEY;

function hashIdNumber(value) {
  return createHmac("sha256", HASH_SECRET)
    .update(String(value).replace(/[\s-]+/g, ""))
    .digest("hex");
}

function describeError(error) {
  if (!error) return { message: "Unknown error" };
  return {
    message:
      typeof error.message === "string" ? error.message : String(error),
    ...(typeof error.code === "string" ? { code: error.code } : {}),
  };
}

function log(level, event, fields = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: "kyc.cleanup",
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else console.log(line);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function backfillIdHashes() {
  const pageSize = 500;
  let updated = 0;

  while (true) {
    const { data, error } = await supabase
      .from("kyc_submissions")
      .select("id, id_number")
      .is("id_number_hash", null)
      .not("id_number", "is", null)
      .limit(pageSize);
    if (error) throw error;
    if (!data || data.length === 0) break;

    let progressed = false;
    for (const row of data) {
      if (
        typeof row.id !== "string" ||
        typeof row.id_number !== "string" ||
        !row.id_number.trim()
      ) {
        continue;
      }
      const { error: updateError } = await supabase
        .from("kyc_submissions")
        .update({ id_number_hash: hashIdNumber(row.id_number) })
        .eq("id", row.id);
      if (updateError) throw updateError;
      updated += 1;
      progressed = true;
    }

    if (!progressed || data.length < pageSize) break;
  }

  return updated;
}

function isMissingSchema(error) {
  return (
    error?.code === "42703" ||
    error?.code === "PGRST204" ||
    error?.code === "PGRST202" ||
    /id_number_hash|cleanup_kyc_retention/i.test(error?.message ?? "")
  );
}

async function main() {
  const startedAt = new Date().toISOString();
  try {
    const backfilled = await backfillIdHashes();
    const { data, error } = await supabase.rpc("cleanup_kyc_retention", {
      p_retention_hours: RETENTION_HOURS,
    });
    if (error) throw error;

    log("info", "kyc.cleanup_completed", {
      startedAt,
      retentionHours: RETENTION_HOURS,
      backfilled,
      result: data,
    });
  } catch (error) {
    if (isMissingSchema(error)) {
      log("error", "kyc.cleanup_schema_missing", {
        startedAt,
        ...describeError(error),
        hint: "Run supabase/kyc-retention.sql first.",
      });
    } else {
      log("error", "kyc.cleanup_failed", {
        startedAt,
        ...describeError(error),
      });
    }
    process.exitCode = 1;
  }
}

await main();
