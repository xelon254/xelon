"use server";

import { revalidatePath } from "next/cache";

import {
  DISABLED_STATIC_CRYPTO_OPTIONS,
  MAX_STATIC_CRYPTO_USD,
  MIN_STATIC_CRYPTO_USD,
  STATIC_CRYPTO_WALLETS,
  getStaticCryptoWalletMeta,
  isValidCryptoQrDataUrl,
  normalizeCryptoTransactionHash,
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
    .select("id, code, address, qr_image")
    .eq("enabled", true);

  if (error || !Array.isArray(data)) {
    return DISABLED_STATIC_CRYPTO_OPTIONS;
  }

  const rowsByCode = new Map<
    string,
    { id: string; code: string; address: string; qrImage: string | null }
  >();
  for (const row of data) {
    if (
      typeof row.id !== "string" ||
      typeof row.code !== "string" ||
      typeof row.address !== "string" ||
      !row.address.trim()
    ) {
      continue;
    }
    rowsByCode.set(row.code, {
      id: row.id,
      code: row.code,
      address: row.address.trim(),
      qrImage: typeof row.qr_image === "string" ? row.qr_image : null,
    });
  }

  const wallets: StaticCryptoWalletOption[] = [];
  for (const meta of STATIC_CRYPTO_WALLETS) {
    const row = rowsByCode.get(meta.code);
    if (!row) {
      continue;
    }
    wallets.push({
      id: row.id,
      code: meta.code,
      asset: meta.asset,
      network: meta.network,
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

export async function saveCryptoWallet(input: {
  code: string;
  address: string;
  qrImage?: string | null;
  enabled: boolean;
}): Promise<CryptoDepositActionResult> {
  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  const meta = getStaticCryptoWalletMeta(input.code);
  if (!meta) {
    return { ok: false, error: "Unsupported crypto wallet." };
  }

  const address = input.address.trim();
  if (address.length < 16 || address.length > 256 || /\s/.test(address)) {
    return {
      ok: false,
      error: "Enter a valid wallet address without spaces.",
    };
  }

  const qrImage = input.qrImage?.trim() || null;
  if (qrImage && !isValidCryptoQrDataUrl(qrImage)) {
    return {
      ok: false,
      error: "QR image must be a PNG, JPG, or WebP image up to 600 KB.",
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("crypto_wallets").upsert(
    {
      code: meta.code,
      asset: meta.asset,
      network: meta.network,
      address,
      qr_image: qrImage,
      enabled: input.enabled === true,
      updated_at: new Date().toISOString(),
      updated_by: admin.userId,
    },
    { onConflict: "code" },
  );

  if (error) {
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
  txHash: string;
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

  const txHash = normalizeCryptoTransactionHash(input.txHash);
  if (!txHash) {
    return {
      ok: false,
      error:
        "Enter the 64-character transaction hash from your wallet or block explorer.",
    };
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
    .select("id, code, asset, network, address, enabled")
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
    typeof wallet.address !== "string" ||
    !wallet.address.trim()
  ) {
    return {
      ok: false,
      error:
        "This wallet is no longer available. Reopen the deposit window and choose another wallet.",
    };
  }

  const meta = getStaticCryptoWalletMeta(String(wallet.code ?? ""));
  const { error } = await supabase.from("crypto_deposits").insert({
    user_id: user.id,
    wallet_id: wallet.id,
    wallet_code: meta?.code ?? String(wallet.code ?? ""),
    asset: meta?.asset ?? String(wallet.asset ?? ""),
    network: meta?.network ?? String(wallet.network ?? ""),
    wallet_address: wallet.address.trim(),
    amount_usd: amount,
    credit_amount: amount,
    tx_hash: txHash,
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
