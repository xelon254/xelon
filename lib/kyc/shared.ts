export type KycStatus = "unverified" | "pending" | "approved" | "rejected";

export type KycDocKind = "front" | "back" | "selfie";

export type KycClientMetrics = {
  width: number;
  height: number;
  brightness: number;
  contrast: number;
  sharpness: number;
  skinRatio?: number;
  ocrChars?: number;
  ocrConfidence?: number;
  ocrKeywords?: string[];
  faceCount?: number;
  faceScore?: number;
  faceArea?: number;
};

export type KycClientDocCheck = {
  ok: boolean;
  issues: string[];
  metrics: KycClientMetrics;
};

export type KycServerMetrics = {
  width: number;
  height: number;
  brightness: number;
  contrast: number;
  sharpness: number;
};

export type KycChecks = {
  client?: {
    front?: KycClientDocCheck;
    back?: KycClientDocCheck;
    selfie?: KycClientDocCheck;
    idNumberMatched?: boolean;
  };
  server?: {
    front?: KycServerMetrics;
    back?: KycServerMetrics;
    selfie?: KycServerMetrics;
  };
};

/** Full client-side scan report attached to the upload submission. */
export type KycScanReport = {
  front: KycClientDocCheck;
  back: KycClientDocCheck;
  selfie: KycClientDocCheck;
  idNumberMatched: boolean;
};

export const KYC_MAX_BYTES = 8 * 1024 * 1024;

export const KYC_DOC_LABELS: Record<KycDocKind, string> = {
  front: "National ID front",
  back: "National ID back",
  selfie: "Selfie",
};

export const KYC_QUALITY = {
  front: {
    minLongSide: 600,
    minShortSide: 380,
    minBrightness: 35,
    maxBrightness: 238,
    minContrast: 12,
    minSharpness: 15,
  },
  back: {
    minLongSide: 600,
    minShortSide: 380,
    minBrightness: 35,
    maxBrightness: 238,
    minContrast: 12,
    minSharpness: 15,
  },
  selfie: {
    minSide: 480,
    minBrightness: 35,
    maxBrightness: 238,
    minContrast: 12,
    minSharpness: 4,
  },
} as const;

export const KYC_MIN_AGE = 18;

export function normalizeFullName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function validateFullName(value: string): string | null {
  const name = normalizeFullName(value);
  if (name.length < 3 || name.length > 120) {
    return "Enter the full name shown on your National ID.";
  }
  if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(name)) {
    return "Use only letters, spaces, hyphens, and apostrophes in the name.";
  }
  if (!name.includes(" ")) {
    return "Enter both your first and last name as shown on the ID.";
  }
  return null;
}

export function normalizeIdNumber(value: string): string {
  return value.replace(/[\s-]+/g, "");
}

export function validateIdNumber(value: string): string | null {
  if (!/^\d{6,9}$/.test(normalizeIdNumber(value))) {
    return "Enter the 7–8 digit National ID number printed on your card.";
  }
  return null;
}

export function validateDateOfBirth(
  value: string,
  now: Date = new Date(),
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return "Enter your date of birth.";
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "Enter a valid date of birth.";
  }
  if (date.getTime() > now.getTime()) {
    return "The date of birth cannot be in the future.";
  }
  let age = now.getUTCFullYear() - year;
  const monthDiff = now.getUTCMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < day)) {
    age -= 1;
  }
  if (age < KYC_MIN_AGE) {
    return `You must be at least ${KYC_MIN_AGE} years old to verify a live account.`;
  }
  if (age > 120) {
    return "Check the date of birth and try again.";
  }
  return null;
}

export function isKycStatus(value: unknown): value is KycStatus {
  return (
    value === "unverified" ||
    value === "pending" ||
    value === "approved" ||
    value === "rejected"
  );
}

export const KYC_STATUS_LABELS: Record<KycStatus, string> = {
  unverified: "Not verified",
  pending: "Under review",
  approved: "Verified",
  rejected: "Action needed",
};
