import type { Metadata } from "next";

import {
  AdminCryptoView,
  type AdminCryptoDepositRow,
  type AdminCryptoWalletRow,
} from "@/components/admin/admin-crypto-view";
import {
  STATIC_CRYPTO_WALLETS,
  getStaticCryptoWalletMeta,
} from "@/lib/crypto/static-wallets";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Crypto wallets",
  description: "Manage static crypto wallets and approve crypto deposits.",
};

type WalletRecord = {
  code: string;
  asset: string;
  network: string;
  address: string;
  qr_image: string | null;
  explorer_tx_base_url: string | null;
  enabled: boolean;
  updated_at: string | null;
};

type DepositRecord = {
  id: string;
  user_id: string;
  wallet_code: string;
  asset: string;
  network: string;
  wallet_address: string;
  explorer_tx_base_url: string | null;
  amount_usd: number | string;
  credit_amount: number | string;
  tx_hash: string | null;
  screenshot_attached: boolean;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  created_at: string;
  processed_at: string | null;
};

export default async function AdminCryptoPage() {
  const supabase = await createClient();

  const [walletsResult, depositsResult] = await Promise.all([
    supabase
      .from("crypto_wallets")
      .select(
        "code, asset, network, address, qr_image, explorer_tx_base_url, enabled, updated_at",
      ),
    supabase
      .from("crypto_deposits")
      .select(
        "id, user_id, wallet_code, asset, network, wallet_address, explorer_tx_base_url, amount_usd, credit_amount, tx_hash, screenshot_attached, status, rejection_reason, created_at, processed_at",
      )
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const setupRequired = Boolean(walletsResult.error || depositsResult.error);

  const walletRecords = (walletsResult.data ?? []) as WalletRecord[];
  const walletByCode = new Map(walletRecords.map((row) => [row.code, row]));

  const wallets: AdminCryptoWalletRow[] = STATIC_CRYPTO_WALLETS.map((meta) => {
    const row = walletByCode.get(meta.code);
    return {
      code: meta.code,
      asset: meta.asset,
      network: meta.network,
      address: row?.address ?? "",
      qrImage: row?.qr_image ?? null,
      explorerTxBaseUrl: meta.explorerTxBaseUrl,
      enabled: row?.enabled === true,
      builtIn: true,
      updatedAt: row?.updated_at ?? null,
    };
  });

  const customWallets: AdminCryptoWalletRow[] = walletRecords
    .filter((row) => !getStaticCryptoWalletMeta(row.code))
    .sort(
      (a, b) =>
        a.asset.localeCompare(b.asset) || a.network.localeCompare(b.network),
    )
    .map((row) => ({
      code: row.code,
      asset: row.asset,
      network: row.network,
      address: row.address ?? "",
      qrImage: row.qr_image ?? null,
      explorerTxBaseUrl: row.explorer_tx_base_url || null,
      enabled: row.enabled === true,
      builtIn: false,
      updatedAt: row.updated_at ?? null,
    }));
  wallets.push(...customWallets);

  const deposits = (depositsResult.data ?? []) as DepositRecord[];
  const userIds = Array.from(new Set(deposits.map((row) => row.user_id)));
  const emails = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, email")
      .in("id", userIds);
    (profiles ?? []).forEach((row) => {
      if (row.email) {
        emails.set(row.id as string, row.email as string);
      }
    });
  }

  const rows: AdminCryptoDepositRow[] = deposits.map((row) => ({
    id: row.id,
    email: emails.get(row.user_id) ?? "Unknown user",
    walletCode: row.wallet_code,
    asset: row.asset,
    network: row.network,
    walletAddress: row.wallet_address,
    explorerTxBaseUrl:
      row.explorer_tx_base_url ||
      getStaticCryptoWalletMeta(row.wallet_code)?.explorerTxBaseUrl ||
      null,
    amountUsd: Number(row.amount_usd),
    creditUsd: Number(row.credit_amount),
    txHash: row.tx_hash ?? null,
    screenshotAttached: row.screenshot_attached === true,
    status: row.status,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
    processedAt: row.processed_at,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-bold tracking-tight">Crypto wallets</h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Configure the wallet addresses and QR codes clients see. Changes
          appear on the client deposit screen immediately after saving.
        </p>
      </header>

      <AdminCryptoView
        wallets={wallets}
        deposits={rows}
        setupRequired={setupRequired}
      />
    </div>
  );
}
