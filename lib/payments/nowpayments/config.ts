import { PaymentConfigurationError } from "../errors";
import { DEFAULT_CRYPTO_CURRENCIES } from "./currencies";
import { normalizeDecimal } from "./decimal";

export type NowPaymentsEnvironment = "sandbox" | "production";

export type NowPaymentsConfig = {
  environment: NowPaymentsEnvironment;
  baseUrl: string;
  apiKey: string;
  ipnSecret: string;
  ipnCallbackUrl: string;
  payCurrencies: string[];
  minUsd: number;
  maxUsd: number;
  timeoutMs: number;
};

export const NOWPAYMENTS_SANDBOX_BASE_URL =
  "https://api-sandbox.nowpayments.io/v1";
export const NOWPAYMENTS_PRODUCTION_BASE_URL = "https://api.nowpayments.io/v1";
export const DEFAULT_NOWPAYMENTS_MIN_USD = 5;
export const DEFAULT_NOWPAYMENTS_MAX_USD = 10_000;
export const DEFAULT_NOWPAYMENTS_TIMEOUT_MS = 15_000;

const CURRENCY_PATTERN = /^[a-z0-9]{2,24}$/;

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function required(
  env: NodeJS.ProcessEnv,
  name: string,
  message?: string,
): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new PaymentConfigurationError(name, message);
  }
  if (hasControlCharacters(value)) {
    throw new PaymentConfigurationError(
      name,
      `${name} contains invalid characters.`,
    );
  }
  return value;
}

function readHttpsUrl(
  raw: string,
  name: string,
  keepTrailingSlash = false,
): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new PaymentConfigurationError(name, `${name} must be a valid URL.`);
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentConfigurationError(name, `${name} must use https.`);
  }
  return keepTrailingSlash
    ? parsed.toString()
    : parsed.toString().replace(/\/+$/, "");
}

function readEnvironment(env: NodeJS.ProcessEnv): NowPaymentsEnvironment {
  const raw = required(
    env,
    "NOWPAYMENTS_ENV",
    'NOWPAYMENTS_ENV must be "sandbox" or "production".',
  ).toLowerCase();
  if (raw !== "sandbox" && raw !== "production") {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_ENV",
      'NOWPAYMENTS_ENV must be "sandbox" or "production".',
    );
  }
  return raw;
}

function readBaseUrl(
  env: NodeJS.ProcessEnv,
  environment: NowPaymentsEnvironment,
): string {
  const override = env.NOWPAYMENTS_API_BASE_URL?.trim();
  if (!override) {
    return environment === "production"
      ? NOWPAYMENTS_PRODUCTION_BASE_URL
      : NOWPAYMENTS_SANDBOX_BASE_URL;
  }
  return readHttpsUrl(override, "NOWPAYMENTS_API_BASE_URL");
}

function readPayCurrencies(env: NodeJS.ProcessEnv): string[] {
  const raw = env.NOWPAYMENTS_PAY_CURRENCIES?.trim();
  if (!raw) {
    return [...DEFAULT_CRYPTO_CURRENCIES];
  }
  const currencies = Array.from(
    new Set(
      raw
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.length > 0),
    ),
  );
  if (currencies.length === 0 || currencies.length > 12) {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_PAY_CURRENCIES",
      "NOWPAYMENTS_PAY_CURRENCIES must list between 1 and 12 comma-separated currency codes.",
    );
  }
  for (const currency of currencies) {
    if (!CURRENCY_PATTERN.test(currency)) {
      throw new PaymentConfigurationError(
        "NOWPAYMENTS_PAY_CURRENCIES",
        "NOWPAYMENTS_PAY_CURRENCIES contains an invalid currency code.",
      );
    }
  }
  return currencies;
}

function readUsdLimit(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const normalized = normalizeDecimal(raw, 2);
  if (normalized === null) {
    throw new PaymentConfigurationError(
      name,
      `${name} must be a positive amount with at most 2 decimal places.`,
    );
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) {
    throw new PaymentConfigurationError(
      name,
      `${name} must be a positive amount.`,
    );
  }
  return value;
}

function readTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.NOWPAYMENTS_TIMEOUT_MS?.trim();
  if (!raw) {
    return DEFAULT_NOWPAYMENTS_TIMEOUT_MS;
  }
  if (!/^\d+$/.test(raw)) {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_TIMEOUT_MS",
      "NOWPAYMENTS_TIMEOUT_MS must be an integer between 1000 and 60000.",
    );
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1000 || value > 60_000) {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_TIMEOUT_MS",
      "NOWPAYMENTS_TIMEOUT_MS must be an integer between 1000 and 60000.",
    );
  }
  return value;
}

export function isNowPaymentsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.NOWPAYMENTS_ENABLED?.trim().toLowerCase() === "true";
}

export function loadNowPaymentsConfig(
  env: NodeJS.ProcessEnv = process.env,
): NowPaymentsConfig {
  const environment = readEnvironment(env);
  const minUsd = readUsdLimit(
    env,
    "NOWPAYMENTS_MIN_USD",
    DEFAULT_NOWPAYMENTS_MIN_USD,
  );
  const maxUsd = readUsdLimit(
    env,
    "NOWPAYMENTS_MAX_USD",
    DEFAULT_NOWPAYMENTS_MAX_USD,
  );
  if (minUsd > maxUsd) {
    throw new PaymentConfigurationError(
      "NOWPAYMENTS_MIN_USD",
      "NOWPAYMENTS_MIN_USD must not exceed NOWPAYMENTS_MAX_USD.",
    );
  }
  const ipnCallbackUrl = readHttpsUrl(
    required(env, "NOWPAYMENTS_IPN_URL"),
    "NOWPAYMENTS_IPN_URL",
    true,
  );
  return {
    environment,
    baseUrl: readBaseUrl(env, environment),
    apiKey: required(env, "NOWPAYMENTS_API_KEY"),
    ipnSecret: required(env, "NOWPAYMENTS_IPN_SECRET"),
    ipnCallbackUrl,
    payCurrencies: readPayCurrencies(env),
    minUsd,
    maxUsd,
    timeoutMs: readTimeoutMs(env),
  };
}

/**
 * Called from instrumentation.ts. A missing/invalid secret fails server
 * startup only when crypto deposits are enabled, so a deployment that has not
 * switched the feature on still boots with "Coming soon".
 */
export function assertNowPaymentsStartupConfig(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!isNowPaymentsEnabled(env)) {
    return;
  }
  loadNowPaymentsConfig(env);
}
