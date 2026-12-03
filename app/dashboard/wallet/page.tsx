import type { Metadata } from "next";

import { WalletView } from "@/components/dashboard/wallet-view";

export const metadata: Metadata = {
  title: "Wallet",
  description: "Balance, deposits, withdrawals, and transaction history.",
};

export default function WalletPage() {
  return <WalletView />;
}