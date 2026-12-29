"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import {
  DISABLED_STATIC_CRYPTO_OPTIONS,
  MAX_STATIC_CRYPTO_USD,
  MIN_STATIC_CRYPTO_USD,
  STATIC_CRYPTO_WALLETS,
  getStaticCryptoWalletMeta,
  isValidCryptoQrDataUrl,
  normalizeCryptoAsset,
  normalizeCryptoNetwork,
  normalizeCryptoTransactionHash,
  normalizeExplorerTxBaseUrl,
  type StaticCryptoDepositOptions,
  type StaticCryptoWalletOption,
} from "@/lib/crypto/static-wallets";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

export type CryptoDepositActionResult =
  | { ok: true }
  | { ok: false; error: string };

const MAX_CREDIT_USD = 1_000_000;
const MISSING_SCHEMA_MESSAGE =
  "Crypto wallets are not set up yet. Run supabase/static-crypto-wallets.sql first.";

function isMissingSchema(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    /schema cache|does not exist/i.test(error.message ?? "")
  );
}

async function requireAdmin(): Promise<
  | { ok: true; userId: string }
  | { ok: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sign in as an admin to manage crypto wallets." };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.is_admin !== true) {
    return { ok: false, error: "You do not have admin access." };
  }
  return { ok: true, userId: user.id };
}

function pairKey(asset: string, network: string): string {
  return `${asset.trim().toLowerCase()}|${network.trim().toLowerCase()}`;
}

async function hasExistingPair(
  supabase: Awaited<ReturnType<typeof createClient>>,
  asset: string,
  network: string,
  ignoreCode?: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("crypto_wallets")
    .select("code, asset, network");
  const key = pairKey(asset, network);
  for (const row of data ?? []) {
    if (
      typeof row.code === "string" &&
      row.code !== ignoreCode &&
      typeof row.asset === "string" &&
      typeof row.network === "string" &&
      pairKey(row.asset, row.network) === key
    ) {
      return true;
    }
  }
  return false;
}

export async function getStaticCryptoWalletOptions(): Promise<StaticCryptoDepositOptions> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return DISABLED_STATIC_CRYPTO_OPTIONS;
  }

  const { data, error } = await supabase
    .from("crypto_wallets")
    .select("id, code, asset, network, address, qr_image")
    .eq("enabled", true);

  if (error || !Array.isArray(data)) {
    return DISABLED_STATIC_CRYPTO_OPTIONS;
  }

  const rowsByCode = new Map<
    string,
    {
      id: string;
      code: string;
      asset: string;
      network: string;
      address: string;
      qrImage: string | null;
    }
  >();
  for (const row of data) {
    if (
      typeof row.id !== "string" ||
      typeof row.code !== "string" ||
      typeof row.asset !== "string" ||
      typeof row.network !== "string" ||
      typeof row.address !== "string" ||
      !row.address.trim() ||
      !row.asset.trim() ||
      !row.network.trim()
    ) {
      continue;
    }
    rowsByCode.set(row.code, {
      id: row.id,
      code: row.code,
      asset: row.asset.trim(),
      network: row.network.trim(),
      address: row.address.trim(),
      qrImage: typeof row.qr_image === "string" ? row.qr_image : null,
    });
  }

  const wallets: StaticCryptoWalletOption[] = [];
  const usedCodes = new Set<string>();
  for (const meta of STATIC_CRYPTO_WALLETS) {
    const row = rowsByCode.get(meta.code);
    if (!row) {
      continue;
    }
    usedCodes.add(row.code);
    wallets.push({
      id: row.id,
      code: meta.code,
      asset: meta.asset,
      network: meta.network,
      address: row.address,
      qrImage: row.qrImage,
    });
  }

  const customRows = Array.from(rowsByCode.values())
    .filter((row) => !usedCodes.has(row.code) && !getStaticCryptoWalletMeta(row.code))
    .sort(
      (a, b) =>
        a.asset.localeCompare(b.asset) || a.network.localeCompare(b.network),
    );
  for (const row of customRows) {
    wallets.push({
      id: row.id,
      code: row.code,
      asset: row.asset,
      network: row.network,
      address: row.address,
      qrImage: row.qrImage,
    });
  }

  return {
    enabled: wallets.length > 0,
    wallets,
    minUsd: MIN_STATIC_CRYPTO_USD,
    maxUsd: MAX_STATIC_CRYPTO_USD,
  };
}

