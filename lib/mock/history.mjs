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

function normal(random) {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function round(value, precision) {
  return Number(value.toFixed(precision));
}

function dailyVolatility(symbol) {
  const match = symbol.match(/(\d+)/);
  const level = Number(match?.[1] ?? 50);
  return (
    (Math.min(1.5, Math.max(0.2, level / 100)) / Math.sqrt(365)) * 0.45
  );
}

/**
 * Deterministic older daily candles for volatility indices, generated
 * backwards from the earliest live bar so history stays continuous.
 */
export function olderDailyCandles({
  symbol,
  anchorEpoch,
  anchorOpen,
  count,
  precision = 2,
}) {
  if (!Number.isFinite(anchorEpoch) || !Number.isFinite(anchorOpen)) {
    return [];
  }
  if (count <= 0 || anchorOpen <= 0) {
    return [];
  }
  const random = mulberry32(hashSeed(symbol) ^ 0x9e3779b9);
  const sigma = dailyVolatility(symbol);
  const rows = [];
  let close = anchorOpen;
  for (let index = 1; index <= count; index += 1) {
    const move = Math.max(-0.1, Math.min(0.1, normal(random) * sigma));
    const open = Math.max(close / Math.exp(move), 0.01);
    const upperWick = Math.abs(normal(random)) * sigma * 0.5;
    const lowerWick = Math.abs(normal(random)) * sigma * 0.5;
    const high = Math.max(open, close) * (1 + upperWick);
    const low = Math.min(open, close) * (1 - lowerWick);
    rows.push({
      symbol,
      interval: "D",
      open_time: new Date((anchorEpoch - index * 86400) * 1000).toISOString(),
      open: round(open, precision),
      high: round(high, precision),
      low: round(low, precision),
      close: round(close, precision),
    });
    close = open;
  }
  return rows.reverse();
}
