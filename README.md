# Xelon Market

**Trade the world's markets.**

A production trading platform for forex, metals, crypto, and synthetic indices. Built with Next.js App Router, TypeScript, Tailwind CSS, and Supabase. Live accounts are Supabase-backed with server-side execution; a Practice account runs entirely in the browser with virtual funds.

> **Risk notice.** Trading on margin carries a high level of risk and you can lose more than you deposit. Quotes are indicative and orders may fill at a different price.

---

## Quick start

Requires Node.js 20+.

```bash
npm install
cp .env.example .env.local   # then fill in your values
npm run dev
```

Open <http://localhost:3000>.

Without Supabase credentials the marketing site and auth screens still render, but `/dashboard` shows a setup notice instead of the trading shell and auth submissions explain that Supabase is not configured. You can preview the full dashboard UI only after configuring Supabase and signing up.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Run the Vitest suite (`tests/payments/**`) |
| `npm run payments:reconciler` | Run the PayHero reconciliation job (`scripts/payments-reconciler.mjs`; add `-- --once` for one sweep) |

---

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. In **Project Settings → API**, copy the **Project URL** and **anon public key** into `.env.local`:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
   ```

   Newer projects issue a publishable key (`sb_publishable_...`); you can put it in `NEXT_PUBLIC_SUPABASE_ANON_KEY` or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — both are accepted. Only the anon/publishable key belongs here. Never add the service-role key to any `NEXT_PUBLIC_*` variable or client code.

3. Run [`supabase/schema.sql`](supabase/schema.sql) in the **SQL Editor**. It creates:
   - `public.profiles` (`id`, `full_name`, `country`, `created_at`)
   - a trigger that auto-creates a profile row on signup
   - RLS policies so authenticated users can only select/update their own profile

4. In **Authentication → URL Configuration**:
   - **Site URL**: `http://localhost:3000` (or your deployed origin)
   - **Redirect URLs**: add `http://localhost:3000/auth/callback` and the deployed equivalent

5. In **Authentication → Providers → Email**, keep email confirmations enabled. Confirmed accounts are required before login succeeds; the UI handles the "check your email" state and the unconfirmed-email error.

6. In **Authentication → Settings**, set the minimum password length to **8** so the server enforces the same rule as the client.

Deploying? Add the deployed callback URL (`https://your-domain/auth/callback`) to the redirect allow-list as well.

---

## What's real vs. mocked

| Area | Status |
| --- | --- |
| Email/password signup, confirmation, login, logout, forgot/reset password | **Real** — Supabase Auth through `@supabase/ssr`, cookie sessions, `proxy.ts` token refresh |
| `/dashboard/*` protection | **Real** — unauthenticated visitors are redirected to `/login?next=…` |
| Profiles table + RLS | **Real** — schema provided in `supabase/schema.sql`; editable from `/dashboard/settings` |
| Session persistence ("Remember me" = 30-day cookie) | **Real** |
| Prices, spreads, 24h changes | **Live** — written to `market_quotes` by `scripts/trading-worker.mjs` from the Deriv tick stream. Volatility indices without a Deriv feed (`VOL_30`, `VOL_55`, `VOL_70`, `VOL_90`, `VOL_100`) are priced by [`lib/mock/simulated.mjs`](lib/mock/simulated.mjs), evaluated identically in the worker and the browser. Practice mode uses the local random walk in [`lib/services/demo/market-data.ts`](lib/services/demo/market-data.ts). |
| Candlestick history | **Live** — OHLC aggregated by `scripts/trading-worker.mjs` from the same Deriv ticks that price executions (`public.candles`), served by `app/api/candles/route.ts`. Practice mode uses the deterministic generator in [`lib/mock/ohlc.ts`](lib/mock/ohlc.ts). |
| Account balance, margin, equity, P&L | **Live**: `profiles.balance`, `positions`, `trade_history`, and `pending_orders` in Supabase, updated only by security-definer RPCs. **Practice**: localStorage starting at $100,000. |
| Watchlist, notifications | **Stateful** — favorites and notification read state persist per browser |
| Quick Trade | **Real execution** — live orders call `open_live_position`; margin is checked server-side, the fill price comes from the latest stored quote, and live order placement requires approved KYC. Practice orders fill locally. |
| Close position | **Real** — live closes call `close_live_position`, which settles P&L and credits the balance in one transaction. |
| Deposit / Withdraw | **Live**: manual till deposits and static-wallet crypto deposits approved by an admin, plus M-Pesa STK Push through PayHero when the `PAYHERO_*` variables are configured; withdrawals require an approved KYC check and are paid out after admin approval. **Practice**: simulated. |
| Google / Apple sign-in | **UI only** — buttons show a "coming soon" toast; OAuth flows are out of scope |
| Markets, Wallet, History, Settings pages | **Implemented** — live quotes, funding, closed-trade log, profile/theme/notification preferences |
| Contact form | **Real validation** — server action; delivers to `support.xelonmarkets@xelonmarkets.tech` through Resend when `RESEND_API_KEY` is set |
| Admin | **Implemented** — manual deposit/withdrawal approvals, crypto wallets and crypto deposit approvals (`/admin/crypto`), KYC review (`/admin/kyc`), user management, audited balance adjustments at `/admin`. |

### Mock data files

All simulated data lives in one place, marked `// MOCK — replace with real feed`:

- `lib/mock/markets.ts` — instruments (forex, metals, crypto, synthetics) with pip size, contract size, and starting quotes
- `lib/mock/account.ts` — practice account seed values
- `lib/mock/ohlc.ts` — deterministic candle generator
- `lib/services/demo/market-data.ts` — client-side quote simulation used by the demo adapter

### Switching between demo and live

All market, execution, and account access goes through typed adapters in `lib/services`. Components only touch the hooks (`useMarketData`, `useExecution`, `useAccount`); they never import a service instance directly, so the mode can change without editing UI code.

| Mode | Quotes | Account state | Execution | Payments |
| --- | --- | --- | --- | --- |
| `live` (production) | `market_quotes` table, streamed by `scripts/trading-worker.mjs`; falls back to the practice stream in the browser only if the table is stale | Supabase `profiles.balance`, `positions`, `trade_history`, `pending_orders` for `auth.uid()` | Server-side RPCs: market and pending orders, TP/SL, stop-out at 50% margin level | Manual till deposits and PayHero M-Pesa STK Push (when configured); withdrawals after admin approval |
| `demo` (Practice) | Random walk in `lib/services/demo/market-data.ts` | `localStorage` under `xelon.*` | Simulated fills | Simulated |

Set `NEXT_PUBLIC_DATA_MODE=live` in `.env.local` for production. Run `supabase/live-trading.sql` and start the worker first — without fresh quotes the app returns “Market data is unavailable right now.”

The dashboard header also has a runtime **Practice / Live** switch (and a matching item in the account menu). It changes adapters without a rebuild, stores the choice in `localStorage` under `xelon.data-mode`, and overrides the env default for that browser until you switch back.

### Swapping mocks for live forex APIs

Quotes and account state follow `NEXT_PUBLIC_DATA_MODE` (see above). News and calendar feeds still use `NEXT_PUBLIC_USE_LIVE_DATA=true`; each feed falls back to its simulated counterpart on error, so the UI never goes blank.

| Feed | Source | Env | Notes |
| --- | --- | --- | --- |
| Ticks | Deriv WebSocket (`wss://ws.derivws.com/websockets/v3?app_id=1089`) | `NEXT_PUBLIC_DATA_MODE=live` | Subscribes to `frxEURUSD`…`frxXAGUSD`; ask is derived from the quote plus each instrument's spread. Exponential backoff (1s, 2s, 4s, capped at 30s), then falls back to the demo stream after 3 consecutive failures with one console warning. |
| Candles | Worker-built from Deriv ticks | — | `scripts/trading-worker.mjs` backfills history with `ticks_history` on start (730 daily bars) and aggregates live ticks into `public.candles` (M1/M5/M15/M30/H1/H4/D); `app/api/candles/route.ts` serves them to the chart and aggregates D into W1/MN on request. |
| News | ForexFactory via rss2json | `NEXT_PUBLIC_USE_LIVE_DATA=true` | Falls back to three static headlines. |
| Calendar | faireconomy weekly JSON | `NEXT_PUBLIC_USE_LIVE_DATA=true` | Falls back to a static this-week schedule. |

Responses are cached in `sessionStorage` for 60 seconds and fetched client-side with `AbortController`. Keep the flags off for deterministic demos.

> **Why candles live in Postgres:** the worker writes them from the execution feed, so the chart matches fills and works for Deriv synthetics that third-party providers do not carry.

### Live trading engine

Order execution is server-authoritative. The browser never sends a price or a balance; it calls RPCs that read the latest quote, check margin, and settle P&L in Postgres.

