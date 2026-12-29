"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { CryptoWalletQr } from "@/components/crypto-wallet-qr";
import type { StaticCryptoWalletOption } from "@/lib/crypto/static-wallets";

type CryptoWalletPanelProps = {
  wallet: StaticCryptoWalletOption;
};

export function CryptoWalletPanel({ wallet }: CryptoWalletPanelProps) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopied(false);
  }, [wallet.id]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-line bg-panel-soft p-3">
      <div className="flex flex-col items-center gap-2">
        <div className="rounded-lg bg-white p-2">
          <CryptoWalletQr
            address={wallet.address}
            qrImage={wallet.qrImage}
            alt={`QR code for ${wallet.asset} ${wallet.network} deposit address`}
            className="h-[176px] w-[176px] sm:h-[200px] sm:w-[200px]"
          />
        </div>
        <p className="text-center text-[11px] text-muted-foreground">
          Send only{" "}
          <span className="font-bold text-foreground">{wallet.asset}</span> on{" "}
          <span className="font-bold text-foreground">{wallet.network}</span>.
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          {wallet.asset} address · {wallet.network}
        </p>
        <div className="flex items-start gap-2 rounded-md border border-line bg-background p-2">
          <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed">
            {wallet.address}
          </code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={copyAddress}
            aria-label="Copy deposit address"
            className="shrink-0"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
    </div>
  );
}
