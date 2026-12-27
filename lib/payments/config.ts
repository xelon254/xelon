import { PaymentConfigurationError } from "./errors";

export type PayHeroAuth =
  | { mode: "token"; token: string }
  | { mode: "basic"; username: string; password: string };

export type PaymentConfig = {
  baseUrl: string;
  auth: PayHeroAuth;
  channelId: number;
  callbackUrl: string;
  callbackTimeoutSeconds: number;
};

export const PAYHERO_BASE_URL = "https://backend.payhero.co.ke";
export const DEFAULT_CALLBACK_TIMEOUT_SECONDS = 60;

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new PaymentConfigurationError(name);
  }
  if (hasControlCharacters(value)) {
    throw new PaymentConfigurationError(
      name,
      `${name} contains invalid characters.`,
    );
  }
  return value;
}

function readBaseUrl(env: NodeJS.ProcessEnv): string {
  const override = env.PAYHERO_BASE_URL?.trim();
  if (!override) {
    return PAYHERO_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(override);
  } catch {
    throw new PaymentConfigurationError(
      "PAYHERO_BASE_URL",
      "PAYHERO_BASE_URL must be a valid URL.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentConfigurationError(
      "PAYHERO_BASE_URL",
      "PAYHERO_BASE_URL must use https.",
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function readCallbackUrl(env: NodeJS.ProcessEnv): string {
  const value = required(env, "PAYHERO_CALLBACK_URL");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new PaymentConfigurationError(
      "PAYHERO_CALLBACK_URL",
      "PAYHERO_CALLBACK_URL must be a valid URL.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentConfigurationError(
      "PAYHERO_CALLBACK_URL",
      "PAYHERO_CALLBACK_URL must use https.",
    );
  }
  return parsed.toString();
}

function readChannelId(env: NodeJS.ProcessEnv): number {
  const raw = required(env, "PAYHERO_CHANNEL_ID");
  if (!/^\d+$/.test(raw)) {
    throw new PaymentConfigurationError(
      "PAYHERO_CHANNEL_ID",
      "PAYHERO_CHANNEL_ID must be a positive integer.",
    );
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new PaymentConfigurationError(
      "PAYHERO_CHANNEL_ID",
      "PAYHERO_CHANNEL_ID must be a positive integer.",
    );
  }
  return value;
}

function readAuth(env: NodeJS.ProcessEnv): PayHeroAuth {
  const token = env.PAYHERO_API_TOKEN?.trim();
  if (token) {
    if (hasControlCharacters(token)) {
      throw new PaymentConfigurationError(
        "PAYHERO_API_TOKEN",
        "PAYHERO_API_TOKEN contains invalid characters.",
      );
    }
    return { mode: "token", token };
  }
  const username = required(env, "PAYHERO_API_USERNAME");
  const password = required(env, "PAYHERO_API_PASSWORD");
  return { mode: "basic", username, password };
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

export function buildPayHeroAuthorization(auth: PayHeroAuth): string {
  if (auth.mode === "token") {
    return `Basic ${auth.token.replace(/^Basic\s+/i, "").trim()}`;
  }
  const encoded = Buffer.from(
    `${auth.username}:${auth.password}`,
    "utf8",
  ).toString("base64");
  return `Basic ${encoded}`;
}

export function loadPaymentConfig(
  env: NodeJS.ProcessEnv = process.env,
): PaymentConfig {
  return {
    baseUrl: readBaseUrl(env),
    auth: readAuth(env),
    channelId: readChannelId(env),
    callbackUrl: readCallbackUrl(env),
    callbackTimeoutSeconds: readCallbackTimeout(env),
  };
}