1. `scripts/trading-worker.mjs` connects to the Deriv tick stream, generates the simulated ticks for instruments without a Deriv feed, upserts `market_quotes` every 2 seconds, then calls `process_live_ticks()`.
2. `process_live_ticks` fills pending orders, triggers stop-loss/take-profit, and closes positions when a user's margin level drops below 50%. It takes an advisory lock so overlapping runs are safe. Pending orders owned by accounts without approved KYC are skipped.
3. Clients call `open_live_position`, `set_live_protection`, `close_live_position`, `place_live_pending`, `modify_live_pending`, and `cancel_live_pending` through server actions in [`app/actions/trading.ts`](app/actions/trading.ts).
4. Live trading requires approved KYC: `open_live_position`, `place_live_pending` and `modify_live_pending` call `has_approved_kyc()` and fail otherwise, and the order ticket disables placement until approval. Closing positions, changing SL/TP, and cancelling pending orders remain available so existing risk can always be reduced.

Set up:

```bash
# 1. Run supabase/live-trading.sql in the Supabase SQL editor (after schema.sql,
#    manual-deposits.sql, admin-tools.sql, fund-flows.sql, and kyc.sql).

# 2. On the server that will run the worker (VPS), from the project root:
npm install
node --env-file-if-exists=.env.local scripts/trading-worker.mjs   # test run

# 3. Keep it running with PM2:
pm2 start scripts/trading-worker.mjs --name xelon-worker --update-env
pm2 save
pm2 startup
```

The worker reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `.env.local` (or `.env`); it exits if either is missing. `pm2 logs xelon-worker` shows tick updates and processed actions. Restart it with `pm2 restart xelon-worker --update-env` after changing those variables.

---

## M-Pesa payments (PayHero STK Push)

Live mode supports M-Pesa STK Push through **PayHero**. The app creates a PENDING payment, asks PayHero to prompt the customer's phone, then credits the USD wallet when PayHero confirms payment by callback — with a transaction-status reconciliation fallback for missed callbacks. Practice mode is untouched.

### Flow

1. The deposit modal (live mode, Deposit tab) defaults to **Instant STK Push** and collects a Kenyan phone number and an amount in KES (minimum **$5** / KES 645 at the default 129 rate, rounded up so it never credits less than $5). **Manual Till Deposit** remains available as the alternative.
2. [`initiateDeposit`](app/actions/mpesa.ts) validates the phone/amount, rate-limits, inserts a pending row into `deposit_intents`, then calls the shared [`PaymentService`](lib/payments/service.ts) directly. The service:
   - normalizes the phone to `2547XXXXXXXX` / `2541XXXXXXXX`;
   - enforces amount, field length, and required `idempotencyKey` rules;
   - generates a unique unguessable `external_reference` (`xel_<32 hex>`) and inserts a `PENDING` row into `payments` with it;
   - reserves the idempotency key in `idempotency_keys` (same key + same payload replays the existing payment; same key + different payload returns `409 IDEMPOTENCY_CONFLICT`);
   - sends `POST /api/v2/payments` with Basic Auth and JSON `amount`, `phone_number`, `channel_id` (the numeric PayHero Payment Channel ID, not the till number), `provider: "m-pesa"`, `external_reference`, and `callback_url`;
   - stores PayHero's payment `reference` as `provider_reference` on the payment. The provider reference is also saved on the matching `deposit_intents` row (`deposit_intents.provider_reference`).
3. PayHero POSTs the result to **`https://YOUR_DOMAIN/api/callbacks/payhero`** ([`app/api/callbacks/payhero/route.ts`](app/api/callbacks/payhero/route.ts)). The callback route:
   - validates the PayHero `{ status, response }` shape (with `response.User_Reference`) and responds `200` quickly;
   - looks up the payment by `response.User_Reference` (`external_reference`), then checks the callback amount and requires a receipt for success;
   - stores every raw callback in `callback_events` (including unknown external references);
   - maps `status: true` → `SUCCESS` (with `MPESA_Reference`, falling back to `Transaction_Reference`) and `status: false` → `FAILED`;
   - calls `finalize_deposit` (security-definer, idempotent) to mark the intent `completed` and credit `profiles.balance` once. Duplicate callbacks are recorded but never double-credit.
4. While the modal waits, `checkDepositStatus` is polled every 2 seconds (up to 60s). After 15 seconds it throttles a safe fallback status query for that payment and re-reads the intent. The background reconciler (`scripts/payments-reconciler.mjs`) independently sweeps PENDING payments older than `CALLBACK_TIMEOUT_SECONDS` and queries PayHero's transaction-status endpoint.

### Database migration

Run [`supabase/payments.sql`](supabase/payments.sql) after `supabase/schema.sql`. Then run [`supabase/payhero.sql`](supabase/payhero.sql) on existing databases (and after `payments.sql` on fresh installs) to add the PayHero columns and replace `finalize_deposit` with the 4-argument version. It creates/updates:

- `public.payments` — id, user_id, external_reference (unique partial index), provider_reference (unique partial index), phone, amount (1–250000), account_ref, description, status (`PENDING`/`SUCCESS`/`FAILED`/`CANCELLED`), result_desc, mpesa_receipt, raw_callback, created_at, updated_at (legacy Daraja columns remain unused);
- `public.idempotency_keys` — key (primary key), request_hash, payment_id, created_at;
- `public.callback_events` — id, payment_id, external_reference, provider_reference, payload, received_at, processed_at;
- `public.deposit_intents.provider_reference` plus the 4-argument `finalize_deposit(p_provider_reference, p_invoice_id, p_receipt, p_amount)`, which matches by provider reference (or legacy checkout ID) first and falls back to `invoice_id`.

RLS is enabled on all three payment tables with no browser policies; only the server-side service role has read/write grants.

### Environment variables

Copy [`.env.example`](.env.example) to `.env.local` and fill in real values locally. `.env.local` is gitignored; never commit credentials, API passwords/tokens, or API keys, and never prefix server-only values with `NEXT_PUBLIC_`.

| Variable | Purpose |
| --- | --- |
| `PAYHERO_API_USERNAME` | PayHero API username (required unless `PAYHERO_API_TOKEN` is set; server-only) |
| `PAYHERO_API_PASSWORD` | PayHero API password (required unless `PAYHERO_API_TOKEN` is set; server-only) |
| `PAYHERO_API_TOKEN` | Optional alternative: base64 Basic token, with or without `Basic `; takes priority over username/password |
| `PAYHERO_CHANNEL_ID` | Numeric PayHero Payment Channel ID from the dashboard (not the till/shortcode number) |
| `PAYHERO_CALLBACK_URL` | Public HTTPS callback URL, e.g. `https://xelonmarkets.tech/api/callbacks/payhero` (required) |
| `PAYHERO_BASE_URL` | Optional override; defaults to `https://backend.payhero.co.ke` and must be HTTPS |
| `CALLBACK_TIMEOUT_SECONDS` | PENDING age after which reconciliation queries PayHero (default `60`) |
| `PAYMENTS_API_KEY` | Shared secret for server-to-server payment API calls and the reconciler (`Authorization: Bearer <key>` or `x-api-key`) |
| `PAYMENT_RECONCILE_INTERVAL_MS` | Reconciler interval (default `15000`) |
| `PAYMENTS_APP_URL` | Optional base URL for the reconciler (default `http://127.0.0.1:${PORT}`) |
| `PORT` | App port used by the reconciler default URL (default `3000`) |
| `DATABASE_URL` | Optional direct Postgres URL for migration/backup tooling; the app itself uses the Supabase REST API |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for `payments`, `deposit_intents`, `callback_events`, and wallet crediting |
| `NEXT_PUBLIC_USD_KES_RATE` | Fixed USD→KES rate for crediting deposits and dual display (default `129`) |
| `NEXT_PUBLIC_MPESA_TILL_NUMBER` | Till number shown in the Manual Till Deposit form |

The PayHero Service Wallet must have a balance; PayHero STK pushes fail when it is empty.

### Payment API

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/payments/stk-push` | Supabase session or `PAYMENTS_API_KEY` | Start an STK Push (`{ phone, amount, accountRef, description, idempotencyKey }`). Rate limited to 5 requests/minute per caller. Returns `201` for a new payment or `200` with `Idempotent-Replayed: true` for a replay. |
| `GET /api/payments/:id` | Supabase session (owner) or `PAYMENTS_API_KEY` | Payment status, amount, phone, accountRef, PayHero reference, M-Pesa receipt (when successful), result description, and timestamps. Never returns raw callback payloads or secrets. |
| `POST /api/payments/:id/reconcile` | Supabase session (owner) or `PAYMENTS_API_KEY` | Query PayHero transaction status for this payment and apply any missed terminal result. Rate limited to 10/minute. |
| `POST /api/payments/reconcile-pending` | `PAYMENTS_API_KEY` only | Sweep PENDING payments older than `CALLBACK_TIMEOUT_SECONDS` and reconcile each. Called by the background job. |
| `POST /api/callbacks/payhero` | Public | PayHero payment callback receiver. |
| `GET /health` | Public | Returns `200` when PayHero config and database are reachable, `503` degraded otherwise. |

Internal deposit flows use `PaymentService` directly from [`app/actions/mpesa.ts`](app/actions/mpesa.ts); the HTTP endpoints are available for server-to-server integrations and manual testing.

### Curl examples

Set `BASE_URL` to your origin (for example `http://localhost:3000` or `https://xelonmarkets.tech`) and `PAYMENTS_API_KEY` in your shell. Never paste real keys into logs or commits.

