// Copies the self-hosted OCR and face-detection assets from node_modules into
// public/vendor so the browser scans documents without any CDN dependency.
// Runs automatically via `predev` / `prebuild`; public/vendor is gitignored.

import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nodeModules = join(root, "node_modules");
const vendor = join(root, "public", "vendor");

const assets = [
  [
    "node_modules/tesseract.js/dist/worker.min.js",
    "vendor/tesseract/worker.min.js",
  ],
  [
    "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    "vendor/tesseract/lang/eng.traineddata.gz",
  ],
  [
    "node_modules/@vladmandic/face-api/model/tiny_face_detector_model-weights_manifest.json",
    "vendor/face-api/tiny_face_detector_model-weights_manifest.json",
  ],
  [
    "node_modules/@vladmandic/face-api/model/tiny_face_detector_model.bin",
    "vendor/face-api/tiny_face_detector_model.bin",
  ],
];

for (const variant of [
  "relaxedsimd-lstm",
  "simd-lstm",
  "lstm",
]) {
  for (const extension of [".wasm.js", ".wasm"]) {
    assets.push([
      `node_modules/tesseract.js-core/tesseract-core-${variant}${extension}`,
      `vendor/tesseract/core/tesseract-core-${variant}${extension}`,
    ]);
  }
}

let copied = 0;
let skipped = 0;

for (const [sourceRel, targetRel] of assets) {
  const source = join(root, sourceRel);
  const target = join(root, "public", targetRel);
  if (!existsSync(source)) {
    console.error(`[kyc-assets] Missing ${sourceRel}. Run "npm install" first.`);
    process.exit(1);
  }
  if (existsSync(target) && statSync(target).size === statSync(source).size) {
    skipped += 1;
    continue;
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  copied += 1;
}

console.log(
  `[kyc-assets] Ready in public/vendor (${copied} copied, ${skipped} already current).`,
);
