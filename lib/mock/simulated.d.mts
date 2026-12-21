export type SimulatedSpec = {
  symbol: string;
  bid: number;
  tick: number;
  precision: number;
  spread?: number;
};

export function simulatedQuote(
  spec: SimulatedSpec,
  timeSec: number,
): { bid: number; ask: number; changePct: number };
