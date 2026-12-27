import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    container: {
      center: true,
      padding: {
        DEFAULT: "1.25rem",
        sm: "1.5rem",
        lg: "2rem",
      },
      screens: {
        "2xl": "1320px",
      },
    },
    extend: {
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        brand: {
          DEFAULT: "hsl(var(--brand))",
          dim: "hsl(var(--brand-dim))",
          deep: "#2b2405",
        },
        loss: {
          DEFAULT: "hsl(var(--loss))",
          dim: "hsl(var(--loss-dim))",
        },
        gain: {
          DEFAULT: "hsl(var(--gain))",
          dim: "hsl(var(--gain-dim))",
        },
        profit: "hsl(var(--profit))",
        panel: {
          DEFAULT: "hsl(var(--panel))",
          raised: "hsl(var(--panel-raised))",
          soft: "hsl(var(--panel-soft))",
        },
        line: "hsl(var(--line))",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xl: "calc(var(--radius) + 4px)",
        "2xl": "calc(var(--radius) + 8px)",
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"Overpass Mono"', '"GeistSans"', '"GeistSans Fallback"', "ui-sans-serif", "sans-serif"],
      },
      letterSpacing: {
        tightest: "-0.045em",
      },
      boxShadow: {
        panel: "var(--shadow-panel)",
        float: "var(--shadow-float)",
        glow: "0 0 0 1px rgba(255,207,1,0.3), 0 12px 40px -12px rgba(255,207,1,0.3)",
      },
      keyframes: {
        marquee: {
          from: { transform: "translateX(0)" },
          to: { transform: "translateX(-50%)" },
        },
        "fade-up": {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "pulse-dot": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.45", transform: "scale(0.85)" },
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
        "flash-up": {
          "0%": { color: "hsl(var(--brand))" },
          "100%": { color: "inherit" },
        },
        "flash-down": {
          "0%": { color: "hsl(var(--loss))" },
          "100%": { color: "inherit" },
        },
        "flash-profit": {
          "0%": { color: "hsl(var(--profit))" },
          "100%": { color: "inherit" },
        },
        "flash-loss": {
          "0%": { color: "hsl(var(--loss))" },
          "100%": { color: "inherit" },
        },
      },
      animation: {
        marquee: "marquee 44s linear infinite",
        "fade-up": "fade-up 0.6s cubic-bezier(0.16, 1, 0.3, 1) both",
        "pulse-dot": "pulse-dot 2.4s ease-in-out infinite",
        shimmer: "shimmer 1.6s infinite",
        "flash-up": "flash-up 320ms ease-out",
        "flash-down": "flash-down 320ms ease-out",
        "flash-profit": "flash-profit 320ms ease-out",
        "flash-loss": "flash-loss 320ms ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;