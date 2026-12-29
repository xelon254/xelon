"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ExternalLink,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  addCryptoWallet,
  approveCryptoDeposit,
  rejectCryptoDeposit,
  removeCryptoWallet,
  saveCryptoWallet,
} from "@/app/actions/crypto-deposits";
import { CryptoWalletQr } from "@/components/crypto-wallet-qr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  MAX_CRYPTO_QR_DATA_URL_LENGTH,
  isValidCryptoQrDataUrl,
} from "@/lib/crypto/static-wallets";
import { cn, formatDateTime, formatMoney } from "@/lib/utils";

const OTHER_REASON = "Other reason (use the note below)";

const cryptoRejectReasons = [
  "Transaction hash was not found on-chain.",
  "Amount received differs from the USD amount entered.",
  "Payment was sent on the wrong network or to a different address.",
  "Transaction does not have enough confirmations yet. Please wait and resubmit.",
  "This transaction hash was already used.",
  OTHER_REASON,
];

const QR_MAX_DIMENSION = 384;

export type AdminCryptoWalletRow = {
  code: string;
  asset: string;
  network: string;
  address: string;
  qrImage: string | null;
  explorerTxBaseUrl: string | null;
  enabled: boolean;
  builtIn: boolean;
  updatedAt: string | null;
};

export type AdminCryptoDepositRow = {
  id: string;
  email: string;
  walletCode: string;
  asset: string;
  network: string;
  walletAddress: string;
  explorerTxBaseUrl: string | null;
  amountUsd: number;
  creditUsd: number;
  txHash: string | null;
  screenshotAttached: boolean;
  status: "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  createdAt: string;
  processedAt: string | null;
};

function shortAddress(address: string): string {
  if (address.length <= 20) {
    return address;
  }
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}

function txHref(
  explorerTxBaseUrl: string | null,
  txHash: string | null,
): string | null {
  return explorerTxBaseUrl && txHash
    ? `${explorerTxBaseUrl}${txHash}`
    : null;
}

