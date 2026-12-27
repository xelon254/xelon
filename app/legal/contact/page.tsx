import type { Metadata } from "next";
import { Mail, MessageSquare } from "lucide-react";

import { ContactForm } from "@/components/legal/contact-form";

export const metadata: Metadata = {
  title: "Contact",
  description: "Contact the Xelon Market team.",
};

export default function ContactPage() {
  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <p className="eyebrow">Contact</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Talk to us
        </h1>
        <p className="max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground">
          Questions about your account, a payment to confirm, or a bug to
          report — send us a note and we&apos;ll get back to you.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="rounded-2xl border border-line bg-panel p-5 sm:p-6">
          <ContactForm />
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-panel-soft p-5">
            <Mail className="size-5 text-brand" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-foreground">Email</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              support.xelonmarkets@xelonmarkets.tech
            </p>
          </div>
          <div className="rounded-xl border border-line bg-panel-soft p-5">
            <MessageSquare
              className="size-5 text-brand"
              aria-hidden="true"
            />
            <p className="mt-3 text-sm font-semibold text-foreground">
              Response time
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Usually within two business days.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}