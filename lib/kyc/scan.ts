"use client";

import { computeImageStats } from "@/lib/kyc/image-stats";
import {
  KYC_DOC_LABELS,
  KYC_MAX_BYTES,
  KYC_QUALITY,
  type KycClientDocCheck,
  type KycClientMetrics,
  type KycDocKind,
} from "@/lib/kyc/shared";

export type PreparedKycFile = {
  blob: Blob;
  width: number;
  height: number;
};

export type ScannedIdDocument = {
  check: KycClientDocCheck;
  file: PreparedKycFile | null;
  /** Raw OCR text (kept in the browser for ID-number matching, never stored). */
  text: string | null;
};

export type ScannedSelfie = {
  check: KycClientDocCheck;
  file: PreparedKycFile | null;
};

type ProgressFn = (message: string) => void;

const EMPTY_METRICS: KycClientMetrics = {
  width: 0,
  height: 0,
  brightness: 0,
  contrast: 0,
  sharpness: 0,
};

const FRONT_KEYWORDS = [
  "REPUBLIC",
  "JAMHURI",
  "KENYA",
  "NATIONAL",
  "IDENTITY",
  "CARD",
  "DISTRICT",
  "DIVISION",
  "LOCATION",
  "BIRTH",
  "SEX",
  "SIGNATURE",
  "HOLDER",
  "ISSUED",
];

const BACK_KEYWORDS = [
  "REPUBLIC",
  "JAMHURI",
  "KENYA",
  "NATIONAL",
  "IDENTITY",
  "CARD",
  "DISTRICT",
  "DIVISION",
  "LOCATION",
  "COUNTY",
  "SIGNATURE",
  "HOLDER",
  "ISSUED",
  "BIRTH",
];

type OcrWorker = Awaited<
  ReturnType<typeof import("tesseract.js")["createWorker"]>
>;

let ocrWorkerPromise: Promise<OcrWorker> | null = null;

async function getOcrWorker(): Promise<OcrWorker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker("eng", 1, {
        workerPath: "/vendor/tesseract/worker.min.js",
        corePath: "/vendor/tesseract/core",
        langPath: "/vendor/tesseract/lang",
        logger: () => undefined,
      });
    })().catch((error: unknown) => {
      ocrWorkerPromise = null;
      throw error;
    });
  }
  return ocrWorkerPromise;
}

/** Stops the background OCR worker (called when leaving the verification page). */
export async function disposeKycScanner(): Promise<void> {
  const pending = ocrWorkerPromise;
  ocrWorkerPromise = null;
  if (!pending) {
    return;
  }
  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    // Worker never started or already stopped.
  }
}

type FaceApiModule = typeof import("@vladmandic/face-api");

let faceApiPromise: Promise<FaceApiModule> | null = null;

async function getFaceApi(): Promise<FaceApiModule> {
  if (!faceApiPromise) {
    faceApiPromise = (async () => {
      const faceapi = await import("@vladmandic/face-api");
      await faceapi.nets.tinyFaceDetector.loadFromUri("/vendor/face-api");
      const tf = faceapi.tf as typeof faceapi.tf & {
        ready?: () => Promise<void>;
      };
      if (typeof tf.ready === "function") {
        await tf.ready();
      }
      return faceapi;
    })().catch((error: unknown) => {
      faceApiPromise = null;
      throw error;
    });
  }
  return faceApiPromise;
}

type DecodedImage = {
  image: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
};

async function decodeImage(blob: Blob): Promise<DecodedImage> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    if (typeof image.decode === "function") {
      await image.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Image failed to load"));
      });
    }
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) {
      throw new Error("Empty image");
    }
    return { image, width, height, cleanup: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

type PreparedImage =
  | {
      ok: true;
      blob: Blob;
      width: number;
      height: number;
      sourceWidth: number;
      sourceHeight: number;
    }
  | { ok: false; issues: string[] };

async function prepareJpeg(file: File, kind: KycDocKind): Promise<PreparedImage> {
  if (file.size > 25 * 1024 * 1024) {
    return { ok: false, issues: ["This photo is too large. Choose an image under 25 MB."] };
  }
  if (file.type && !file.type.startsWith("image/")) {
    return {
      ok: false,
      issues: ["Use a photo file such as JPG, PNG, or HEIC."],
    };
  }

  let decoded: DecodedImage;
  try {
    decoded = await decodeImage(file);
  } catch {
    return {
      ok: false,
      issues: ["Could not read this image. Choose another JPG or PNG photo."],
    };
  }

  const { image, width: sourceWidth, height: sourceHeight, cleanup } = decoded;
  try {
    const maxDim = kind === "selfie" ? 1280 : 1600;
    const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { ok: false, issues: ["Could not process this image in your browser."] };
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);

    // Re-encoding to JPEG drops EXIF/GPS metadata before upload.
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), "image/jpeg", 0.86),
    );
    if (!blob) {
      return { ok: false, issues: ["Could not process this image in your browser."] };
    }
    if (blob.size > KYC_MAX_BYTES) {
      return { ok: false, issues: ["The processed image is too large. Try another photo."] };
    }
    return { ok: true, blob, width, height, sourceWidth, sourceHeight };
  } finally {
    cleanup();
  }
}

