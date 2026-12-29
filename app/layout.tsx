import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";

import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toaster";

import "./globals.css";

const defaultTitle = "Xelon Market — Trade the world's markets";
const defaultDescription =
  "Trade forex, metals, crypto, and synthetic indices on Xelon Market — zero spreads, leverage up to 1:Unlimited, and instant execution from one focused workspace.";
const shareImageAlt = "Xelon Market — trade, invest, grow";
const shareDescription =
  "Trade forex, metals, crypto & synthetics — zero spreads, instant execution.";

export const metadata: Metadata = {
  title: {
    default: defaultTitle,
    template: "%s · Xelon Market",
  },
  description: defaultDescription,
  applicationName: "Xelon Market",
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "https://xelonmarkets.tech",
  ),
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Xelon Market",
    locale: "en_US",
    title: defaultTitle,
    description: shareDescription,
    images: [
      {
        url: "/brand/xelon-market-og-v2.jpg",
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: shareImageAlt,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: defaultTitle,
    description: shareDescription,
    images: [
      {
        url: "/brand/xelon-market-og-v2.jpg",
        alt: shareImageAlt,
      },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#0B0E14",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background font-sans font-bold text-foreground antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <a
            href="#main"
            className="sr-only z-[100] rounded-md bg-primary px-4 py-2 text-sm font-bold text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
          >
            Skip to content
          </a>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}