export type TradeSide = "buy" | "sell";

export type PendingOrderType =
  | "buy_limit"
  | "sell_limit"
  | "buy_stop"
  | "sell_stop"
  | "buy_stop_limit"
  | "sell_stop_limit";

export type PendingOrder = {
  id: string;
  symbol: string;
  type: PendingOrderType;
  lots: number;
  /** Stop or limit price that activates the order. */
  triggerPrice: number;
  /** Second (limit) price for stop-limit orders only. */
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  createdAt: number;
};

export type Position = {
  id: string;
  symbol: string;
  side: TradeSide;
  lots: number;
  openPrice: number;
  openedAt: number;
  stopLoss?: number;
  takeProfit?: number;
  /** Live positions retain the leverage and margin reserved when opened. */
  leverage?: number;
  usedMargin?: number;
  /** Set briefly after opening for the optimistic "Opening…" state. */
  pendingUntil?: number;
};

export type CloseReason =
  | "manual"
  | "stop_loss"
  | "take_profit"
  | "stop_out"
  | "margin_call";

export type ClosedPosition = {
  id: string;
  symbol: string;
  side: TradeSide;
  lots: number;
  openPrice: number;
  openedAt: number;
  closePrice: number;
  closedAt: number;
  realizedPnl: number;
  reason?: CloseReason;
};

export type Transaction = {
  id: string;
  type: "deposit" | "withdraw";
  /** Amount credited/debited to the USD balance. */
  amount: number;
  method: string;
  createdAt: number;
  /** Original KES amount paid, when the funding currency differs. */
  kesAmount?: number;
  /** Locked bonus credit granted with this deposit, when any. */
  bonusAmount?: number;
};

export type Favorites = Record<string, boolean>;

export const INITIAL_BALANCE = 100000;