async function readPixels(blob: Blob): Promise<{
  data: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const decoded = await decodeImage(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas unavailable");
    }
    ctx.drawImage(decoded.image, 0, 0, decoded.width, decoded.height);
    const imageData = ctx.getImageData(0, 0, decoded.width, decoded.height);
    return {
      data: imageData.data,
      width: decoded.width,
      height: decoded.height,
    };
  } finally {
    decoded.cleanup();
  }
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function hasKeywordToken(text: string, keyword: string): boolean {
  return new RegExp(`(^|[^A-Z])${keyword}([^A-Z]|$)`).test(text);
}

function qualityIssues(
  stats: { brightness: number; contrast: number; sharpness: number },
  kind: KycDocKind,
  width: number,
  height: number,
): string[] {
  const issues: string[] = [];
  if (kind === "selfie") {
    const limits = KYC_QUALITY.selfie;
    if (width < limits.minSide || height < limits.minSide) {
      issues.push(
        `The selfie resolution is too low. Use a photo of at least ${limits.minSide} × ${limits.minSide} px.`,
      );
    }
    if (stats.brightness < limits.minBrightness) {
      issues.push("The selfie is too dark. Face a light source and try again.");
    }
    if (stats.brightness > limits.maxBrightness) {
      issues.push("The selfie is overexposed. Avoid strong backlight.");
    }
    if (
      stats.contrast < limits.minContrast &&
      stats.brightness >= limits.minBrightness &&
      stats.brightness <= limits.maxBrightness
    ) {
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
    issues.push(
      "The photo resolution is too low. Fill the frame with the ID card and keep it sharp.",
    );
  }
  if (stats.brightness < limits.minBrightness) {
    issues.push("The photo is too dark. Use brighter, even lighting.");
  }
  if (stats.brightness > limits.maxBrightness) {
    issues.push("The photo is overexposed. Reduce glare or direct light.");
  }
  if (
    stats.contrast < limits.minContrast &&
    stats.brightness >= limits.minBrightness &&
    stats.brightness <= limits.maxBrightness
  ) {
    issues.push("The photo looks washed out. Try a sharper, better-lit photo.");
  }
  if (stats.sharpness < limits.minSharpness) {
    issues.push("The photo is blurry. Hold the camera steady and keep it in focus.");
  }
  return issues;
}

export function idNumberMatchesText(text: string, expected: string): boolean {
  const id = expected.replace(/[\s-]+/g, "");
  if (!/^\d{6,9}$/.test(id)) {
    return false;
  }
  const compact = text.replace(/[\s\-.:]/g, "");
  if (compact.includes(id)) {
    return true;
  }
  return text.replace(/\D/g, "").includes(id);
}

export async function scanIdDocument(
  file: File,
  kind: "front" | "back",
  options: { onProgress?: ProgressFn } = {},
): Promise<ScannedIdDocument> {
  const { onProgress } = options;
  onProgress?.("Preparing image…");

  let prepared: PreparedImage;
  try {
    prepared = await prepareJpeg(file, kind);
  } catch {
    prepared = {
      ok: false,
      issues: ["Could not read this image. Choose another JPG or PNG photo."],
    };
  }
  if (!prepared.ok) {
    return {
      check: { ok: false, issues: prepared.issues, metrics: { ...EMPTY_METRICS } },
      file: null,
      text: null,
    };
  }

  const issues: string[] = [];
  let stats = { brightness: 0, contrast: 0, sharpness: 0 };

  try {
    onProgress?.("Checking image quality…");
    const pixels = await readPixels(prepared.blob);
    const computed = computeImageStats(pixels.data, pixels.width, pixels.height);
    stats = {
      brightness: computed.brightness,
      contrast: computed.contrast,
      sharpness: computed.sharpness,
    };
    issues.push(...qualityIssues(stats, kind, pixels.width, pixels.height));
  } catch {
    issues.push("Could not analyze this image. Choose another photo and try again.");
  }

  let ocrChars = 0;
  let ocrConfidence = 0;
  let ocrKeywords: string[] = [];
  let ocrText: string | null = null;

  try {
    onProgress?.("Loading document reader…");
    const worker = await getOcrWorker();
    onProgress?.(`Reading ${KYC_DOC_LABELS[kind].toLowerCase()}…`);
    const { data } = await worker.recognize(prepared.blob);
    const text = data.text ?? "";
    ocrText = text;
    ocrConfidence = Number.isFinite(data.confidence) ? data.confidence : 0;
    const upper = text.toUpperCase();
    const alnum = upper.replace(/[^A-Z0-9]/g, "");
    ocrChars = alnum.length;

    const keywords = kind === "front" ? FRONT_KEYWORDS : BACK_KEYWORDS;
    ocrKeywords = keywords.filter((keyword) => hasKeywordToken(upper, keyword));

    // Keep this lenient: real cards photographed with a phone often OCR
    // imperfectly. Any ID keyword, a readable chunk of text, or an ID-like
    // number is enough; admin review remains the final check.
    let readable: boolean;
    if (kind === "front") {
      readable =
        ocrKeywords.length >= 1 ||
        (alnum.length >= 20 && ocrConfidence >= 25) ||
        /\d{6,}/.test(alnum);
    } else {
      readable =
        ocrKeywords.length >= 1 ||
        upper.includes("<<") ||
        (alnum.length >= 20 && ocrConfidence >= 25) ||
        /\d{6,}/.test(alnum);
    }

    if (!readable) {
      issues.push(
        `We couldn't confirm this is a National ID ${kind}. Make sure the whole card is visible, flat, and in focus.`,
      );
    }
  } catch {
    issues.push("The document reader could not run. Check your connection and try again.");
  }

  return {
    check: {
      ok: issues.length === 0,
      issues,
      metrics: {
        width: prepared.width,
        height: prepared.height,
        brightness: round(stats.brightness),
        contrast: round(stats.contrast),
        sharpness: round(stats.sharpness),
        ocrChars,
        ocrConfidence: Math.round(ocrConfidence),
        ocrKeywords,
      },
    },
    file: { blob: prepared.blob, width: prepared.width, height: prepared.height },
    text: ocrText,
  };
}

export async function scanSelfie(
  file: File,
  options: { onProgress?: ProgressFn } = {},
): Promise<ScannedSelfie> {
  const { onProgress } = options;
  onProgress?.("Preparing selfie…");

  let prepared: PreparedImage;
  try {
    prepared = await prepareJpeg(file, "selfie");
  } catch {
    prepared = {
      ok: false,
      issues: ["Could not read this image. Choose another JPG or PNG photo."],
    };
  }
  if (!prepared.ok) {
    return {
      check: { ok: false, issues: prepared.issues, metrics: { ...EMPTY_METRICS } },
      file: null,
    };
  }

  const issues: string[] = [];
  let skinRatio = 0;
  let faceCount = 0;
  let faceScore = 0;
  let faceArea = 0;
  let stats = { brightness: 0, contrast: 0, sharpness: 0 };

  const decoded = await decodeImage(prepared.blob).catch(() => null);
  if (!decoded) {
    return {
      check: {
        ok: false,
        issues: ["Could not read this image. Choose another photo and try again."],
        metrics: { ...EMPTY_METRICS },
      },
      file: null,
    };
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(decoded.image, 0, 0, decoded.width, decoded.height);
      const imageData = ctx.getImageData(0, 0, decoded.width, decoded.height);
      const computed = computeImageStats(
        imageData.data,
        decoded.width,
        decoded.height,
      );
      stats = {
        brightness: computed.brightness,
        contrast: computed.contrast,
        sharpness: computed.sharpness,
      };
      skinRatio = computed.skinRatio;
    }
    issues.push(
      ...qualityIssues(stats, "selfie", decoded.width, decoded.height),
    );

    onProgress?.("Looking for a face…");
    const faceapi = await getFaceApi();
    const detections = await faceapi.detectAllFaces(
      decoded.image,
      new faceapi.TinyFaceDetectorOptions({
        inputSize: 416,
        scoreThreshold: 0.4,
      }),
    );

    faceCount = detections.length;
    if (faceCount > 0) {
      const best = detections.reduce((top, item) =>
        item.score > top.score ? item : top,
      );
      faceScore = best.score;
      faceArea = (best.box.width * best.box.height) / (decoded.width * decoded.height);
      const widthRatio = best.box.width / decoded.width;

      if (faceCount > 1) {
        issues.push("More than one face detected. Only you should be in the selfie.");
      }
      if (faceScore < 0.5) {
        issues.push("The face is not clear enough. Face the camera in good lighting.");
      }
      if (widthRatio < 0.2 || faceArea < 0.05) {
        issues.push("Move closer so your face fills more of the frame.");
      }
    } else {
      issues.push(
        "No face detected. Take a clear selfie facing the camera in good lighting.",
      );
    }
  } catch {
    issues.push("Could not complete the selfie check. Check your connection and try again.");
  } finally {
    decoded.cleanup();
  }

  return {
    check: {
      ok: issues.length === 0,
      issues,
      metrics: {
        width: prepared.width,
        height: prepared.height,
        brightness: round(stats.brightness),
        contrast: round(stats.contrast),
        sharpness: round(stats.sharpness),
        skinRatio: round(skinRatio, 3),
        faceCount,
        faceScore: round(faceScore),
        faceArea: round(faceArea, 3),
      },
    },
    file: {
      blob: prepared.blob,
      width: prepared.width,
      height: prepared.height,
    },
  };
}
