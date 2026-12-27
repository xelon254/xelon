import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "The terms that govern your use of Xelon Market.",
};

export default function TermsPage() {
  return (
    <article className="space-y-8">
      <header className="space-y-3">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Terms of use
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated 4 December 2026
        </p>
      </header>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            1. The service
          </h2>
          <p>
            Xelon Market is an online trading platform for forex, metals,
            crypto, and synthetic indices. Orders placed on a live account are
            submitted to our execution systems and filled against pricing from
            our market data providers. A practice account is also available for
            testing strategies with virtual funds.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            2. Accounts
          </h2>
          <p>
            You must be at least 18 years old and provide accurate information
            when you open an account. You are responsible for keeping your login
            credentials secure and for all activity that happens under your
            account. Tell us immediately if you believe your account has been
            accessed without your permission.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            3. Deposits, withdrawals, and balances
          </h2>
          <p>
            Live accounts are funded through the payment methods shown in the
            wallet. Deposits and withdrawals are reviewed and approved by our
            team before funds are credited or released. Balances, open
            positions, and transaction records are held on our servers and form
            the record of your account.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            4. Market data and execution
          </h2>
          <p>
            Quotes are indicative and may differ from the price at which an
            order is filled, particularly in fast or illiquid markets. Pending
            orders, stop-loss, and take-profit levels are executed when our
            systems observe a qualifying price; gaps and slippage can occur.
            Positions may be closed automatically if your margin level falls
            below the required threshold. Nothing on this site is investment
            advice or a recommendation to trade.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            5. Risk
          </h2>
          <p>
            Trading on margin carries a high level of risk. Leverage magnifies
            both gains and losses, and you may lose more than you deposit.
            Only trade with money you can afford to lose.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            6. Acceptable use
          </h2>
          <p>
            Do not attempt to disrupt the service, access other users&apos;
            data, manipulate prices, or use the platform for unlawful purposes.
            We may suspend or close accounts that violate these terms.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            7. Liability
          </h2>
          <p>
            The service is provided &quot;as is&quot;. To the maximum extent
            permitted by law, we are not liable for losses arising from market
            movements, interruptions, delays, or inaccurate data.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">
            8. Contact
          </h2>
          <p>
            Questions about these terms? Email{" "}
            <a
              href="mailto:support.xelonmarkets@xelonmarkets.tech"
              className="font-semibold text-brand hover:text-brand/80"
            >
              support.xelonmarkets@xelonmarkets.tech
            </a>{" "}
            or use the{" "}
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
