import { initiateDeposit } from "@/app/actions/mpesa";
import { requestWithdrawal } from "@/app/actions/withdrawals";
import { isKycStatus, type KycStatus } from "@/lib/kyc/shared";
import { createClient } from "@/lib/supabase/client";
import type {
  ClosedPosition,
  Favorites,
  PendingOrder,
  PendingOrderType,
  Position,
  TradeSide,
  Transaction,
} from "@/lib/trading/types";
import type {
  AccountService,
  AccountSnapshot,
  DepositOptions,
  DepositResult,
  FundRequest,
  FundRequestStatus,
  PaymentResult,
  WithdrawOptions,
} from "@/lib/services/types";

const FAVORITES_KEY = "xelon.favorites";
const READ_NOTIFICATIONS_KEY = "xelon.read-notifications";
const DELETED_NOTIFICATIONS_KEY = "xelon.deleted-notifications";

const EMPTY_SNAPSHOT: AccountSnapshot = {
  ready: false,
  balance: 0,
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function readSide(value: unknown): TradeSide | null {
  return value === "buy" || value === "sell" ? value : null;
}

function parsePosition(value: unknown): Position | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const symbol = readString(value.symbol);
  const side = readSide(value.side);
  const lots = readNumber(value.lots);
  const openPrice = readNumber(value.open_price);
  const openedAt = readTimestamp(value.opened_at);
  if (!id || !symbol || !side || lots === null || openPrice === null || openedAt === null) {
    return null;
  }
  const stopLoss = readNumber(value.stop_loss) ?? undefined;
  const takeProfit = readNumber(value.take_profit) ?? undefined;
  const leverage = readAmount(value.leverage) ?? undefined;
  const usedMargin = readAmount(value.used_margin) ?? undefined;
  return {
    id,
    symbol,
    side,
    lots,
    openPrice,
    openedAt,
    stopLoss,
    takeProfit,
    leverage,
    usedMargin,
  };
}

const PENDING_TYPES: PendingOrderType[] = [
  "buy_limit",
  "sell_limit",
  "buy_stop",
  "sell_stop",
  "buy_stop_limit",
  "sell_stop_limit",
];

function readPendingType(value: unknown): PendingOrderType | null {
  return PENDING_TYPES.includes(value as PendingOrderType)
    ? (value as PendingOrderType)
    : null;
}

function parsePendingOrder(value: unknown): PendingOrder | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const symbol = readString(value.symbol);
  const type = readPendingType(value.type);
  const lots = readNumber(value.lots);
  const triggerPrice = readNumber(value.trigger_price);
  const createdAt = readTimestamp(value.created_at);
  if (!id || !symbol || !type || lots === null || triggerPrice === null || createdAt === null) {
    return null;
  }
  return {
    id,
    symbol,
    type,
    lots,
    triggerPrice,
    limitPrice: readNumber(value.limit_price) ?? undefined,
    stopLoss: readNumber(value.stop_loss) ?? undefined,
    takeProfit: readNumber(value.take_profit) ?? undefined,
    createdAt,
  };
}

function parseClosedPosition(value: unknown): ClosedPosition | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const symbol = readString(value.symbol);
  const side = readSide(value.side);
  const lots = readNumber(value.lots);
  const openPrice = readNumber(value.open_price);
  const openedAt = readTimestamp(value.opened_at);
  const closePrice = readNumber(value.close_price);
  const closedAt = readTimestamp(value.closed_at);
  const realizedPnl = readNumber(value.realized_pnl);
  if (
    !id ||
    !symbol ||
    !side ||
    lots === null ||
    openPrice === null ||
    openedAt === null ||
    closePrice === null ||
    closedAt === null ||
    realizedPnl === null
  ) {
    return null;
  }
  const reason = readCloseReason(value.close_reason);
  return {
    id,
    symbol,
    side,
    lots,
    openPrice,
    openedAt,
    closePrice,
    closedAt,
    realizedPnl,
    ...(reason ? { reason } : {}),
  };
}

