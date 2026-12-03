"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, CircleCheck, LoaderCircle, Mail } from "lucide-react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_SETUP_MESSAGE } from "@/lib/supabase/config";
import { getAuthErrorMessage, isValidEmail } from "@/lib/auth/errors";
import { authCallbackUrl } from "@/lib/auth/paths";
import { cn } from "@/lib/utils";
import { PasswordInput } from "./password-input";
import { SocialButtons } from "./social-buttons";

type SignupFormProps = {
  nextPath: string;
  demoPlan?: boolean;
};

type FieldErrors = {
  email?: string;
  password?: string;
  confirmPassword?: string;
  terms?: string;
};

const RESEND_COOLDOWN_SECONDS = 30;

export function SignupForm({ nextPath, demoPlan = false }: SignupFormProps) {
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const termsRef = useRef<HTMLButtonElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }
    const timer = window.setTimeout(
      () => setCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const nextErrors: FieldErrors = {};
    if (!email.trim()) {
      nextErrors.email = "Enter your email address.";
    } else if (!isValidEmail(email.trim())) {
      nextErrors.email = "Enter a valid email address.";
    }
    if (password.length < 8) {
      nextErrors.password = "Use at least 8 characters.";
    }
    if (confirmPassword !== password) {
      nextErrors.confirmPassword = "Passwords don't match.";
    }
    if (!terms) {
      nextErrors.terms = "Please accept the terms to continue.";
    }

    setErrors(nextErrors);
    if (nextErrors.email) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordRef.current?.focus();
      return;
    }
    if (nextErrors.confirmPassword) {
      confirmRef.current?.focus();
      return;
    }
    if (nextErrors.terms) {
      termsRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: authCallbackUrl(window.location.origin, nextPath),
        },
      });

      const isExistingAccount =
        error?.code === "user_already_exists" ||
        error?.code === "email_exists" ||
        /already registered/i.test(error?.message ?? "");

      if (error && !isExistingAccount) {
        const message = getAuthErrorMessage(error, "signup");
        setFormError(message);
        toast.error("Sign-up failed", { description: message });
        return;
      }

      // Neutral response: never reveal whether the email is already registered.
      setSentTo(email.trim());
      toast.success("Check your inbox", {
        description: "We've sent a confirmation link if one is needed.",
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

  async function handleResend() {
    if (!sentTo || resending || cooldown > 0) {
      return;
    }

    setResending(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: sentTo,
        options: {
          emailRedirectTo: authCallbackUrl(
            window.location.origin,
            nextPath,
          ),
        },
      });

      if (error) {
        toast.error("Couldn't resend the email", {
          description: getAuthErrorMessage(error, "email"),
        });
        return;
      }

      toast.success("Confirmation email sent again");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      toast.error("Supabase isn't configured", {
        description: SUPABASE_SETUP_MESSAGE,
      });
    } finally {
      setResending(false);
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-primary/30 bg-primary/10">
          <Mail className="h-6 w-6 text-brand" aria-hidden="true" />
        </div>
        <div className="space-y-2.5">
          <p className="eyebrow">One more step</p>
          <h2 className="text-3xl font-semibold leading-tight">
            Check your inbox
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            If an account can be created for{" "}
            <span className="font-medium text-foreground">{sentTo}</span>,
            we&apos;ve sent a confirmation link. Click it to activate your
            account.
          </p>
          <p className="text-xs text-muted-foreground/70">
            Already registered?{" "}
            <Link
              href="/login"
              className="font-medium text-brand hover:underline"
            >
              Log in instead
            </Link>
            . Didn&apos;t get anything? Check your spam folder.
          </p>
        </div>

        <div className="space-y-2.5">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full"
            onClick={handleResend}
            disabled={resending || cooldown > 0}
            aria-busy={resending}
          >
            {resending ? (
              <>
                <LoaderCircle className="animate-spin" aria-hidden="true" />
                Sending…
              </>
            ) : cooldown > 0 ? (
              `Resend available in ${cooldown}s`
            ) : (
              "Resend confirmation email"
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-10 w-full"
            onClick={() => {
              setSentTo(null);
              setPassword("");
              setConfirmPassword("");
            }}
          >
            Use a different email
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground/60">
          Trading involves risk of loss.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow mb-2.5">Get started</p>
        <h2 className="text-3xl font-semibold leading-tight">
          Open your Xelon Market account
        </h2>
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          {demoPlan
            ? "Start with a practice account and $100,000 in virtual funds across forex, metals, crypto & synthetics — switch to live whenever you're ready."
            : "Open your account in seconds. Fund it when you're ready and trade forex, metals, crypto & synthetics with zero spreads."}
        </p>
      </div>

      <SocialButtons />

      <div className="relative">
        <div className="absolute inset-0 flex items-center" aria-hidden="true">
          <span className="w-full border-t border-line" />
        </div>
        <div className="relative flex justify-center text-[11px] uppercase tracking-[0.14em]">
          <span className="bg-panel px-3 text-muted-foreground">
            or with email
          </span>
        </div>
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
              if (errors.email) {
                setErrors((current) => ({ ...current, email: undefined }));
              }
            }}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            disabled={loading}
          />
          {errors.email ? (
            <p id="signup-email-error" className="text-xs text-loss" role="alert">
              {errors.email}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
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
            aria-describedby={
              errors.password
                ? "signup-password-error"
                : "signup-password-hint"
            }
            disabled={loading}
          />
          {errors.password ? (
            <p
              id="signup-password-error"
              className="text-xs text-loss"
              role="alert"
            >
              {errors.password}
            </p>
          ) : (
            <p
              id="signup-password-hint"
              className={cn(
                "flex items-center gap-1.5 text-[11px]",
                password.length >= 8
                  ? "text-brand"
                  : "text-muted-foreground/70",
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
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirm password</Label>
          <PasswordInput
            ref={confirmRef}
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
              errors.confirmPassword ? "confirm-password-error" : undefined
            }
            disabled={loading}
          />
          {errors.confirmPassword ? (
            <p
              id="confirm-password-error"
              className="text-xs text-loss"
              role="alert"
            >
              {errors.confirmPassword}
            </p>
          ) : null}
        </div>

        <div className="space-y-2 pt-0.5">
          <div className="flex items-start gap-2.5">
            <Checkbox
              ref={termsRef}
              id="terms"
              checked={terms}
              onCheckedChange={(checked) => {
                setTerms(checked === true);
                if (errors.terms) {
                  setErrors((current) => ({ ...current, terms: undefined }));
                }
              }}
              aria-invalid={Boolean(errors.terms)}
              aria-describedby={errors.terms ? "terms-error" : undefined}
              disabled={loading}
              className="mt-0.5"
            />
            <Label
              htmlFor="terms"
              className="text-[13px] font-normal leading-relaxed text-muted-foreground"
            >
              I agree to the Xelon Market terms of use and privacy policy, and
              understand this is a simulation with no real funds.
            </Label>
          </div>
          {errors.terms ? (
            <p id="terms-error" className="text-xs text-loss" role="alert">
              {errors.terms}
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
              Creating account…
            </>
          ) : (
            <>
              Create account
              <ArrowRight
                className="transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </>
          )}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-medium text-brand transition-colors hover:text-brand/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Log in
        </Link>
      </p>
    </div>
  );
}