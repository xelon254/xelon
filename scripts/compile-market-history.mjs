#!/usr/bin/env node
/**
 * Xelon Market — synthetic historical market-data compiler.
 *
 * Builds deterministic multi-year M1 bars for the listed synthetic indices and
 * aggregates them into M5, M15, M30, H1 and H4 OHLC files for backtesting.
 *
 *   node scripts/compile-market-history.mjs
 *   node scripts/compile-market-history.mjs --years=3 --out=data/market-history
 *   node scripts/compile-market-history.mjs --symbols=R_25,CRASH500 --timeframes=M1,H1
 */

import { createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import { createGzip } from "node:zlib";

const MINUTE_SECONDS = 60;
const DAY_SECONDS = 86400;
const YEAR_SECONDS = 365.25 * DAY_SECONDS;
const MINUTES_PER_YEAR = YEAR_SECONDS / MINUTE_SECONDS;
const BASE_SEED = "xelon-market-history-v1";

const INSTRUMENTS = [
  {
    symbol: "R_25",
    sourceName: "R25",
    name: "Volatility 25 Index",
    kind: "volatility",
    annualVolatility: 0.25,
    referencePrice: 2713.44,
    precision: 2,
  },
  {
    symbol: "VOL_55",
    sourceName: "Volatility 55",
    name: "Volatility 55 Index",
    kind: "volatility",
    annualVolatility: 0.55,
    referencePrice: 14520.8,
    precision: 2,
  },
  {
    symbol: "VOL_100",
    sourceName: "Volatility 100",
    name: "Volatility 100 Index",
    kind: "volatility",
    annualVolatility: 1.0,
    referencePrice: 33840.2,
    precision: 2,
  },
  {
    symbol: "VOL_90",
    sourceName: "Volatility 90",
    name: "Volatility 90 Index",
    kind: "volatility",
    annualVolatility: 0.9,
    referencePrice: 26410.6,
    precision: 2,
  },
  {
    symbol: "VOL_30",
    sourceName: "Volatility 30",
    name: "Volatility 30 Index",
    kind: "volatility",
    annualVolatility: 0.3,
    referencePrice: 3240.5,
    precision: 2,
  },
  {
    symbol: "R_75",
    sourceName: "R75",
    name: "Volatility 75 Index",
    kind: "volatility",
    annualVolatility: 0.75,
    referencePrice: 94821.7,
    precision: 2,
  },
  {
    symbol: "R_10",
    sourceName: "Volatility 10",
    name: "Volatility 10 Index",
    kind: "volatility",
    annualVolatility: 0.1,
    referencePrice: 6854.21,
    precision: 2,
  },
  {
    symbol: "CRASH500",
    sourceName: "Crash 500",
    name: "Crash 500 Index",
    kind: "crash",
    referencePrice: 5230.8,
    precision: 2,
  },
  {
    symbol: "BOOM1000",
    sourceName: "Boom 1000",
    name: "Boom 1000 Index",
    kind: "boom",
    referencePrice: 10875.4,
    precision: 2,
  },
  {
    symbol: "R_100",
    sourceName: "R100",
    name: "Volatility 100 (Live) Index",
    kind: "volatility",
    annualVolatility: 1.0,
    referencePrice: 1712.05,
    precision: 2,
  },
  {
    symbol: "R_50",
    sourceName: "R50",
    name: "Volatility 50 Index",
    kind: "volatility",
    annualVolatility: 0.5,
    referencePrice: 245.113,
    precision: 3,
  },
];

const ALIASES = new Map();
for (const instrument of INSTRUMENTS) {
  ALIASES.set(instrument.symbol.toUpperCase(), instrument);
  ALIASES.set(instrument.sourceName.toUpperCase().replace(/\s+/g, ""), instrument);
}

const TIMEFRAMES = {
  M1: { seconds: 60, label: "1 minute" },
  M5: { seconds: 300, label: "5 minutes" },
  M15: { seconds: 900, label: "15 minutes" },
  M30: { seconds: 1800, label: "30 minutes" },
  H1: { seconds: 3600, label: "1 hour" },
  H4: { seconds: 14400, label: "4 hours" },
};
const DEFAULT_TIMEFRAMES = Object.keys(TIMEFRAMES);

const SUBSTEPS = {
  volatility: 4,
  boom: 12,
  crash: 12,
};

function printHelp() {
  console.log(`Usage: node scripts/compile-market-history.mjs [options]

Options:
  --years=3              Years of history to compile (default: 3)
  --end=ISO              Exclusive end time (default: latest completed H4 boundary)
  --symbols=LIST         Comma-separated symbols or aliases (default: all 11)
  --timeframes=LIST      Comma-separated M1,M5,M15,M30,H1,H4 (default: all)
  --out=DIR              Output directory (default: data/market-history)
  --seed=TEXT            Deterministic seed base (default: ${BASE_SEED})
  --no-gzip              Write plain .csv files instead of .csv.gz
  --help                 Show this message

Supported instruments:
  ${INSTRUMENTS.map((item) => `${item.sourceName} -> ${item.symbol}`).join(", ")}`);
}

function parseArgs(argv) {
  const options = {
    years: 3,
    end: null,
    symbols: null,
    timeframes: DEFAULT_TIMEFRAMES,
    out: "data/market-history",
    seed: BASE_SEED,
    gzip: true,
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--no-gzip") {
      options.gzip = false;
    } else if (arg.startsWith("--years=")) {
      const value = Number(arg.slice("--years=".length));
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error("--years must be a positive number.");
      }
      options.years = value;
    } else if (arg.startsWith("--end=")) {
      options.end = arg.slice("--end=".length);
    } else if (arg.startsWith("--symbols=")) {
      options.symbols = arg
        .slice("--symbols=".length)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--timeframes=")) {
      options.timeframes = arg
        .slice("--timeframes=".length)
        .split(",")
        .map((value) => value.trim().toUpperCase())
        .filter(Boolean);
    } else if (arg.startsWith("--out=")) {
      options.out = arg.slice("--out=".length);
    } else if (arg.startsWith("--seed=")) {
      options.seed = arg.slice("--seed=".length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

function resolveInstruments(requested) {
  if (!requested || requested.length === 0) {
    return INSTRUMENTS;
  }
  const found = [];
  const seen = new Set();
  for (const name of requested) {
    const instrument = ALIASES.get(name.toUpperCase().replace(/\s+/g, ""));
    if (!instrument) {
      throw new Error(`Unknown instrument: ${name}`);
    }
    if (!seen.has(instrument.symbol)) {
      seen.add(instrument.symbol);
      found.push(instrument);
    }
  }
  return found;
}

function resolveTimeframes(requested) {
  const list = [];
  const seen = new Set();
  for (const label of requested) {
    if (!TIMEFRAMES[label]) {
      throw new Error(
        `Unknown timeframe: ${label}. Use ${DEFAULT_TIMEFRAMES.join(",")}.`,
      );
    }
    if (!seen.has(label)) {
      seen.add(label);
      list.push(label);
    }
  }
  return list;
}

function resolveWindow(options) {
  const nowSec = Math.floor(Date.now() / 1000);
  let endSec;
  if (options.end) {
    const parsed = Date.parse(options.end);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid --end value: ${options.end}`);
    }
    endSec = Math.floor(parsed / 1000 / MINUTE_SECONDS) * MINUTE_SECONDS;
  } else {
    endSec = Math.floor(nowSec / 14400) * 14400;
  }
  const rawStart = endSec - options.years * YEAR_SECONDS;
  const startSec = Math.floor(rawStart / DAY_SECONDS) * DAY_SECONDS;
  const minutes = Math.floor((endSec - startSec) / MINUTE_SECONDS);
  if (minutes < 60) {
    throw new Error("Compiled window is too short.");
  }
  return { startSec, endSec, minutes };
}

function hashSeed(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormal(random) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const u = Math.max(random(), 1e-12);
    const v = random();
    const radius = Math.sqrt(-2 * Math.log(u));
    spare = radius * Math.sin(2 * Math.PI * v);
    return radius * Math.cos(2 * Math.PI * v);
  };
}

function roundTo(value, precision) {
  return Number(value.toFixed(precision));
}

function simulateVolatilityBars(instrument, minutes, seed) {
  const open = new Float64Array(minutes);
  const high = new Float64Array(minutes);
  const low = new Float64Array(minutes);
  const close = new Float64Array(minutes);

  const random = mulberry32(hashSeed(`${seed}:${instrument.symbol}`));
  const normal = makeNormal(random);
  const annualVol = instrument.annualVolatility;
  const subSteps = SUBSTEPS.volatility;
  const dtYears = 1 / MINUTES_PER_YEAR;
  const subDtYears = dtYears / subSteps;
  const sqrtSubDt = Math.sqrt(subDtYears);
  const reference = instrument.referencePrice;

  // Simulate backward from the current reference price with a gentle
  // long-horizon mean reversion and a soft barrier against extreme outliers.
  // The reversed path is then flipped into chronological order below.
  const reversionPerYear = 0.45;
  const barrierStart = 0.9;
  const barrierStrength = 1.5;

  let price = reference;
  let logVolState = 0;

  for (let index = minutes - 1; index >= 0; index -= 1) {
    // Volatility clustering: mild OU process around the index's base vol.
    logVolState = 0.9985 * logVolState + 0.006 * normal();
    if (logVolState > 0.45) logVolState = 0.45;
    if (logVolState < -0.45) logVolState = -0.45;
    const sigma = annualVol * Math.exp(logVolState);
    const shockScale = sigma * sqrtSubDt;

    const minuteClose = price;
    let minuteHigh = price;
    let minuteLow = price;
    for (let step = 0; step < subSteps; step += 1) {
      const logRatio = Math.log(price / reference);
      let drag = -reversionPerYear * logRatio;
      const excess = Math.abs(logRatio) - barrierStart;
      if (excess > 0) {
        drag -= barrierStrength * excess * Math.sign(logRatio);
      }
      price *= Math.exp(drag * subDtYears + shockScale * normal());
      if (price > minuteHigh) minuteHigh = price;
      if (price < minuteLow) minuteLow = price;
    }

    open[index] = price;
    high[index] = minuteHigh;
    low[index] = minuteLow;
    close[index] = minuteClose;
  }

  return { open, high, low, close };
}

function simulateBoomCrashBars(instrument, minutes, seed) {
  const open = new Float64Array(minutes);
  const high = new Float64Array(minutes);
  const low = new Float64Array(minutes);
  const close = new Float64Array(minutes);

  const random = mulberry32(hashSeed(`${seed}:${instrument.symbol}`));
  const normal = makeNormal(random);
  const subSteps = SUBSTEPS[instrument.kind];
  const secondsPerSubStep = MINUTE_SECONDS / subSteps;
  const isBoom = instrument.kind === "boom";

  // Tick-rate model: Boom spikes up about every 1000 one-second ticks and
  // Crash drops about every 500, with a compensating background drift.
  const ticksPerSubStep = secondsPerSubStep;
  const spikeEveryTicks = isBoom ? 1000 : 500;
  const spikeProbability =
    1 - Math.pow(1 - 1 / spikeEveryTicks, ticksPerSubStep);
  const spikeMove = isBoom ? 0.0012 : -0.0018;
  const expectedSpike = spikeProbability * spikeMove;
  const backgroundDrift = -expectedSpike;
  const backgroundSigma =
    0.12 * Math.sqrt(secondsPerSubStep / YEAR_SECONDS);

  let price = instrument.referencePrice;

  for (let index = 0; index < minutes; index += 1) {
    const minuteOpen = price;
    let minuteHigh = price;
    let minuteLow = price;

    for (let step = 0; step < subSteps; step += 1) {
      let move =
        backgroundDrift + backgroundSigma * normal();
      if (random() < spikeProbability) {
        move += spikeMove;
      }
      price *= Math.exp(move);
      if (price > minuteHigh) minuteHigh = price;
      if (price < minuteLow) minuteLow = price;
    }

    open[index] = minuteOpen;
    high[index] = minuteHigh;
    low[index] = minuteLow;
    close[index] = price;
  }

  return { open, high, low, close };
}

function simulateBars(instrument, minutes, seed) {
  return instrument.kind === "volatility"
    ? simulateVolatilityBars(instrument, minutes, seed)
    : simulateBoomCrashBars(instrument, minutes, seed);
}

function createIsoFormatter() {
  let currentDay = -1;
  let dayPrefix = "";
  return (timeSec) => {
    const day = Math.floor(timeSec / DAY_SECONDS);
    if (day !== currentDay) {
      currentDay = day;
      dayPrefix = new Date(day * DAY_SECONDS * 1000).toISOString().slice(0, 10);
    }
    const secOfDay = timeSec - day * DAY_SECONDS;
    const hours = Math.floor(secOfDay / 3600);
    const minutes = Math.floor((secOfDay % 3600) / 60);
    const seconds = secOfDay % 60;
    return `${dayPrefix}T${hours < 10 ? "0" : ""}${hours}:${minutes < 10 ? "0" : ""}${minutes}:${seconds < 10 ? "0" : ""}${seconds}Z`;
  };
}

let isoFormatter = createIsoFormatter();

function formatCsvRow(timeSec, o, h, l, c, precision) {
  return `${isoFormatter(timeSec)},${o.toFixed(precision)},${h.toFixed(precision)},${l.toFixed(precision)},${c.toFixed(precision)}\n`;
}

function createCsvWriter(filePath, gzip, header) {
  mkdirSync(join(filePath, ".."), { recursive: true });
  const target = gzip
    ? createGzip({ level: 5 })
    : createWriteStream(filePath, { highWaterMark: 1024 * 1024 });
  let done;
  if (gzip) {
    const output = createWriteStream(filePath, { highWaterMark: 1024 * 1024 });
    done = finished(output);
    target.pipe(output);
    target.on("error", (error) => output.destroy(error));
  } else {
    done = finished(target);
  }

  const flushThreshold = 256 * 1024;
  const chunks = [`${header}\n`];
  let bufferedBytes = header.length + 1;
  let rows = 0;
  let firstTime = null;
  let lastTime = null;

  const flush = async () => {
    if (chunks.length === 0) return;
    const payload = chunks.join("");
    chunks.length = 0;
    bufferedBytes = 0;
    if (!target.write(payload)) {
      await once(target, "drain");
    }
  };

  const writer = {
    path: filePath,
    init() {},
    push(timeSec, o, h, l, c, precision) {
      rows += 1;
      if (firstTime === null) firstTime = timeSec;
      lastTime = timeSec;
      const line = formatCsvRow(timeSec, o, h, l, c, precision);
      chunks.push(line);
      bufferedBytes += line.length;
      return bufferedBytes >= flushThreshold;
    },
    async write(timeSec, o, h, l, c, precision) {
      if (writer.push(timeSec, o, h, l, c, precision)) {
        await flush();
      }
    },
    flush,
    async close() {
      await flush();
      target.end();
      await done;
    },
    stats() {
      return {
        rows,
        firstTime,
        lastTime,
        bytes: existsSync(filePath) ? statSync(filePath).size : 0,
      };
    },
  };
  return writer;
}

function formatDuration(seconds) {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return `${minutes}m ${remainder}s`;
}

async function compileInstrument({
  instrument,
  startSec,
  minutes,
  timeframes,
  outDir,
  gzip,
  seed,
  startedAt,
}) {
  const bars = simulateBars(instrument, minutes, seed);
  const lastClose = bars.close[minutes - 1];
  const scale = instrument.referencePrice / lastClose;
  const precision = instrument.precision;

  const directoryName = instrument.symbol;
  const symbolDir = join(outDir, directoryName);
  const extension = gzip ? "csv.gz" : "csv";
  const writers = new Map();
  const stats = new Map();

  for (const label of timeframes) {
    const filePath = join(symbolDir, `${instrument.symbol}_${label}.${extension}`);
    const writer = createCsvWriter(filePath, gzip, "time,open,high,low,close");
    writers.set(label, writer);
    stats.set(label, { timeframe: label, seconds: TIMEFRAMES[label].seconds });
  }

  const aggregators = new Map();
  for (const label of timeframes) {
    aggregators.set(label, {
      bucket: -1,
      open: 0,
      high: -Infinity,
      low: Infinity,
      close: 0,
    });
  }

  const m1Writer = writers.get("M1");
  let minLow = Infinity;
  let maxHigh = -Infinity;

  for (let index = 0; index < minutes; index += 1) {
    const timeSec = startSec + index * MINUTE_SECONDS;
    const rawOpen = bars.open[index] * scale;
    const rawClose = bars.close[index] * scale;
    const rawHigh = bars.high[index] * scale;
    const rawLow = bars.low[index] * scale;

    const o = roundTo(rawOpen, precision);
    const c = roundTo(rawClose, precision);
    const h = Math.max(roundTo(rawHigh, precision), o, c);
    const l = Math.min(roundTo(rawLow, precision), o, c);
    if (l < minLow) minLow = l;
    if (h > maxHigh) maxHigh = h;

    if (m1Writer && m1Writer.push(timeSec, o, h, l, c, precision)) {
      await m1Writer.flush();
    }

    for (const label of timeframes) {
      if (label === "M1") continue;
      const tfSeconds = TIMEFRAMES[label].seconds;
      const bucket = Math.floor(timeSec / tfSeconds) * tfSeconds;
      const agg = aggregators.get(label);
      if (agg.bucket !== bucket) {
        if (agg.bucket >= 0) {
          const writer = writers.get(label);
          if (
            writer.push(
              agg.bucket,
              agg.open,
              agg.high,
              agg.low,
              agg.close,
              precision,
            )
          ) {
            await writer.flush();
          }
        }
        agg.bucket = bucket;
        agg.open = o;
        agg.high = h;
        agg.low = l;
        agg.close = c;
      } else {
        if (h > agg.high) agg.high = h;
        if (l < agg.low) agg.low = l;
        agg.close = c;
      }
    }
  }

  for (const label of timeframes) {
    if (label === "M1") continue;
    const agg = aggregators.get(label);
    if (agg.bucket >= 0) {
      const writer = writers.get(label);
      if (
        writer.push(
          agg.bucket,
          agg.open,
          agg.high,
          agg.low,
          agg.close,
          precision,
        )
      ) {
        await writer.flush();
      }
    }
  }

  const files = [];
  for (const label of timeframes) {
    const writer = writers.get(label);
    await writer.close();
    const info = writer.stats();
    const record = stats.get(label);
    files.push({
      timeframe: label,
      seconds: record.seconds,
      file: relative(outDir, writer.path).replace(/\\/g, "/"),
      rows: info.rows,
      bytes: info.bytes,
      start: info.firstTime !== null ? new Date(info.firstTime * 1000).toISOString() : null,
      end: info.lastTime !== null ? new Date(info.lastTime * 1000).toISOString() : null,
    });
  }

  const elapsed = (Date.now() - startedAt) / 1000;
  const totalRows = files.reduce((total, item) => total + item.rows, 0);
  console.log(
    `[history] ${instrument.symbol}: ${totalRows.toLocaleString("en-US")} rows in ${formatDuration(elapsed)}`,
  );

  return {
    symbol: instrument.symbol,
    sourceName: instrument.sourceName,
    name: instrument.name,
    kind: instrument.kind,
    annualVolatility: instrument.annualVolatility ?? null,
    referencePrice: instrument.referencePrice,
    precision: instrument.precision,
    priceRange: { low: minLow, high: maxHigh },
    files,
  };
}

function writeDocumentation(outDir, manifest) {
  const example = manifest.instruments[0];
  const exampleFile = example ? example.files[0]?.file : "R_25/R_25_M1.csv.gz";
  const docs = `# Xelon synthetic market history

Deterministic synthetic OHLC dataset for backtesting, strategy development and
market-behaviour research. It is generated locally and is not a copy of live
Deriv feed history.

## Window

- Start (UTC): ${manifest.start}
- End (UTC, exclusive): ${manifest.end}
- Years requested: ${manifest.years}
- Timeframes: ${manifest.timeframes.join(", ")}
- Files: ${manifest.compression === "gzip" ? "gzip-compressed CSV (.csv.gz)" : "plain CSV (.csv)"}

## Columns

\`time,open,high,low,close\`

\`time\` is ISO-8601 UTC. Every series is continuous (24/7 synthetic market),
uses UTC-aligned buckets, and is aggregated from the rounded M1 bars so that
M5/M15/M30/H1/H4 open, high, low and close reconcile with M1.

## Instrument mapping

${manifest.instruments
  .map(
    (item) =>
      `- **${item.sourceName}** → \`${item.symbol}\` — ${item.name} (${item.kind}${item.annualVolatility ? `, ${Math.round(item.annualVolatility * 100)}% annualised volatility` : ""})`,
  )
  .join("\n")}

## Files

Each symbol folder contains one file per timeframe, for example
\`${exampleFile}\`. File row counts, timestamps and sizes are recorded in
\`manifest.json\`.

## Regenerating

\`\`\`bash
npm run history:compile
\`\`\`

The compiler is deterministic for the same seed, window and timeframe set.
Use \`--years=2\`, \`--symbols=R_75,VOL_100\`, \`--timeframes=M1,H1\` or
\`--out=DIR\` to customise output.
`;
  writeFileSync(join(outDir, "README.md"), docs, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const instruments = resolveInstruments(options.symbols);
  const timeframes = resolveTimeframes(options.timeframes);
  const { startSec, endSec, minutes } = resolveWindow(options);
  const outDir = options.out;

  mkdirSync(outDir, { recursive: true });

  console.log(
    `[history] compiling ${instruments.length} instrument(s), ${timeframes.join("/")}, ${minutes.toLocaleString("en-US")} M1 bars each`,
  );
  console.log(
    `[history] window ${new Date(startSec * 1000).toISOString()} → ${new Date(endSec * 1000).toISOString()}`,
  );

  const results = [];
  for (const instrument of instruments) {
    const startedAt = Date.now();
    console.log(`[history] ${instrument.symbol}: generating...`);
    const result = await compileInstrument({
      instrument,
      startSec,
      minutes,
      timeframes,
      outDir,
      gzip: options.gzip,
      seed: options.seed,
      startedAt,
    });
    results.push(result);
  }

  const manifest = {
    name: "Xelon synthetic market history",
    generatedAt: new Date().toISOString(),
    seed: options.seed,
    timezone: "UTC",
    start: new Date(startSec * 1000).toISOString(),
    end: new Date(endSec * 1000).toISOString(),
    years: options.years,
    minutes: minutes,
    columns: ["time", "open", "high", "low", "close"],
    compression: options.gzip ? "gzip" : "none",
    timeframes,
    instruments: results,
  };

  writeFileSync(
    join(outDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  writeDocumentation(outDir, manifest);

  const totalFiles = results.reduce((total, item) => total + item.files.length, 0);
  const totalRows = results.reduce(
    (total, item) =>
      total + item.files.reduce((sum, file) => sum + file.rows, 0),
    0,
  );
  const totalBytes = results.reduce(
    (total, item) =>
      total + item.files.reduce((sum, file) => sum + file.bytes, 0),
    0,
  );

  console.log(
    `[history] done: ${totalFiles} files, ${totalRows.toLocaleString("en-US")} rows, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB`,
  );
  console.log(`[history] manifest: ${join(outDir, "manifest.json")}`);
}

main().catch((error) => {
  console.error(`[history] failed: ${error.message}`);
  process.exit(1);
});
