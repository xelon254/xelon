import type { Metadata } from "next";
import Link from "next/link";

import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { Alert } from "@/components/ui/alert";
import { sanitizeNextPath } from "@/lib/auth/paths";

export const metadata: Metadata = {
  title: "Log in",
  description: "Log in to your Xelon Market account.",
};

type LoginPageProps = {
  searchParams: Promise<{
    next?: string | string[];
    error?: string | string[];
  }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  const errorParam = Array.isArray(params.error)
    ? params.error[0]
    : params.error;

  return (
    <AuthShell>
      <div className="space-y-5">
        {errorParam === "auth" ? (
          <Alert>
            <span className="block">
              That email link is invalid, expired, or was opened in a different
              browser. Links are single-use — request a fresh one.
            </span>
            <Link
              href="/forgot-password"
              className="mt-1 inline-block font-semibold text-brand underline underline-offset-2 hover:text-brand/80"
            >
              Request a new reset link
            </Link>
          </Alert>
        ) : null}
        <LoginForm nextPath={nextPath} />
      </div>
    </AuthShell>
  );
}