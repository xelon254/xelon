-- ---------------------------------------------------------------------------
-- Xelon Market — NOWPayments crypto deposits (server-side direct payments)
-- ---------------------------------------------------------------------------
-- Run after supabase/schema.sql (and supabase/manual-deposits.sql for
-- balance_logs):
--   docker exec -i supabase-db psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 < supabase/nowpayments.sql
-- Safe to re-run: every statement is idempotent.

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique check (char_length(order_id) between 1 and 100),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null default 'nowpayments' check (provider = 'nowpayments'),
  status text not null default 'pending'
    check (status in (
      'pending',
      'paid',
      'partially_paid',
      'review',
      'failed',
      'expired',
      'refunded',
      'cancelled'
    )),
  provider_status text,
  price_amount numeric(14, 2) not null check (price_amount > 0),
  price_currency text not null default 'usd' check (price_currency = 'usd'),
  expected_amount numeric(30, 12)
    check (expected_amount is null or expected_amount > 0),
  pay_currency text not null,
  payment_id text unique,
  pay_address text,
  valid_until timestamptz,
  actually_paid numeric(30, 12),
  actually_paid_at_fiat numeric(14, 2),
  outcome_amount numeric(30, 12),
  outcome_currency text,
  credited_amount numeric(14, 2),
  credited_at timestamptz,
  review_reason text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists orders_user_id_created_at_idx
  on public.orders (user_id, created_at desc);

create index if not exists orders_status_created_at_idx
  on public.orders (status, created_at);

create index if not exists orders_payment_id_idx
  on public.orders (payment_id);

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'nowpayments' check (provider = 'nowpayments'),
  idempotency_key text not null unique,
  payment_id text,
  order_id text,
  payment_status text,
  raw_payload_hash text not null,
  payload jsonb not null,
  outcome text,
  processing_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists webhook_events_payment_id_idx
  on public.webhook_events (payment_id);

create index if not exists webhook_events_order_id_idx
  on public.webhook_events (order_id);

create index if not exists webhook_events_received_at_idx
  on public.webhook_events (received_at desc);

-- Writes happen only from server-side routes using the service role. The
-- browser may read only its own order history; no insert/update/delete policy
-- exists for authenticated users.
alter table public.orders enable row level security;
alter table public.webhook_events enable row level security;

revoke all on table public.orders from public, anon, authenticated;
revoke all on table public.webhook_events from public, anon, authenticated;

drop policy if exists "own orders - select" on public.orders;
create policy "own orders - select"
  on public.orders
  for select
  to authenticated
  using (auth.uid() = user_id);

grant select on table public.orders to authenticated;
grant select, insert, update, delete on table public.orders to service_role;
grant select, insert, update, delete on table public.webhook_events to service_role;

-- Atomically mark a finished crypto order paid and credit the USD balance
-- once. The order row is locked FOR UPDATE, expected_amount is compared
-- exactly against actually_paid, and a duplicate/late call for an already
-- paid order returns 'already_paid' without crediting again.
create or replace function public.fulfill_crypto_order(
  p_order_id text,
  p_payment_id text,
  p_provider_status text,
  p_actually_paid numeric,
  p_actually_paid_at_fiat numeric default null,
  p_outcome_amount numeric default null,
  p_outcome_currency text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_previous numeric(14, 2);
  v_new numeric(14, 2);
begin
  select *
    into v_order
    from public.orders
   where order_id = p_order_id
   for update;

  if not found then
    return 'not_found';
  end if;

  if v_order.payment_id is null or v_order.payment_id <> p_payment_id then
    return 'payment_mismatch';
  end if;

  if v_order.status = 'paid' then
    return 'already_paid';
  end if;

  if v_order.status in ('review', 'failed', 'expired', 'refunded', 'cancelled') then
    return 'not_payable';
  end if;

  if p_provider_status <> 'finished' then
    return 'not_finished';
  end if;

  if v_order.expected_amount is null then
    update public.orders
       set status = 'review',
           provider_status = p_provider_status,
           actually_paid = p_actually_paid,
           updated_at = now(),
           review_reason = 'missing_expected_amount'
     where id = v_order.id;
    return 'amount_mismatch';
  end if;

  if p_actually_paid is null or p_actually_paid <> v_order.expected_amount then
    update public.orders
       set status = 'review',
           provider_status = p_provider_status,
           actually_paid = p_actually_paid,
           actually_paid_at_fiat = coalesce(
             p_actually_paid_at_fiat,
             actually_paid_at_fiat
           ),
           outcome_amount = coalesce(p_outcome_amount, outcome_amount),
           outcome_currency = coalesce(p_outcome_currency, outcome_currency),
           updated_at = now(),
           review_reason = case
             when p_actually_paid is not null
               and p_actually_paid < v_order.expected_amount
               then 'underpayment'
             else 'amount_mismatch'
           end
     where id = v_order.id;
    return 'amount_mismatch';
  end if;

  select balance
    into v_previous
    from public.profiles
   where id = v_order.user_id
   for update;

  if not found then
    return 'profile_missing';
  end if;

  v_new := v_previous + v_order.price_amount;

  update public.profiles
     set balance = v_new
   where id = v_order.user_id;

  update public.orders
     set status = 'paid',
         provider_status = p_provider_status,
         actually_paid = p_actually_paid,
         actually_paid_at_fiat = coalesce(
           p_actually_paid_at_fiat,
           actually_paid_at_fiat
         ),
         outcome_amount = coalesce(p_outcome_amount, outcome_amount),
         outcome_currency = coalesce(p_outcome_currency, outcome_currency),
         credited_amount = v_order.price_amount,
         credited_at = now(),
         paid_at = now(),
         review_reason = null,
         failure_reason = null,
         updated_at = now()
   where id = v_order.id;

  if to_regclass('public.balance_logs') is not null then
    insert into public.balance_logs
      (user_id, admin_id, amount, previous_balance, new_balance, reason)
    values
      (v_order.user_id, null, v_order.price_amount, v_previous, v_new,
       'Crypto deposit ' || v_order.order_id);
  end if;

  return 'paid';
end;
$$;

revoke all on function public.fulfill_crypto_order(
  text, text, text, numeric, numeric, numeric, text
) from public, anon, authenticated;
grant execute on function public.fulfill_crypto_order(
  text, text, text, numeric, numeric, numeric, text
) to service_role;
