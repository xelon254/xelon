import { PaymentConfigurationError } from "./errors";

export type DarajaEnvironment = "sandbox" | "production";
export type DarajaTransactionType =
  | "CustomerPayBillOnline"
  | "CustomerBuyGoodsOnline";

export type PaymentConfig = {
  environment: DarajaEnvironment;
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  passkey: string;
  callbackUrl: string;
  transactionType: DarajaTransactionType;
  callbackTimeoutSeconds: number;
};

export const SANDBOX_BASE_URL = "https://sandbox.safaricom.co.ke";
export const PRODUCTION_BASE_URL = "https://api.safaricom.co.ke";
export const DEFAULT_CALLBACK_TIMEOUT_SECONDS = 60;

function required(
  env: NodeJS.ProcessEnv,
  name: string,
): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new PaymentConfigurationError(name);
  }
  return value;
}

function readEnvironment(env: NodeJS.ProcessEnv): DarajaEnvironment {
  const value = env.DARAJA_ENV?.trim().toLowerCase();
  if (value === "sandbox" || value === "production") {
    return value;
  }
  throw new PaymentConfigurationError(
    "DARAJA_ENV",
    "DARAJA_ENV must be set to sandbox or production.",
  );
}

function readBaseUrl(
  env: NodeJS.ProcessEnv,
  environment: DarajaEnvironment,
): string {
  const override = env.DARAJA_BASE_URL?.trim();
  if (!override) {
    return environment === "production"
      ? PRODUCTION_BASE_URL
      : SANDBOX_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(override);
  } catch {
    throw new PaymentConfigurationError(
      "DARAJA_BASE_URL",
      "DARAJA_BASE_URL must be a valid URL.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentConfigurationError(
      "DARAJA_BASE_URL",
      "DARAJA_BASE_URL must use https.",
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function readCallbackUrl(env: NodeJS.ProcessEnv): string {
  const value = required(env, "DARAJA_CALLBACK_URL");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new PaymentConfigurationError(
      "DARAJA_CALLBACK_URL",
      "DARAJA_CALLBACK_URL must be a valid URL.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentConfigurationError(
      "DARAJA_CALLBACK_URL",
      "DARAJA_CALLBACK_URL must use https.",
    );
  }

  const secret = env.DARAJA_CALLBACK_SECRET?.trim();
  if (secret && !parsed.searchParams.has("token")) {
    parsed.searchParams.set("token", secret);
  }
  return parsed.toString();
}

/**
 * When DARAJA_CALLBACK_SECRET is set, loadPaymentConfig appends it to the
 * CallBackURL sent to Safaricom and this check requires the same token on
 * incoming callbacks. Without it the callback URL is accepted as-is.
 */
export function isCallbackTokenValid(
  requestUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const secret = env.DARAJA_CALLBACK_SECRET?.trim();
  if (!secret) return true;
  try {
    const provided = new URL(requestUrl).searchParams.get("token");
    return provided === secret;
  } catch {
    return false;
  }
}

function readTransactionType(
  env: NodeJS.ProcessEnv,
  environment: DarajaEnvironment,
): DarajaTransactionType {
  const value = env.DARAJA_TRANSACTION_TYPE?.trim();
  if (!value) {
    // Safaricom's sandbox shortcode 174379 only accepts Paybill.
    return environment === "sandbox"
      ? "CustomerPayBillOnline"
      : "CustomerBuyGoodsOnline";
  }
  if (
    value === "CustomerBuyGoodsOnline" ||
    value === "CustomerPayBillOnline"
  ) {
    return value;
  }
  throw new PaymentConfigurationError(
    "DARAJA_TRANSACTION_TYPE",
    "DARAJA_TRANSACTION_TYPE must be CustomerBuyGoodsOnline or CustomerPayBillOnline.",
  );
}

function readCallbackTimeout(env: NodeJS.ProcessEnv): number {
  const raw = env.CALLBACK_TIMEOUT_SECONDS?.trim();
  if (!raw) {
    return DEFAULT_CALLBACK_TIMEOUT_SECONDS;
  }
  if (!/^\d+$/.test(raw)) {
    throw new PaymentConfigurationError(
      "CALLBACK_TIMEOUT_SECONDS",
      "CALLBACK_TIMEOUT_SECONDS must be a positive integer.",
    );
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1 || value > 86_400) {
    throw new PaymentConfigurationError(
      "CALLBACK_TIMEOUT_SECONDS",
      "CALLBACK_TIMEOUT_SECONDS must be between 1 and 86400.",
    );
  }
  return value;
}

export function loadPaymentConfig(
  env: NodeJS.ProcessEnv = process.env,
): PaymentConfig {
  const environment = readEnvironment(env);
  return {
    environment,
    baseUrl: readBaseUrl(env, environment),
    consumerKey: required(env, "DARAJA_CONSUMER_KEY"),
    consumerSecret: required(env, "DARAJA_CONSUMER_SECRET"),
    shortcode: required(env, "DARAJA_SHORTCODE"),
    passkey: required(env, "DARAJA_PASSKEY"),
    callbackUrl: readCallbackUrl(env),
    transactionType: readTransactionType(env, environment),
    callbackTimeoutSeconds: readCallbackTimeout(env),
  };
}