export async function addCryptoWallet(input: {
  asset: string;
  network: string;
  explorerTxBaseUrl?: string | null;
}): Promise<CryptoDepositActionResult> {
  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  const asset = normalizeCryptoAsset(input.asset);
  if (!asset) {
    return {
      ok: false,
      error: "Enter a coin symbol/name (1–20 letters, numbers, or spaces).",
    };
  }
  const network = normalizeCryptoNetwork(input.network);
  if (!network) {
    return {
      ok: false,
      error: "Enter a network name like POLYGON POS or Solana (2–64 characters).",
    };
  }

  const explorer = normalizeExplorerTxBaseUrl(input.explorerTxBaseUrl ?? null);
  if (!explorer.ok) {
    return { ok: false, error: explorer.error };
  }

  const builtInPair = STATIC_CRYPTO_WALLETS.some(
    (meta) => pairKey(meta.asset, meta.network) === pairKey(asset, network),
  );

  const supabase = await createClient();
  if (builtInPair || (await hasExistingPair(supabase, asset, network))) {
    return {
      ok: false,
      error: `A ${asset} wallet on ${network} already exists.`,
    };
  }

  const { error } = await supabase.from("crypto_wallets").insert({
    code: `custom_${randomUUID().replace(/-/g, "")}`,
    asset,
    network,
    address: "",
    qr_image: null,
    explorer_tx_base_url: explorer.value,
    enabled: false,
    updated_at: new Date().toISOString(),
    updated_by: admin.userId,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: `A ${asset} wallet on ${network} already exists.`,
      };
    }
    return {
      ok: false,
      error: isMissingSchema(error)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not add the coin/network. Please try again.",
    };
  }

  revalidatePath("/admin/crypto");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}

export async function removeCryptoWallet(
  code: string,
): Promise<CryptoDepositActionResult> {
  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  const normalizedCode = typeof code === "string" ? code.trim() : "";
  if (!normalizedCode) {
    return { ok: false, error: "Invalid wallet." };
  }
  if (getStaticCryptoWalletMeta(normalizedCode)) {
    return {
      ok: false,
      error: "Built-in wallets cannot be removed. Disable it instead.",
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crypto_wallets")
    .delete()
    .eq("code", normalizedCode)
    .select("code");

  if (error) {
    return {
      ok: false,
      error: isMissingSchema(error)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not remove the wallet. Please try again.",
    };
  }
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: false, error: "This wallet no longer exists." };
  }

  revalidatePath("/admin/crypto");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}

export async function saveCryptoWallet(input: {
  code: string;
  asset?: string;
  network?: string;
  address: string;
  qrImage?: string | null;
  explorerTxBaseUrl?: string | null;
  enabled: boolean;
}): Promise<CryptoDepositActionResult> {
  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!code) {
    return { ok: false, error: "Invalid crypto wallet." };
  }

  const supabase = await createClient();
  const { data: existing, error: loadError } = await supabase
    .from("crypto_wallets")
    .select("code, asset, network, explorer_tx_base_url")
    .eq("code", code)
    .maybeSingle();

  if (loadError) {
    return {
      ok: false,
      error: isMissingSchema(loadError)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not load the wallet. Please try again.",
    };
  }

  const meta = getStaticCryptoWalletMeta(code);
  if (!meta && !existing) {
    return { ok: false, error: "Unsupported crypto wallet." };
  }

  let asset: string;
  let network: string;
  let explorerValue: string | null;
  if (meta) {
    asset = meta.asset;
    network = meta.network;
    explorerValue = meta.explorerTxBaseUrl;
  } else {
    asset = normalizeCryptoAsset(input.asset ?? existing?.asset ?? "");
    if (!asset) {
      return {
        ok: false,
        error: "Enter a coin symbol/name (1–20 letters, numbers, or spaces).",
      };
    }
    network = normalizeCryptoNetwork(input.network ?? existing?.network ?? "");
    if (!network) {
      return {
        ok: false,
        error: "Enter a network name (2–64 characters).",
      };
    }
    const explorerInput =
      input.explorerTxBaseUrl === undefined
        ? (existing?.explorer_tx_base_url ?? null)
        : input.explorerTxBaseUrl;
    const explorer = normalizeExplorerTxBaseUrl(explorerInput);
    if (!explorer.ok) {
      return { ok: false, error: explorer.error };
    }
    explorerValue = explorer.value;
  }

  const address = typeof input.address === "string" ? input.address.trim() : "";
  if (address) {
    if (address.length < 16 || address.length > 256 || /\s/.test(address)) {
      return {
        ok: false,
        error: "Enter a valid wallet address without spaces.",
      };
    }
  }

  const enabled = input.enabled === true;
  if (enabled && !address) {
    return {
      ok: false,
      error: "Add a wallet address before showing this wallet to clients.",
    };
  }

  const qrImage = input.qrImage?.trim() || null;
  if (qrImage && !isValidCryptoQrDataUrl(qrImage)) {
    return {
      ok: false,
      error: "QR image must be a PNG, JPG, or WebP image up to 600 KB.",
    };
  }

  if (!meta) {
    const duplicateRow = await hasExistingPair(
      supabase,
      asset,
      network,
      code,
    );
    const duplicateBuiltIn = STATIC_CRYPTO_WALLETS.some(
      (preset) => pairKey(preset.asset, preset.network) === pairKey(asset, network),
    );
    if (duplicateBuiltIn || duplicateRow) {
      return {
        ok: false,
        error: `A ${asset} wallet on ${network} already exists.`,
      };
    }
  }

  const { error } = await supabase.from("crypto_wallets").upsert(
    {
      code,
      asset,
      network,
      address,
      qr_image: qrImage,
      explorer_tx_base_url: explorerValue,
      enabled,
      updated_at: new Date().toISOString(),
      updated_by: admin.userId,
    },
    { onConflict: "code" },
  );

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: `A ${asset} wallet on ${network} already exists.`,
      };
    }
    return {
      ok: false,
      error: isMissingSchema(error)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not save the wallet. Please try again.",
    };
  }

  revalidatePath("/admin/crypto");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}

