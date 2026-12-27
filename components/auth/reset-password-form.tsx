"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CircleCheck, KeyRound, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_SETUP_MESSAGE } from "@/lib/supabase/config";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { cn } from "@/lib/utils";
import { PasswordInput } from "./password-input";

type Status = "checking" | "ready" | "invalid";

export function ResetPasswordForm() {
  const router = useRouter();
  const passwordRef = useRef<HTMLInputElement>(null);

  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<{
    password?: string;
    confirmPassword?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;

    try {
      const supabase = createClient();
      supabase.auth
        .getUser()
        .then(({ data, error }) => {
          if (!active) {
            return;
          }
          setStatus(!error && data.user ? "ready" : "invalid");
        })
        .catch(() => {
          if (active) {
            setStatus("invalid");
          }
        });
    } catch {
      if (active) {
        setStatus("invalid");
        setFormError(SUPABASE_SETUP_MESSAGE);
      }
    }

    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const nextErrors: typeof errors = {};
    if (password.length < 8) {
      nextErrors.password = "Use at least 8 characters.";
    }
    if (confirmPassword !== password) {
      nextErrors.confirmPassword = "Passwords don't match.";
    }

    setErrors(nextErrors);
    if (nextErrors.password) {
      passwordRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        const message = getAuthErrorMessage(error, "password");
        setFormError(message);
        toast.error("Couldn't update password", { description: message });
        return;
      }

      toast.success("Password updated", {
        description: "You're signed in with your new password.",
      });
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setFormError(SUPABASE_SETUP_MESSAGE);
      toast.error("Supabase isn't configured", {
        description: "Add your project keys to .env.local and restart.",
      });
    } finally {
      setLoading(false);
    }
  }

  if (status === "checking") {
    return (
      <div className="space-y-6" aria-busy="true" aria-live="polite">
        <div className="space-y-3">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Verifying your reset link…
        </p>
      </div>
    );
  }

  if (status === "invalid") {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-loss/25 bg-loss/10">
          <KeyRound className="h-6 w-6 text-loss" aria-hidden="true" />
        </div>
        <div className="space-y-2.5">
          <p className="eyebrow">Link problem</p>
          <h2 className="text-3xl font-bold leading-tight">
            Reset link invalid or expired
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Password reset links are single-use and expire quickly. Request a
            fresh link and try again.
          </p>
        </div>

        {formError ? <Alert>{formError}</Alert> : null}

        <div className="space-y-2.5">
          <Button asChild className="h-11 w-full">
            <Link href="/forgot-password">
              Request a new link
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="ghost" className="h-10 w-full">
            <Link href="/login">Back to log in</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow mb-2.5">Almost there</p>
        <h2 className="text-3xl font-bold leading-tight">
          Choose a new password
        </h2>
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          Link verified. Set a new password for your Xelon Market account.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}

        <div className="space-y-2">
          <Label htmlFor="password">New password</Label>
          <PasswordInput
            ref={passwordRef}
            id="password"
            name="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (errors.password) {
                setErrors((current) => ({ ...current, password: undefined }));
              }
            }}
            aria-invalid={Boolean(errors.password)}
            aria-describedby="reset-password-hint"
            disabled={loading}
          />
          <p
            id="reset-password-hint"
            className={cn(
              "flex items-center gap-1.5 text-[11px]",
              password.length >= 8 ? "text-brand" : "text-muted-foreground/70",
            )}
          >
            <CircleCheck
              className={cn(
                "h-3 w-3",
                password.length >= 8 ? "opacity-100" : "opacity-35",
              )}
              aria-hidden="true"
            />
            At least 8 characters
          </p>
          {errors.password ? (
            <p className="text-xs text-loss" role="alert">
              {errors.password}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirm new password</Label>
          <PasswordInput
            id="confirm-password"
            name="confirm-password"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            value={confirmPassword}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              if (errors.confirmPassword) {
                setErrors((current) => ({
                  ...current,
                  confirmPassword: undefined,
                }));
              }
            }}
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={
              errors.confirmPassword ? "reset-confirm-error" : undefined
            }
            disabled={loading}
          />
          {errors.confirmPassword ? (
            <p
              id="reset-confirm-error"
              className="text-xs text-loss"
              role="alert"
            >
              {errors.confirmPassword}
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
              Updating password…
            </>
          ) : (
            <>
              Update password
              <ArrowRight
                className="transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </>
          )}
        </Button>
      </form>
    </div>
  );
}