```bash
# Health
curl -s "$BASE_URL/health"

# Start an STK Push (use a small integer amount, e.g. 1-10 KES)
curl -s -X POST "$BASE_URL/api/payments/stk-push" \
  -H "Authorization: Bearer $PAYMENTS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "phone": "2547XXXXXXXX",
    "amount": 10,
    "accountRef": "TEST-001",
    "description": "Xelon deposit",
    "idempotencyKey": "test-001"
  }'

# Repeat the exact request with the same idempotencyKey -> 200, Idempotent-Replayed: true
# Change the amount but keep the same key -> 409 IDEMPOTENCY_CONFLICT

# Read a payment
curl -s "$BASE_URL/api/payments/<payment-id>" \
  -H "Authorization: Bearer $PAYMENTS_API_KEY"

# Reconcile one payment manually
curl -s -X POST "$BASE_URL/api/payments/<payment-id>/reconcile" \
  -H "Authorization: Bearer $PAYMENTS_API_KEY"

# Sweep pending payments (same call the background job makes)
curl -s -X POST "$BASE_URL/api/payments/reconcile-pending" \
  -H "Authorization: Bearer $PAYMENTS_API_KEY"
```

### Callback JSON samples

Successful PayHero callback (`status: true`):

```json
{
  "status": true,
  "response": {
    "Amount": 10,
    "MPESA_Reference": "QGH7TEST01",
    "Transaction_Reference": "TXN-QGH7TEST01",
    "User_Reference": "xel_0123456789abcdef0123456789abcdef",
    "Transaction_Date": "2026-12-27 12:30:45",
    "Source": "M-Pesa",
    "channel_id": 12345,
    "fee": 0
  },
  "forward_url": "https://xelonmarkets.tech/api/callbacks/payhero",
  "sent_at": "2026-12-27T12:30:46.000Z"
}
```

Failed PayHero callback (`status: false`, empty transaction references but `User_Reference` still present):

```json
{
  "status": false,
  "response": {
    "Amount": 10,
    "MPESA_Reference": "",
    "Transaction_Reference": "",
    "User_Reference": "xel_0123456789abcdef0123456789abcdef",
    "Source": "M-Pesa",
    "channel_id": 12345
  }
}
```

A successful callback requires a receipt (`MPESA_Reference` or `Transaction_Reference`) and an exact amount match; otherwise the payment is marked `FAILED` without crediting. Failed callbacks are stored as `FAILED`. Simulate either sample locally against `/api/callbacks/payhero` (declare `Content-Type: application/json`); an unknown `User_Reference` is recorded in `callback_events` and acknowledged with `200`.

### Testing PayHero

