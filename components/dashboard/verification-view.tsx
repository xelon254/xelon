"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Camera,
  CheckCircle2,
  Clock3,
  IdCard,
  LoaderCircle,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccount } from "@/lib/hooks/use-account";
import {
  disposeKycScanner,
  idNumberMatchesText,
  scanIdDocument,
  scanSelfie,
  type PreparedKycFile,
} from "@/lib/kyc/scan";
import {
  KYC_DOC_LABELS,
  KYC_STATUS_LABELS,
  normalizeFullName,
  normalizeIdNumber,
  validateDateOfBirth,
  validateFullName,
  validateIdNumber,
  type KycClientDocCheck,
  type KycDocKind,
  type KycScanReport,
} from "@/lib/kyc/shared";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const DOC_KINDS: KycDocKind[] = ["front", "back", "selfie"];

type SubmissionSummary = {
  id: string;
  status: string;
  full_name: string;
  id_number: string;
  created_at: string;
  reviewed_at: string | null;
  reject_reason: string | null;
};

type SlotState = {
  inputFile: File | null;
  previewUrl: string | null;
  status: "empty" | "scanning" | "passed" | "failed";
  progress: string;
  check: KycClientDocCheck | null;
  prepared: PreparedKycFile | null;
};

const EMPTY_SLOTS: Record<KycDocKind, SlotState> = {
  front: {
    inputFile: null,
    previewUrl: null,
    status: "empty",
    progress: "",
    check: null,
    prepared: null,
  },
  back: {
    inputFile: null,
    previewUrl: null,
    status: "empty",
    progress: "",
    check: null,
    prepared: null,
  },
  selfie: {
    inputFile: null,
    previewUrl: null,
    status: "empty",
    progress: "",
    check: null,
    prepared: null,
  },
};

const DOC_HINTS: Record<KycDocKind, string> = {
  front: "Whole card visible, flat, good light, no glare.",
  back: "Same conditions — show the full back of the card.",
  selfie: "Face the camera in good light, alone, no sunglasses or hats.",
};

const DOC_PASS_LABEL: Record<KycDocKind, string> = {
  front: "National ID front detected",
  back: "National ID back detected",
  selfie: "Face detected",
};

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
}

type FieldErrors = {
  fullName?: string;
  idNumber?: string;
  dateOfBirth?: string;
};

