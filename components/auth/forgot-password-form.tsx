"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, LoaderCircle, Mail } from "lucide-react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_SETUP_MESSAGE } from "@/lib/supabase/config";
import { getAuthErrorMessage, isValidEmail } from "@/lib/auth/errors";
import { authCallbackUrl } from "@/lib/auth/paths";

export function ForgotPasswordForm() {
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!email.trim()) {
      setError("Enter your email address.");
      emailRef.current?.focus();
      return;
    }
    if (!isValidEmail(email.trim())) {
      setError("Enter a valid email address.");
      emailRef.current?.focus();
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: authCallbackUrl(
            window.location.origin,
            "/reset-password",
          ),
        },
      );

      if (resetError) {
        const message = getAuthErrorMessage(resetError, "email");
        setFormError(message);
        toast.error("Couldn't send reset email", { description: message });
        return;
      }

      // Always show the same confirmation — never reveal if the email exists.
      setSentTo(email.trim());
      toast.success("Request received", {
        description: "If the account exists, a reset link is on its way.",
      });
    } catch {
      setFormError(SUPABASE_SETUP_MESSAGE);
      toast.error("Supabase isn't configured", {
        description: "Add your project keys to .env.local and restart.",
      });
    } finally {
      setLoading(false);
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-primary/30 bg-primary/10">
          <Mail className="h-6 w-6 text-brand" aria-hidden="true" />
        </div>
        <div className="space-y-2.5">
          <p className="eyebrow">Reset requested</p>
          <h2 className="text-3xl font-semibold leading-tight">
            Check your email
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            If an account exists for{" "}
            <span className="font-semibold text-foreground">{sentTo}</span>,
            we&apos;ve sent a password reset link. It may take a minute to
            arrive.
          </p>
          <p className="text-xs text-muted-foreground/70">
            No email? Check spam, or try again with a different address.
          </p>
        </div>

        <div className="space-y-2.5">
          <Button asChild variant="outline" className="h-11 w-full">
            <Link href="/login">
              <ArrowLeft aria-hidden="true" />
              Back to log in
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-10 w-full"
            onClick={() => setSentTo(null)}
          >
            Use a different email
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow mb-2.5">Account recovery</p>
        <h2 className="text-3xl font-semibold leading-tight">
          Reset your password
        </h2>
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          Enter the email associated with your account and we&apos;ll send you
          a secure reset link.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}

        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            ref={emailRef}
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (error) {
                setError(null);
              }
            }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "forgot-email-error" : undefined}
            disabled={loading}
          />
          {error ? (
            <p id="forgot-email-error" className="text-xs text-loss" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          className="group h-11 w-full"
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? (
            <>
              <LoaderCircle className="animate-spin" aria-hidden="true" />
              Sending link…
            </>
          ) : (
            <>
              Send reset link
              <ArrowRight
                className="transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </>
          )}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Remembered it?{" "}
        <Link
          href="/login"
          className="font-semibold text-brand transition-colors hover:text-brand/80"
        >
          Back to log in
        </Link>
      </p>
    </div>
  );
}