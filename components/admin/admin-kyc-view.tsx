"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Eye,
  LoaderCircle,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  approveKycSubmission,
  deleteKycDocuments,
  getKycDocumentUrls,
  rejectKycSubmission,
  type KycDocumentUrls,
} from "@/app/actions/kyc";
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
  KYC_DOC_LABELS,
  type KycChecks,
  type KycClientDocCheck,
  type KycDocKind,
} from "@/lib/kyc/shared";
import { cn, formatDateTime } from "@/lib/utils";

export type AdminKycRow = {
  id: string;
  email: string;
  status: "pending" | "approved" | "rejected";
  fullName: string | null;
  idNumber: string | null;
  dateOfBirth: string | null;
  rejectReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
  checks: KycChecks | null;
};

const DOC_KINDS: KycDocKind[] = ["front", "back", "selfie"];
const OTHER_REASON = "Other reason (use the note below)";

const rejectReasons = [
  "ID photos are blurry, glared, or unreadable. Retake in good light.",
  "Details do not match the account holder's name.",
  "The selfie does not match the photo on the ID.",
  "The ID appears expired, altered, or incomplete (both sides required).",
  "The document could not be verified as a valid National ID.",
  OTHER_REASON,
];

const dobFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function formatDob(value: string | null): string {
  if (!value) {
    return "Removed";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value || "—";
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? value : dobFormatter.format(date);
}

function StatusBadge({ status }: { status: AdminKycRow["status"] }) {
  if (status === "approved") {
    return <Badge variant="success">Approved</Badge>;
  }
  if (status === "rejected") {
    return <Badge variant="destructive">Rejected</Badge>;
  }
  return <Badge variant="warning">Pending</Badge>;
}

function ClientCheckCard({
  kind,
  check,
}: {
  kind: KycDocKind;
  check: KycClientDocCheck | undefined;
}) {
  if (!check) {
    return (
      <div className="rounded-lg border border-line bg-panel-soft p-2.5 text-[11px]">
        <p className="font-bold text-foreground/80">{KYC_DOC_LABELS[kind]}</p>
        <p className="mt-1 text-muted-foreground">
          No browser check recorded for this upload.
        </p>
      </div>
    );
  }
  const m = check.metrics;
  return (
    <div
      className={cn(
        "rounded-lg border p-2.5",
        check.ok
          ? "border-primary/25 bg-primary/[0.04]"
          : "border-loss/30 bg-loss/[0.05]",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold">{KYC_DOC_LABELS[kind]}</p>
        <Badge
          variant={check.ok ? "success" : "destructive"}
          className="px-1.5 py-0 text-[9px] leading-4"
        >
          {check.ok ? "Passed" : "Failed"}
        </Badge>
      </div>
      <p className="mt-1.5 break-words font-mono text-[10px] text-muted-foreground">
        {m.width}×{m.height} · bright {m.brightness} · contrast {m.contrast} ·
        sharp {m.sharpness}
      </p>
      {kind === "selfie" ? (
        <p className="mt-1 break-words font-mono text-[10px] text-muted-foreground">
          faces {m.faceCount ?? "—"} · score{" "}
          {m.faceScore !== undefined ? m.faceScore.toFixed(2) : "—"} · area{" "}
          {m.faceArea !== undefined
            ? `${(m.faceArea * 100).toFixed(1)}%`
            : "—"}{" "}
          · skin{" "}
          {m.skinRatio !== undefined
            ? `${(m.skinRatio * 100).toFixed(0)}%`
            : "—"}
        </p>
      ) : (
        <p className="mt-1 break-words font-mono text-[10px] text-muted-foreground">
          OCR {m.ocrChars ?? 0} chars · conf {m.ocrConfidence ?? 0}% · keywords:{" "}
          {m.ocrKeywords && m.ocrKeywords.length > 0
            ? m.ocrKeywords.join(", ")
            : "none"}
        </p>
      )}
      {check.issues.length > 0 ? (
        <p className="mt-1.5 text-[10px] text-loss">
          {check.issues.join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

export function AdminKycView({ rows }: { rows: AdminKycRow[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [reviewTarget, setReviewTarget] = useState<AdminKycRow | null>(null);
  const [urls, setUrls] = useState<KycDocumentUrls | null>(null);
  const [urlsLoading, setUrlsLoading] = useState(false);
  const [urlsError, setUrlsError] = useState<string | null>(null);
  const [urlsNote, setUrlsNote] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<
    "approve" | "reject" | "delete" | null
  >(null);
  const [rejectTarget, setRejectTarget] = useState<AdminKycRow | null>(null);
  const [rejectReason, setRejectReason] = useState(rejectReasons[0]);
  const [rejectNote, setRejectNote] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const reviewToken = useRef(0);

  const pending = rows.filter((row) => row.status === "pending");
  const processed = rows.filter((row) => row.status !== "pending");

  async function openReview(row: AdminKycRow) {
    const token = reviewToken.current + 1;
    reviewToken.current = token;
    setReviewTarget(row);
    setUrls(null);
    setUrlsError(null);
    setUrlsNote(null);
    setUrlsLoading(false);
    setActionBusy(null);

    if (row.status !== "pending" && row.fullName === null) {
      setUrlsNote(
        "Personal details and documents were removed by the retention cleanup.",
      );
      return;
    }

    if (row.status === "approved") {
      setUrlsNote("Documents were deleted automatically after approval.");
      return;
    }

    setUrlsLoading(true);
    const result = await getKycDocumentUrls(row.id);
    if (reviewToken.current !== token) {
      return;
    }
    setUrlsLoading(false);
    if (!result.ok) {
      if (result.error.includes("were removed")) {
        setUrlsNote(result.error);
      } else {
        setUrlsError(result.error);
      }
      return;
    }
    setUrls(result.urls);
  }

  function closeReview() {
    if (actionBusy !== null) {
      return;
    }
    reviewToken.current += 1;
    setReviewTarget(null);
    setUrls(null);
    setUrlsError(null);
    setUrlsNote(null);
    setUrlsLoading(false);
  }

  async function handleDeleteFiles(row: AdminKycRow) {
    setActionBusy("delete");
    const result = await deleteKycDocuments(row.id);
    setActionBusy(null);
    if (!result.ok) {
      toast.error("Delete failed", { description: result.error });
      return;
    }
    setUrls(null);
    setUrlsError(null);
    setUrlsNote("Documents were removed from storage.");
    toast.success("Documents deleted", {
      description: `${row.email} · review record kept.`,
    });
  }

  function openReject(row: AdminKycRow) {
    reviewToken.current += 1;
    setReviewTarget(null);
    setUrls(null);
    setRejectTarget(row);
    setRejectReason(rejectReasons[0]);
    setRejectNote("");
    setRejectError(null);
  }

  async function handleApprove(row: AdminKycRow) {
    setActionBusy("approve");
    const result = await approveKycSubmission(row.id);
    setActionBusy(null);

    if (!result.ok) {
      toast.error("Approval failed", { description: result.error });
      return;
    }

    reviewToken.current += 1;
    setReviewTarget(null);
    setUrls(null);
    toast.success("Identity verified", {
      description: `${row.email} · withdrawals unlocked.`,
    });
    startTransition(() => router.refresh());
  }

  async function handleReject() {
    if (!rejectTarget) {
      return;
    }
    const note = rejectNote.trim();
    if (rejectReason === OTHER_REASON && !note) {
      setRejectError("Add a short note explaining what the user needs to fix.");
      return;
    }
    const reason =
      rejectReason === OTHER_REASON
        ? note
        : note
          ? `${rejectReason} Note: ${note}`
          : rejectReason;

    const target = rejectTarget;
    setRejectError(null);
    setActionBusy("reject");
    const result = await rejectKycSubmission(target.id, reason);
    setActionBusy(null);
    setRejectTarget(null);

    if (!result.ok) {
      toast.error("Rejection failed", { description: result.error });
      return;
    }

    toast.success("Verification rejected", {
      description: `${target.email} can resubmit from the Verification page.`,
    });
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">Pending reviews</h2>
            <p className="text-[11px] text-muted-foreground">
              Compare the ID front, back, and selfie before approving.
            </p>
          </div>
          <Badge variant={pending.length ? "warning" : "outline"}>
            {pending.length} pending
          </Badge>
        </div>

        {pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No pending verifications.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Submitted</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Applicant</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell className="text-[12px]">{row.email}</TableCell>
                    <TableCell>
                      <p className="text-[12.5px] font-bold">
                        {row.fullName ?? "Personal details removed"}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {row.idNumber ?? "—"} · DOB {formatDob(row.dateOfBirth)}
                      </p>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void openReview(row)}
                        >
                          <Eye aria-hidden="true" />
                          Review
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-bold">Review history</h2>
        </div>
        {processed.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            Nothing reviewed yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Submitted</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Applicant</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Reviewed</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {processed.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell className="text-[12px]">{row.email}</TableCell>
                    <TableCell>
                      <p className="text-[12.5px] font-bold">
                        {row.fullName ?? "Personal details removed"}
                      </p>
                      {row.idNumber ? (
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {row.idNumber}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="max-w-[200px] text-[11px] text-muted-foreground">
                      {row.rejectReason ?? "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.reviewedAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void openReview(row)}
                        >
                          <Eye aria-hidden="true" />
                          View
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <Dialog
        open={reviewTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            closeReview();
          }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Review verification</DialogTitle>
            <DialogDescription>
              {reviewTarget
                ? `${reviewTarget.email} · submitted ${formatDateTime(reviewTarget.createdAt)}`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          {reviewTarget ? (
            <div className="mt-4 space-y-4">
              <div className="grid gap-x-4 gap-y-2 rounded-lg border border-line bg-panel-soft p-3 text-[12px] sm:grid-cols-2">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Applicant name
                  </p>
                  <p className="mt-0.5 font-bold">
                    {reviewTarget.fullName ?? "Personal details removed"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    National ID number
                  </p>
                  <p className="mt-0.5 font-mono font-bold">
                    {reviewTarget.idNumber ?? "Removed"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Date of birth
                  </p>
                  <p className="mt-0.5 font-bold">
                    {formatDob(reviewTarget.dateOfBirth)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Account
                  </p>
                  <p className="mt-0.5 truncate font-bold">
                    {reviewTarget.email}
                  </p>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold">Documents</p>
                  <p className="text-[10px] text-muted-foreground">
                    Only signed-in admins can open these files. Files are
                    deleted on approval and by the daily retention cleanup.
                  </p>
                </div>

                {urlsLoading ? (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-panel-soft p-4 text-[12px] text-muted-foreground">
                    <LoaderCircle
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    Loading documents…
                  </div>
                ) : urlsNote ? (
                  <p className="mt-2 rounded-lg border border-line bg-panel-soft px-3 py-2 text-[12px] text-muted-foreground">
                    {urlsNote}
                  </p>
                ) : urlsError ? (
                  <p
                    className="mt-2 rounded-lg border border-loss/25 bg-loss/[0.05] px-3 py-2 text-[12px] text-loss"
                    role="alert"
                  >
                    {urlsError}
                  </p>
                ) : urls ? (
                  <div className="mt-2 grid gap-3 sm:grid-cols-3">
                    {DOC_KINDS.map((kind) => (
                      <figure
                        key={kind}
                        className="overflow-hidden rounded-lg border border-line bg-panel-soft"
                      >
                        <a
                          href={urls[kind]}
                          target="_blank"
                          rel="noreferrer"
                          className="block bg-black/40"
                          title={`Open ${KYC_DOC_LABELS[kind]} full size`}
                        >
                          <img
                            src={urls[kind]}
                            alt={KYC_DOC_LABELS[kind]}
                            className="h-40 w-full object-cover"
                          />
                        </a>
                        <figcaption className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
                          <span className="font-bold">
                            {KYC_DOC_LABELS[kind]}
                          </span>
                          <a
                            href={urls[kind]}
                            target="_blank"
                            rel="noreferrer"
                            className="text-brand transition-colors hover:text-brand/80"
                          >
                            Open
                          </a>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : null}
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold">Automated checks</p>
                  {reviewTarget.checks?.client?.idNumberMatched === true ? (
                    <Badge variant="success">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      ID number matched on front
                    </Badge>
                  ) : reviewTarget.checks?.client?.idNumberMatched ===
                    false ? (
                    <Badge variant="warning">
                      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                      ID number not auto-matched — verify manually
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-3">
                  {DOC_KINDS.map((kind) => (
                    <ClientCheckCard
                      key={kind}
                      kind={kind}
                      check={reviewTarget.checks?.client?.[kind]}
                    />
                  ))}
                </div>
                {reviewTarget.checks?.server ? (
                  <p className="mt-2 break-words font-mono text-[10px] text-muted-foreground">
                    Server re-check:{" "}
                    {DOC_KINDS.map((kind) => {
                      const server = reviewTarget.checks?.server?.[kind];
                      if (!server) {
                        return null;
                      }
                      return `${kind} ${server.width}×${server.height} sharp ${server.sharpness}`;
                    })
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
              </div>

              {reviewTarget.status !== "pending" ? (
                <p className="rounded-lg border border-line bg-panel-soft px-3 py-2 text-[11px] text-muted-foreground">
                  This submission was {reviewTarget.status}
                  {reviewTarget.reviewedAt
                    ? ` on ${formatDateTime(reviewTarget.reviewedAt)}`
                    : ""}
                  {reviewTarget.rejectReason
                    ? ` · Reason: ${reviewTarget.rejectReason}`
                    : ""}
                  .
                </p>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeReview}
              disabled={actionBusy !== null}
            >
              Close
            </Button>
            {reviewTarget?.status === "rejected" && urls ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleDeleteFiles(reviewTarget)}
                disabled={actionBusy !== null}
                aria-busy={actionBusy === "delete"}
              >
                {actionBusy === "delete" ? (
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 aria-hidden="true" />
                )}
                Delete files
              </Button>
            ) : null}
            {reviewTarget?.status === "pending" ? (
              <>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => openReject(reviewTarget)}
                  disabled={actionBusy !== null || urlsLoading}
                >
                  <X aria-hidden="true" />
                  Reject
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleApprove(reviewTarget)}
                  disabled={actionBusy !== null || urlsLoading}
                  aria-busy={actionBusy === "approve"}
                  className="bg-amber-400 text-black hover:bg-amber-300"
                >
                  {actionBusy === "approve" ? (
                    <LoaderCircle
                      className="animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check aria-hidden="true" />
                  )}
                  Approve
                </Button>
              </>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(next) => {
          if (!next && actionBusy === null) {
            setRejectTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject this verification?</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `${rejectTarget.email} · ${rejectTarget.fullName ?? "Applicant"}. The user can resubmit after fixing the issue; withdrawals stay locked meanwhile.`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">Reason shown to the user</p>
            <div
              className="space-y-1.5"
              role="radiogroup"
              aria-label="Rejection reason"
            >
              {rejectReasons.map((reason) => {
                const active = rejectReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setRejectReason(reason);
                      setRejectError(null);
                    }}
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
              <Label htmlFor="kyc-reject-note">
                {rejectReason === OTHER_REASON
                  ? "Note (required for this option)"
                  : "Note (optional)"}
              </Label>
              <Input
                id="kyc-reject-note"
                type="text"
                placeholder="e.g. Retake the back of the ID without glare"
                value={rejectNote}
                onChange={(event) => {
                  setRejectNote(event.target.value);
                  setRejectError(null);
                }}
                disabled={actionBusy === "reject"}
              />
              {rejectError ? (
                <p className="text-xs text-loss" role="alert">
                  {rejectError}
                </p>
              ) : null}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRejectTarget(null)}
              disabled={actionBusy === "reject"}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleReject()}
              disabled={actionBusy === "reject"}
              aria-busy={actionBusy === "reject"}
            >
              {actionBusy === "reject" ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Rejecting…
                </>
              ) : (
                "Reject verification"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
