# Xelon Market

**Trade the world's markets.**

A production trading platform for forex, metals, crypto, and synthetic indices. Built with Next.js App Router, TypeScript, Tailwind CSS, and Supabase. Live accounts are Supabase-backed with server-side execution; a Practice account runs entirely in the browser with virtual funds.

> **Risk notice.** Trading on margin carries a high level of risk and you can lose more than you deposit. Quotes are indicative and orders may fill at a different price.

---

## Quick start

Requires Node.js 20+.

```bash
npm install
cp .env.local.example .env.local   # then fill in your Supabase values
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
| Prices, spreads, 24h changes | **Live** — written to `market_quotes` by `scripts/trading-worker.mjs` from the Deriv tick stream. Volatility indices without a Deriv feed (`VOL_30`, `VOL_55`, `VOL_70`, `VOL_80`, `VOL_88`, `VOL_90`) are priced by [`lib/mock/simulated.mjs`](lib/mock/simulated.mjs), evaluated identically in the worker and the browser. Practice mode uses the local random walk in [`lib/services/demo/market-data.ts`](lib/services/demo/market-data.ts). |
| Candlestick history | **Live** — OHLC aggregated by `scripts/trading-worker.mjs` from the same Deriv ticks that price executions (`public.candles`), served by `app/api/candles/route.ts`. Practice mode uses the deterministic generator in [`lib/mock/ohlc.ts`](lib/mock/ohlc.ts). |
| Account balance, margin, equity, P&L | **Live**: `profiles.balance`, `positions`, `trade_history`, and `pending_orders` in Supabase, updated only by security-definer RPCs. **Practice**: localStorage starting at $100,000. |
| Watchlist, notifications | **Stateful** — favorites and notification read state persist per browser |
| Quick Trade | **Real execution** — live orders call `open_live_position`; margin is checked server-side, the fill price comes from the latest stored quote, and live order placement requires approved KYC. Practice orders fill locally. |
| Close position | **Real** — live closes call `close_live_position`, which settles P&L and credits the balance in one transaction. |
| Deposit / Withdraw | **Live**: manual till deposits approved by an admin, plus M-Pesa STK Push when `ZETUPAY_SECRET_KEY` is configured; withdrawals require an approved KYC check and are paid out after admin approval. **Practice**: simulated. |
| Google / Apple sign-in | **UI only** — buttons show a "coming soon" toast; OAuth flows are out of scope |
| Markets, Wallet, History, Settings pages | **Implemented** — live quotes, funding, closed-trade log, profile/theme/notification preferences |
| Contact form | **Real validation** — server action; delivers to `support.xelonmarkets@xelonmarkets.tech` through Resend when `RESEND_API_KEY` is set |
| Admin | **Implemented** — manual deposit/withdrawal approvals, KYC review (`/admin/kyc`), user management, audited balance adjustments at `/admin`. |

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
| `live` (production) | `market_quotes` table, streamed by `scripts/trading-worker.mjs`; falls back to the practice stream in the browser only if the table is stale | Supabase `profiles.balance`, `positions`, `trade_history`, `pending_orders` for `auth.uid()` | Server-side RPCs: market and pending orders, TP/SL, stop-out at 50% margin level | Manual till deposits and ZetuPay M-Pesa STK Push (when configured); withdrawals after admin approval |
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

## M-Pesa deposits (ZetuPay STK Push)

Live mode supports real M-Pesa STK Push deposits through **ZetuPay** (a Kenyan M-Pesa gateway). ZetuPay handles the Safaricom STK prompt; this app creates a pending deposit, asks ZetuPay to push the prompt, then credits the wallet when ZetuPay confirms payment (webhook + status polling fallback). Demo mode is untouched.

### Flow

1. The deposit modal (live mode, Deposit tab) defaults to **Instant STK Push** and collects a Kenyan phone number and an amount in KES (minimum **$5** / KES 645 at the default 129 rate, rounded up so it never credits less than $5). **Manual Till Deposit** remains available as the alternative.
2. [`initiateDeposit`](app/actions/mpesa.ts) validates the phone/amount, rate-limits, inserts a pending row into `deposit_intents`, and calls ZetuPay `POST /api/v1/payment/stk-push` with `{ amount, phoneNumber, reference }` (our invoice id, also sent as the `Idempotency-Key` header) and `identifier` = user id. The API authenticates with `Authorization: Bearer <ZETUPAY_SECRET_KEY>` against `https://pay.zetupay.co.ke`, and returns a `paymentKey` which is stored in `deposit_intents.checkout_request_id`.
3. ZetuPay POSTs successful payments to `/api/mpesa/callback` ([`app/api/mpesa/callback/route.ts`](app/api/mpesa/callback/route.ts)), configured once in the ZetuPay dashboard under **Developers → Transaction Callback Endpoints**. The route verifies the `x-zetupay-signature` header (`t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">` keyed with the wallet's live Secret Key; timestamps older than 5 minutes or invalid signatures get `401`), ignores subscription events and non-success statuses, matches `reference` to `deposit_intents.invoice_id`, and calls `finalize_deposit` — a security-definer function that marks the intent completed and credits `profiles.balance` in one transaction.
4. While waiting, the modal polls `checkDepositStatus` every 2 seconds (up to 60s). The status action also does a safe fallback lookup via ZetuPay `GET /api/v1/payment/stk-push/{paymentKey}` and finalizes if the webhook was missed. Failed, cancelled or expired prompts never send a webhook, so polling is how the modal shows the M-Pesa failure reason (e.g. cancelled prompt, insufficient balance, wrong PIN).

### Where to put your ZetuPay keys

| Variable | Where to get it |
| --- | --- |
| `ZETUPAY_SECRET_KEY` | ZetuPay dashboard -> your wallet Secret Key (`sk_live_...` or `sk_test_...`, server-only). Sent as `Authorization: Bearer`. Test keys still send real M-Pesa prompts; responses are only labelled `environment: "test"`. |
| `ZETUPAY_WEBHOOK_SECRET` | Optional. ZetuPay signs payment webhooks with the wallet's **live** Secret Key even when requests use a test key, so set this to the live key only while `ZETUPAY_SECRET_KEY` holds a test key. |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` locally, your HTTPS URL when deployed |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase -> Project Settings -> API -> `service_role` (server-only) |
| `NEXT_PUBLIC_USD_KES_RATE` | Fixed USD->KES rate for crediting deposits and dual display (default `129`) |
| `NEXT_PUBLIC_MPESA_TILL_NUMBER` | Your buy-goods Till number, shown in the Manual Till Deposit form |

**Webhook setup:** in the ZetuPay dashboard **Developers** page, add `https://YOUR_DOMAIN/api/mpesa/callback` under **Transaction Callback Endpoints**. There is no per-request callback URL field. ZetuPay cannot reach localhost — use a public tunnel (e.g. ngrok) for local testing.

**Notes:** customers pay in KES; the wallet balance is USD. Each deposit stores the KES amount and credits `KES / NEXT_PUBLIC_USD_KES_RATE` (rounded to cents) to `profiles.balance`. The legacy Daraja `MPESA_*` env vars and `lib/mpesa/client.ts` are kept only as reference; the active STK flow lives in [`lib/zetupay/client.ts`](lib/zetupay/client.ts), [`app/actions/mpesa.ts`](app/actions/mpesa.ts) and [`app/api/mpesa/callback/route.ts`](app/api/mpesa/callback/route.ts).

### Manual till deposits (admin approval)

The live deposit modal has two modes: **Instant STK Push** (ZetuPay, active when `ZETUPAY_SECRET_KEY` is set) and **Manual Till Deposit**:

1. The customer sends money to the till (`NEXT_PUBLIC_MPESA_TILL_NUMBER`, account name “Malihub Enterprises”), then submits the amount and the M-Pesa receipt code in the deposit modal.
2. [`submitManualDeposit`](app/actions/manual-deposit.ts) normalizes the code (uppercase, spaces removed), requires 8–12 letters/digits, and inserts a `pending` row in `manual_deposits`. The receipt column is unique, so a code can only be used once — duplicates get “This receipt code has already been used.”
3. An admin opens `/admin/deposits`, matches the code against the till statement, and approves or rejects it with a preset reason (for example “Amount received differs from the amount entered”).
4. Approving calls `approve_manual_deposit`, which locks the deposit and profile rows, credits the USD equivalent of the KES amount, writes a `balance_logs` row, and marks the deposit approved — all in one transaction.
5. Rejected deposits appear in the wallet with the reason and a **Resend for approval** button (`resend_manual_deposit` puts the same row back in the queue). Pending and rejected requests also appear in the notifications panel, and the footer watcher shows a one-off toast when a request is approved or rejected.

Run [`supabase/manual-deposits.sql`](supabase/manual-deposits.sql) once in the Supabase SQL editor (after `schema.sql`). It adds `profiles.is_admin`, `profiles.email`, the `manual_deposits` and `balance_logs` tables, RLS policies, and the two RPCs.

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
4. Admins review submissions at `/admin/kyc`, open the ID photos through `/api/admin/kyc/[id]/kind` (admin-checked, `Cache-Control: private, no-store`), see the client and server check results, and approve or reject with a preset reason and optional note. Rejected users see the reason on the Verification page and can resubmit. Approving deletes the stored JPEGs automatically; rejected submissions can be purged with **Delete files**, and a user's older documents are deleted when they resubmit. The submission record (hashes, checks, review metadata) is kept.
5. [`review_kyc_submission`](supabase/kyc.sql) updates the submission and `profiles.kyc_status` / `kyc_reason` / `kyc_reviewed_at` in one transaction (and removes `kyc_documents` on approval). The `withdrawal_requests` insert policy calls `has_approved_kyc()`, so withdrawals are also blocked at the database level, not just in the UI. The live trading RPCs call `has_approved_kyc()` too, so opening or modifying live orders is blocked until approval while closing positions, SL/TP, and cancelling pending orders remain available.

Run [`supabase/kyc.sql`](supabase/kyc.sql) once (before `live-trading.sql`, since the trading RPCs depend on `has_approved_kyc()`; after `fund-flows.sql`, and re-run it if `fund-flows.sql` is re-run, because that file recreates the withdrawal policies). It adds the profile KYC columns and a trigger that only lets admins change them, `kyc_submissions`, `kyc_documents`, `has_approved_kyc()`, and the `review_kyc_submission` RPC. Documents live in Postgres because this self-hosted stack does not run the Supabase Storage service. Set `SUPABASE_SERVICE_ROLE_KEY` on the server (already required for admin user tools) for uploads and document previews. After pulling this feature, run `npm install` to install the scanner packages (`tesseract.js`, `@tesseract.js-data/eng`, `@vladmandic/face-api`, `jpeg-js`).

Put real values in `.env.local` (gitignored). In production, add the same variables under Vercel → Project → Settings → Environment Variables. Never prefix the service-role key with `NEXT_PUBLIC_`.

Run the `deposit_intents` table and `finalize_deposit` function from `supabase/schema.sql` before the first live deposit. The file is idempotent; re-run it after pulling schema changes (it adds `deposit_intents.credit_amount`).

### Deploying to a VPS with xelonmarkets.tech

The app and the price worker run on the same VPS. The app listens on `127.0.0.1:3000`; nginx terminates TLS for `xelonmarkets.tech` and proxies to it.

1. **DNS** — at your registrar, point the apex `A` record to the VPS IP (`191.215.47.158`) and create a `www` `CNAME` (or `A`) for the same host. Wait for propagation before requesting the certificate.
2. **SSL** — `sudo certbot --nginx -d xelonmarkets.tech -d www.xelonmarkets.tech --redirect`.
3. **nginx** — set `server_name xelonmarkets.tech www.xelonmarkets.tech;` and proxy `/` to `http://127.0.0.1:3000` with `proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;`. Add `client_max_body_size 24m;` so three KYC photos (up to 8 MB each) can be uploaded. Reload with `sudo nginx -t && sudo systemctl reload nginx`.
4. **Environment** — on the VPS set `NEXT_PUBLIC_APP_URL=https://xelonmarkets.tech`, `NEXT_PUBLIC_DATA_MODE=live`, the Supabase keys, `SUPABASE_SERVICE_ROLE_KEY` (the worker needs it too), and `ZETUPAY_SECRET_KEY` (plus `ZETUPAY_WEBHOOK_SECRET` only while using a test key). Rebuild after changing `NEXT_PUBLIC_*` values, then `pm2 restart xelon-app --update-env`.
5. **Supabase Auth** — set Site URL to `https://xelonmarkets.tech` and add `https://xelonmarkets.tech/auth/callback` to Redirect URLs.
6. **Email** — verify `xelonmarkets.tech` in Resend, then set `CONTACT_FROM_EMAIL="Xelon Market <support.xelonmarkets@xelonmarkets.tech>"` and keep `CONTACT_TO_EMAIL=support.xelonmarkets@xelonmarkets.tech`. Add the Resend DNS records (SPF/DKIM) at the same registrar.
7. **Processes** — `pm2 start npm --name xelon-app -- start` for the web app and `pm2 start scripts/trading-worker.mjs --name xelon-worker --update-env` for quotes and order processing; `pm2 save`.

### Deploying to Vercel

Add these under Vercel → Project → Settings → Environment Variables (Production and Preview), then redeploy:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable / anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only secret key (never `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_DATA_MODE` | `live` (or `demo`) |
| `ZETUPAY_SECRET_KEY` | Wallet Secret Key sent as `Authorization: Bearer` (`sk_live_...`); add `ZETUPAY_WEBHOOK_SECRET` only if this is a test key |
| `NEXT_PUBLIC_APP_URL` | `https://your-domain` |
| `NEXT_PUBLIC_USD_KES_RATE` | `129` (or your rate) |
| `NEXT_PUBLIC_MPESA_TILL_NUMBER` | Your till number for manual deposits |
| `RESEND_API_KEY`, `CONTACT_FROM_EMAIL`, `CONTACT_TO_EMAIL` | Contact form delivery |

- `NEXT_PUBLIC_APP_URL` can be omitted on Vercel: the callback URL then derives from `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`. Set it explicitly when you use a custom domain.
- ZetuPay must be able to reach `/api/mpesa/callback` over public HTTPS. Disable Vercel **Deployment Protection** for the domain you test — protected deployments answer `401` and webhook deliveries fail.
- Add the deployed origin to Supabase → Authentication → URL Configuration (Site URL and Redirect URLs) so email links point at the right domain.
- Redeploy after changing any `NEXT_PUBLIC_*` variable: those are inlined at build time.

### Testing ZetuPay

- ZetuPay has no sandbox: both `sk_test_...` and `sk_live_...` keys send real M-Pesa prompts. Test keys only label API responses with `environment: "test"`.
- The webhook URL is set once in the ZetuPay dashboard **Developers → Transaction Callback Endpoints**. ZetuPay cannot reach localhost, so start a tunnel (e.g. `ngrok http 3000`) and register its HTTPS URL plus `/api/mpesa/callback`, or test on the VPS domain.
- Payment webhooks are signed with the wallet's **live** Secret Key even when API calls use a test key. If `ZETUPAY_SECRET_KEY` is `sk_test_...`, also set `ZETUPAY_WEBHOOK_SECRET` to the live key so signatures verify.
- Watch the server logs: the callback logs `[zetupay] <reference> -> <outcome>` (`completed`, `already_completed`, `mismatch`) — never full phone numbers or credentials.

### Switching to production

1. Replace `ZETUPAY_SECRET_KEY` with the wallet's live key (`sk_live_...`) and remove `ZETUPAY_WEBHOOK_SECRET` if it was only used with a test key.
2. Confirm `https://xelonmarkets.tech/api/mpesa/callback` is listed under **Developers → Transaction Callback Endpoints** in the ZetuPay dashboard and that the wallet has service tokens/plan active (HTTP `402` means no tokens/plan).
3. Update `NEXT_PUBLIC_APP_URL` to the deployed HTTPS origin, restart PM2, and make a small real deposit to confirm the webhook lands and the intent reaches `completed`.

### Rotating the webhook secret without downtime

Payment webhooks are verified with the wallet's live Secret Key (`sk_live_...`). Rotate the key in the ZetuPay dashboard, update `ZETUPAY_SECRET_KEY` (or `ZETUPAY_WEBHOOK_SECRET`) on the server, and restart PM2 promptly. Webhooks signed with the old key fail verification with `401` during the window; ZetuPay retries deliveries for ~30s, 2m, 10m, 30m and 60m, and any pending intent can still be reconciled by the modal's status-polling fallback (`GET /api/v1/payment/stk-push/{paymentKey}`).

### Security notes

- The callback is public. Protections: `x-zetupay-signature` HMAC-SHA256 over `<t>.<raw body>` with a 5-minute timestamp window (constant-time comparison; invalid returns `401`), the `deposit_intents` idempotency check, and `finalize_deposit`'s amount check.
- `finalize_deposit` is `security definer` with `EXECUTE` revoked from `anon`/`authenticated` — only the service role (server) can credit balances.
- Deposit attempts are rate limited to 3 per user per 10 minutes in memory; move this to Upstash Redis (or similar) before production.
- No component imports `lib/mpesa/**` or `lib/zetupay/**`; only the server action and the callback route do.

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
  api/candles/route.ts          # serves worker-built candles from Postgres
  auth/callback/route.ts        # PKCE code + token_hash exchange
  auth/signout/route.ts         # POST sign-out, clears session cookies
  dashboard/                    # protected shell + overview/markets/wallet/history/settings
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
  services/                     # typed adapters: types.ts, index.ts, demo/, live/
  mock/                         # markets, account, OHLC
  trading/                      # types + pip/margin/P&L math
  supabase/                     # browser/server clients, env, middleware
public/brand/                   # XM mark + Xelon Market hero banner
public/vendor/                  # generated scanner assets (gitignored; built by scripts/prepare-kyc-assets.mjs)
supabase/
  schema.sql
  manual-deposits.sql
  admin-tools.sql
  fund-flows.sql
  live-trading.sql
  kyc.sql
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
- Volatility 75 (1s) (`1HZ75V`) streams from Deriv like the other synthetics. Volatility 30, 55, 70, 80, 88 and 90 (`VOL_*`) are priced by a deterministic time-based model until Deriv exposes them; their candles are backfilled from the same model.
- Buy actions and Buy chart lines are Lime (`#00FF00`) and Sell actions and Sell chart lines are Red (`#FF0000`), matching MetaTrader 5's "Green on Black" palette, across the order ticket, confirmation dialogs, chart overlays and zoom terminal; spread values are not displayed anywhere in the UI.
- The dashboard chart draws MT5-style horizontal price lines (LightSlateGray Bid `#778899`, Red Ask `#FF0000`, no text titles) and has a candle colour palette picker (MT5 Green / Red, Blue / Orange, Black / Red, Violet / Pink, Xelon Gold) persisted in localStorage. The default MT5 palette uses MetaTrader 5's exact "Green on Black" values: Lime `#00FF00` bull candles, up bars and buy lines, Red `#FF0000` bear candles, down bars, sell lines and stop levels.
- Zoom opens an MT5-style full-screen trading terminal: Sell/Buy buttons with live Bid/Ask on top, a lot-size stepper with up/down arrows, one-click toggle plus timeframes and palette in the header, the full chart, and a bottom dock with evenly spaced Markets (searchable symbol switcher), Open trades (positions + pending) and History (closed trades); Esc or Exit zoom returns to the dashboard.
- Automated payouts are out of scope; deposits and withdrawals are approved by an admin. KYC is enforced for live withdrawals only after `supabase/kyc.sql` is run and `SUPABASE_SERVICE_ROLE_KEY` is set on the server (required for storing documents and admin document previews); the scanner runs in the browser and its checks are assistive — admin review is the final decision.