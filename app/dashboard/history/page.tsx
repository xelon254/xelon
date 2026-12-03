import type { Metadata } from "next";

import { HistoryView } from "@/components/dashboard/history-view";

export const metadata: Metadata = {
  title: "History",
  description: "Closed trades with realized profit and loss.",
};

export default function HistoryPage() {
  return <HistoryView />;
}