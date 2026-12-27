"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, LoaderCircle, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocalStorage } from "@/lib/hooks/use-local-storage";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const countries = [
  "United States",
  "United Kingdom",
  "Germany",
  "France",
  "Netherlands",
  "South Africa",
  "Kenya",
  "Nigeria",
  "United Arab Emirates",
  "Australia",
  "Other",
];

const themes = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
] as const;

export function SettingsView() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priceAlerts, setPriceAlerts] = useLocalStorage(
    "xelon.pref.price-alerts",
    true,
  );
  const [tradeFills, setTradeFills] = useLocalStorage(
    "xelon.pref.trade-fills",
    true,
  );
  const [weeklySummary, setWeeklySummary] = useLocalStorage(
    "xelon.pref.weekly-summary",
    false,
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) {
          setError("Your session has expired. Sign in again to edit your profile.");
          return;
        }
        if (cancelled) {
          return;
        }
        setEmail(user.email ?? "");
        const { data } = await supabase
          .from("profiles")
          .select("full_name, country")
          .eq("id", user.id)
          .maybeSingle();
        if (!cancelled) {
          setFullName(data?.full_name ?? "");
          setCountry(data?.country ?? "");
        }
      } catch {
        if (!cancelled) {
          setError("Could not load your profile. Check the Supabase configuration.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (fullName.trim().length > 80) {
      setError("Keep your name under 80 characters.");
      return;
    }
    setSaving(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error("Session expired");
      }
      const { error: updateError } = await supabase
        .from("profiles")
        .update({
          full_name: fullName.trim() || null,
          country: country || null,
        })
        .eq("id", user.id);
      if (updateError) {
        throw updateError;
      }
      toast.success("Profile saved", {
        description: "Your account details have been updated.",
      });
    } catch {
      const message = "Could not save your profile. Please try again.";
      setError(message);
      toast.error("Save failed", { description: message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Settings</p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-[28px]">
          Account preferences
        </h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Profile, appearance, and notification settings.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-5 sm:p-6">
          <p className="text-sm font-semibold">Profile</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Stored in your Supabase profile row.
          </p>

          {loading ? (
            <div className="mt-6 space-y-4" aria-busy="true">
              <div className="h-10 animate-pulse rounded-xl bg-foreground/[0.06]" />
              <div className="h-10 animate-pulse rounded-xl bg-foreground/[0.06]" />
              <div className="h-10 w-32 animate-pulse rounded-lg bg-foreground/[0.06]" />
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              <div className="space-y-2">
                <Label htmlFor="settings-email">Email</Label>
                <Input
                  id="settings-email"
                  value={email}
                  readOnly
                  disabled
                  className="font-mono text-xs"
                />
                <p className="text-[10px] text-muted-foreground">
                  Email changes are handled by account security.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="settings-name">Full name</Label>
                <Input
                  id="settings-name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  disabled={saving}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="settings-country">Country</Label>
                <select
                  id="settings-country"
                  value={country}
                  onChange={(event) => setCountry(event.target.value)}
                  disabled={saving}
                  className="h-12 w-full rounded-xl border border-input bg-panel px-3 text-sm text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring disabled:opacity-50"
                >
                  <option value="">Select a country</option>
                  {countries.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              {error ? (
                <p className="text-xs text-loss" role="alert">
                  {error}
                </p>
              ) : null}

              <Button type="submit" disabled={saving} aria-busy={saving}>
                {saving ? (
                  <>
                    <LoaderCircle className="animate-spin" aria-hidden="true" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Check aria-hidden="true" />
                    Save profile
                  </>
                )}
              </Button>
            </form>
          )}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <p className="text-sm font-semibold">Appearance</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Theme preference is saved on this device.
            </p>
            <div
              className="mt-4 grid grid-cols-3 gap-1 rounded-lg border border-line bg-panel-soft p-1"
              role="radiogroup"
              aria-label="Theme"
            >
              {themes.map((item) => {
                const Icon = item.icon;
                const active = mounted
                  ? theme === item.id ||
                    (item.id === "system" && theme === "system")
                  : false;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setTheme(item.id)}
                    className={cn(
                      "inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-[11px] font-semibold transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </div>
            {mounted ? (
              <p className="mt-2 text-[10px] text-muted-foreground">
                Currently resolving to {resolvedTheme ?? "dark"}.
              </p>
            ) : null}
          </Card>

          <Card className="p-5">
            <p className="text-sm font-semibold">Notifications</p>
            <div className="mt-4 space-y-3">
              {[
                {
                  id: "price-alerts",
                  label: "Price alerts",
                  checked: priceAlerts,
                  set: setPriceAlerts,
                },
                {
                  id: "trade-fills",
                  label: "Trade confirmations",
                  checked: tradeFills,
                  set: setTradeFills,
                },
                {
                  id: "weekly-summary",
                  label: "Weekly account summary",
                  checked: weeklySummary,
                  set: setWeeklySummary,
                },
              ].map((item) => (
                <div key={item.id} className="flex items-center gap-2.5">
                  <Checkbox
                    id={item.id}
                    checked={item.checked}
                    onCheckedChange={(checked) =>
                      item.set(checked === true)
                    }
                  />
                  <Label
                    htmlFor={item.id}
                    className="text-[13px] font-semibold text-muted-foreground"
                  >
                    {item.label}
                  </Label>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}