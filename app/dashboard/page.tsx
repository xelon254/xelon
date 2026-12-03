import type { Metadata } from "next";

import { DashboardView } from "@/components/dashboard/dashboard-view";

export const metadata: Metadata = {
  title: "Dashboard",
  description:
    "Xelon Market dashboard — live balances, watchlist, chart, and trade ticket.",
};

export default function DashboardPage() {
  return <DashboardView />;
}