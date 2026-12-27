-- ---------------------------------------------------------------------------
-- Xelon Market — Safaricom Daraja M-Pesa STK Push payments
-- ---------------------------------------------------------------------------
-- Run after supabase/schema.sql:
--   docker exec -i supabase-db psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 < supabase/payments.sql
-- Safe to re-run: every statement is idempotent.

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  merchant_request_id text,
  checkout_request_id text,
  phone text not null check (phone ~ '^254[17][0-9]{8}$'),
  amount integer not null check (amount >= 1 and amount <= 250000),
  account_ref text not null check (char_length(account_ref) between 1 and 64),
  description text not null check (char_length(description) between 1 and 200),
  status text not null default 'PENDING'
    check (status in ('PENDING', 'SUCCESS', 'FAILED', 'CANCELLED')),
  result_code integer,
  result_desc text,
  mpesa_receipt text,
  raw_callback jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists payments_checkout_request_id_key
  on public.payments (checkout_request_id);

create index if not exists payments_status_created_at_idx
  on public.payments (status, created_at);

create index if not exists payments_user_id_created_at_idx
  on public.payments (user_id, created_at desc);

create table if not exists public.idempotency_keys (
  key text primary key check (char_length(key) between 1 and 200),
  request_hash text not null,
  payment_id uuid not null references public.payments (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists idempotency_keys_payment_id_idx
  on public.idempotency_keys (payment_id);

create table if not exists public.callback_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments (id) on delete set null,
  checkout_request_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists callback_events_checkout_request_id_idx
  on public.callback_events (checkout_request_id);

create index if not exists callback_events_payment_id_idx
  on public.callback_events (payment_id);

-- Writes happen only from server-side routes using the service role. The
-- browser never reads or writes these tables directly.
alter table public.payments enable row level security;
alter table public.idempotency_keys enable row level security;
alter table public.callback_events enable row level security;

revoke all on table public.payments from public, anon, authenticated;
revoke all on table public.idempotency_keys from public, anon, authenticated;
revoke all on table public.callback_events from public, anon, authenticated;

grant select, insert, update, delete on table public.payments to service_role;
grant select, insert, update, delete on table public.idempotency_keys to service_role;
grant select, insert, update, delete on table public.callback_events to service_role;
