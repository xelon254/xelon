"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

import { cn } from "@/lib/utils";

type CryptoWalletQrProps = {
  address: string;
  qrImage?: string | null;
  alt?: string;
  className?: string;
};

export function CryptoWalletQr({
  address,
  qrImage,
  alt,
  className,
}: CryptoWalletQrProps) {
  const [generated, setGenerated] = useState<string | null>(null);

  useEffect(() => {
    if (qrImage) {
      setGenerated(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(address, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setGenerated(url);
      })
      .catch(() => {
        if (!cancelled) setGenerated(null);
      });
    return () => {
      cancelled = true;
    };
  }, [address, qrImage]);

  const src = qrImage || generated;
  if (!src) {
    return (
      <div
        className={cn(
          "grid place-items-center bg-white text-[10px] text-slate-500",
          className,
        )}
      >
        Generating QR…
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt ?? `QR code for ${address}`}
      className={cn("block bg-white object-contain", className)}
    />
  );
}
