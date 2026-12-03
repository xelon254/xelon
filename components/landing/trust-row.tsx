import { Activity, Coins, Gauge, Monitor, Zap } from "lucide-react";

const items = [
  {
    icon: Zap,
    value: "0.0 pips",
    label: "Spreads across every market*",
  },
  {
    icon: Gauge,
    value: "1:2000",
    label: "Maximum leverage, chosen by you*",
  },
  {
    icon: Coins,
    value: "Crypto",
    label: "Bitcoin, Ethereum and more*",
  },
  {
    icon: Activity,
    value: "Synthetics",
    label: "Volatility indices around the clock*",
  },
];

export function TrustRow() {
  return (
    <section aria-labelledby="trust-heading" className="border-b border-line/60">
      <div className="container py-10 sm:py-12">
        <h2 id="trust-heading" className="sr-only">
          Platform highlights
        </h2>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
          {items.map(({ icon: Icon, value, label }) => (
            <div key={value} className="bg-panel p-5 sm:p-6">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-primary/20 bg-primary/[0.08]">
                <Icon className="h-4 w-4 text-brand" aria-hidden="true" />
              </div>
              <p className="mt-4 text-xl font-semibold tracking-tight text-brand sm:text-2xl">
                {value}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {label}
              </p>
            </div>
          ))}
        </div>

        <div
          id="platforms"
          className="mt-5 flex flex-col justify-between gap-2 text-[11px] text-muted-foreground/70 sm:flex-row sm:items-center"
        >
          <p>*Conditions apply. Leverage and spreads vary by instrument.</p>
          <p className="flex items-center gap-1.5">
            <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
            Web platform available · Desktop &amp; mobile apps coming soon
          </p>
        </div>
      </div>
    </section>
  );
}