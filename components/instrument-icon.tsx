import { useId } from "react";

import type { MarketCategory } from "@/lib/mock/markets";

type InstrumentIconProps = {
  symbol: string;
  category: MarketCategory;
  size?: number;
  className?: string;
};

const FX_META: Record<string, { glyph: string }> = {
  USD: { glyph: "$" },
  EUR: { glyph: "€" },
  GBP: { glyph: "£" },
  JPY: { glyph: "¥" },
  AUD: { glyph: "A" },
  CAD: { glyph: "C" },
  CHF: { glyph: "F" },
  NZD: { glyph: "N" },
};

function BarStack({ silver, id }: { silver: boolean; id: string }) {
  const stops = silver
    ? ["#F8FAFC", "#CBD5E1", "#94A3B8"]
    : ["#FFF3B0", "#F5C518", "#B8860B"];
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={stops[0]} />
          <stop offset="55%" stopColor={stops[1]} />
          <stop offset="100%" stopColor={stops[2]} />
        </linearGradient>
      </defs>
      <g
        fill={`url(#${id})`}
        stroke={silver ? "#64748B" : "#8A6300"}
        strokeWidth="0.6"
        strokeLinejoin="round"
      >
        <path d="M7 12.1 14.6 9.6 20.2 11.2 12.6 13.7Z" />
        <path d="M3 17 11.2 14.4 20.6 16.6 12.4 19.2Z" />
      </g>
      <path
        d="M5.4 16.6 11.6 14.7"
        stroke="#FFFFFF"
        strokeOpacity="0.55"
        strokeWidth="0.6"
        strokeLinecap="round"
      />
      <path
        d="M9.2 11.7 14.2 10"
        stroke="#FFFFFF"
        strokeOpacity="0.5"
        strokeWidth="0.55"
        strokeLinecap="round"
      />
    </>
  );
}

function Coin({
  color,
  glyph,
  size = 12,
}: {
  color: string;
  glyph: string;
  size?: number;
}) {
  return (
    <g>
      <circle cx="12" cy="12" r="9" fill={color} />
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.35"
        strokeWidth="1"
      />
      <text
        x="12"
        y={12 + size * 0.36}
        textAnchor="middle"
        fontSize={size}
        fontWeight="700"
        fill="#FFFFFF"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {glyph}
      </text>
    </g>
  );
}

export function InstrumentIcon({
  symbol,
  category,
  size = 24,
  className,
}: InstrumentIconProps) {
  const gradientId = useId();
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    className,
    "aria-hidden": true as const,
  };

  if (symbol === "XAUUSD" || symbol === "XAGUSD") {
    return (
      <svg {...common}>
        <BarStack silver={symbol === "XAGUSD"} id={gradientId} />
      </svg>
    );
  }

  if (category === "Crypto") {
    if (symbol === "BTCUSD") {
      return (
        <svg {...common}>
          <Coin color="#F7931A" glyph="₿" size={13} />
        </svg>
      );
    }
    if (symbol === "ETHUSD") {
      return (
        <svg {...common}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#A5B4FC" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <path d="M12 2.4 18.6 12 12 15.8 5.4 12Z" fill={`url(#${gradientId})`} />
          <path
            d="M12 17.4 18.6 13.2 12 21.6 5.4 13.2Z"
            fill="#6366F1"
            opacity="0.85"
          />
          <path
            d="M12 2.4 12 15.8 5.4 12Z"
            fill="#FFFFFF"
            opacity="0.18"
          />
        </svg>
      );
    }
    return (
      <svg {...common}>
        <Coin color="#8B5CF6" glyph={symbol.slice(0, 1)} size={11} />
      </svg>
    );
  }

  if (category === "Forex") {
    const base = FX_META[symbol.slice(0, 3)] ?? { glyph: symbol.slice(0, 1) };
    const quote = FX_META[symbol.slice(3, 6)] ?? {
      glyph: symbol.slice(3, 4),
    };
    return (
      <svg {...common}>
        <circle cx="8.6" cy="12" r="6.4" fill="#3B82F6" />
        <circle
          cx="8.6"
          cy="12"
          r="6.4"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.4"
          strokeWidth="0.8"
        />
        <text
          x="8.6"
          y="14.5"
          textAnchor="middle"
          fontSize="7"
          fontWeight="700"
          fill="#FFFFFF"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {base.glyph}
        </text>
        <circle cx="15.4" cy="12" r="6.4" fill="#10B981" />
        <circle
          cx="15.4"
          cy="12"
          r="6.4"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.5"
          strokeWidth="0.8"
        />
        <text
          x="15.4"
          y="14.5"
          textAnchor="middle"
          fontSize="7"
          fontWeight="700"
          fill="#FFFFFF"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {quote.glyph}
        </text>
      </svg>
    );
  }

  // Synthetics: a bolt in a tinted tile, coloured by index family.
  const tint = symbol.startsWith("BOOM")
    ? { from: "#FBBF24", to: "#B45309" }
    : symbol.startsWith("CRASH")
      ? { from: "#FB7185", to: "#9F1239" }
      : { from: "#A78BFA", to: "#5B21B6" };
  return (
    <svg {...common}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={tint.from} />
          <stop offset="100%" stopColor={tint.to} />
        </linearGradient>
      </defs>
      <rect
        x="2.5"
        y="2.5"
        width="19"
        height="19"
        rx="5.5"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M13.4 3.6 6.8 13h4L10.2 20.4 17.6 10.6h-4.4Z"
        fill="#FFFFFF"
        fillOpacity="0.92"
      />
    </svg>
  );
}