export async function submitCryptoDeposit(input: {
  walletId: string;
  amountUsd: number;
  txHash?: string | null;
  screenshotAttached?: boolean;
  bonusOptIn?: boolean;
}): Promise<CryptoDepositActionResult> {
  if (!isUuid(input.walletId)) {
    return { ok: false, error: "Choose a crypto wallet." };
  }

  const amount = Math.round(Number(input.amountUsd) * 100) / 100;
  if (
    !Number.isFinite(amount) ||
    amount < MIN_STATIC_CRYPTO_USD ||
    amount > MAX_STATIC_CRYPTO_USD
  ) {
    return {
      ok: false,
      error: `Enter a USD amount from $${MIN_STATIC_CRYPTO_USD} to $${MAX_STATIC_CRYPTO_USD}.`,
    };
  }

  const rawTxHash =
    typeof input.txHash === "string" ? input.txHash.trim() : "";
  let txHash: string | null = null;
  if (rawTxHash) {
    txHash = normalizeCryptoTransactionHash(rawTxHash);
    if (!txHash) {
      return {
        ok: false,
        error:
          "Transaction hash looks invalid. Check it or leave the field blank.",
      };
    }
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sign in to submit a crypto deposit." };
  }

  const { data: wallet, error: walletError } = await supabase
    .from("crypto_wallets")
    .select(
      "id, code, asset, network, address, enabled, explorer_tx_base_url",
    )
    .eq("id", input.walletId)
    .maybeSingle();

  if (walletError) {
    return {
      ok: false,
      error: isMissingSchema(walletError)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not load the selected wallet. Please try again.",
    };
  }
  if (
    !wallet ||
    wallet.enabled !== true ||
    typeof wallet.code !== "string" ||
    !wallet.code.trim() ||
    typeof wallet.asset !== "string" ||
    !wallet.asset.trim() ||
    typeof wallet.network !== "string" ||
    !wallet.network.trim() ||
    typeof wallet.address !== "string" ||
    !wallet.address.trim()
  ) {
    return {
      ok: false,
      error:
        "This wallet is no longer available. Reopen the deposit window and choose another wallet.",
    };
  }

  const { error } = await supabase.from("crypto_deposits").insert({
    user_id: user.id,
    wallet_id: wallet.id,
    wallet_code: wallet.code,
    asset: wallet.asset,
    network: wallet.network,
    wallet_address: wallet.address,
    explorer_tx_base_url:
      typeof wallet.explorer_tx_base_url === "string"
        ? wallet.explorer_tx_base_url
        : null,
    amount_usd: amount,
    credit_amount: amount,
    tx_hash: txHash,
    screenshot_attached: input.screenshotAttached === true,
    bonus_opt_in: input.bonusOptIn === true,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: "This transaction hash has already been submitted.",
      };
    }
    return {
      ok: false,
      error: isMissingSchema(error)
        ? MISSING_SCHEMA_MESSAGE
        : "Could not submit the deposit. Please try again.",
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  revalidatePath("/admin/crypto");
  return { ok: true };
}

export async function approveCryptoDeposit(
  depositId: string,
  creditAmount: number,
): Promise<CryptoDepositActionResult> {
  if (!isUuid(depositId)) {
    return { ok: false, error: "Invalid deposit." };
  }

  const credit = Math.round(Number(creditAmount) * 100) / 100;
  if (
    !Number.isFinite(credit) ||
    credit <= 0 ||
    credit > MAX_CREDIT_USD
  ) {
    return {
      ok: false,
      error: "Enter a USD credit greater than zero.",
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_crypto_deposit", {
    p_deposit_id: depositId,
    p_credit_amount: credit,
  });

  if (error) {
    return {
      ok: false,
      error: error.message.includes("Access denied")
        ? "You do not have admin access."
        : isMissingSchema(error)
          ? MISSING_SCHEMA_MESSAGE
          : error.message || "Could not approve the deposit.",
    };
  }

  revalidatePath("/admin/crypto");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}

export async function rejectCryptoDeposit(
  depositId: string,
  reason?: string,
): Promise<CryptoDepositActionResult> {
  if (!isUuid(depositId)) {
    return { ok: false, error: "Invalid deposit." };
  }

  const trimmed = reason?.trim().slice(0, 500) || null;
  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_crypto_deposit", {
    p_deposit_id: depositId,
    p_reason: trimmed,
  });

  if (error) {
    return {
      ok: false,
      error: error.message.includes("Access denied")
        ? "You do not have admin access."
        : isMissingSchema(error)
          ? MISSING_SCHEMA_MESSAGE
          : error.message || "Could not reject the deposit.",
    };
  }

  revalidatePath("/admin/crypto");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}
