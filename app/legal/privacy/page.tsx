import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Xelon Market collects, uses, and protects your data.",
};

export default function PrivacyPage() {
  return (
    <article className="space-y-8">
      <header className="space-y-3">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Privacy policy
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated 4 December 2026
        </p>
      </header>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            What we store
          </h2>
          <p>
            When you create an account we store your email address and, if you
            provide it, your name and country. Passwords are hashed by our
            authentication provider and are never visible to us. Live accounts
            also store balances, deposits, withdrawals, positions, pending
            orders, and trade history so that your account can be settled
            accurately.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            Practice accounts
          </h2>
          <p>
            Practice account funds, positions, and transaction history are kept
            in your browser&apos;s local storage. Clearing site data resets the
            practice account.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            How we use data
          </h2>
          <p>
            We use your account details to sign you in, to show your profile,
            and to operate your trading account. We do not sell personal data,
            run advertising trackers, or share information with third parties
            for marketing.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            Third-party services
          </h2>
          <p>
            Authentication and account data are handled by Supabase. Live
            quotes are streamed from our market data providers. Deposit and
            withdrawal confirmations are processed manually, and contact
            messages may be delivered through an email provider.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            Your choices
          </h2>
          <p>
            You can update your profile in the dashboard settings or request
            deletion of your account by emailing{" "}
            <a
              href="mailto:support.xelonmarkets@xelonmarkets.tech"
              className="font-semibold text-brand hover:text-brand/80"
            >
              support.xelonmarkets@xelonmarkets.tech
            </a>{" "}
            or using the{" "}
            <Link
              href="/legal/contact"
              className="font-semibold text-brand hover:text-brand/80"
            >
              contact form
            </Link>
            .
          </p>
        </section>
      </div>
    </article>
  );
}
