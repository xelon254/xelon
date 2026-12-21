import type { Metadata } from "next";

import { VerificationView } from "@/components/dashboard/verification-view";

export const metadata: Metadata = {
  title: "Verification",
  description: "Verify your National ID to unlock live withdrawals.",
};

export default function VerificationPage() {
  return <VerificationView />;
}
