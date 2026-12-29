import {
  INITIAL_BALANCE,
  type CloseReason,
  type ClosedPosition,
  type Favorites,
  type PendingOrder,
  type Position,
  type TradeSide,
  type Transaction,
} from "@/lib/trading/types";
import type {
  AccountService,
  AccountSnapshot,
  DepositOptions,
  DepositResult,
  PaymentResult,
  WithdrawOptions,
} from "@/lib/services/types";

const BALANCE_KEY = "xelon.balance";
const POSITIONS_KEY = "xelon.positions";
const PENDING_ORDERS_KEY = "xelon.pending-orders";
const CLOSED_KEY = "xelon.closed-positions";
const TRANSACTIONS_KEY = "xelon.transactions";
const FAVORITES_KEY = "xelon.favorites";
const READ_NOTIFICATIONS_KEY = "xelon.read-notifications";
const DELETED_NOTIFICATIONS_KEY = "xelon.deleted-notifications";

const PAYMENT_DELAY_MS = 2000;
const SETTLE_DELAY_MS = 400;

const SERVER_SNAPSHOT: AccountSnapshot = {
  ready: false,
  balance: INITIAL_BALANCE,
  bonusBalance: 0,
  firstDepositBonusEligible: false,
  lastMarginCallAt: null,
  kycStatus: "unverified",
  kycReason: null,
  positions: [],
  pendingOrders: [],
  closedPositions: [],
  transactions: [],
  requests: [],
  favorites: {},
  readNotifications: [],
  deletedNotifications: [],
};

export type DemoAccountService = AccountService & {
  addPosition(position: Position): void;
  settlePosition(id: string): void;
  updatePositionRecord(
    id: string,
    patch: Pick<Position, "stopLoss" | "takeProfit">,
  ): Position | null;
  addPendingOrder(order: PendingOrder): void;
  removePendingOrder(id: string): void;
  updatePendingOrderRecord(
    id: string,
    patch: Partial<Omit<PendingOrder, "id" | "symbol" | "createdAt">>,
  ): PendingOrder | null;
  closePositionRecord(
    position: Position,
    closePrice: number,
    realizedPnl: number,
    reason?: CloseReason,
  ): ClosedPosition;
};

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isTradeSide(value: unknown): value is TradeSide {
  return value === "buy" || value === "sell";
}

function isPosition(value: unknown): value is Position {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.symbol === "string" &&
    isTradeSide(value.side) &&
    isFiniteNumber(value.lots) &&
    isFiniteNumber(value.openPrice) &&
    isFiniteNumber(value.openedAt) &&
    (value.pendingUntil === undefined || isFiniteNumber(value.pendingUntil)) &&
    (value.stopLoss === undefined || isFiniteNumber(value.stopLoss)) &&
    (value.takeProfit === undefined || isFiniteNumber(value.takeProfit))
  );
}

const PENDING_TYPES = new Set([
  "buy_limit",
  "sell_limit",
  "buy_stop",
  "sell_stop",
  "buy_stop_limit",
  "sell_stop_limit",
]);

function isPendingOrder(value: unknown): value is PendingOrder {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.symbol === "string" &&
    typeof value.type === "string" &&
    PENDING_TYPES.has(value.type) &&
    isFiniteNumber(value.lots) &&
    isFiniteNumber(value.triggerPrice) &&
    isFiniteNumber(value.createdAt) &&
    (value.limitPrice === undefined || isFiniteNumber(value.limitPrice)) &&
    (value.stopLoss === undefined || isFiniteNumber(value.stopLoss)) &&
    (value.takeProfit === undefined || isFiniteNumber(value.takeProfit))
  );
}

function isClosedPosition(value: unknown): value is ClosedPosition {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.symbol === "string" &&
    isTradeSide(value.side) &&
    isFiniteNumber(value.lots) &&
    isFiniteNumber(value.openPrice) &&
    isFiniteNumber(value.openedAt) &&
    isFiniteNumber(value.closePrice) &&
    isFiniteNumber(value.closedAt) &&
    isFiniteNumber(value.realizedPnl) &&
    (value.reason === undefined ||
      value.reason === "manual" ||
      value.reason === "stop_loss" ||
      value.reason === "take_profit" ||
      value.reason === "stop_out" ||
      value.reason === "margin_call")
  );
}

function isTransaction(value: unknown): value is Transaction {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    (value.type === "deposit" || value.type === "withdraw") &&
    isFiniteNumber(value.amount) &&
    typeof value.method === "string" &&
    isFiniteNumber(value.createdAt)
  );
}