function DocSlotCard({
  kind,
  slot,
  disabled,
  onFile,
}: {
  kind: KycDocKind;
  slot: SlotState;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const cameraId = useId();
  const scanning = slot.status === "scanning";
  const Icon = kind === "selfie" ? ScanFace : IdCard;
  const captureMode = kind === "selfie" ? "user" : "environment";

  return (
    <div
      className={cn(
        "rounded-lg border p-3",
        slot.status === "passed" && "border-primary/30 bg-primary/[0.04]",
        slot.status === "failed" && "border-loss/30 bg-loss/[0.04]",
        (slot.status === "empty" || slot.status === "scanning") &&
          "border-line bg-panel-soft",
      )}
    >
      <div className="flex items-center gap-2">
        <Icon
          className={cn(
            "h-4 w-4 shrink-0",
            slot.status === "passed" ? "text-brand" : "text-muted-foreground",
            slot.status === "failed" && "text-loss",
          )}
          aria-hidden="true"
        />
        <Label htmlFor={inputId} className="text-[12px] font-medium">
          {KYC_DOC_LABELS[kind]}
        </Label>
      </div>
      <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
        {DOC_HINTS[kind]}
      </p>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/*"
        className="sr-only"
        disabled={disabled || scanning}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            onFile(file);
          }
        }}
      />
      <input
        ref={cameraRef}
        id={cameraId}
        type="file"
        accept="image/*"
        capture={captureMode}
        className="sr-only"
        disabled={disabled || scanning}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            onFile(file);
          }
        }}
      />
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || scanning}
          onClick={() => inputRef.current?.click()}
        >
          {scanning ? (
            <LoaderCircle className="animate-spin" aria-hidden="true" />
          ) : (
            <Upload aria-hidden="true" />
          )}
          {slot.inputFile ? "Replace" : "Upload"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || scanning}
          title="Opens your camera on phones and tablets"
          onClick={() => cameraRef.current?.click()}
        >
          <Camera aria-hidden="true" />
          {slot.inputFile ? "Retake" : "Take photo"}
        </Button>
      </div>

      {slot.previewUrl ? (
        <img
          src={slot.previewUrl}
          alt={`${KYC_DOC_LABELS[kind]} preview`}
          className="mt-2.5 h-28 w-full rounded-md border border-line object-cover"
        />
      ) : null}

      <div className="mt-2.5 min-h-[18px] text-[11px]" aria-live="polite">
        {scanning ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <LoaderCircle
              className="h-3 w-3 shrink-0 animate-spin"
              aria-hidden="true"
            />
            {slot.progress || "Scanning…"}
          </p>
        ) : null}
        {slot.status === "passed" ? (
          <p className="flex items-center gap-1.5 text-brand">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {DOC_PASS_LABEL[kind]}
          </p>
        ) : null}
        {slot.status === "failed" && slot.check ? (
          <ul className="space-y-1 text-loss">
            {slot.check.issues.length > 0 ? (
              slot.check.issues.map((issue, index) => (
                <li key={index} className="flex items-start gap-1.5">
                  <XCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{issue}</span>
                </li>
              ))
            ) : (
              <li>Check failed. Try another photo.</li>
            )}
          </ul>
        ) : null}
        {slot.status === "empty" ? (
          <p className="text-muted-foreground">Not added yet.</p>
        ) : null}
      </div>
    </div>
  );
}

function SubmissionStatusBadge({ status }: { status: string }) {
  if (status === "approved") {
    return <Badge variant="success">Approved</Badge>;
  }
  if (status === "rejected") {
    return <Badge variant="destructive">Rejected</Badge>;
  }
  return <Badge variant="warning">Under review</Badge>;
}

export function VerificationView() {
  const { mode, ready, kycStatus, kycReason, refresh } = useAccount();

  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [loadTick, setLoadTick] = useState(0);
  const [fullName, setFullName] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [slots, setSlots] = useState<Record<KycDocKind, SlotState>>(EMPTY_SLOTS);
  const [frontText, setFrontText] = useState<string | null>(null);

  const scanTokens = useRef<Record<KycDocKind, number>>({
    front: 0,
    back: 0,
    selfie: 0,
  });
  const previewUrls = useRef<Record<KycDocKind, string | null>>({
    front: null,
    back: null,
    selfie: null,
  });
  const nameEditedRef = useRef(false);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }
    void refresh();
  }, [mode, refresh]);

  useEffect(() => {
    const tokens = scanTokens.current;
    const previews = previewUrls.current;
    return () => {
      tokens.front += 1;
      tokens.back += 1;
      tokens.selfie += 1;
      for (const kind of DOC_KINDS) {
        const url = previews[kind];
        if (url) {
          URL.revokeObjectURL(url);
        }
        previews[kind] = null;
      }
      void disposeKycScanner();
    };
  }, []);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || cancelled) {
          return;
        }
        const [submissionResult, profileResult] = await Promise.all([
          supabase
            .from("kyc_submissions")
            .select(
              "id, status, full_name, id_number, created_at, reviewed_at, reject_reason",
            )
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(5),
          supabase
            .from("profiles")
            .select("full_name")
            .eq("id", user.id)
            .maybeSingle(),
        ]);
        if (cancelled) {
          return;
        }
        setSubmissions(
          Array.isArray(submissionResult.data)
            ? (submissionResult.data as SubmissionSummary[])
            : [],
        );
        const savedName =
          typeof profileResult.data?.full_name === "string"
            ? profileResult.data.full_name
            : null;
        if (!nameEditedRef.current && savedName) {
          setFullName((current) => current || savedName);
        }
      } catch {
        // The status panel still works from the account snapshot.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, kycStatus, loadTick]);

  function updateSlot(kind: KycDocKind, patch: Partial<SlotState>) {
    setSlots((previous) => ({
      ...previous,
      [kind]: { ...previous[kind], ...patch },
    }));
  }

  function replacePreview(kind: KycDocKind, file: File | null): string | null {
    const previous = previewUrls.current[kind];
    if (previous) {
      URL.revokeObjectURL(previous);
    }
    const next =
      file && (!file.type || file.type.startsWith("image/"))
        ? URL.createObjectURL(file)
        : null;
    previewUrls.current[kind] = next;
    return next;
  }

  function resetSlots() {
    for (const kind of DOC_KINDS) {
      scanTokens.current[kind] += 1;
      const url = previewUrls.current[kind];
      if (url) {
        URL.revokeObjectURL(url);
      }
      previewUrls.current[kind] = null;
    }
    setSlots(EMPTY_SLOTS);
    setFrontText(null);
  }

  async function handleFile(kind: KycDocKind, file: File) {
    const token = scanTokens.current[kind] + 1;
    scanTokens.current[kind] = token;
    const previewUrl = replacePreview(kind, file);
    setFormError(null);
    updateSlot(kind, {
      inputFile: file,
      previewUrl,
      status: "scanning",
      progress: "Preparing image…",
      check: null,
      prepared: null,
    });
    if (kind === "front") {
      setFrontText(null);
    }

    const onProgress = (message: string) => {
      if (scanTokens.current[kind] === token) {
        updateSlot(kind, { progress: message });
      }
    };

    try {
      if (kind === "selfie") {
        const result = await scanSelfie(file, { onProgress });
        if (scanTokens.current.selfie !== token) {
          return;
        }
        updateSlot("selfie", {
          status: result.check.ok && result.file ? "passed" : "failed",
          progress: "",
          check: result.check,
          prepared: result.file,
        });
      } else {
        const result = await scanIdDocument(file, kind, { onProgress });
        if (scanTokens.current[kind] !== token) {
          return;
        }
        if (kind === "front") {
          setFrontText(result.text);
        }
        updateSlot(kind, {
          status: result.check.ok && result.file ? "passed" : "failed",
          progress: "",
          check: result.check,
          prepared: result.file,
        });
      }
    } catch {
      if (scanTokens.current[kind] !== token) {
        return;
      }
      updateSlot(kind, {
        status: "failed",
        progress: "",
        check: {
          ok: false,
          issues: ["Could not scan this image. Try another photo."],
          metrics: { width: 0, height: 0, brightness: 0, contrast: 0, sharpness: 0 },
        },
        prepared: null,
      });
    }
  }

  const anyScanning = DOC_KINDS.some((kind) => slots[kind].status === "scanning");
  const approved = kycStatus === "approved";
  const pending = kycStatus === "pending";
  const rejected = kycStatus === "rejected";
  const showForm = !approved && !pending;
  const latest = submissions[0] ?? null;
  const normalizedId = normalizeIdNumber(idNumber);
  const idNumberValid = validateIdNumber(idNumber) === null;
  const idMismatch =
    slots.front.status === "passed" &&
    frontText !== null &&
    idNumberValid &&
    !idNumberMatchesText(frontText, normalizedId);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const errors: FieldErrors = {
      fullName: validateFullName(fullName) ?? undefined,
      idNumber: validateIdNumber(idNumber) ?? undefined,
      dateOfBirth: validateDateOfBirth(dateOfBirth) ?? undefined,
    };
    setFieldErrors(errors);
    if (errors.fullName || errors.idNumber || errors.dateOfBirth) {
      setFormError("Fix the highlighted fields and try again.");
      return;
    }
    if (anyScanning) {
      setFormError("Wait for the document checks to finish.");
      return;
    }
    const { front, back, selfie } = slots;
    if (
      !front.prepared ||
      !back.prepared ||
      !selfie.prepared ||
      !front.check?.ok ||
      !back.check?.ok ||
      !selfie.check?.ok
    ) {
      setFormError(
        "All three photos must pass the built-in checks. Fix the failed photo and try again.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const report: KycScanReport = {
        front: front.check,
        back: back.check,
        selfie: selfie.check,
        idNumberMatched: frontText
          ? idNumberMatchesText(frontText, normalizedId)
          : false,
      };
      const body = new FormData();
      body.append("fullName", normalizeFullName(fullName));
      body.append("idNumber", normalizedId);
      body.append("dateOfBirth", dateOfBirth);
      body.append(
        "front",
        new File([front.prepared.blob], "front.jpg", { type: "image/jpeg" }),
      );
      body.append(
        "back",
        new File([back.prepared.blob], "back.jpg", { type: "image/jpeg" }),
      );
      body.append(
        "selfie",
        new File([selfie.prepared.blob], "selfie.jpg", { type: "image/jpeg" }),
      );
      body.append("report", JSON.stringify(report));

      const response = await fetch("/api/kyc", { method: "POST", body });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;

      if (!response.ok || !payload?.ok) {
        const message =
          payload?.error ??
          "Could not submit your verification. Please try again.";
        setFormError(message);
        toast.error("Verification not submitted", { description: message });
        return;
      }

      toast.success("Verification submitted", {
        description: "Our team will review your documents shortly.",
      });
      resetSlots();
      setIdNumber("");
      setDateOfBirth("");
      setFieldErrors({});
      setLoadTick((value) => value + 1);
      await refresh();
    } catch {
      const message =
        "Could not submit your verification. Check your connection and try again.";
      setFormError(message);
      toast.error("Verification not submitted", { description: message });
    } finally {
      setSubmitting(false);
    }
  }

  const header = (
    <div>
      <p className="eyebrow">Verification</p>
      <h1 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-[28px]">
        Identity verification
      </h1>
      <p className="mt-1 text-[13px] text-muted-foreground">
        Verify your National ID to unlock withdrawals on your live account.
      </p>
    </div>
  );

  if (mode !== "live") {
    return (
      <div className="space-y-5">
        {header}
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-brand">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold">
                No verification needed for practice
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                Practice accounts trade with virtual funds and do not require
                identity verification. Switch to Live in the header when you
                are ready to verify — deposits stay open, and an approved
                verification unlocks withdrawals.
              </p>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="space-y-5">
        {header}
        <Card className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading verification status…
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}

      {approved ? (
        <Card className="border-primary/30 bg-primary/[0.05] p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-primary/25 bg-primary/10 text-brand">
              <BadgeCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold">Identity verified</p>
                <Badge variant="success">{KYC_STATUS_LABELS.approved}</Badge>
              </div>
              <p className="mt-1 text-[12px] text-muted-foreground">
                Your National ID is verified
                {latest?.reviewed_at
                  ? ` (${formatDateTime(latest.reviewed_at)})`
                  : ""}
                . Withdrawals are unlocked for your live account.
              </p>
              <Button asChild size="sm" className="mt-3">
                <Link href="/dashboard/wallet">Go to wallet</Link>
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {pending ? (
        <Card className="border-amber-400/25 bg-amber-400/[0.05] p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
              <Clock3 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold">
                  Verification under review
                </p>
                <Badge variant="warning">{KYC_STATUS_LABELS.pending}</Badge>
              </div>
              <p className="mt-1 text-[12px] text-muted-foreground">
                {latest
                  ? `Submitted ${formatDateTime(latest.created_at)}. `
                  : ""}
                Our team is checking your National ID front, back, and selfie.
                Withdrawals unlock as soon as it is approved; deposits stay open
                in the meantime.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {rejected ? (
        <Card className="border-loss/30 bg-loss/[0.05] p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-loss/25 bg-loss/10 text-loss">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold">
                  Verification needs attention
                </p>
                <Badge variant="destructive">
                  {KYC_STATUS_LABELS.rejected}
                </Badge>
              </div>
              <p className="mt-1 text-[12px] text-muted-foreground">
                {kycReason ??
                  latest?.reject_reason ??
                  "Your documents could not be verified. Please resubmit clear photos."}
              </p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                Resubmit new photos below. Withdrawals stay locked until the
                verification is approved.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {kycStatus === "unverified" ? (
        <Card className="p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-brand">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                Verify your identity to withdraw
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                You need an approved National ID check before requesting a
                withdrawal. Deposits stay open. Add the front and back of your
                National ID plus a selfie; each photo is scanned in your
                browser before upload, then reviewed by our team.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {showForm ? (
        <Card className="p-5">
          <div className="flex items-center gap-2">
            <IdCard className="h-4 w-4 text-brand" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold">Submit your documents</p>
              <p className="text-[11px] text-muted-foreground">
                National ID only — front, back, and a selfie.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="kyc-full-name">Full name (as on ID)</Label>
                <Input
                  id="kyc-full-name"
                  type="text"
                  autoComplete="name"
                  placeholder="e.g. Jane Wanjiku Kamau"
                  value={fullName}
                  onChange={(event) => {
                    nameEditedRef.current = true;
                    setFullName(event.target.value);
                    setFieldErrors((current) => ({
                      ...current,
                      fullName: undefined,
                    }));
                  }}
                  aria-invalid={Boolean(fieldErrors.fullName)}
                  aria-describedby={
                    fieldErrors.fullName ? "kyc-full-name-error" : undefined
                  }
                  disabled={submitting}
                />
                {fieldErrors.fullName ? (
                  <p
                    id="kyc-full-name-error"
                    className="text-xs text-loss"
                    role="alert"
                  >
                    {fieldErrors.fullName}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="kyc-id-number">National ID number</Label>
                <Input
                  id="kyc-id-number"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="e.g. 12345678"
                  value={idNumber}
                  onChange={(event) => {
                    setIdNumber(event.target.value);
                    setFieldErrors((current) => ({
                      ...current,
                      idNumber: undefined,
                    }));
                  }}
                  aria-invalid={Boolean(fieldErrors.idNumber)}
                  aria-describedby={
                    fieldErrors.idNumber ? "kyc-id-number-error" : undefined
                  }
                  disabled={submitting}
                  className="font-mono tabular-nums"
                />
                {fieldErrors.idNumber ? (
                  <p
                    id="kyc-id-number-error"
                    className="text-xs text-loss"
                    role="alert"
                  >
                    {fieldErrors.idNumber}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2 sm:max-w-xs">
                <Label htmlFor="kyc-dob">Date of birth</Label>
                <Input
                  id="kyc-dob"
                  type="date"
                  autoComplete="bday"
                  value={dateOfBirth}
                  onChange={(event) => {
                    setDateOfBirth(event.target.value);
                    setFieldErrors((current) => ({
                      ...current,
                      dateOfBirth: undefined,
                    }));
                  }}
                  aria-invalid={Boolean(fieldErrors.dateOfBirth)}
                  aria-describedby={
                    fieldErrors.dateOfBirth ? "kyc-dob-error" : undefined
                  }
                  disabled={submitting}
                />
                {fieldErrors.dateOfBirth ? (
                  <p
                    id="kyc-dob-error"
                    className="text-xs text-loss"
                    role="alert"
                  >
                    {fieldErrors.dateOfBirth}
                  </p>
                ) : null}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium">Documents</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Photos are checked on this device, converted to clean JPEGs
                (metadata stripped), and stored privately.
              </p>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {DOC_KINDS.map((kind) => (
                  <DocSlotCard
                    key={kind}
                    kind={kind}
                    slot={slots[kind]}
                    disabled={submitting}
                    onFile={(file) => void handleFile(kind, file)}
                  />
                ))}
              </div>
            </div>

            {idMismatch ? (
              <p className="rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2 text-[11px] text-amber-200">
                We couldn&apos;t match the ID number above with the number read
                from the front image. Double-check the number — you can still
                submit and our team will review it manually.
              </p>
            ) : null}

            {formError ? (
              <p
                className="rounded-lg border border-loss/25 bg-loss/[0.06] px-3 py-2 text-xs text-loss"
                role="alert"
              >
                {formError}
              </p>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[10px] leading-snug text-muted-foreground">
                Submit only your own documents. Reused or forged IDs are
                rejected and can block your account.
              </p>
              <Button
                type="submit"
                disabled={submitting || anyScanning}
                aria-busy={submitting}
                className="w-full sm:w-auto"
              >
                {submitting ? (
                  <>
                    <LoaderCircle className="animate-spin" aria-hidden="true" />
                    Submitting…
                  </>
                ) : (
                  "Submit for verification"
                )}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {submissions.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="border-b border-line/70 px-5 py-4">
            <p className="text-sm font-semibold">Verification history</p>
            <p className="text-[11px] text-muted-foreground">
              Recent submissions on this account
            </p>
          </div>
          <ul className="divide-y divide-line/60">
            {submissions.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-medium">
                    National ID · {item.full_name}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    Submitted {formatDateTime(item.created_at)}
                    {item.reviewed_at
                      ? ` · Reviewed ${formatDateTime(item.reviewed_at)}`
                      : ""}
                  </p>
                  {item.reject_reason ? (
                    <p className="mt-1 text-[11px] text-loss">
                      {item.reject_reason}
                    </p>
                  ) : null}
                </div>
                <SubmissionStatusBadge status={item.status} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
