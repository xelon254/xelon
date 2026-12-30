import type { KycStatus } from "@/lib/kyc/shared";
import type {
  CloseReason,
  ClosedPosition,
  Favorites,
  PendingOrder,
  PendingOrderType,
  Position,
  TradeSide,
  Transaction,
} from "@/lib/trading/types";

export type DataMode = "demo" | "live";

export type CandleSource = "live" | "historical";

export type Candle = {
  /** Unix timestamp in seconds (candle open time). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Provider volume for imported historical candles; omitted on live candles. */
  volume?: number | null;
};

export type Quote = {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  changePct: number;
  precision: number;
};

export type Quotes = Record<string, Quote>;

export type CandleRequest = {
  symbol: string;
  lastPrice: number;
  count: number;
  intervalSec: number;
  volatility: number;
  granularity: string;
  source?: CandleSource;
};

export type CandleResult = {
  candles: Candle[];
  live: boolean;
};

export type PlaceOrderRequest = {
  symbol: string;
  side: TradeSide;
  lots: number;
  price: number;
  stopLoss?: number;
  takeProfit?: number;
  /** Margin leverage; live execution defaults to 100 when omitted. */
  leverage?: number;
};

export type PlacePendingOrderRequest = {
  symbol: string;
  type: PendingOrderType;
  lots: number;
  triggerPrice: number;
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  leverage?: number;
};

export type ModifyPositionRequest = {
  stopLoss?: number | null;
  takeProfit?: number | null;
};

export type ModifyPendingOrderRequest = {
  triggerPrice?: number;
  limitPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
};

export type TradeFailureReason =
  | "POSITION_NOT_FOUND"
  | "PENDING_ORDER_NOT_FOUND"
  | "INVALID_PRICE"
  | "INSUFFICIENT_MARGIN"
  | "VERIFICATION_REQUIRED"
  | "SERVER_ERROR";

export type TradeFailure = {
  ok: false;
  reason: TradeFailureReason;
  /** Human-readable explanation suitable for a toast. */
  message?: string;
};

export type PlaceOrderResult =
  | { ok: true; position: Position }
  | TradeFailure;

export type PendingOrderResult =
  | { ok: true; order: PendingOrder }
  | TradeFailure;

export type PositionResult = { ok: true; position: Position } | TradeFailure;

export type CancelPendingOrderResult = { ok: true } | TradeFailure;

export type ClosePositionResult =
  | { ok: true; position: ClosedPosition; realizedPnl: number }
  | TradeFailure;

export type PaymentFailureReason =
  | "PAYMENTS_NOT_ENABLED"
  | "INSUFFICIENT_FUNDS"
  | "INVALID_AMOUNT"
  | "INVALID_PHONE"
  | "KYC_REQUIRED"
  | "UNKNOWN";

export type PaymentResult =
  | { ok: true }
  | { ok: false; reason: PaymentFailureReason };

/** Options accepted by {@link AccountService.deposit}. */
export type DepositOptions = {
  /** Kenyan MSISDN; required by the live adapter, ignored by the demo one. */
  phone?: string;
  /** Funding method label kept for the demo transaction log. */
  method?: string;
  /** Opt in to the 50% bonus on subsequent live deposits. */
  bonusOptIn?: boolean;
};

/** Options accepted by {@link AccountService.withdraw}. */
export type WithdrawOptions = {
  /** Kenyan MSISDN that should receive the payout (live only). */
  phone?: string;
  /** Payout method label kept for the demo transaction log. */
  method?: string;
};

export type FundRequestStatus = "pending" | "approved" | "rejected";

/**
 * A deposit or withdrawal awaiting (or having received) an admin decision.
 * Till deposits carry a KES `amount`; crypto deposits and withdrawals carry a
 * USD `amount`.
 */
