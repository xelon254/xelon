// Deterministic price path for instruments without a live venue feed.
// The browser and the trading worker evaluate the same function of wall-clock
// time, so displayed quotes match the prices the worker uses for fills.

const DAY_SECONDS = 86400;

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

function waveAt(timeSec, phase) {
  return (
    0.0024 * Math.sin(timeSec / 3600 + phase) +
    0.0012 * Math.sin(timeSec / 1200 + phase * 2.1) +
    0.0006 * Math.sin(timeSec / 300 + phase * 0.7) +
    0.00025 * Math.sin(timeSec / 60 + phase * 3.3)
  );
}

function noiseAt(timeSec, phase) {
  const value = Math.sin(timeSec * 12.9898 + phase * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

/**
 * @param {{ symbol: string, bid: number, tick: number, precision: number, spread?: number }} spec
 * @param {number} timeSec
 */
export function simulatedQuote(spec, timeSec) {
  const time = Math.floor(timeSec);
  const phase = symbolPhase(spec.symbol);
  const priceAt = (at) => {
    const raw =
      spec.bid * (1 + waveAt(at, phase)) + noiseAt(at, phase) * spec.tick;
    return round(raw, spec.precision);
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