1. Create a PayHero account, register/link your till (`1794355` / Malihub Enterprises) as a Payment Channel in the dashboard, and confirm the Service Wallet has a balance. Copy the numeric **Payment Channel ID** (not the till number) and API username/password (or token) into `.env.local`. Set `PAYHERO_CALLBACK_URL` to a public HTTPS URL (use a tunnel such as ngrok/cloudflared for local tests, or the VPS domain).
2. Safaricom/PayHero cannot reach localhost. Start the app (`npm run dev`), expose it with a public HTTPS tunnel, and put the tunnel URL in `PAYHERO_CALLBACK_URL`. Restart the dev server after editing `.env.local`.
3. Run `supabase/payhero.sql` and start the app with `SUPABASE_SERVICE_ROLE_KEY` and `PAYMENTS_API_KEY` set. Check `GET /health` returns `{"status":"ok","provider":"payhero", ...}`.
4. Send a small real STK Push (a small amount such as **KES 1–10**, using your own Safaricom number via the curl example above or the live deposit modal). Confirm the response includes `id`, `status: "PENDING"`, and `reference` (PayHero's reference).
5. Complete/cancel the prompt on the phone. Check `GET /api/payments/<id>` shows `SUCCESS` with `mpesaReceiptNumber`, or `FAILED` with `resultDescription`. PayHero returns `QUEUED` on initiation, which is not success.
6. Test idempotency by repeating the same `idempotencyKey` (expect `200` and `Idempotent-Replayed: true`) and by changing the amount with the same key (expect `409`). Post the same callback JSON twice and confirm the payment is only fulfilled once (`profiles.balance`/wallet credit changes once).
7. Test missed callbacks by posting no callback, waiting past `CALLBACK_TIMEOUT_SECONDS`, then calling `POST /api/payments/<id>/reconcile` or `POST /api/payments/reconcile-pending` and confirming the payment reaches its PayHero state.
8. Run the automated suite: `npm test` (mocked PayHero HTTP, callbacks, idempotency, reconciliation, validation). `npx tsc --noEmit` checks types.

### Background reconciliation job

Run the job on the same host as the app (VPS/PM2), since it calls the local endpoint with `PAYMENTS_API_KEY`:

```bash
node scripts/payments-reconciler.mjs --once   # single sweep
node scripts/payments-reconciler.mjs          # continuous (default every 15s)
pm2 start scripts/payments-reconciler.mjs --name xelon-reconciler --update-env
pm2 save
```

The job logs structured JSON summaries (`checked`, `updated`, `pending`, `skipped`, `errors`, `timeoutSeconds`) and never logs the API key. Vercel cannot run this long-lived job; run it on the VPS or call `/api/payments/reconcile-pending` from an external cron with the API key.

### Going live on the VPS

1. In the PayHero dashboard, link the live till and confirm the numeric Payment Channel ID, API credentials, and funded Service Wallet.
2. Set `PAYHERO_API_USERNAME`, `PAYHERO_API_PASSWORD` (or `PAYHERO_API_TOKEN`), `PAYHERO_CHANNEL_ID`, and `PAYHERO_CALLBACK_URL=https://xelonmarkets.tech/api/callbacks/payhero` (HTTPS required) in the server's `.env.local`.
3. Confirm the callback URL is reachable from the public internet and nginx proxies `/api/callbacks/payhero` to the app; do not enable any basic-auth/WAF challenge on that path.
4. Run `supabase/payhero.sql` once against the database, then `npm install`, `npm run build`, and restart PM2 (`pm2 restart xelon --update-env`, plus `xelon-reconciler`). Check `GET https://xelonmarkets.tech/health`.
5. Make a small real deposit (for example KES 10), confirm the callback arrives, the payment becomes `SUCCESS` with a receipt, and `deposit_intents` reaches `completed` with the USD credit applied once.

### Assumptions and limitations

- **Channel ID vs till:** `PAYHERO_CHANNEL_ID` is PayHero's numeric Payment Channel ID, never the till/shortcode number. The Service Wallet must be funded or STK pushes fail.
- **Status lookup receipt:** PayHero's transaction-status response may not include a receipt. A payment reconciled to `SUCCESS` may initially have `mpesaReceiptNumber: null`; if a late callback arrives with the receipt, it is stored without crediting the deposit again. Receipt priority on status success: `third_party_reference`, `payment_reference`, `provider_reference`, `MPESA_Reference`; callback `MPESA_Reference` remains authoritative.
- **No blind STK Push retries:** PayHero can block a phone/account after repeated failed or cancelled STK pushes, so STK Push is never automatically retried after a network error/timeout/429/5xx. Definite PayHero rejections mark the payment `FAILED`; ambiguous failures (and missing `reference`) leave the payment `PENDING` with its `external_reference` persisted so a late success callback can still credit. Use the same idempotency key to inspect the payment or reconcile it. Transaction-status queries retry transient network/429/5xx failures up to 3 attempts with backoff.
- **Callback validation:** PayHero sends no documented callback signature. Protections are the unguessable persisted `external_reference` lookup (`User_Reference`), response shape validation, exact amount match against the stored payment (and `finalize_deposit`'s ±1 KES tolerance), idempotent terminal transitions, and raw callback storage. Keep the callback path free of extra auth layers that would block PayHero.
- **Amount/account matching:** callback success requires the callback amount to equal the stored payment amount and a receipt number; mismatches mark the payment and intent failed and never credit. Status success verifies amount and, when present, `external_reference`.
- **In-memory state:** rate limiting is per Node process. Multiple app instances would have separate limits; move rate limiting to Redis/Postgres before horizontally scaling. The reconciler endpoint sweeps at most 50 stale payments per run.
- **Auth model:** `POST /api/payments/stk-push`, `GET /api/payments/:id`, and `POST /api/payments/:id/reconcile` accept either a signed-in Supabase browser session (ownership enforced) or `PAYMENTS_API_KEY`; `/api/payments/reconcile-pending` requires the API key. Missing `PAYHERO_*` / Supabase service config returns `503 CONFIGURATION_ERROR` and the deposit modal shows “M-Pesa STK Push is not configured yet.”
- **Deposit intent lifecycle:** generic API payments created via `/api/payments/stk-push` do not necessarily have a `deposit_intents` row; they still transition to `SUCCESS` but no wallet credit is attempted. The website deposit flow always creates the intent first.
- **`DATABASE_URL`:** listed for completeness/migration tooling; runtime code uses the Supabase REST API with `SUPABASE_SERVICE_ROLE_KEY`.
- **Timeout:** `CALLBACK_TIMEOUT_SECONDS` controls when the reconciler considers a PENDING payment stale; the deposit modal's browser wait remains 60 seconds so slow confirmations can still complete via reconciliation without keeping the modal open.
- All PayHero calls are direct HTTPS requests with Basic Auth from environment variables only; no gateway SDK is used.

### Manual till deposits (admin approval)

The live deposit modal has two modes: **Instant STK Push** (PayHero, active when `PAYHERO_*` variables are set) and **Manual Till Deposit**:

1. The customer sends money to the till (`NEXT_PUBLIC_MPESA_TILL_NUMBER`, account name “Malihub Enterprises”), then pastes the full Safaricom M-Pesa confirmation SMS into the deposit modal. The app extracts only the KES amount and the M-Pesa receipt code; the rest of the message is ignored.
2. [`parseMpesaDepositMessage`](lib/payments/mpesa-message.ts) finds the receipt code (the token before “confirmed”, or at the start of the message) and the first KES amount after “Confirmed”, then validates that the amount is a whole number within the deposit limits. [`submitManualDeposit`](app/actions/manual-deposit.ts) re-normalizes the code (uppercase, spaces removed), requires 8–12 letters/digits, and inserts a `pending` row in `manual_deposits`. The receipt column is unique, so a code can only be used once — duplicates get “This receipt code has already been used.”
3. An admin opens `/admin/deposits`, matches the code against the till statement, and approves or rejects it with a preset reason (for example “Amount received differs from the amount entered”).
4. Approving calls `approve_manual_deposit`, which locks the deposit and profile rows, credits the USD equivalent of the KES amount, writes a `balance_logs` row, and marks the deposit approved — all in one transaction.
5. Rejected deposits appear in the wallet with the reason and a **Resend for approval** button (`resend_manual_deposit` puts the same row back in the queue). Pending and rejected requests also appear in the notifications panel, and the footer watcher shows a one-off toast when a request is approved or rejected.

Run [`supabase/manual-deposits.sql`](supabase/manual-deposits.sql) once in the Supabase SQL editor (after `schema.sql`). It adds `profiles.is_admin`, `profiles.email`, the `manual_deposits` and `balance_logs` tables, RLS policies, and the two RPCs.

### Crypto deposits (static self-managed wallets)

The live deposit modal offers a **Crypto** tab when at least one admin-configured wallet is enabled. Addresses and QR codes are managed directly in the admin console — no external payment provider is used:

1. An admin opens `/admin/crypto` and configures one of the three built-in wallets (**USDT TRC-20**, **USDC on POLYGON POS**, **BTC**): paste the address, optionally upload a QR image (resized in-browser to fit), and enable it. Built-in coin, network, and explorer metadata are fixed.
2. Admins can also click **Add coin / network** to create additional entries (coin, network, and optional block-explorer transaction URL prefix). New entries start disabled; add their address/QR, optionally edit the coin, network, or explorer URL, and enable them. Custom entries can be removed; built-in entries can only be disabled. If no explorer URL prefix is configured, transaction hashes are shown without a link.
3. The client deposit modal loads enabled wallets fresh when it opens and when the window regains focus, so saved changes appear immediately without a rebuild or restart. Opening Crypto shows a 2-second “Preparing crypto deposit…” step before revealing wallets and addresses. If no QR image is uploaded, a QR code is generated from the address in the browser (`qrcode`).
4. The customer sends crypto to the shown address, then enters the **USD value sent** (minimum $5, maximum $10,000) and taps **I have paid**. The transaction hash is optional: if entered, it must normalize to a 64-character lowercase hex hash (bare hash or pasted explorer URL; `0x` optional) and can only be submitted once; if left blank the deposit is still created with `tx_hash = null`. The customer can optionally pick a payment screenshot to preview locally for peace of mind — the image is never uploaded or stored. Only a `screenshot_attached` boolean flag is saved.
5. An admin checks pending deposits at `/admin/crypto`. Rows show **No tx hash** when none was provided, and a **Screenshot added** badge with a reminder to ask the customer to send theirs for faster confirmation when they attached one (the approve dialog repeats this). The admin can adjust the **USD credit amount**, then approves or rejects with a preset reason. Approving calls `approve_crypto_deposit`, which locks the deposit and profile, credits `profiles.balance`, writes a `balance_logs` row, and marks the deposit approved in one transaction. Rejecting calls `reject_crypto_deposit`.
6. Pending and rejected crypto deposits appear in the wallet's funding requests and notifications; rejected crypto deposits cannot be resent from the wallet (contact support). Approved crypto deposits appear in transaction history.

Run [`supabase/static-crypto-wallets.sql`](supabase/static-crypto-wallets.sql) once after `supabase/manual-deposits.sql` (it needs `is_admin()` and `balance_logs`). On the VPS:

```bash
docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/static-crypto-wallets.sql
```

It creates/upgrades `crypto_wallets` (admin-managed coin/network entries, addresses/QR images, optional explorer URL prefix, enabled flag), `crypto_deposits` (snapshot of asset/network/address/explorer prefix, USD requested/credit amounts, nullable `tx_hash` with a partial unique index, `screenshot_attached` boolean flag, pending/approved/rejected status), RLS policies, and the `approve_crypto_deposit` / `reject_crypto_deposit` RPCs. Re-running it removes the old USDT BEP-20 wallet, migrates a configured USDC ERC-20 wallet (`usdc_erc20`) to USDC on POLYGON POS (`usdc_polygon`) preserving its address and QR image, makes `tx_hash` nullable with the partial unique index, and adds `screenshot_attached` if missing. RLS only allows users to submit their own pending deposit for an enabled wallet with matching stored metadata and bounds; users cannot update or delete deposits, and only admins can read all deposits or change a decision.

NOWPayments is **disabled** (`NOWPAYMENTS_ENABLED=false`) and the deposit modal no longer calls it. Its legacy code and `supabase/nowpayments.sql` remain in the repository for reference only.

Grant yourself admin access after signing up:

```sql
update public.profiles set is_admin = true where email = 'you@example.com';
```

`/admin/deposits` and `/admin/*` redirect signed-out visitors to `/login` and non-admins to `/dashboard`.

The admin console also has an overview (`/admin`) with pending deposits, pending withdrawals, 30-day approvals, user counts, and total balances, plus a users page (`/admin/users`) for audited balance credits/debits, granting or revoking admin access, and creating or removing accounts. Run [`supabase/admin-tools.sql`](supabase/admin-tools.sql) for the `admin_adjust_balance` and `admin_set_user_admin` functions. Creating and deleting users uses the Supabase Admin API, so `SUPABASE_SERVICE_ROLE_KEY` must be set on the server. Admins see an **Admin console** link in the dashboard sidebar.

### Withdrawals and resubmissions

Run [`supabase/fund-flows.sql`](supabase/fund-flows.sql) once (after the two migrations above). It adds:

- `withdrawal_requests` (RLS: users insert/read their own pending requests; admins read all) and the `approve_withdrawal` / `reject_withdrawal` RPCs. Approving locks the request and profile, rejects the payout if the balance is insufficient, debits the balance, writes a `balance_logs` row, and marks the request approved.
- `resend_manual_deposit`, which returns an owner's rejected deposit to the pending queue.

In live mode the Withdraw tab asks only for an M-Pesa number — no card or bank options — and shows “awaiting confirmation” until an admin approves it in `/admin/withdrawals`. Users can refresh the wallet, see pending and rejected requests inline, and receive notifications when a request changes state.

### Identity verification (KYC)

Live trading and withdrawals are blocked until an admin approves the account holder's identity; deposits stay open and Practice mode is unaffected.

1. The user opens **Verification** in the dashboard sidebar (or from the wallet banner / withdraw modal) and submits their full name, National ID number, date of birth, photos of the front and back of the National ID, and a selfie.
2. Photos can be uploaded from the gallery or taken with the phone camera (`capture` input), and are checked in the browser before upload ([`lib/kyc/scan.ts`](lib/kyc/scan.ts)): resolution, brightness, contrast, and sharpness across all three; OCR readability checks for a National ID on the front and back (deliberately lenient — any ID keyword, readable text chunk, or ID-like number passes, plus a warning if the ID number is not found in the OCR text); face detection on the selfie (one clear, large-enough face). Images are re-encoded to JPEG, which strips EXIF/GPS metadata. The scanner models are self-hosted from `public/vendor` (copied from `node_modules` by `scripts/prepare-kyc-assets.mjs` on `predev` / `prebuild`), so no CDN is used.
3. [`app/api/kyc/route.ts`](app/api/kyc/route.ts) re-checks the uploaded JPEGs on the server (dimensions, image stats via `jpeg-js`), rejects ID numbers already used by another account, and blocks duplicate images (SHA-256 and perceptual hash) across accounts. A `pending` row is created in `kyc_submissions` (one open submission per user) and the JPEG bytes are stored privately in `kyc_documents` (RLS enabled, no client policies).
4. Admins review submissions at `/admin/kyc`, open the ID photos through `/api/admin/kyc/[id]/kind` (admin-checked, `Cache-Control: private, no-store`), see the client and server check results, and approve or reject with a preset reason and optional note. Rejected users see the reason on the Verification page and can resubmit. Approving deletes the stored JPEGs automatically; rejected submissions can be purged with **Delete files**, and a user's older documents are deleted when they resubmit.
5. [`review_kyc_submission`](supabase/kyc.sql) updates the submission and `profiles.kyc_status` / `kyc_reason` / `kyc_reviewed_at` in one transaction (and removes `kyc_documents` on approval). The `withdrawal_requests` insert policy calls `has_approved_kyc()`, so withdrawals are also blocked at the database level, not just in the UI. The live trading RPCs call `has_approved_kyc()` too, so opening or modifying live orders is blocked until approval while closing positions, SL/TP, and cancelling pending orders remain available.
6. [`scripts/kyc-cleanup.mjs`](scripts/kyc-cleanup.mjs) runs the daily retention cleanup through `cleanup_kyc_retention()` from [`supabase/kyc-retention.sql`](supabase/kyc-retention.sql). For approved/rejected submissions older than `KYC_RETENTION_HOURS` (default 24), it deletes remaining document bytes and clears readable PII (`full_name`, `id_number`, `date_of_birth`), scan checks, rejection reason text and old profile rejection reasons. Status, timestamps, document hashes and `id_number_hash` stay for history and cross-account duplicate protection. The ID number is HMAC-hashed with `KYC_ID_HASH_SECRET` (falling back to `SUPABASE_SERVICE_ROLE_KEY`); keep that secret stable. The script backfills hashes for existing rows before redacting. Admin and Verification history UI show “Personal details removed” for redacted records.

Run [`supabase/kyc.sql`](supabase/kyc.sql) once (before `live-trading.sql`, since the trading RPCs depend on `has_approved_kyc()`; after `fund-flows.sql`, and re-run it if `fund-flows.sql` is re-run, because that file recreates the withdrawal policies). That file adds the profile KYC columns and a trigger that only lets admins change them, `kyc_submissions`, `kyc_documents`, `has_approved_kyc()`, and the `review_kyc_submission` RPC. Then run [`supabase/kyc-retention.sql`](supabase/kyc-retention.sql) once to add `id_number_hash`, nullable PII columns and the cleanup RPC. Documents live in Postgres because this self-hosted stack does not run the Supabase Storage service. Set `SUPABASE_SERVICE_ROLE_KEY` on the server (already required for admin user tools) for uploads and document previews. After pulling this feature, run `npm install` to install the scanner packages (`tesseract.js`, `@tesseract.js-data/eng`, `@vladmandic/face-api`, `jpeg-js`).

For public market data, run [`supabase/public-market-data.sql`](supabase/public-market-data.sql) after `live-trading.sql`; it allows the anon client used by `/api/quotes` and `/api/candles` to read `market_quotes` and `candles` without triggering Supabase Auth on every poll. Run the retention job daily on the VPS, for example:

```bash
pm2 start scripts/kyc-cleanup.mjs --name xelon-kyc-cleanup --cron "0 3 * * *" --no-autorestart
pm2 save
```

Test one run with `node scripts/kyc-cleanup.mjs` before scheduling it, and check `pm2 logs xelon-kyc-cleanup`.

Put real values in `.env.local` (gitignored). In production, add the same variables under Vercel → Project → Settings → Environment Variables. Never prefix the service-role key with `NEXT_PUBLIC_`.

Run the `deposit_intents` table and `finalize_deposit` function from `supabase/schema.sql` before the first live deposit, and run `supabase/payments.sql` plus `supabase/payhero.sql` for the payments tables and PayHero columns. The files are idempotent; re-run them after pulling schema changes.

## Legacy: NOWPayments integration (disabled)

> **Status:** Disabled (`NOWPAYMENTS_ENABLED=false`) and superseded by the admin-managed static wallet flow above. The deposit modal does not call these endpoints. Keep this reference only if NOWPayments verification is completed later; never set `NOWPAYMENTS_ENABLED=true` without the full sandbox-to-production checklist below.

Live mode previously supported direct crypto deposits through NOWPayments' **server-to-server payment API** (`POST /v1/payment`). This integration does **not** use the hosted invoice endpoint, does not store private keys or wallet secrets, and never exposes API keys or IPN secrets to the browser. Until the feature is enabled with valid credentials, the Crypto option stays visible in the deposit modal but disabled with **Coming soon**. Practice mode is untouched.

### Flow

1. The live deposit modal offers **STK Push**, **Manual Till**, and **Crypto** (USD amount plus a supported asset, default USDT TRC-20 / USDC).
2. The browser calls `POST /api/payments/nowpayments/create` with `{ amount, payCurrency }` and the signed-in Supabase session.
3. The server validates the session, same-origin request, rate limits, amount bounds (`NOWPAYMENTS_MIN_USD` to `NOWPAYMENTS_MAX_USD`), and asset allow-list. It inserts a `pending` order with an internal `order_id` (`ord_<32 hex>`), then calls NOWPayments with `price_amount`, `price_currency: "usd"`, `pay_currency`, `order_id`, and `ipn_callback_url`. The client only receives `payment_id`, `pay_address`, `pay_amount`, and `pay_currency` — the internal `order_id` stays server-side.
4. The checkout panel shows the deposit address (with QR code and copy button), exact amount and network warning, an expiry countdown when `valid_until` is returned, and polls `GET /api/payments/nowpayments/:orderId/status` (by `payment_id` or internal order ID). The UI never decides that an order is paid; the status endpoint reads the database.
5. NOWPayments POSTs signed status updates to `POST /api/webhooks/nowpayments`. Only a signature-verified `finished` event with an exact `actually_paid` match marks the order `paid` and credits the wallet once via the `fulfill_crypto_order` RPC. Paid crypto orders also appear in the live wallet's transaction history.

### Database migration

Run [`supabase/nowpayments.sql`](supabase/nowpayments.sql) once after `supabase/schema.sql` (and after `supabase/manual-deposits.sql` so `balance_logs` exists). On the VPS:

```bash
docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/nowpayments.sql
```

It creates/updates (all statements idempotent):

- `public.orders` — `order_id` (unique), `user_id`, `provider`, `status` (`pending`, `paid`, `partially_paid`, `review`, `failed`, `expired`, `refunded`, `cancelled`), `provider_status`, `price_amount`, `price_currency`, `expected_amount` (exact `pay_amount` to 12 decimals), `pay_currency`, `payment_id` (unique), `pay_address`, `valid_until`, `actually_paid`, `credited_amount`, and review/failure reasons/timestamps;
- `public.webhook_events` — `idempotency_key` (unique SHA-256 of `payment_id | payment_status | raw_payload_sha256`), `raw_payload_hash`, raw `payload` JSONB, `outcome`, timestamps;
- `public.fulfill_crypto_order` — service-role-only, security-definer RPC that locks the order row `FOR UPDATE`, verifies `payment_id`, `finished`, and exact `actually_paid = expected_amount`, credits `profiles.balance` with `price_amount`, writes `balance_logs`, and returns `already_paid` on repeats (never double-credits).

RLS is enabled on both tables; authenticated users may select only their own orders, and only the service role can write or call the fulfillment RPC.

### Environment variables

Add these to `.env.local` on each machine (gitignored; never committed, never prefixed with `NEXT_PUBLIC_`). The template has placeholder-only values in [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `NOWPAYMENTS_ENABLED` | Set `true` to turn on crypto deposits. Any other value (or unset) leaves the feature in "Coming soon" state. |
| `NOWPAYMENTS_ENV` | `sandbox` or `production` (required when enabled). Selects the API base URL. |
| `NOWPAYMENTS_API_KEY` | NOWPayments API key, server-only (required when enabled). |
| `NOWPAYMENTS_IPN_SECRET` | IPN signing secret, server-only (required when enabled). Must match the secret in the NOWPayments dashboard for that environment. |
| `NOWPAYMENTS_IPN_URL` | Public HTTPS callback URL, e.g. `https://xelonmarkets.tech/api/webhooks/nowpayments` (required when enabled). |
| `NOWPAYMENTS_API_BASE_URL` | Optional HTTPS override. Defaults to `https://api-sandbox.nowpayments.io/v1` or `https://api.nowpayments.io/v1`. |
| `NOWPAYMENTS_PAY_CURRENCIES` | Optional comma-separated allow-list (1–12 codes); default `usdttrc20,usdc`. |
| `NOWPAYMENTS_MIN_USD` | Minimum USD deposit (default `5`). |
| `NOWPAYMENTS_MAX_USD` | Maximum USD deposit (default `10000`). |
| `NOWPAYMENTS_TIMEOUT_MS` | NOWPayments request timeout in ms, `1000`–`60000` (default `15000`). |

`instrumentation.ts` calls `assertNowPaymentsStartupConfig()` on server startup. When `NOWPAYMENTS_ENABLED=true`, missing/blank keys, invalid URLs, or invalid bounds fail startup immediately; when disabled, startup is unaffected. Server-only changes require rebuilding/restarting the app; only `NEXT_PUBLIC_*` values need a rebuild.

### Test mode first: sandbox → production

1. In the NOWPayments dashboard, create/obtain the **sandbox** API key and sandbox IPN secret. Set `NOWPAYMENTS_ENABLED=true`, `NOWPAYMENTS_ENV=sandbox`, `NOWPAYMENTS_API_KEY=...`, `NOWPAYMENTS_IPN_SECRET=...`, and `NOWPAYMENTS_IPN_URL=https://<your-public-host>/api/webhooks/nowpayments` in `.env.local` (entered directly in the file, never in chat or commits).
2. Run the migration, install dependencies (`qrcode` and `@types/qrcode` are required; run `npm install` after pulling), then `npm run typecheck && npm test && npm run build`.
3. Start the app and make a small sandbox crypto deposit from the wallet. Confirm the address/QR renders, the status endpoint returns `pending`, and forwarding/expiry handling works.
4. When sandbox testing passes, switch to production by changing only:
   - `NOWPAYMENTS_ENV=production`
   - `NOWPAYMENTS_API_KEY=<production API key>`
   - `NOWPAYMENTS_IPN_SECRET=<production IPN secret>`
   - keep `NOWPAYMENTS_IPN_URL=https://xelonmarkets.tech/api/webhooks/nowpayments` (must be public HTTPS)
   - keep `NOWPAYMENTS_ENABLED=true`
5. On the VPS, update `/var/www/xelon/.env.local`, run `npm install` and `npm run build`, then restart all processes with `pm2 restart xelon xelon-worker xelon-reconciler --update-env`. No `NEXT_PUBLIC_*` value changes are needed for this switch.
6. Make sure the callback host is reachable from the internet (Cloudflare DNS-only, not a protected preview), and verify the NOWPayments IPN log shows `200` with `nowpayments.ipn_processed` events.

### Signed fake IPN curl test

Create a small sandbox order from the wallet, then read its internal `order_id`, `payment_id`, `pay_amount`, and `pay_currency` (for example from the `orders` table or by querying the status endpoint with the payment ID). Export `NOWPAYMENTS_IPN_SECRET` in the shell from your local `.env.local` — never echo or paste it. The script below builds a fresh payload within the 5-minute window, signs the recursively key-sorted `JSON.stringify` payload with HMAC-SHA512, and posts it with `x-nowpayments-sig`:

```bash
# Replace placeholders with the order created in the sandbox.
ORDER_ID='ord_replace_me'
PAYMENT_ID='replace_me'
PAY_AMOUNT='50.123456'
PAY_CURRENCY='usdttrc20'
PRICE_AMOUNT='50'
BASE_URL='http://localhost:3000'

BODY=$(node -e '
const [orderId, paymentId, payAmount, payCurrency, priceAmount] = process.argv.slice(1);
const now = Math.floor(Date.now() / 1000);
console.log(JSON.stringify({
  payment_id: paymentId,
  payment_status: "finished",
  pay_address: "sandbox-test-address",
  price_amount: Number(priceAmount),
  price_currency: "usd",
  pay_amount: Number(payAmount),
  actually_paid: Number(payAmount),
  actually_paid_at_fiat: Number(priceAmount),
  pay_currency: payCurrency,
  order_id: orderId,
  order_description: "Xelon Market deposit",
  created_at: now - 60,
  updated_at: now - 5
}));
' "$ORDER_ID" "$PAYMENT_ID" "$PAY_AMOUNT" "$PAY_CURRENCY" "$PRICE_AMOUNT")

SIGNATURE=$(BODY="$BODY" node -e '
const { createHmac } = require("node:crypto");
const sort = (value) => Array.isArray(value)
  ? value.map(sort)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])]))
    : value;
const payload = JSON.parse(process.env.BODY);
console.log(createHmac("sha512", process.env.NOWPAYMENTS_IPN_SECRET)
  .update(JSON.stringify(sort(payload)), "utf8").digest("hex"));
')

curl -i -X POST "$BASE_URL/api/webhooks/nowpayments" \
  -H "Content-Type: application/json" \
  -H "x-nowpayments-sig: $SIGNATURE" \
  --data-binary "$BODY"
```

Expected results for this order:

- Correctly signed `finished` with exact `actually_paid` → `200 {"received":true}`, order becomes `paid`, balance credited once.
- Repeat the exact same request → `200` duplicate acknowledgement; the order remains `paid` and is not credited again.
- Tamper with any payload character or use the wrong secret → `401 INVALID_SIGNATURE`.
- Set `actually_paid` lower than `pay_amount` → `200` but the order is flagged `review` (or `partially_paid` for that provider status) with no credit.
- Use an unknown `order_id` → `404`; use a mismatched `payment_id` or altered `price_amount`/`price_currency`/`pay_currency`/`pay_amount` → `400`, no credit.
- Set `updated_at`/`created_at` older than 5 minutes → `400 STALE_EVENT`.
- Wrong confirmation status (`waiting`, `confirming`, `confirmed`, `sending`) → still pending, no credit; only `finished` credits.

### Safety rule checklist

| Requirement | Implementation |
| --- | --- |
| Secrets server-side only | Keys/secrets read from environment in server modules only; never sent to the client, logged, or included in errors. `assertNowPaymentsStartupConfig()` fails startup when enabled and required secrets are missing/invalid. |
| Exact IPN signature verification | [`lib/payments/nowpayments/signature.ts`](lib/payments/nowpayments/signature.ts) recursively sorts object keys, `JSON.stringify`s, HMAC-SHA512 with `NOWPAYMENTS_IPN_SECRET`, and compares to `x-nowpayments-sig` with `timingSafeEqual`. Mismatch → `401`. |
| Replay protection | Rejects IPNs whose `updated_at` (fallback `created_at`) is older than 5 minutes (and future-skewed beyond 5 minutes). Every event is stored in `webhook_events` under a fixed SHA-256 idempotency key; duplicates return `duplicate`/`already_paid` and fulfillment is atomic/idempotent, never double-crediting. |
| Amount reconciliation | Before crediting, the RPC compares `actually_paid` to the stored `expected_amount` using exact decimal comparison (no floating point). Underpayments, overpayments, and mismatches are flagged `review`/`partially_paid` and never credit. |
| Confirmation gating | Only `payment_status=finished` can transition to `paid`. `waiting`, `confirming`, `confirmed`, and `sending` stay pending. `partially_paid` requires manual review. |
| Order binding | The IPN must reference an existing `order_id`, matching `payment_id`, and matching `price_amount`, `price_currency`, `pay_currency`, and `pay_amount` stored for that order. Orphans return `404`; request mismatches return `400` and flag the order `review`. |
| CSRF exemption only on webhook | `/api/webhooks/nowpayments` accepts unauthenticated POSTs but is authenticated by HMAC signature. Create/status routes require a Supabase session; create also enforces same-origin browser requests. |
| Rate limiting on create | `POST /api/payments/nowpayments/create`: 5 requests/minute per user and 10/minute per IP (in-memory sliding window), returning `429` with `Retry-After`. Status is limited to 120/minute per user. |
| No secret/address/signature logging | Structured logs include `payment_id`, `order_id`, status transitions, provider status, and outcomes only. Addresses, signatures, API keys, and IPN secrets are excluded (covered by tests). |
| Test mode first | Sandbox base URL via `NOWPAYMENTS_ENV=sandbox`; switching to production is a documented env/restart change. |
| Generic error handling | Client errors use stable codes and generic messages; provider status/error code are logged server-side only. Raw provider responses are never returned or logged. |
| No hosted invoice / no repo secrets | Only `POST /v1/payment` is called. No private keys or secrets are stored in the repository; `.env.local` is gitignored and `.env.example` contains placeholders only. |

### Tradeoffs and current limits

- **Credit amount:** orders credit the gross USD `price_amount` requested (for example $50 credited for a $50 invoice), not a net amount after NOWPayments fees/conversion. Changing to net-credit accounting requires a product decision and an explicit fee policy.
- **Exact crypto amount:** `actually_paid` must exactly equal the requested `pay_amount` at 12-decimal precision. Partial/over/under payments are left for manual review instead of being auto-adjusted.
- **`confirmed` stays pending:** `confirmed` is treated as pending; only `finished` credits. This is deliberately conservative.
- **No full-sweep fallback yet:** missed IPNs are not yet polled by `scripts/payments-reconciler.mjs`; the status endpoint is database-authoritative, so a missed callback leaves an order pending until NOWPayments retries or an operator reconciles it. Provider-status polling in the reconciler is a follow-up.
- **Rate limits are in-memory:** like the existing PayHero limits, they are per app instance and should move to a shared store before running multiple app instances.
- **Withdrawals:** automatic crypto payouts are not part of this deposit flow; withdrawals remain admin-approved. A future payout flow should be designed separately (destination whitelist, admin approval, provider payout API, and audit trail).

### Deploying to a VPS with xelonmarkets.tech

The app and the price worker run on the same VPS. The app listens on `127.0.0.1:3000`; nginx terminates TLS for `xelonmarkets.tech` and proxies to it.

1. **DNS** — at your registrar, point the apex `A` record to the VPS IP (`191.215.47.158`) and create a `www` `CNAME` (or `A`) for the same host. Wait for propagation before requesting the certificate.
2. **SSL** — `sudo certbot --nginx -d xelonmarkets.tech -d www.xelonmarkets.tech --redirect`.
3. **nginx** — set `server_name xelonmarkets.tech www.xelonmarkets.tech;` and proxy `/` to `http://127.0.0.1:3000` with `proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;`. Add `client_max_body_size 24m;` so three KYC photos (up to 8 MB each) can be uploaded. Reload with `sudo nginx -t && sudo systemctl reload nginx`.
4. **Environment** — on the VPS set `NEXT_PUBLIC_APP_URL=https://xelonmarkets.tech`, `NEXT_PUBLIC_DATA_MODE=live`, the Supabase keys, `SUPABASE_SERVICE_ROLE_KEY` (the worker needs it too), the `PAYHERO_*` variables (`PAYHERO_API_USERNAME`/`PAYHERO_API_PASSWORD` or optional `PAYHERO_API_TOKEN`, numeric `PAYHERO_CHANNEL_ID`, `PAYHERO_CALLBACK_URL=https://xelonmarkets.tech/api/callbacks/payhero`, optional `PAYHERO_BASE_URL=https://backend.payhero.co.ke`), `CALLBACK_TIMEOUT_SECONDS`, and `PAYMENTS_API_KEY`. Rebuild after changing `NEXT_PUBLIC_*` values, then `pm2 restart xelon xelon-worker xelon-reconciler --update-env` (or the matching PM2 app names). Run `supabase/payments.sql` and `supabase/payhero.sql` against the database.
5. **Supabase Auth** — set Site URL to `https://xelonmarkets.tech` and add `https://xelonmarkets.tech/auth/callback` to Redirect URLs.
6. **Email** — verify `xelonmarkets.tech` in Resend, then set `CONTACT_FROM_EMAIL="Xelon Market <support.xelonmarkets@xelonmarkets.tech>"` and keep `CONTACT_TO_EMAIL=support.xelonmarkets@xelonmarkets.tech`. Add the Resend DNS records (SPF/DKIM) at the same registrar.
7. **Processes** — `pm2 start npm --name xelon-app -- start` for the web app, `pm2 start scripts/trading-worker.mjs --name xelon-worker --update-env` for quotes and order processing, and `pm2 start scripts/payments-reconciler.mjs --name xelon-reconciler --update-env` for missed-callback reconciliation; `pm2 save`.

### Deploying to Vercel

Add these under Vercel → Project → Settings → Environment Variables (Production and Preview), then redeploy:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable / anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only secret key (never `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_DATA_MODE` | `live` (or `demo`) |
| `PAYHERO_API_USERNAME`, `PAYHERO_API_PASSWORD` | PayHero API credentials (server-only); alternatively set `PAYHERO_API_TOKEN` to a Basic token |
| `PAYHERO_CHANNEL_ID` | Numeric Payment Channel ID from the PayHero dashboard (not the till/shortcode) |
| `PAYHERO_CALLBACK_URL` | `https://your-domain/api/callbacks/payhero` (public HTTPS; required) |
| `PAYHERO_API_TOKEN`, `PAYHERO_BASE_URL` | Optional overrides (Basic token takes priority over username/password; default base URL `https://backend.payhero.co.ke`) |
| `CALLBACK_TIMEOUT_SECONDS` | `60` (or your reconciliation threshold) |
| `PAYMENTS_API_KEY` | Long random server-to-server key for payment endpoints and the reconciler |
| `NEXT_PUBLIC_APP_URL` | `https://your-domain` |
| `NEXT_PUBLIC_USD_KES_RATE` | `129` (or your rate) |
| `NEXT_PUBLIC_MPESA_TILL_NUMBER` | Your till number for manual deposits |
| `RESEND_API_KEY`, `CONTACT_FROM_EMAIL`, `CONTACT_TO_EMAIL` | Contact form delivery |

- `PAYHERO_CALLBACK_URL` must be set explicitly to a public HTTPS URL that reaches the app. Disable Vercel **Deployment Protection** for the domain you test — protected deployments answer `401` and callback deliveries fail. Keep the PayHero Service Wallet funded or STK pushes fail to prompt.
- Add the deployed origin to Supabase → Authentication → URL Configuration (Site URL and Redirect URLs) so email links point at the right domain.
- On Vercel, schedule `POST /api/payments/reconcile-pending` with `Authorization: Bearer $PAYMENTS_API_KEY` from an external cron (for example every minute); long-running PM2 jobs cannot run there. On the VPS run `scripts/payments-reconciler.mjs` under PM2.
- Redeploy after changing any `NEXT_PUBLIC_*` variable: those are inlined at build time. Changing `PAYHERO_*` or `PAYMENTS_API_KEY` only needs a restart/redeploy of the app environment.

### Rotating credentials

Update the rotated value (PayHero API username/password, `PAYHERO_API_TOKEN`, `PAYHERO_CHANNEL_ID`, or `PAYMENTS_API_KEY`) in the server's `.env.local` and restart the app and reconciler promptly. In-flight PENDING payments remain safe: their callbacks are matched by the persisted `external_reference` and any missed ones are reconciled with the new credentials. Rotating credentials does not invalidate the per-payment external references already sent to PayHero; callbacks queued before the restart are still processed.

### Security notes

- Secrets and passkeys are read only from environment variables and never hardcoded; PayHero credentials, Basic auth headers/tokens, and PINs are never logged. Phone numbers are masked in structured logs.
- The callback is public because PayHero does not sign STK callbacks. Protections: unguessable per-payment `external_reference` lookup, response shape validation, exact amount check, callback event logging, idempotent status transitions, and `finalize_deposit`'s amount check. Unknown references are stored and acknowledged without changing any payment.
- `finalize_deposit` is `security definer` with `EXECUTE` revoked from `anon`/`authenticated` — only the service role (server) can credit balances. The `payments`, `idempotency_keys`, and `callback_events` tables have RLS enabled with no browser policies.
- Payment API endpoints require a Supabase session or `PAYMENTS_API_KEY`; payment creation is rate limited to 5/minute per caller and reconcile to 10/minute. The website deposit action is limited to 3 attempts per user per 10 minutes in memory; move these limits to a shared store before running multiple app instances.
- All PayHero/base/callback URLs require HTTPS. Request bodies are validated for type, integers, bounds, and control characters; error responses share a consistent `{ error: { code, message, details? }, requestId }` shape.

---

## Dark / light mode

The UI ships with a persisted light and dark theme, implemented with [`next-themes`](https://github.com/pacocoursey/next-themes).

- `components/theme-provider.tsx` wraps the app in `ThemeProvider` (`attribute="class"`, `defaultTheme="dark"`, system preference available from Settings).
- The toggle (`components/theme-toggle.tsx`) appears in the landing navbar, auth header, and dashboard topbar. It reads `resolvedTheme` and switches between `dark` and `light`, and the choice is stored in `localStorage` under `theme`.
- All brand, panel, line, loss, and chart colors are CSS variables defined for `:root` (light) and overridden in `.dark`, so components use semantic classes (`bg-panel`, `text-muted-foreground`, `border-line`) rather than hard-coded hex values.
- The auth brand panel is intentionally scoped with `dark` so it stays dark in both themes.
- The candlestick chart (`components/charts/price-chart.tsx`) and the SVG mini-candles/empties select their palettes from the active theme, re-rendering when it changes.
- `components/ui/toaster.tsx` passes the resolved theme to Sonner so toasts match the page.

---

## Auth behavior

- Routes: `/signup`, `/login`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/auth/signout` (POST).
- The root `proxy.ts` (Next 16's renamed middleware convention) refreshes the Supabase session on every request and protects `/dashboard/*`.
- `next` redirect targets are sanitized (`lib/auth/paths.ts`) to allow only same-origin paths.
- Password minimum is 8 characters, validated client-side and enforced by Supabase.
- Error messages are human-readable but never reveal whether an account exists:
  - login failures → "Incorrect email or password."
  - signup / reset requests → the same "check your email" screen whether or not the address is registered
  - wrong password, unconfirmed email, rate limiting, and duplicates each map to a distinct neutral message in `lib/auth/errors.ts`
- Sign out is a POST route that clears cookies on the redirect response.
- Passwords and tokens are never logged.

### Accessibility

- Every input has a label; invalid fields set `aria-invalid` and are linked to their error text with `aria-describedby`.
- Inline errors use `role="alert"`; focus moves to the first invalid field on submit.
- Dialogs, dropdowns, tooltips, and checkboxes use Radix primitives and support keyboard navigation.
- Decorative charts have accessible labels; a skip link jumps to `#main`.
- `prefers-reduced-motion` disables marquee/pulse animations and turns the ticker into a scrollable strip.

---

## Project structure

```
app/
  api/callbacks/payhero/route.ts # public PayHero STK callback receiver
  api/payments/stk-push/route.ts          # POST start an STK Push
  api/payments/[id]/route.ts              # GET payment status
  api/payments/[id]/reconcile/route.ts    # POST reconcile one payment
  api/payments/reconcile-pending/route.ts # POST sweep stale PENDING payments (API key)
  api/payments/nowpayments/create/route.ts          # POST create a crypto deposit
  api/payments/nowpayments/[orderId]/status/route.ts # GET DB-authoritative crypto order status
  api/webhooks/nowpayments/route.ts      # public signed NOWPayments IPN receiver
  api/candles/route.ts          # serves worker-built candles from Postgres
  auth/callback/route.ts        # PKCE code + token_hash exchange
  auth/signout/route.ts         # POST sign-out, clears session cookies
  dashboard/                    # protected shell + overview/markets/wallet/history/settings
  health/route.ts               # GET /health config + database check
  legal/                        # terms, privacy, contact (server action)
  login|signup|forgot-password|reset-password/
  layout.tsx                    # Geist fonts, Toaster, metadata
  page.tsx                      # landing page
  icon.png                      # Xelon Market favicon (XM monogram)
components/
  auth/                         # auth shell + forms + social buttons
  dashboard/                    # sidebar, topbar, summary, watchlist, chart, trade ticket, views, modals
  landing/                      # navbar, hero, ticker, tiers, markets table, footer
  legal/                        # contact form
  charts/                       # lightweight-charts wrapper + SVG mini candles
  ui/                           # shadcn-style primitives (button, input, dialog, …)
  theme-provider.tsx            # next-themes provider
  theme-toggle.tsx              # dark/light toggle button
  wordmark.tsx                  # reusable Xelon Market wordmark
lib/
  auth/                         # error mapping + redirect sanitizing
  hooks/                        # useMarketData/useExecution/useAccount + news, calendar, storage, flash
  kyc/                          # shared limits/labels, image stats, browser scanner
  payments/                     # PayHero STK Push service: config, client, validation, repository, callbacks
  services/                     # typed adapters: types.ts, index.ts, demo/, live/
  mock/                         # markets, account, OHLC
  trading/                      # types + pip/margin/P&L math
  supabase/                     # browser/server clients, env, middleware
public/brand/                   # XM mark + Xelon Market hero banner
public/vendor/                  # generated scanner assets (gitignored; built by scripts/prepare-kyc-assets.mjs)
scripts/
  trading-worker.mjs            # Deriv quotes + order processing
  payments-reconciler.mjs       # background missed-callback reconciliation
  kyc-cleanup.mjs               # daily KYC PII retention cleanup
tests/
  payments/                     # Vitest suites and in-memory repository/PayHero fakes
  kyc/                          # KYC helper tests
supabase/
  schema.sql
  manual-deposits.sql
  admin-tools.sql
  fund-flows.sql
  live-trading.sql
  public-market-data.sql
  kyc.sql
  kyc-retention.sql
  payments.sql
  payhero.sql
  nowpayments.sql
  static-crypto-wallets.sql
proxy.ts
```

Design tokens live in `app/globals.css` as HSL CSS variables with light values in `:root` and dark overrides in `.dark`, exposed through `tailwind.config.ts` (`brand`, `panel`, `line`, `loss`, …). The palette is a bold yellow-on-dark trading look: accent `#FFCF01` (black text on yellow, darker gold `#996F00` for brand text in light mode), dark base `#070E20`, panels `#101A31`, light base `#FAFAFA`, negative `#FF5A5A` (dark) / `#D02B2B` (light), text `#F5F7FA` / muted `#8A93A6`, borders `#1C2540`.

---

## Known limitations

- Auth is wired to Supabase through `@supabase/ssr`. Add your project URL and anon/publishable key to `.env.local`, run `supabase/schema.sql` once, and confirm your project's email settings (signup requires email confirmation unless disabled in the Supabase dashboard).
- In `demo` mode, trading state (balance, positions, history, favorites, notification reads) lives in the browser's `localStorage`; it is per-device and resets when site data is cleared. It is not synced across tabs.
- Practice quotes are generated locally per browser tab, so two tabs will not agree on prices. In `live` mode the worker writes one quote per instrument that every browser reads.
- Live execution and pending orders require `supabase/live-trading.sql` and a running worker with fresh quotes (≤20 s old). Without the worker the app shows “Market data is unavailable right now.” Vercel cannot host the worker; run it on the VPS.
- Live candles come from the worker (`public.candles`, re-run `supabase/live-trading.sql` to create the table and widen the interval check for M1/M30) and match the execution feed; weekly (1W) and monthly (1M) bars are aggregated from the stored daily rows in `/api/candles`. Practice mode keeps synthetic candles scaled to the live price. Chart timeframes: 1m, 5m, 15m, 30m, 1h, 4h, 1D, 1W, 1M, shown as a fixed 4-slot strip you drag (or swipe) sideways to reach the rest.
- Volatility 75 (1s) (`1HZ75V`) and Volatility 100 (`R_100`) stream from Deriv like the other synthetics. Volatility 30, 55, 70, 90 and 100 (`VOL_*`) are priced by a deterministic time-based model until Deriv exposes them; their candles are backfilled from the same model.
- Buy actions and Buy chart lines are Lime (`#00FF00`) and Sell actions and Sell chart lines are Red (`#FF0000`), matching MetaTrader 5's "Green on Black" palette, across the order ticket, confirmation dialogs, chart overlays and zoom terminal; spread values are not displayed anywhere in the UI.
- The dashboard chart draws MT5-style horizontal price lines (green Bid `#00FF00`, Red Ask `#FF0000`, no text titles) and has a candle colour palette picker (MT5 Green / Red, Blue / Orange, Black / Red, Violet / Pink, Xelon Gold) persisted in localStorage. The default MT5 palette uses a muted forest-green bull (`#228B22`) and Red `#FF0000` bear candles, down bars and sell lines.
- Zoom opens an MT5-style full-screen trading terminal: Sell/Buy buttons with live Bid/Ask on top, a lot-size stepper with up/down arrows, one-click toggle plus timeframes and palette in the header, the full chart, and a bottom dock with evenly spaced Markets (searchable symbol switcher), Open trades (positions + pending) and History (closed trades); Esc or Exit zoom returns to the dashboard.
- Automated payouts are out of scope; deposits and withdrawals are approved by an admin. KYC is enforced for live withdrawals only after `supabase/kyc.sql` is run and `SUPABASE_SERVICE_ROLE_KEY` is set on the server (required for storing documents and admin document previews); the scanner runs in the browser and its checks are assistive — admin review is the final decision.