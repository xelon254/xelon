import type { Metadata } from "next";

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
            That sign-in link is invalid or has expired. Please log in or
            request a new one.
          </Alert>
        ) : null}
        <LoginForm nextPath={nextPath} />
      </div>
    </AuthShell>
  );
}