function readCloseReason(value: unknown): ClosedPosition["reason"] | undefined {
  switch (value) {
    case "manual":
    case "stop_loss":
    case "take_profit":
    case "stop_out":
    case "margin_call":
      return value;
    default:
      return undefined;
  }
}

function parseDepositTransaction(
  value: unknown,
  method = "M-Pesa",
): Transaction | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const kesAmount = readNumber(value.amount);
  const creditAmount = readNumber(value.credit_amount);
  const bonusAmount = readAmount(value.bonus_amount) ?? 0;
  const createdAt = readTimestamp(value.created_at);
  if (!id || kesAmount === null || createdAt === null) {
    return null;
  }
  return {
    id,
    type: "deposit",
    amount: creditAmount ?? kesAmount,
    method,
    createdAt,
    kesAmount,
    ...(bonusAmount > 0 ? { bonusAmount } : {}),
  };
}

function parseBalance(value: unknown): number {
  if (!isRecord(value)) {
    return 0;
  }
  return readNumber(value.balance) ?? 0;
}

function readAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseCryptoDepositRequest(value: unknown): FundRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const amount = readAmount(value.amount_usd);
  const creditAmount = readAmount(value.credit_amount);
  const bonusAmount = readAmount(value.bonus_amount) ?? 0;
  const status = readStatus(value.status);
  const createdAt = readTimestamp(value.created_at);
  if (
    !id ||
    amount === null ||
    creditAmount === null ||
    !status ||
    createdAt === null
  ) {
    return null;
  }
  return {
    id: `crypto-${id}`,
    kind: "deposit",
    status,
    amount,
    amountUsd: creditAmount,
    ...(bonusAmount > 0 ? { bonusAmount } : {}),
    reference: readString(value.tx_hash),
    phone: null,
    reason: readString(value.rejection_reason),
    createdAt,
    processedAt: readTimestamp(value.processed_at),
    source: "crypto",
    asset: readString(value.asset),
    network: readString(value.network),
  };
}

function parseKycStatus(value: unknown): KycStatus {
  return isKycStatus(value) ? value : "unverified";
}

function readStatus(value: unknown): FundRequestStatus | null {
  return value === "pending" || value === "approved" || value === "rejected"
    ? value
    : null;
}

function parseDepositRequest(value: unknown): FundRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const amount = readNumber(value.amount);
  const creditAmount = readNumber(value.credit_amount);
  const bonusAmount = readAmount(value.bonus_amount) ?? 0;
  const status = readStatus(value.status);
  const createdAt = readTimestamp(value.created_at);
  if (!id || amount === null || creditAmount === null || !status || createdAt === null) {
    return null;
  }
  return {
    id,
    kind: "deposit",
    status,
    amount,
    amountUsd: creditAmount,
    ...(bonusAmount > 0 ? { bonusAmount } : {}),
    reference: readString(value.mpesa_receipt),
    phone: null,
    reason: readString(value.rejection_reason),
    createdAt,
    processedAt: readTimestamp(value.processed_at),
    source: "mpesa",
  };
}

function parseWithdrawalRequest(value: unknown): FundRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = readString(value.id);
  const amount = readNumber(value.amount);
  const status = readStatus(value.status);
  const phone = readString(value.phone);
  const createdAt = readTimestamp(value.created_at);
  if (!id || amount === null || !status || !phone || createdAt === null) {
    return null;
  }
  return {
    id,
    kind: "withdraw",
    status,
    amount,
    amountUsd: amount,
    reference: phone,
    phone,
    reason: readString(value.rejection_reason),
    createdAt,
    processedAt: readTimestamp(value.processed_at),
    source: "mpesa",
  };
}



function readStoredJson(key: string): unknown {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return null;
  }
}

function readStoredFavorites(): Favorites {
  const value = readStoredJson(FAVORITES_KEY);
  if (!isRecord(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, boolean] =>
      typeof entry[1] === "boolean",
    ),
  );
}

function readStoredNotifications(): string[] {
  const value = readStoredJson(READ_NOTIFICATIONS_KEY);
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function readStoredDeletedNotifications(): string[] {
  const value = readStoredJson(DELETED_NOTIFICATIONS_KEY);
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function storeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or privacy mode: preferences still work in memory.
  }
}

