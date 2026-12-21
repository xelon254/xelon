export type ImageStats = {
  brightness: number;
  contrast: number;
  sharpness: number;
  skinRatio: number;
  dHash: string;
};

type GrayPlane = {
  data: Float32Array;
  width: number;
  height: number;
};

function downsampleGray(
  src: Float32Array,
  width: number,
  height: number,
  maxSide: number,
  targetWidth?: number,
  targetHeight?: number,
): GrayPlane {
  let dw: number;
  let dh: number;
  if (targetWidth && targetHeight) {
    dw = targetWidth;
    dh = targetHeight;
  } else {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    dw = Math.max(1, Math.round(width * scale));
    dh = Math.max(1, Math.round(height * scale));
  }
  if (dw === width && dh === height) {
    return { data: src, width, height };
  }
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y += 1) {
    const y0 = Math.floor((y * height) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / dh));
    for (let x = 0; x < dw; x += 1) {
      const x0 = Math.floor((x * width) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / dw));
      let sum = 0;
      let count = 0;
      for (let yy = y0; yy < y1 && yy < height; yy += 1) {
        const row = yy * width;
        for (let xx = x0; xx < x1 && xx < width; xx += 1) {
          sum += src[row + xx];
          count += 1;
        }
      }
      out[y * dw + x] = count > 0 ? sum / count : 0;
    }
  }
  return { data: out, width: dw, height: dh };
}

function laplacianVariance(data: Float32Array, width: number, height: number): number {
  if (width < 3 || height < 3) {
    return 0;
  }
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const value =
        4 * data[i] - data[i - 1] - data[i + 1] - data[i - width] - data[i + width];
      sum += value;
      sumSq += value * value;
      count += 1;
    }
  }
  if (count === 0) {
    return 0;
  }
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

function differenceHash(gray: Float32Array, width: number, height: number): string {
  const grid = downsampleGray(gray, width, height, 0, 9, 8);
  let hex = "";
  for (let row = 0; row < 8; row += 1) {
    let byte = 0;
    for (let col = 0; col < 8; col += 1) {
      const left = grid.data[row * 9 + col];
      const right = grid.data[row * 9 + col + 1];
      byte = (byte << 1) | (left > right ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Pure pixel statistics shared by the browser scanner and the upload route.
 * `pixels` is RGBA data (4 bytes per pixel) of the encoded image being judged.
 */
export function computeImageStats(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): ImageStats {
  const total = width * height;
  if (total <= 0 || pixels.length < total * 4) {
    return {
      brightness: 0,
      contrast: 0,
      sharpness: 0,
      skinRatio: 0,
      dHash: "0000000000000000",
    };
  }

  const gray = new Float32Array(total);
  let sum = 0;
  let skin = 0;

  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const r = pixels[p];
    const g = pixels[p + 1];
    const b = pixels[p + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = luma;
    sum += luma;

    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (
      luma > 45 &&
      cb >= 77 &&
      cb <= 130 &&
      cr >= 133 &&
      cr <= 180 &&
      r > g &&
      r > b
    ) {
      skin += 1;
    }
  }

  const brightness = sum / total;
  let variance = 0;
  for (let i = 0; i < total; i += 1) {
    const delta = gray[i] - brightness;
    variance += delta * delta;
  }
  const contrast = Math.sqrt(variance / total);

  const analysis = downsampleGray(gray, width, height, 512);
  const sharpness = laplacianVariance(analysis.data, analysis.width, analysis.height);
  const dHash = differenceHash(gray, width, height);

  return {
    brightness,
    contrast,
    sharpness,
    skinRatio: skin / total,
    dHash,
  };
}

export function hammingDistanceHex(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) {
    return Number.POSITIVE_INFINITY;
  }
  let distance = 0;
  for (let i = 0; i < a.length; i += 1) {
    let value = Number.parseInt(a[i], 16) ^ Number.parseInt(b[i], 16);
    if (Number.isNaN(value)) {
      return Number.POSITIVE_INFINITY;
    }
    while (value > 0) {
      distance += value & 1;
      value >>= 1;
    }
  }
  return distance;
}

export function isPerceptualDuplicate(
  a: string,
  b: string,
  maxDistance = 6,
): boolean {
  return hammingDistanceHex(a, b) <= maxDistance;
}