function isFavorites(value: unknown): value is Favorites {
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(value).every((item) => typeof item === "boolean");
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseJson(raw: string | null): unknown {
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return null;
  }
}

function readArray<T>(
  raw: string | null,
  guard: (value: unknown) => value is T,
): T[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.filter(guard);
}

/**
 * localStorage-backed demo account. One instance is shared by the demo
 * account and execution adapters so orders and balances stay in sync.
 */
class DemoAccountStore implements DemoAccountService {
  readonly mode = "demo" as const;

  private state: AccountSnapshot = SERVER_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private started = false;

  getSnapshot = (): AccountSnapshot => this.state;

  getServerSnapshot = (): AccountSnapshot => SERVER_SNAPSHOT;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.hydrate();
    return () => {
      this.listeners.delete(listener);
    };
  };

  refresh = async (): Promise<void> => {
    // Demo state is local; nothing to reload from a server.
  };

  deposit = async (
    amount: number,
    options?: DepositOptions,
  ): Promise<DepositResult> => {
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, reason: "INVALID_AMOUNT" };
    }
    await wait(PAYMENT_DELAY_MS);
    this.setState({
      ...this.state,
      balance: roundMoney(this.state.balance + amount),
      transactions: [
        {
          id: makeId(),
          type: "deposit",
          amount,
          method: options?.method ?? "Card",
          createdAt: Date.now(),
        },
        ...this.state.transactions,
      ],
    });
    return {
      ok: true,
      invoiceId: `demo-invoice-${makeId()}`,
      reference: `demo-${makeId()}`,
    };
  };

  withdraw = async (
    amount: number,
    options?: WithdrawOptions,
  ): Promise<PaymentResult> => {
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, reason: "INVALID_AMOUNT" };
    }
    await wait(PAYMENT_DELAY_MS);
    if (amount > this.state.balance) {
      return { ok: false, reason: "INSUFFICIENT_FUNDS" };
    }
    this.setState({
      ...this.state,
      balance: roundMoney(this.state.balance - amount),
      transactions: [
        {
          id: makeId(),
          type: "withdraw",
          amount,
          method: options?.method ?? "M-Pesa",
          createdAt: Date.now(),
        },
        ...this.state.transactions,
      ],
    });
    return { ok: true };
  };

  toggleFavorite = (symbol: string): void => {
    this.setState({
      ...this.state,
      favorites: {
        ...this.state.favorites,
        [symbol]: !this.state.favorites[symbol],
      },
    });
  };

  markNotificationRead = (id: string): void => {
    if (this.state.readNotifications.includes(id)) {
      return;
    }
    this.setState({
      ...this.state,
      readNotifications: [...this.state.readNotifications, id],
    });
  };

  markAllNotificationsRead = (ids: string[]): void => {
    this.setState({
      ...this.state,
      readNotifications: Array.from(
        new Set([...this.state.readNotifications, ...ids]),
      ),
    });
  };

  deleteNotification = (id: string): void => {
    if (this.state.deletedNotifications.includes(id)) {
      return;
    }
    this.setState({
      ...this.state,
      deletedNotifications: [...this.state.deletedNotifications, id],
      readNotifications: Array.from(
        new Set([...this.state.readNotifications, id]),
      ),
    });
  };

  deleteAllNotifications = (ids: string[]): void => {
    this.setState({
      ...this.state,
      deletedNotifications: Array.from(
        new Set([...this.state.deletedNotifications, ...ids]),
      ),
      readNotifications: Array.from(
        new Set([...this.state.readNotifications, ...ids]),
      ),
    });
  };

  addPosition = (position: Position): void => {
    this.setState({
      ...this.state,
      positions: [...this.state.positions, position],
    });
    window.setTimeout(() => {
      this.settlePosition(position.id);
    }, SETTLE_DELAY_MS);
  };

  settlePosition = (id: string): void => {
    this.setState({
      ...this.state,
      positions: this.state.positions.map((item) =>
        item.id === id ? { ...item, pendingUntil: undefined } : item,
      ),
    });
  };

  updatePositionRecord = (
    id: string,
    patch: Pick<Position, "stopLoss" | "takeProfit">,
  ): Position | null => {
    const current = this.state.positions.find((item) => item.id === id);
    if (!current) {
      return null;
    }
    const next: Position = {
      ...current,
      ...("stopLoss" in patch ? { stopLoss: patch.stopLoss } : {}),
      ...("takeProfit" in patch ? { takeProfit: patch.takeProfit } : {}),
    };
    this.setState({
      ...this.state,
      positions: this.state.positions.map((item) =>
        item.id === id ? next : item,
      ),
    });
    return next;
  };

  addPendingOrder = (order: PendingOrder): void => {
    this.setState({
      ...this.state,
      pendingOrders: [...this.state.pendingOrders, order],
    });
  };

  removePendingOrder = (id: string): void => {
    this.setState({
      ...this.state,
      pendingOrders: this.state.pendingOrders.filter((item) => item.id !== id),
    });
  };

  updatePendingOrderRecord = (
    id: string,
    patch: Partial<Omit<PendingOrder, "id" | "symbol" | "createdAt">>,
  ): PendingOrder | null => {
    const current = this.state.pendingOrders.find((item) => item.id === id);
    if (!current) {
      return null;
    }
    const next: PendingOrder = { ...current, ...patch };
    this.setState({
      ...this.state,
      pendingOrders: this.state.pendingOrders.map((item) =>
        item.id === id ? next : item,
      ),
    });
    return next;
  };

  closePositionRecord = (
    position: Position,
    closePrice: number,
    realizedPnl: number,
    reason: CloseReason = "manual",
  ): ClosedPosition => {
    const closed: ClosedPosition = {
      id: position.id,
      symbol: position.symbol,
      side: position.side,
      lots: position.lots,
      openPrice: position.openPrice,
      openedAt: position.openedAt,
      closePrice,
      closedAt: Date.now(),
      realizedPnl,
      reason,
    };
    this.setState({
      ...this.state,
      positions: this.state.positions.filter((item) => item.id !== position.id),
      closedPositions: [closed, ...this.state.closedPositions],
      balance: roundMoney(this.state.balance + realizedPnl),
    });
    return closed;
  };

  private hydrate(): void {
    if (this.started || typeof window === "undefined") {
      return;
    }
    this.started = true;

    const storage = window.localStorage;

    let balance = INITIAL_BALANCE;
    const parsedBalance = parseJson(storage.getItem(BALANCE_KEY));
    if (isFiniteNumber(parsedBalance)) {
      balance = parsedBalance;
    }

    const favoritesRaw = parseJson(storage.getItem(FAVORITES_KEY));
    const readRaw = parseJson(storage.getItem(READ_NOTIFICATIONS_KEY));
    const deletedRaw = parseJson(storage.getItem(DELETED_NOTIFICATIONS_KEY));

    this.state = {
      ready: true,
      balance,
      bonusBalance: 0,
      firstDepositBonusEligible: false,
      lastMarginCallAt: null,
      kycStatus: "unverified",
      kycReason: null,
      positions: readArray(storage.getItem(POSITIONS_KEY), isPosition),
      pendingOrders: readArray(
        storage.getItem(PENDING_ORDERS_KEY),
        isPendingOrder,
      ),
      closedPositions: readArray(
        storage.getItem(CLOSED_KEY),
        isClosedPosition,
      ),
      transactions: readArray(
        storage.getItem(TRANSACTIONS_KEY),
        isTransaction,
      ),
      requests: [],
      favorites: isFavorites(favoritesRaw) ? favoritesRaw : {},
      readNotifications: isStringArray(readRaw) ? readRaw : [],
      deletedNotifications: isStringArray(deletedRaw) ? deletedRaw : [],
    };

    this.emit();
    this.persist();
  }

  private setState(next: AccountSnapshot): void {
    this.state = next;
    this.persist();
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persist(): void {
    if (typeof window === "undefined") {
      return;
    }
    try {
      const storage = window.localStorage;
      storage.setItem(BALANCE_KEY, JSON.stringify(this.state.balance));
      storage.setItem(POSITIONS_KEY, JSON.stringify(this.state.positions));
      storage.setItem(
        PENDING_ORDERS_KEY,
        JSON.stringify(this.state.pendingOrders),
      );
      storage.setItem(
        CLOSED_KEY,
        JSON.stringify(this.state.closedPositions),
      );
      storage.setItem(
        TRANSACTIONS_KEY,
        JSON.stringify(this.state.transactions),
      );
      storage.setItem(FAVORITES_KEY, JSON.stringify(this.state.favorites));
      storage.setItem(
        READ_NOTIFICATIONS_KEY,
        JSON.stringify(this.state.readNotifications),
      );
      storage.setItem(
        DELETED_NOTIFICATIONS_KEY,
        JSON.stringify(this.state.deletedNotifications),
      );
    } catch {
      // Quota or privacy mode: state still works in memory.
    }
  }
}

export function createDemoAccountService(): DemoAccountService {
  return new DemoAccountStore();
}