export type FundRequest = {
  id: string;
  kind: "deposit" | "withdraw";
  status: FundRequestStatus;
  amount: number;
  /** USD credited (deposit) or debited (withdraw) when approved. */
  amountUsd: number;
  /** Locked bonus credit granted with an approved deposit. */
  bonusAmount?: number;
  /** M-Pesa receipt code, transaction hash (crypto), or phone number. */
  reference: string | null;
  phone: string | null;
  reason: string | null;
  createdAt: number;
  processedAt: number | null;
  /** Funding channel; omitted on legacy rows (treated as M-Pesa). */
  source?: "mpesa" | "crypto";
  asset?: string | null;
  network?: string | null;
};

export type DepositFailureReason =
  | "PAYMENTS_NOT_ENABLED"
  | "INVALID_PHONE"
  | "INVALID_AMOUNT"
  | "PAYHERO_ERROR"
  | "UNKNOWN";

/**
 * Result of starting a deposit. `invoiceId` is what the client polls with
 * `checkDepositStatus`; `reference` is PayHero's payment reference.
 */
export type DepositResult =
  | { ok: true; invoiceId: string; reference: string }
  | { ok: false; reason: DepositFailureReason };

export type DepositStatusResult =
  | { status: "pending" }
  | {
      status: "completed";
      receipt: string;
      creditedAmount: number;
      bonusAmount: number;
    }
  | { status: "failed"; reason: string }
  | { status: "not_found" };

export type AccountSnapshot = {
  ready: boolean;
  balance: number;
  /** Locked bonus portion of `balance`; usable as margin, never withdrawable. */
  bonusBalance: number;
  /** True until the first live deposit has been approved. */
  firstDepositBonusEligible: boolean;
  /** Timestamp of the latest live margin call close-all, if any. */
  lastMarginCallAt: number | null;
  /** Identity verification state of the live account (KYC). */
  kycStatus: KycStatus;
  kycReason: string | null;
  positions: Position[];
  pendingOrders: PendingOrder[];
  closedPositions: ClosedPosition[];
  transactions: Transaction[];
  /** Recent deposit/withdrawal requests with their admin decision. */
  requests: FundRequest[];
  favorites: Favorites;
  readNotifications: string[];
  deletedNotifications: string[];
};

export interface MarketDataService {
  readonly mode: DataMode;
  /** Current quotes; the same reference is returned until the next tick. */
  getQuotes(): Quotes;
  /** Stable snapshot for server rendering and hydration. */
  getServerQuotes(): Quotes;
  subscribeQuotes(listener: (quotes: Quotes) => void): () => void;
  /** Deterministic fallback candles, available synchronously. */
  getCandles(request: CandleRequest): Candle[];
  /** Preferred candles for the active mode. */
  fetchCandles(request: CandleRequest): Promise<CandleResult>;
}

export interface ExecutionService {
  readonly mode: DataMode;
  placeOrder(request: PlaceOrderRequest): Promise<PlaceOrderResult>;
  placePendingOrder(
    request: PlacePendingOrderRequest,
  ): Promise<PendingOrderResult>;
  modifyPosition(
    id: string,
    request: ModifyPositionRequest,
  ): Promise<PositionResult>;
  modifyPendingOrder(
    id: string,
    request: ModifyPendingOrderRequest,
  ): Promise<PendingOrderResult>;
  cancelPendingOrder(id: string): Promise<CancelPendingOrderResult>;
  closePosition(
    id: string,
    price: number,
    reason?: CloseReason,
  ): Promise<ClosePositionResult>;
}

export interface AccountService {
  readonly mode: DataMode;
  getSnapshot(): AccountSnapshot;
  getServerSnapshot(): AccountSnapshot;
  subscribe(listener: () => void): () => void;
  /** Reload server-side account data (no-op for the demo adapter). */
  refresh(): Promise<void>;
  deposit(amount: number, options?: DepositOptions): Promise<DepositResult>;
  withdraw(amount: number, options?: WithdrawOptions): Promise<PaymentResult>;
  toggleFavorite(symbol: string): void;
  markNotificationRead(id: string): void;
  markAllNotificationsRead(ids: string[]): void;
  deleteNotification(id: string): void;
  deleteAllNotifications(ids: string[]): void;
}

export type Services = {
  mode: DataMode;
  marketData: MarketDataService;
  execution: ExecutionService;
  account: AccountService;
};