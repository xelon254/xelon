import { createHash, randomUUID } from "node:crypto";

import { decode as decodeJpeg } from "jpeg-js";
import { NextResponse } from "next/server";

import {
  computeImageStats,
  isPerceptualDuplicate,
  type ImageStats,
} from "@/lib/kyc/image-stats";
import { hashKycIdNumber } from "@/lib/kyc/id-hash";
import {
  KYC_MAX_BYTES,
  KYC_QUALITY,
  normalizeFullName,
  normalizeIdNumber,
  validateDateOfBirth,
  validateFullName,
  validateIdNumber,
  type KycChecks,
  type KycClientDocCheck,
  type KycDocKind,
  type KycServerMetrics,
} from "@/lib/kyc/shared";
import { createClient } from "@/lib/supabase/server";
import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const DOC_KINDS: KycDocKind[] = ["front", "back", "selfie"];
const DOC_LABELS: Record<KycDocKind, string> = {
  front: "National ID front",
  back: "National ID back",
  selfie: "Selfie",
};
const MAX_DIMENSION = 1600;
const MIN_DIMENSION = 64;

type UploadedFile = {
  arrayBuffer: () => Promise<ArrayBuffer>;
  size: number;
  type?: string;
};

function asUploadedFile(value: FormDataEntryValue | null): UploadedFile | null {
  if (
    value !== null &&
    typeof value === "object" &&
    typeof value.arrayBuffer === "function"
  ) {
    return value as unknown as UploadedFile;
  }
  return null;
}

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function serverQualityIssues(
  kind: KycDocKind,
  width: number,
  height: number,
  stats: ImageStats,
): string[] {
  const issues: string[] = [];
  if (kind === "selfie") {
    const limits = KYC_QUALITY.selfie;
    if (width < limits.minSide || height < limits.minSide) {
      issues.push("The selfie resolution is too low. Use a photo of at least 480 × 480 px.");
    }
    if (stats.brightness < limits.minBrightness || stats.brightness > limits.maxBrightness) {
      issues.push("The selfie lighting is too dark or overexposed.");
    }
    if (stats.contrast < limits.minContrast) {
      issues.push("The selfie looks washed out. Try better, even lighting.");
    }
    if (stats.sharpness < limits.minSharpness) {
      issues.push("The selfie is blurry. Hold the camera steady.");
    }
    return issues;
  }

  const limits = kind === "front" ? KYC_QUALITY.front : KYC_QUALITY.back;
  if (
    Math.max(width, height) < limits.minLongSide ||
    Math.min(width, height) < limits.minShortSide
  ) {
    issues.push("The photo resolution is too low. Fill the frame with the ID card.");
  }
  if (stats.brightness < limits.minBrightness) {
    issues.push("The photo is too dark.");
  }
  if (stats.brightness > limits.maxBrightness) {
    issues.push("The photo is overexposed.");
  }
  if (stats.contrast < limits.minContrast) {
    issues.push("The photo looks washed out.");
  }
  if (stats.sharpness < limits.minSharpness) {
    issues.push("The photo is blurry.");
  }
  return issues;
}

function sanitizeClientCheck(value: unknown): KycClientDocCheck | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const issues = Array.isArray(record.issues)
    ? record.issues
        .filter((item): item is string => typeof item === "string")
        .slice(0, 12)
        .map((item) => item.slice(0, 240))
    : [];
  const rawMetrics =
    record.metrics && typeof record.metrics === "object"
      ? (record.metrics as Record<string, unknown>)
      : {};
  const number = (key: string, digits = 2): number | undefined => {
    const n = rawMetrics[key];
    return typeof n === "number" && Number.isFinite(n)
      ? round(n, digits)
      : undefined;
  };
  const keywords = Array.isArray(rawMetrics.ocrKeywords)
    ? rawMetrics.ocrKeywords
        .filter((item): item is string => typeof item === "string")
        .slice(0, 16)
        .map((item) => item.slice(0, 24))
    : undefined;
  return {
    ok: record.ok === true,
    issues,
    metrics: {
      width: Math.max(0, Math.round(number("width") ?? 0)),
      height: Math.max(0, Math.round(number("height") ?? 0)),
      brightness: number("brightness") ?? 0,
      contrast: number("contrast") ?? 0,
      sharpness: number("sharpness") ?? 0,
      skinRatio: number("skinRatio", 3),
      ocrChars: Math.max(0, Math.round(number("ocrChars") ?? 0)),
      ocrConfidence: Math.max(0, Math.round(number("ocrConfidence") ?? 0)),
      ocrKeywords: keywords,
      faceCount: Math.max(0, Math.round(number("faceCount") ?? 0)),
      faceScore: number("faceScore"),
      faceArea: number("faceArea", 3),
    },
  };
}

