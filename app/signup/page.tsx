import type { Metadata } from "next";

import { AuthShell } from "@/components/auth/auth-shell";
import { SignupForm } from "@/components/auth/signup-form";
import { sanitizeNextPath } from "@/lib/auth/paths";

export const metadata: Metadata = {
  title: "Open an account",
  description: "Create your Xelon Market trading account.",
};

type SignupPageProps = {
  searchParams: Promise<{
    next?: string | string[];
    plan?: string | string[];
  }>;
};

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  const planParam = Array.isArray(params.plan) ? params.plan[0] : params.plan;

  return (
    <AuthShell>
      <SignupForm
        nextPath={nextPath}
        demoPlan={planParam === "practice" || planParam === "demo"}
      />
    </AuthShell>
  );
}