import type { Metadata } from "next";

import { MarketsView } from "@/components/dashboard/markets-view";

export const metadata: Metadata = {
  title: "Markets",
  description:
    "Quotes for forex, metals, crypto, and synthetic indices with zero spreads.",
};

export default function MarketsPage() {
  return <MarketsView />;
}