function sanitizeClientReport(raw: unknown): KycChecks["client"] {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const record = raw as Record<string, unknown>;
  return {
    front: sanitizeClientCheck(record.front),
    back: sanitizeClientCheck(record.back),
    selfie: sanitizeClientCheck(record.selfie),
    idNumberMatched: record.idNumberMatched === true,
  };
}

function toServerMetrics(
  width: number,
  height: number,
  stats: ImageStats,
): KycServerMetrics {
  return {
    width,
    height,
    brightness: round(stats.brightness),
    contrast: round(stats.contrast),
    sharpness: round(stats.sharpness),
  };
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return fail("Sign in to submit your verification.", 401);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return fail("Could not read the uploaded files. Please try again.");
  }

  const fullName = normalizeFullName(
    typeof formData.get("fullName") === "string"
      ? (formData.get("fullName") as string)
      : "",
  );
  const nameError = validateFullName(fullName);
  if (nameError) {
    return fail(nameError);
  }

  const idNumber = normalizeIdNumber(
    typeof formData.get("idNumber") === "string"
      ? (formData.get("idNumber") as string)
      : "",
  );
  const idError = validateIdNumber(idNumber);
  if (idError) {
    return fail(idError);
  }

  const dateOfBirth =
    typeof formData.get("dateOfBirth") === "string"
      ? (formData.get("dateOfBirth") as string).trim()
      : "";
  const dobError = validateDateOfBirth(dateOfBirth);
  if (dobError) {
    return fail(dobError);
  }

  let parsedReport: unknown;
  try {
    parsedReport = JSON.parse(String(formData.get("report") ?? ""));
  } catch {
    return fail("Run the document checks before submitting.");
  }
  if (!parsedReport || typeof parsedReport !== "object") {
    return fail("Run the document checks before submitting.");
  }
  const report = parsedReport as Record<string, unknown>;
  for (const kind of DOC_KINDS) {
    const entry = report[kind];
    if (!entry || typeof entry !== "object" || (entry as Record<string, unknown>).ok !== true) {
      return fail("All three documents must pass the built-in checks before submitting.");
    }
  }

  const bytes = {} as Record<KycDocKind, Uint8Array>;
  const hashes = {} as Record<KycDocKind, string>;
  const pHashes = {} as Record<KycDocKind, string>;
  const serverMetrics = {} as Record<KycDocKind, KycServerMetrics>;

  for (const kind of DOC_KINDS) {
    const label = DOC_LABELS[kind];
    const uploaded = asUploadedFile(formData.get(kind));
    if (!uploaded) {
      return fail(`Upload the ${label.toLowerCase()} photo.`);
    }
    if (uploaded.size > KYC_MAX_BYTES) {
      return fail(`${label} must be 8 MB or smaller.`);
    }

    const raw = new Uint8Array(await uploaded.arrayBuffer());
    if (raw.length === 0 || !isJpeg(raw)) {
      return fail(`${label} must be a JPEG photo from the document scanner.`);
    }

    let decoded: { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
    try {
      decoded = decodeJpeg(raw, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: 40,
        maxMemoryUsageInMB: 256,
      });
    } catch {
      return fail(`Could not read the ${label.toLowerCase()} image. Try another photo.`);
    }

    if (
      decoded.width > MAX_DIMENSION * 2 ||
      decoded.height > MAX_DIMENSION * 2 ||
      decoded.width < MIN_DIMENSION ||
      decoded.height < MIN_DIMENSION
    ) {
      return fail(`The ${label.toLowerCase()} image dimensions are not supported.`);
    }

    const stats = computeImageStats(decoded.data, decoded.width, decoded.height);
    const issues = serverQualityIssues(kind, decoded.width, decoded.height, stats);
    if (issues.length > 0) {
      return fail(`${label}: ${issues[0]}`);
    }

    bytes[kind] = raw;
    hashes[kind] = sha256(raw);
    pHashes[kind] = stats.dHash;
    serverMetrics[kind] = toServerMetrics(decoded.width, decoded.height, stats);
  }

  if (
    hashes.front === hashes.back ||
    hashes.front === hashes.selfie ||
    hashes.back === hashes.selfie
  ) {
    return fail("Each upload must be a different photo: ID front, ID back, and selfie.");
  }

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("kyc_status")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    return fail("Verification is not available right now.", 503);
  }
  if (profileRow?.kyc_status === "approved") {
    return fail("Your identity is already verified.", 409);
  }
  if (profileRow?.kyc_status === "pending") {
    return fail("Your verification is already under review.", 409);
  }

  let service;
  try {
    service = createServiceClient();
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      return fail("Verification uploads are not configured yet.", 503);
    }
    return fail("Verification is unavailable right now.", 500);
  }

  let idNumberHash: string;
  try {
    idNumberHash = hashKycIdNumber(idNumber);
  } catch {
    return fail("Verification uploads are not configured yet.", 503);
  }

  const [idMatchResult, existingResult] = await Promise.all([
    service
      .from("kyc_submissions")
      .select("id")
      .neq("user_id", user.id)
      .or(`id_number_hash.eq.${idNumberHash},id_number.eq.${idNumber}`)
      .in("status", ["pending", "approved"])
      .limit(1),
    service
      .from("kyc_submissions")
      .select("front_phash, back_phash, selfie_phash, front_hash, back_hash, selfie_hash")
      .neq("user_id", user.id)
      .in("status", ["pending", "approved"])
      .limit(2000),
  ]);

  if (idMatchResult.error) {
    if (
      idMatchResult.error.code === "42703" ||
      idMatchResult.error.code === "PGRST204"
    ) {
      return fail(
        "Verification is not configured yet. Run supabase/kyc-retention.sql.",
        503,
      );
    }
    return fail("Verification is not available right now.", 503);
  }
  if (existingResult.error) {
    return fail("Verification is not available right now.", 503);
  }
  if ((idMatchResult.data ?? []).length > 0) {
    return fail(
      "This ID number is already linked to another account. Contact support if this is a mistake.",
      409,
    );
  }

  const incomingPHashes = DOC_KINDS.map((kind) => pHashes[kind]);
  const incomingHashes = DOC_KINDS.map((kind) => hashes[kind]);
  for (const row of existingResult.data ?? []) {
    const stored = [
      row.front_phash,
      row.back_phash,
      row.selfie_phash,
      row.front_hash,
      row.back_hash,
      row.selfie_hash,
    ].filter((item): item is string => typeof item === "string");

    for (const storedHash of stored) {
      const exactMatch = incomingHashes.includes(storedHash);
      const nearMatch =
        storedHash.length === 16 &&
        incomingPHashes.some(
          (candidate) =>
            candidate.length === 16 && isPerceptualDuplicate(storedHash, candidate),
        );
      if (exactMatch || nearMatch) {
        return fail(
          "One of these documents was already used on another account.",
          409,
        );
      }
    }
  }

  const submissionId = randomUUID();

  const checks: KycChecks = {
    client: sanitizeClientReport(report),
    server: {
      front: serverMetrics.front,
      back: serverMetrics.back,
      selfie: serverMetrics.selfie,
    },
  };

  const { error: insertError } = await service.from("kyc_submissions").insert({
    id: submissionId,
    user_id: user.id,
    status: "pending",
    doc_type: "national_id",
    full_name: fullName,
    id_number: idNumber,
    id_number_hash: idNumberHash,
    date_of_birth: dateOfBirth,
    front_hash: hashes.front,
    back_hash: hashes.back,
    selfie_hash: hashes.selfie,
    front_phash: pHashes.front,
    back_phash: pHashes.back,
    selfie_phash: pHashes.selfie,
    checks,
  });

  if (insertError) {
    if (insertError.code === "23505") {
      return fail("You already have a verification under review.", 409);
    }
    if (
      insertError.code === "42P01" ||
      insertError.code === "42703" ||
      insertError.code === "PGRST204"
    ) {
      return fail(
        "Verification is not configured yet. Run supabase/kyc.sql and supabase/kyc-retention.sql.",
        503,
      );
    }
    return fail("Could not save your verification. Please try again.", 500);
  }

  const { error: docsError } = await service.from("kyc_documents").insert(
    DOC_KINDS.map((kind) => ({
      submission_id: submissionId,
      kind,
      content_type: "image/jpeg",
      byte_size: bytes[kind].length,
      data: `\\x${Buffer.from(bytes[kind]).toString("hex")}`,
    })),
  );

  if (docsError) {
    await service.from("kyc_submissions").delete().eq("id", submissionId);
    if (docsError.code === "42P01" || docsError.code === "PGRST204") {
      return fail(
        "Verification is not configured yet. Run supabase/kyc.sql.",
        503,
      );
    }
    return fail("Could not store your documents. Please try again.", 500);
  }

  const { error: updateError } = await service
    .from("profiles")
    .update({ kyc_status: "pending", kyc_reason: null, kyc_reviewed_at: null })
    .eq("id", user.id);

  if (updateError) {
    await service.from("kyc_submissions").delete().eq("id", submissionId);
    return fail("Could not save your verification. Please try again.", 500);
  }

  // A resubmission replaces the old rejected uploads; drop their bytes.
  const { data: older } = await service
    .from("kyc_submissions")
    .select("id")
    .eq("user_id", user.id)
    .neq("id", submissionId);
  const olderIds = (older ?? [])
    .map((row) => (typeof row.id === "string" ? row.id : null))
    .filter((id): id is string => id !== null);
  if (olderIds.length > 0) {
    await service.from("kyc_documents").delete().in("submission_id", olderIds);
  }

  return NextResponse.json({ ok: true, submissionId });
}