/**
 * Live account data from Supabase. Rows are scoped to the signed-in user by
 * RLS and by explicit `user_id` filters. Payments and live execution remain
 * disabled until their providers are wired.
 */
class LiveAccountService implements AccountService {
  readonly mode = "live" as const;

  private state: AccountSnapshot = EMPTY_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private started = false;

  getSnapshot = (): AccountSnapshot => this.state;

  getServerSnapshot = (): AccountSnapshot => EMPTY_SNAPSHOT;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) {
      this.started = true;
      void this.load();
      try {
        const supabase = createClient();
        supabase.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_OUT") {
            this.setState({ ...EMPTY_SNAPSHOT, ready: true });
            return;
          }
          if (event === "SIGNED_IN" || event === "USER_UPDATED") {
            // Defer so the auth callback releases its lock before querying.
            setTimeout(() => {
              void this.load();
            }, 0);
          }
        });
      } catch {
        // Ignore listeners when Supabase isn't configured.
      }
    }
    return () => {
      this.listeners.delete(listener);
    };
  };

  refresh = async (): Promise<void> => {
    await this.load();
  };

  deposit = async (
    amount: number,
    options?: DepositOptions,
  ): Promise<DepositResult> => {
    const phone = options?.phone?.trim();
    if (!phone) {
      return { ok: false, reason: "INVALID_PHONE" };
    }
    return initiateDeposit({
      phone,
      amount,
      bonusOptIn: options?.bonusOptIn === true,
    });
  };

  withdraw = async (
    amount: number,
    options?: WithdrawOptions,
  ): Promise<PaymentResult> => {
    const phone = options?.phone?.trim();
    if (!phone) {
      return { ok: false, reason: "INVALID_PHONE" };
    }
    return requestWithdrawal({ amount, phone });
  };

  toggleFavorite = (symbol: string): void => {
    const favorites = {
      ...this.state.favorites,
      [symbol]: !this.state.favorites[symbol],
    };
    storeJson(FAVORITES_KEY, favorites);
    this.setState({ ...this.state, favorites });
  };

  markNotificationRead = (id: string): void => {
    if (this.state.readNotifications.includes(id)) {
      return;
    }
    const readNotifications = [...this.state.readNotifications, id];
    storeJson(READ_NOTIFICATIONS_KEY, readNotifications);
    this.setState({ ...this.state, readNotifications });
  };

  markAllNotificationsRead = (ids: string[]): void => {
    const readNotifications = Array.from(
      new Set([...this.state.readNotifications, ...ids]),
    );
    storeJson(READ_NOTIFICATIONS_KEY, readNotifications);
    this.setState({ ...this.state, readNotifications });
  };

  deleteNotification = (id: string): void => {
    if (this.state.deletedNotifications.includes(id)) {
      return;
    }
    const deletedNotifications = [...this.state.deletedNotifications, id];
    const readNotifications = Array.from(
      new Set([...this.state.readNotifications, id]),
    );
    storeJson(DELETED_NOTIFICATIONS_KEY, deletedNotifications);
    storeJson(READ_NOTIFICATIONS_KEY, readNotifications);
    this.setState({ ...this.state, deletedNotifications, readNotifications });
  };

  deleteAllNotifications = (ids: string[]): void => {
    const deletedNotifications = Array.from(
      new Set([...this.state.deletedNotifications, ...ids]),
    );
    const readNotifications = Array.from(
      new Set([...this.state.readNotifications, ...ids]),
    );
    storeJson(DELETED_NOTIFICATIONS_KEY, deletedNotifications);
    storeJson(READ_NOTIFICATIONS_KEY, readNotifications);
    this.setState({ ...this.state, deletedNotifications, readNotifications });
  };

  private async load(): Promise<void> {
    const favorites = readStoredFavorites();
    const readNotifications = readStoredNotifications();
    const deletedNotifications = readStoredDeletedNotifications();

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        this.setState({
          ...EMPTY_SNAPSHOT,
          ready: true,
          favorites,
          readNotifications,
          deletedNotifications,
        });
        return;
      }

      const queries = [
          supabase
            .from("profiles")
            .select("*")
            .eq("id", user.id)
            .maybeSingle(),
          supabase
            .from("positions")
            .select("*")
            .eq("user_id", user.id)
            .order("opened_at", { ascending: false }),
          supabase
            .from("pending_orders")
            .select("*")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("trade_history")
            .select(
              "id, symbol, side, lots, open_price, opened_at, close_price, closed_at, realized_pnl, close_reason",
            )
            .eq("user_id", user.id)
            .order("closed_at", { ascending: false }),
          supabase
            .from("deposit_intents")
            .select("id, amount, credit_amount, bonus_amount, created_at")
            .eq("user_id", user.id)
            .eq("status", "completed")
            .order("created_at", { ascending: false }),
          supabase
            .from("manual_deposits")
            .select(
              "id, amount, credit_amount, bonus_amount, mpesa_receipt, status, rejection_reason, created_at, processed_at",
            )
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(30),
          supabase
            .from("withdrawal_requests")
            .select(
              "id, amount, phone, status, rejection_reason, created_at, processed_at",
            )
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(30),
          supabase
            .from("crypto_deposits")
            .select(
              "id, asset, network, amount_usd, credit_amount, bonus_amount, tx_hash, status, rejection_reason, created_at, processed_at",
            )
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(30),
        ];
      // Settle each query independently: one failing request must not wipe
      // KYC status or balance back to defaults.
      const results = await Promise.all(
        queries.map((query) =>
          Promise.resolve(query).catch(() => ({ data: null, error: true })),
        ),
      );
      const [
        profileResult,
        positionsResult,
        pendingOrdersResult,
        historyResult,
        depositResult,
        manualDepositResult,
        withdrawalResult,
        cryptoDepositResult,
      ] = results;

      const profileRow: unknown = profileResult.data;
      const profileOk = !profileResult.error && isRecord(profileRow);
      const profileRecord = profileOk
        ? (profileRow as Record<string, unknown>)
        : null;
      const hasBonusBalance = Boolean(
        profileRecord &&
          Object.prototype.hasOwnProperty.call(profileRecord, "bonus_balance"),
      );
      const hasFirstDepositBonus = Boolean(
        profileRecord &&
          Object.prototype.hasOwnProperty.call(
            profileRecord,
            "first_deposit_bonus_at",
          ),
      );
      const hasLastMarginCall = Boolean(
        profileRecord &&
          Object.prototype.hasOwnProperty.call(profileRecord, "last_margin_call_at"),
      );
      const nextBalance = profileOk ? parseBalance(profileRow) : this.state.balance;
      const nextBonusBalance = hasBonusBalance
        ? Math.max(
            0,
            Math.min(
              readAmount(profileRecord?.bonus_balance) ?? 0,
              Math.max(nextBalance, 0),
            ),
          )
        : this.state.bonusBalance;
      const nextFirstDepositEligible = hasFirstDepositBonus
        ? readTimestamp(profileRecord?.first_deposit_bonus_at) === null
        : this.state.firstDepositBonusEligible;
      const nextLastMarginCallAt = hasLastMarginCall
        ? readTimestamp(profileRecord?.last_margin_call_at)
        : this.state.lastMarginCallAt;
      const positionRows: unknown = positionsResult.data;
      const pendingOrderRows: unknown = pendingOrdersResult.data;
      const historyRows: unknown = historyResult.data;
      const depositRows: unknown = depositResult.data;
      const manualDepositRows: unknown = manualDepositResult.data;
      const withdrawalRows: unknown = withdrawalResult.data;
      const cryptoDepositRows: unknown = cryptoDepositResult.data;

      const positions = Array.isArray(positionRows)
        ? positionRows
            .map((row) => parsePosition(row))
            .filter((row): row is Position => row !== null)
        : [];

      const pendingOrders = Array.isArray(pendingOrderRows)
        ? pendingOrderRows
            .map((row) => parsePendingOrder(row))
            .filter((row): row is PendingOrder => row !== null)
        : [];

      const closedPositions = Array.isArray(historyRows)
        ? historyRows
            .map((row) => parseClosedPosition(row))
            .filter((row): row is ClosedPosition => row !== null)
        : [];

      const manualDeposits = Array.isArray(manualDepositRows)
        ? manualDepositRows
            .map((row) => parseDepositRequest(row))
            .filter((row): row is FundRequest => row !== null)
        : [];
      const withdrawals = Array.isArray(withdrawalRows)
        ? withdrawalRows
            .map((row) => parseWithdrawalRequest(row))
            .filter((row): row is FundRequest => row !== null)
        : [];

      const cryptoDeposits =
        !cryptoDepositResult.error && Array.isArray(cryptoDepositRows)
          ? cryptoDepositRows
              .map((row) => parseCryptoDepositRequest(row))
              .filter((row): row is FundRequest => row !== null)
          : [];
      const cryptoQueryFailed = Boolean(cryptoDepositResult.error);
      const previousCryptoRequests = this.state.requests.filter(
        (row) => row.source === "crypto",
      );
      const previousCryptoTx = this.state.transactions.filter((row) =>
        row.id.startsWith("crypto-"),
      );

      const transactions = [
        ...(Array.isArray(depositRows)
          ? depositRows
              .map((row) => parseDepositTransaction(row))
              .filter((row): row is Transaction => row !== null)
          : []),
        ...(cryptoQueryFailed
          ? previousCryptoTx
          : cryptoDeposits
              .filter((row) => row.status === "approved")
              .map((row) => ({
                id: row.id,
                type: "deposit" as const,
                amount: row.amountUsd,
                ...(row.bonusAmount ? { bonusAmount: row.bonusAmount } : {}),
                method: `Crypto · ${row.asset ?? "Crypto"}${
                  row.network ? ` (${row.network})` : ""
                }`,
                createdAt: row.processedAt ?? row.createdAt,
              }))),
        ...manualDeposits
          .filter((row) => row.status === "approved")
          .map((row) => ({
            id: `deposit-${row.id}`,
            type: "deposit" as const,
            amount: row.amountUsd,
            ...(row.bonusAmount ? { bonusAmount: row.bonusAmount } : {}),
            method: "M-Pesa till",
            createdAt: row.processedAt ?? row.createdAt,
            kesAmount: row.amount,
          })),
        ...withdrawals
          .filter((row) => row.status === "approved")
          .map((row) => ({
            id: `withdraw-${row.id}`,
            type: "withdraw" as const,
            amount: row.amountUsd,
            method: "M-Pesa withdrawal",
            createdAt: row.processedAt ?? row.createdAt,
          })),
      ].sort((a, b) => b.createdAt - a.createdAt);

      const requests = [
        ...manualDeposits,
        ...withdrawals,
        ...(cryptoQueryFailed ? previousCryptoRequests : cryptoDeposits),
      ].sort((a, b) => b.createdAt - a.createdAt);

      this.setState({
        ready: true,
        balance: nextBalance,
        bonusBalance: nextBonusBalance,
        firstDepositBonusEligible: nextFirstDepositEligible,
        lastMarginCallAt: nextLastMarginCallAt,
        kycStatus: profileOk
          ? parseKycStatus(profileRecord?.kyc_status)
          : this.state.kycStatus,
        kycReason: profileOk
          ? readString(profileRecord?.kyc_reason)
          : this.state.kycReason,
        positions: positionsResult.error ? this.state.positions : positions,
        pendingOrders: pendingOrdersResult.error
          ? this.state.pendingOrders
          : pendingOrders,
        closedPositions: historyResult.error
          ? this.state.closedPositions
          : closedPositions,
        transactions: depositResult.error || manualDepositResult.error || withdrawalResult.error
          ? this.state.transactions
          : transactions,
        requests: manualDepositResult.error || withdrawalResult.error
          ? this.state.requests
          : requests,
        favorites,
        readNotifications,
        deletedNotifications,
      });
    } catch {
      this.setState({
        ...EMPTY_SNAPSHOT,
        ready: true,
        favorites,
        readNotifications,
        deletedNotifications,
      });
    }
  }

  private setState(next: AccountSnapshot): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createLiveAccountService(): AccountService {
  return new LiveAccountService();
}