-- Xelon Market — Supabase schema (Phase 1)
--
-- Run this in the Supabase SQL editor after creating your project.
-- It creates a profiles table, an auto-provisioning trigger, and RLS
-- policies so a user can only read and update their own profile.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  country text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Auto-create a profile row whenever a new auth user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', null)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute procedure public.handle_new_user();

-- No insert/delete policies on purpose: profiles are created by the trigger
-- and removed by the auth.users cascade. Users may only read/update their row.

-- ---------------------------------------------------------------------------
-- Live account state (service adapter layer)
-- ---------------------------------------------------------------------------
-- The live AccountService reads these tables client-side through RLS. The
-- demo adapter keeps using localStorage, so nothing here is required for
-- NEXT_PUBLIC_DATA_MODE=demo.

alter table public.profiles
  add column if not exists balance numeric(14, 2) not null default 0;

-- New accounts start empty: a balance only appears after a real deposit.
-- Existing databases keep the old 10000 default until it is changed here.
alter table public.profiles
  alter column balance set default 0;

-- Clear any leftover starting balance from accounts that never funded. A
-- credited balance is only kept when the account has a completed deposit.
-- Wrapped in a DO block because deposit_intents is created later in this script.
do $$
begin
  if to_regclass('public.deposit_intents') is not null then
    execute $sql$
      update public.profiles p
         set balance = 0
       where p.balance <> 0
         and not exists (
           select 1
             from public.deposit_intents d
            where d.user_id = p.id
              and d.status = 'completed'
         )
    $sql$;
  end if;
end
$$;

create table if not exists public.positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  symbol text not null,
  side text not null check (side in ('buy', 'sell')),
  lots numeric(12, 4) not null check (lots > 0),
  open_price numeric(18, 6) not null,
  stop_loss numeric(18, 6),
  take_profit numeric(18, 6),
  opened_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.positions
  add column if not exists stop_loss numeric(18, 6);
alter table public.positions
  add column if not exists take_profit numeric(18, 6);

create index if not exists positions_user_id_opened_at_idx
  on public.positions (user_id, opened_at desc);

create table if not exists public.trade_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  symbol text not null,
  side text not null check (side in ('buy', 'sell')),
  lots numeric(12, 4) not null check (lots > 0),
  open_price numeric(18, 6) not null,
  opened_at timestamptz not null,
  close_price numeric(18, 6) not null,
  closed_at timestamptz not null default now(),
  realized_pnl numeric(14, 2) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists trade_history_user_id_closed_at_idx
  on public.trade_history (user_id, closed_at desc);

alter table public.positions enable row level security;
alter table public.trade_history enable row level security;

drop policy if exists "Users can view own positions" on public.positions;
create policy "Users can view own positions"
  on public.positions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own positions" on public.positions;
create policy "Users can insert own positions"
  on public.positions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own positions" on public.positions;
create policy "Users can update own positions"
  on public.positions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own positions" on public.positions;
create policy "Users can delete own positions"
  on public.positions
  for delete
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can view own trade history" on public.trade_history;
create policy "Users can view own trade history"
  on public.trade_history
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own trade history" on public.trade_history;
create policy "Users can insert own trade history"
  on public.trade_history
  for insert
  to authenticated
  with check (auth.uid() = user_id);
-- Backfill profiles for accounts created before the trigger existed.
-- The balance column default (0) applies to these rows.
insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- M-Pesa deposits (PayHero STK Push + manual till)
-- ---------------------------------------------------------------------------
-- Server actions insert pending intents; the public callback route (service
-- role) finalizes them and credits profiles.balance. Users can only read
-- their own intents.

create table if not exists public.deposit_intents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade not null,
  invoice_id text unique not null,
  checkout_request_id text,
  provider_reference text,
  amount numeric not null,
  credit_amount numeric,
  phone text not null,
  status text check (status in ('pending','completed','failed','mismatch')) default 'pending' not null,
  mpesa_receipt text,
  failure_reason text,
  created_at timestamptz default now() not null,
  completed_at timestamptz
);

-- KES is what the customer pays; credit_amount is the USD equivalent that
-- lands on profiles.balance. Existing databases need this column added.
alter table public.deposit_intents
  add column if not exists credit_amount numeric;

alter table public.deposit_intents
  add column if not exists provider_reference text;

create index if not exists deposit_intents_checkout_request_id_idx
  on public.deposit_intents (checkout_request_id);

create index if not exists deposit_intents_provider_reference_idx
  on public.deposit_intents (provider_reference);

create index if not exists deposit_intents_user_id_created_at_idx
  on public.deposit_intents (user_id, created_at desc);

alter table public.deposit_intents enable row level security;

drop policy if exists "own deposits - select" on public.deposit_intents;
create policy "own deposits - select"
  on public.deposit_intents
  for select
  using (auth.uid() = user_id);

-- No insert/update policy for authenticated users on purpose: writes happen
-- server-side through the service role (the deposit server action and the
-- callback route), never from the browser.

-- Atomically finalize a deposit: idempotency check, amount check, receipt,
-- and balance credit in one transaction. SECURITY DEFINER so it can write
-- profiles; EXECUTE is revoked from public/anon/authenticated and granted to
-- the service role, so the browser cannot call it.
drop function if exists public.finalize_deposit(text, text, numeric);

create or replace function public.finalize_deposit(
  p_provider_reference text,
  p_invoice_id text,
  p_receipt text,
  p_amount numeric
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent public.deposit_intents%rowtype;
begin
  select *
    into v_intent
    from public.deposit_intents
   where (
           p_provider_reference is not null
           and (
             provider_reference = p_provider_reference
             or checkout_request_id = p_provider_reference
           )
         )
      or (
           p_invoice_id is not null
           and invoice_id = p_invoice_id
         )
   order by
     (
       p_provider_reference is not null
       and (
         provider_reference = p_provider_reference
         or checkout_request_id = p_provider_reference
       )
     ) desc,
     created_at desc
   limit 1
   for update;

  if not found then
    return 'not_found';
  end if;

  if v_intent.status = 'completed' then
    return 'already_completed';
  end if;

  if v_intent.status = 'mismatch' then
    return 'mismatch';
  end if;

  if abs(v_intent.amount - p_amount) > 1 then
    update public.deposit_intents
       set status = 'mismatch',
           failure_reason = 'Callback amount did not match the intent'
     where id = v_intent.id;
    return 'mismatch';
  end if;

  update public.deposit_intents
     set status = 'completed',
         mpesa_receipt = p_receipt,
         provider_reference = coalesce(provider_reference, p_provider_reference),
         failure_reason = null,
         completed_at = now()
   where id = v_intent.id;

  update public.profiles
     set balance = balance + coalesce(v_intent.credit_amount, p_amount)
   where id = v_intent.user_id;

  return 'completed';
end;
$$;

revoke all on function public.finalize_deposit(text, text, text, numeric)
  from public, anon, authenticated;
grant execute on function public.finalize_deposit(text, text, text, numeric)
  to service_role;