async function fileToQrDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Choose a PNG, JPG, or WebP image.");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("Image is too large. Choose one under 8 MB.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not read that image."));
      element.src = objectUrl;
    });

    const width = img.naturalWidth || QR_MAX_DIMENSION;
    const height = img.naturalHeight || QR_MAX_DIMENSION;
    const scale = Math.min(1, QR_MAX_DIMENSION / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not process that image.");
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(img, 0, 0, targetWidth, targetHeight);

    let dataUrl = canvas.toDataURL("image/png");
    if (dataUrl.length > MAX_CRYPTO_QR_DATA_URL_LENGTH) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    }
    if (
      dataUrl.length > MAX_CRYPTO_QR_DATA_URL_LENGTH ||
      !isValidCryptoQrDataUrl(dataUrl)
    ) {
      throw new Error("QR image is too large after resizing. Use a smaller image.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function TxLink({
  explorerTxBaseUrl,
  txHash,
}: {
  explorerTxBaseUrl: string | null;
  txHash: string | null;
}) {
  if (!txHash) {
    return (
      <span className="font-mono text-[11px] text-muted-foreground">
        No tx hash
      </span>
    );
  }
  const href = txHref(explorerTxBaseUrl, txHash);
  const label =
    txHash.length > 20
      ? `${txHash.slice(0, 10)}…${txHash.slice(-8)}`
      : txHash;
  if (!href) {
    return (
      <span className="font-mono text-[11px] text-muted-foreground" title={txHash}>
        {label}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[11px] text-brand transition-colors hover:text-brand/80 hover:underline"
      title={txHash}
    >
      {label}
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
    </a>
  );
}

export function AdminCryptoView({
  wallets,
  deposits,
  setupRequired,
}: {
  wallets: AdminCryptoWalletRow[];
  deposits: AdminCryptoDepositRow[];
  setupRequired: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [walletDraft, setWalletDraft] = useState<AdminCryptoWalletRow | null>(
    null,
  );
  const [assetInput, setAssetInput] = useState("");
  const [networkInput, setNetworkInput] = useState("");
  const [explorerInput, setExplorerInput] = useState("");
  const [address, setAddress] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [walletSaving, setWalletSaving] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newAsset, setNewAsset] = useState("");
  const [newNetwork, setNewNetwork] = useState("");
  const [newExplorer, setNewExplorer] = useState("");
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<AdminCryptoWalletRow | null>(
    null,
  );
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [approveTarget, setApproveTarget] =
    useState<AdminCryptoDepositRow | null>(null);
  const [creditInput, setCreditInput] = useState("");
  const [approveError, setApproveError] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] =
    useState<AdminCryptoDepositRow | null>(null);
  const [rejectReason, setRejectReason] = useState(cryptoRejectReasons[0]);
  const [rejectNote, setRejectNote] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const pending = deposits.filter((row) => row.status === "pending");
  const processed = deposits.filter((row) => row.status !== "pending");
  const draftAddress = address.trim();
  const draftQrPreview = qrImage;
  const creditValue = Math.round(Number(creditInput) * 100) / 100;
  const creditValid =
    /^\d+(?:\.\d{1,2})?$/.test(creditInput.trim()) &&
    Number.isFinite(creditValue) &&
    creditValue > 0 &&
    creditValue <= 1_000_000;

  function openWalletEdit(wallet: AdminCryptoWalletRow) {
    setWalletDraft(wallet);
    setAssetInput(wallet.asset);
    setNetworkInput(wallet.network);
    setExplorerInput(wallet.explorerTxBaseUrl ?? "");
    setAddress(wallet.address);
    setEnabled(wallet.enabled);
    setQrImage(wallet.qrImage);
    setWalletError(null);
    setQrBusy(false);
  }

  function closeWalletEdit() {
    if (walletSaving || qrBusy) {
      return;
    }
    setWalletDraft(null);
    setWalletError(null);
    setQrBusy(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function openAddWallet() {
    setNewAsset("");
    setNewNetwork("");
    setNewExplorer("");
    setAddError(null);
    setAddSaving(false);
    setAddOpen(true);
  }

  function closeAddWallet() {
    if (addSaving) {
      return;
    }
    setAddOpen(false);
    setAddError(null);
  }

  async function handleAddWallet() {
    const asset = newAsset.trim();
    const network = newNetwork.trim();
    if (!asset || !network) {
      setAddError("Enter both a coin and a network.");
      return;
    }
    setAddSaving(true);
    setAddError(null);
    const result = await addCryptoWallet({
      asset,
      network,
      explorerTxBaseUrl: newExplorer.trim() || null,
    });
    setAddSaving(false);
    if (!result.ok) {
      setAddError(result.error);
      return;
    }
    toast.success("Coin / network added", {
      description: `${asset.toUpperCase()} · ${network} was added. Add its address, then enable it.`,
    });
    setAddOpen(false);
    startTransition(() => router.refresh());
  }

  function openRemoveWallet(wallet: AdminCryptoWalletRow) {
    setRemoveTarget(wallet);
    setRemoveError(null);
    setRemoveBusy(false);
  }

  async function handleRemoveWallet() {
    if (!removeTarget) {
      return;
    }
    const target = removeTarget;
    setRemoveBusy(true);
    setRemoveError(null);
    const result = await removeCryptoWallet(target.code);
    setRemoveBusy(false);
    if (!result.ok) {
      setRemoveError(result.error);
      return;
    }
    toast.success("Coin / network removed", {
      description: `${target.asset} · ${target.network} is hidden from clients. Existing deposits keep their saved details.`,
    });
    setRemoveTarget(null);
    startTransition(() => router.refresh());
  }

  async function handleQrFile(file: File | undefined) {
    if (!file) {
      return;
    }
    setQrBusy(true);
    setWalletError(null);
    try {
      const dataUrl = await fileToQrDataUrl(file);
      setQrImage(dataUrl);
    } catch (error) {
      setWalletError(
        error instanceof Error ? error.message : "Could not read that image.",
      );
    } finally {
      setQrBusy(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleSaveWallet() {
    if (!walletDraft) {
      return;
    }
    setWalletSaving(true);
    setWalletError(null);
    const result = await saveCryptoWallet({
      code: walletDraft.code,
      asset: assetInput,
      network: networkInput,
      address,
      qrImage,
      explorerTxBaseUrl: explorerInput.trim() || null,
      enabled,
    });
    setWalletSaving(false);

    if (!result.ok) {
      setWalletError(result.error);
      return;
    }

    toast.success("Wallet saved", {
      description: `${walletDraft.asset} · ${walletDraft.network} is ${
        enabled ? "visible" : "hidden"
      } on the client deposit screen.`,
    });
    setWalletDraft(null);
    startTransition(() => router.refresh());
  }

  function openApprove(row: AdminCryptoDepositRow) {
    setApproveTarget(row);
    setCreditInput(row.amountUsd.toFixed(2));
    setApproveError(null);
  }

  async function handleApprove() {
    if (!approveTarget || !creditValid) {
      setApproveError("Enter a USD credit from 0.01 to 1,000,000.");
      return;
    }
    const target = approveTarget;
    setPendingId(target.id);
    setApproveError(null);
    const result = await approveCryptoDeposit(target.id, creditValue);
    setPendingId(null);

    if (!result.ok) {
      setApproveError(result.error);
      return;
    }

    setApproveTarget(null);
    toast.success("Crypto deposit approved", {
      description: `${target.email} credited ${formatMoney(creditValue)}.`,
    });
    startTransition(() => router.refresh());
  }

  function openReject(row: AdminCryptoDepositRow) {
    setRejectTarget(row);
    setRejectReason(cryptoRejectReasons[0]);
    setRejectNote("");
    setRejectError(null);
  }

  async function handleReject() {
    if (!rejectTarget) {
      return;
    }
    const note = rejectNote.trim();
    const reason =
      rejectReason === OTHER_REASON
        ? note || "Crypto deposit was not approved."
        : note
          ? `${rejectReason} Note: ${note}`
          : rejectReason;
    const target = rejectTarget;
    setPendingId(target.id);
    setRejectError(null);
    const result = await rejectCryptoDeposit(target.id, reason);
    setPendingId(null);

    if (!result.ok) {
      setRejectError(result.error);
      return;
    }

    setRejectTarget(null);
    toast.success("Crypto deposit rejected", {
      description: `${target.asset} deposit from ${target.email} was not credited.`,
    });
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-6">
      {setupRequired ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/[0.06] p-4 text-[12px]">
          <p className="font-bold text-amber-200">Crypto tables are not set up</p>
          <p className="mt-1 text-muted-foreground">
            Run{" "}
            <code className="font-mono text-foreground">
              supabase/static-crypto-wallets.sql
            </code>{" "}
            in the Supabase database, then reload this page.
          </p>
        </div>
      ) : null}

      <section className="rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">Static wallet addresses</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Clients see enabled wallets with a saved address. If no QR image is
              uploaded, a QR code is generated from the address.
            </p>
          </div>
          <Button type="button" size="sm" onClick={openAddWallet}>
            <Plus aria-hidden="true" />
            Add coin / network
          </Button>
        </div>

        <div className="grid gap-4 p-4 md:grid-cols-2">
          {wallets.map((wallet) => (
            <div
              key={wallet.code}
              className="rounded-xl border border-line bg-panel-soft p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">{wallet.asset}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {wallet.network}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  <Badge variant="outline">
                    {wallet.builtIn ? "Built-in" : "Custom"}
                  </Badge>
                  <Badge variant={wallet.enabled ? "success" : "outline"}>
                    {wallet.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </div>
              </div>

              <div className="mt-3 flex gap-3">
                <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-white p-1.5">
                  {wallet.address.length >= 16 ? (
                    <CryptoWalletQr
                      address={wallet.address}
                      qrImage={wallet.qrImage}
                      alt={`QR code for ${wallet.asset} ${wallet.network} wallet`}
                      className="h-full w-full"
                    />
                  ) : (
                    <span className="px-1 text-center text-[10px] leading-tight text-slate-500">
                      No address yet
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Deposit address
                  </p>
                  {wallet.address ? (
                    <code className="block break-all font-mono text-[11px] leading-relaxed">
                      {wallet.address}
                    </code>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Not configured
                    </p>
                  )}
                  {wallet.updatedAt ? (
                    <p className="text-[10px] text-muted-foreground">
                      Updated {formatDateTime(wallet.updatedAt)}
                    </p>
                  ) : null}
                  {wallet.explorerTxBaseUrl ? (
                    <p
                      className="truncate text-[10px] text-muted-foreground"
                      title={wallet.explorerTxBaseUrl}
                    >
                      Explorer: {wallet.explorerTxBaseUrl}
                    </p>
                  ) : (
                    <p className="text-[10px] text-muted-foreground">
                      Explorer: raw tx hash (no link)
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-3 flex justify-end gap-1.5">
                {!wallet.builtIn ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => openRemoveWallet(wallet)}
                  >
                    <Trash2 aria-hidden="true" />
                    Remove
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openWalletEdit(wallet)}
                >
                  <Pencil aria-hidden="true" />
                  Edit wallet
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">Pending crypto deposits</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Verify the wallet or transaction, adjust the USD credit if needed,
              then approve. Screenshots are not uploaded — ask customers marked
              &quot;Screenshot added&quot; to send theirs for faster confirmation.
            </p>
          </div>
          <Badge variant={pending.length ? "warning" : "outline"}>
            {pending.length} pending
          </Badge>
        </div>

        {pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No pending crypto deposits.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Asset</TableHead>
                  <TableHead className="text-right">Requested</TableHead>
                  <TableHead>Transaction</TableHead>
                  <TableHead>Proof</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((row) => {
                  const busy = pendingId === row.id;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                        {formatDateTime(row.createdAt)}
                      </TableCell>
                      <TableCell className="text-[12px]">{row.email}</TableCell>
                      <TableCell className="text-[12px]">
                        <span className="block font-bold">{row.asset}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {row.network}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                        {formatMoney(row.amountUsd)}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <TxLink
                            explorerTxBaseUrl={row.explorerTxBaseUrl}
                            txHash={row.txHash}
                          />
                          <p
                            className="max-w-[220px] truncate font-mono text-[10px] text-muted-foreground"
                            title={row.walletAddress}
                          >
                            {shortAddress(row.walletAddress)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.screenshotAttached ? (
                          <div className="space-y-1">
                            <Badge
                              variant="warning"
                              title="The screenshot stays on the customer's device and was not uploaded. Ask them to send it for faster confirmation."
                            >
                              Screenshot added
                            </Badge>
                            <p className="max-w-[180px] text-[10px] leading-snug text-muted-foreground">
                              Ask customer to send it for faster confirmation.
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            No screenshot
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openApprove(row)}
                            disabled={busy}
                            aria-busy={busy}
                            className="bg-amber-400 text-black hover:bg-amber-300"
                          >
                            {busy ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Check aria-hidden="true" />
                            )}
                            Approve
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => openReject(row)}
                            disabled={busy}
                          >
                            <X aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-bold">Processed crypto deposits</h2>
        </div>
        {processed.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            Nothing processed yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Submitted</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Asset</TableHead>
                  <TableHead className="text-right">Requested</TableHead>
                  <TableHead className="text-right">Credited</TableHead>
                  <TableHead>Transaction</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Processed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {processed.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell className="text-[12px]">{row.email}</TableCell>
                    <TableCell className="text-[12px]">
                      <span className="block font-bold">{row.asset}</span>
                      <span className="block text-[10px] text-muted-foreground">
                        {row.network}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                      {formatMoney(row.amountUsd)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                      {row.status === "approved"
                        ? formatMoney(row.creditUsd)
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <TxLink
                        explorerTxBaseUrl={row.explorerTxBaseUrl}
                        txHash={row.txHash}
                      />
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === "approved" ? "success" : "destructive"
                        }
                        title={row.rejectionReason ?? undefined}
                      >
                        {row.status === "approved" ? "Approved" : "Rejected"}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[220px] text-[11px] text-muted-foreground">
                      {row.rejectionReason ?? "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.processedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <Dialog
        open={walletDraft !== null}
        onOpenChange={(next) => {
          if (!next) {
            closeWalletEdit();
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {walletDraft
                ? walletDraft.builtIn
                  ? `${walletDraft.asset} · ${walletDraft.network}`
                  : `${assetInput.trim() || walletDraft.asset} · ${
                      networkInput.trim() || walletDraft.network
                    }`
                : "Edit wallet"}
            </DialogTitle>
            <DialogDescription>
              Clients see enabled wallets with an address right away after
              saving.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {walletDraft && !walletDraft.builtIn ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="crypto-wallet-asset">Coin</Label>
                    <Input
                      id="crypto-wallet-asset"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="e.g. SOL"
                      value={assetInput}
                      onChange={(event) => {
                        setAssetInput(event.target.value);
                        setWalletError(null);
                      }}
                      disabled={walletSaving}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="crypto-wallet-network">Network</Label>
                    <Input
                      id="crypto-wallet-network"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="e.g. Solana"
                      value={networkInput}
                      onChange={(event) => {
                        setNetworkInput(event.target.value);
                        setWalletError(null);
                      }}
                      disabled={walletSaving}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="crypto-wallet-explorer">
                    Explorer transaction URL (optional)
                  </Label>
                  <Input
                    id="crypto-wallet-explorer"
                    type="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://solscan.io/tx/"
                    value={explorerInput}
                    onChange={(event) => {
                      setExplorerInput(event.target.value);
                      setWalletError(null);
                    }}
                    disabled={walletSaving}
                    className="font-mono text-[12px]"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Prefix before the transaction hash. Leave blank to show the
                    raw hash without a link.
                  </p>
                </div>
              </>
            ) : walletDraft ? (
              <p className="rounded-lg border border-line bg-panel-soft p-3 text-[11px] text-muted-foreground">
                Built-in coin, network, and explorer link are fixed. Save a
                deposit address to show this wallet to clients.
              </p>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="crypto-wallet-address">Wallet address</Label>
              <Input
                id="crypto-wallet-address"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste the deposit address"
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setWalletError(null);
                }}
                disabled={walletSaving}
                className="font-mono text-[12px]"
              />
              <p className="text-[11px] text-muted-foreground">
                Required before this wallet can be shown to clients.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-bold">QR code image</p>
              <div className="flex items-center gap-3">
                <div className="grid h-32 w-32 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-white p-2">
                  {draftQrPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={draftQrPreview}
                      alt="Uploaded QR preview"
                      className="h-full w-full object-contain"
                    />
                  ) : draftAddress.length >= 16 ? (
                    <CryptoWalletQr
                      address={draftAddress}
                      alt="Generated QR preview"
                      className="h-full w-full"
                    />
                  ) : (
                    <span className="px-2 text-center text-[10px] leading-tight text-slate-500">
                      Enter an address to generate a QR
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    aria-label="Upload QR code image"
                    onChange={(event) => {
                      void handleQrFile(event.target.files?.[0]);
                    }}
                    disabled={walletSaving || qrBusy}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={walletSaving || qrBusy}
                      aria-busy={qrBusy}
                    >
                      {qrBusy ? (
                        <LoaderCircle
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Upload aria-hidden="true" />
                      )}
                      {qrBusy ? "Processing…" : "Upload QR"}
                    </Button>
                    {qrImage ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setQrImage(null)}
                        disabled={walletSaving || qrBusy}
                      >
                        <X aria-hidden="true" />
                        Remove
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Optional. PNG, JPG, or WebP. Images are resized to fit. If
                    omitted, a QR code is generated from the address.
                  </p>
                </div>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-panel-soft p-3">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
                disabled={walletSaving}
                className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
              />
              <span>
                <span className="block text-[12.5px] font-bold">
                  Show on client deposit screen
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  Disable to hide this asset immediately while keeping the saved
                  address.
                </span>
              </span>
            </label>

            {walletError ? (
              <p className="text-xs text-loss" role="alert">
                {walletError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeWalletEdit}
              disabled={walletSaving || qrBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSaveWallet}
              disabled={walletSaving || qrBusy}
              aria-busy={walletSaving}
            >
              {walletSaving ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                "Save wallet"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addOpen}
        onOpenChange={(next) => {
          if (!next) {
            closeAddWallet();
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add coin / network</DialogTitle>
            <DialogDescription>
              Adds a new wallet entry. It starts disabled — add its address and
              QR, then enable it for clients.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="crypto-new-asset">Coin</Label>
                <Input
                  id="crypto-new-asset"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. SOL"
                  value={newAsset}
                  onChange={(event) => {
                    setNewAsset(event.target.value);
                    setAddError(null);
                  }}
                  disabled={addSaving}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="crypto-new-network">Network</Label>
                <Input
                  id="crypto-new-network"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. Solana"
                  value={newNetwork}
                  onChange={(event) => {
                    setNewNetwork(event.target.value);
                    setAddError(null);
                  }}
                  disabled={addSaving}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="crypto-new-explorer">
                Explorer transaction URL (optional)
              </Label>
              <Input
                id="crypto-new-explorer"
                type="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://solscan.io/tx/"
                value={newExplorer}
                onChange={(event) => {
                  setNewExplorer(event.target.value);
                  setAddError(null);
                }}
                disabled={addSaving}
                className="font-mono text-[12px]"
              />
              <p className="text-[11px] text-muted-foreground">
                Prefix before the transaction hash. Leave blank to show the raw
                hash without a link.
              </p>
            </div>

            {addError ? (
              <p className="text-xs text-loss" role="alert">
                {addError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeAddWallet}
              disabled={addSaving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleAddWallet}
              disabled={addSaving}
              aria-busy={addSaving}
            >
              {addSaving ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Adding…
                </>
              ) : (
                "Add coin"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={removeTarget !== null}
        onOpenChange={(next) => {
          if (!next && !removeBusy) {
            setRemoveTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove this coin / network?</DialogTitle>
            <DialogDescription>
              {removeTarget
                ? `${removeTarget.asset} · ${removeTarget.network}`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <p className="text-[12px] text-muted-foreground">
              It will be removed from the admin list and the client deposit
              screen. Existing deposits keep the asset, network, address, and
              explorer details saved when they were submitted.
            </p>
            {removeError ? (
              <p className="text-xs text-loss" role="alert">
                {removeError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRemoveTarget(null)}
              disabled={removeBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleRemoveWallet}
              disabled={removeBusy}
              aria-busy={removeBusy}
            >
              {removeBusy ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Removing…
                </>
              ) : (
                "Remove coin"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={approveTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setApproveTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve crypto deposit?</DialogTitle>
            <DialogDescription>
              {approveTarget
                ? `${approveTarget.asset} · ${approveTarget.network} · ${approveTarget.email}`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          {approveTarget ? (
            <div className="space-y-3">
              <div className="space-y-1.5 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Requested</span>
                  <span className="font-mono font-bold tabular-nums">
                    {formatMoney(approveTarget.amountUsd)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Transaction</span>
                  <TxLink
                    explorerTxBaseUrl={approveTarget.explorerTxBaseUrl}
                    txHash={approveTarget.txHash}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Sent to</span>
                  <span
                    className="font-mono text-[11px]"
                    title={approveTarget.walletAddress}
                  >
                    {shortAddress(approveTarget.walletAddress)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Screenshot</span>
                  <span
                    className="text-right text-[11px] text-muted-foreground"
                    title="Screenshots stay on the customer's device and are not uploaded or stored."
                  >
                    {approveTarget.screenshotAttached
                      ? "Added — ask customer to send"
                      : "Not added"}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="crypto-credit-amount">USD credit amount</Label>
                <Input
                  id="crypto-credit-amount"
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  value={creditInput}
                  onChange={(event) => {
                    setCreditInput(event.target.value);
                    setApproveError(null);
                  }}
                  disabled={pendingId !== null}
                  className="font-mono tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  Adjust to the verified amount. The user&apos;s balance is
                  credited only after you approve.
                </p>
                {creditValid &&
                Math.abs(creditValue - approveTarget.amountUsd) >= 0.005 ? (
                  <p className="text-[11px] text-amber-300">
                    Adjusted from {formatMoney(approveTarget.amountUsd)} to{" "}
                    {formatMoney(creditValue)}.
                  </p>
                ) : null}
                {approveError ? (
                  <p className="text-xs text-loss" role="alert">
                    {approveError}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setApproveTarget(null)}
              disabled={pendingId !== null}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleApprove}
              disabled={pendingId !== null || !creditValid}
              aria-busy={pendingId !== null}
              className="bg-amber-400 text-black hover:bg-amber-300"
            >
              {pendingId !== null ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Approving…
                </>
              ) : (
                "Approve & credit"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRejectTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject this crypto deposit?</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `${formatMoney(rejectTarget.amountUsd)} · ${rejectTarget.asset} from ${rejectTarget.email}. The user will not be credited.`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <p className="text-sm font-bold">Reason shown to the user</p>
            <div
              className="space-y-1.5"
              role="radiogroup"
              aria-label="Rejection reason"
            >
              {cryptoRejectReasons.map((reason) => {
                const active = rejectReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setRejectReason(reason)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-[12px] transition-colors",
                      active
                        ? "border-primary/50 bg-primary/[0.07]"
                        : "border-line hover:bg-foreground/[0.025]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border",
                        active ? "border-primary" : "border-line",
                      )}
                    >
                      {active ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      ) : null}
                    </span>
                    {reason}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              <Label htmlFor="crypto-reject-note">Note (optional)</Label>
              <Input
                id="crypto-reject-note"
                type="text"
                placeholder="e.g. Received $45 but request was $50"
                value={rejectNote}
                onChange={(event) => setRejectNote(event.target.value)}
                disabled={pendingId !== null}
              />
            </div>

            {rejectError ? (
              <p className="text-xs text-loss" role="alert">
                {rejectError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRejectTarget(null)}
              disabled={pendingId !== null}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleReject}
              disabled={pendingId !== null}
              aria-busy={pendingId !== null}
            >
              {pendingId !== null ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Rejecting…
                </>
              ) : (
                "Reject deposit"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
