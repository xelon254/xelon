// Deterministic price path for instruments without a live venue feed.
// The browser and the trading worker evaluate the same function of wall-clock
// time, so displayed quotes match the prices the worker uses for fills.

const DAY_SECONDS = 86400;
const YEAR_SECONDS = 365.25 * DAY_SECONDS;
const TIME_ORIGIN = Date.UTC(2024, 0, 1) / 1000;
const MAX_LOG_MOVE = 0.35;

// Multi-timescale value noise gives every symbol an independent, market-like
// path with realistic moves on 5m charts as well as over two-year history.
const OCTAVES = [
  { seconds: 730 * DAY_SECONDS, weight: 0.45 },
  { seconds: 365 * DAY_SECONDS, weight: 0.35 },
  { seconds: 180 * DAY_SECONDS, weight: 0.28 },
  { seconds: 90 * DAY_SECONDS, weight: 0.22 },
  { seconds: 30 * DAY_SECONDS, weight: 0.16 },
  { seconds: 10 * DAY_SECONDS, weight: 0.11 },
  { seconds: 3 * DAY_SECONDS, weight: 0.075 },
  { seconds: 1 * DAY_SECONDS, weight: 0.05 },
  { seconds: 6 * 3600, weight: 0.032 },
  { seconds: 1 * 3600, weight: 0.02 },
  { seconds: 15 * 60, weight: 0.011 },
  { seconds: 5 * 60, weight: 0.006 },
  { seconds: 60, weight: 0.003 },
  { seconds: 15, weight: 0.0015 },
];

function round(value, precision) {
  return Number(value.toFixed(precision));
}

function symbolPhase(symbol) {
  let phase = 0;
  for (let index = 0; index < symbol.length; index += 1) {
    phase += symbol.charCodeAt(index) * (index + 1);
  }
  return phase;
}

function symbolSeed(symbol) {
  let hash = 2166136261;
  for (let index = 0; index < symbol.length; index += 1) {
    hash ^= symbol.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hashUnit(cell, seed) {
  let hash = Math.imul(cell | 0, 374761393) ^ Math.imul(seed | 0, 668265263);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(timeSec, scaleSec, seed) {
  const position = timeSec / scaleSec;
  const cell = Math.floor(position);
  const fraction = position - cell;
  const smoothed = fraction * fraction * (3 - 2 * fraction);
  const left = hashUnit(cell, seed) * 2 - 1;
  const right = hashUnit(cell + 1, seed) * 2 - 1;
  return left + (right - left) * smoothed;
}

function noiseAt(timeSec, phase) {
  const value = Math.sin(timeSec * 12.9898 + phase * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

export function simulatedVolatility(symbol) {
  const match = symbol.match(/(\d+)/);
  const level = Number(match?.[1] ?? 50);
  return Math.min(1.5, Math.max(0.2, level / 100));
}

/**
 * @param {{ symbol: string, bid: number, tick: number, precision: number, spread?: number }} spec
 * @param {number} timeSec
 */
export function simulatedQuote(spec, timeSec) {
  const time = Math.floor(timeSec);
  const seed = symbolSeed(spec.symbol);
  const phase = symbolPhase(spec.symbol);
  const volatility = simulatedVolatility(spec.symbol);
  const trendBias = hashUnit(seed, 7919) * 2 - 1;

  const priceAt = (at) => {
    let rawMove = 0;
    for (let index = 0; index < OCTAVES.length; index += 1) {
      const octave = OCTAVES[index];
      rawMove +=
        valueNoise(at, octave.seconds, seed + index * 131) * octave.weight;
    }
    // Scale by the index's volatility level, then bound the multi-year drift
    // so the synthetic quote stays in a believable range around its seed.
    const trend =
      trendBias *
      volatility *
      0.06 *
      ((at - TIME_ORIGIN) / YEAR_SECONDS);
    const bounded =
      Math.tanh((rawMove * volatility + trend) / MAX_LOG_MOVE) *
      MAX_LOG_MOVE;
    const micro = noiseAt(at, phase) * spec.tick;
    const raw = spec.bid * Math.exp(bounded) + micro;
    return round(Math.max(raw, spec.tick), spec.precision);
  };

  const bid = priceAt(time);
  const previous = priceAt(time - DAY_SECONDS);
  const ask = round(bid + Number(spec.spread ?? 0), spec.precision);

  return {
    bid,
    ask,
    changePct:
      previous > 0
        ? Number((((bid - previous) / previous) * 100).toFixed(3))
        : 0,
  };
}
