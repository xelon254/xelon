-- ---------------------------------------------------------------------------
-- Xelon Market — Static self-managed crypto wallets & manual deposits
-- ---------------------------------------------------------------------------
-- Run after supabase/manual-deposits.sql (needs public.is_admin() and
-- public.balance_logs). Safe to re-run: every statement is idempotent.
--
-- Admins configure wallet addresses, optional QR images, and custom
-- coin/network entries under /admin/crypto. Users enter a USD amount and tap
-- "I have paid"; the transaction hash is optional and any screenshot stays on
-- the user's device (only a boolean flag is stored). An admin confirms the
-- payment and approves the exact USD credit atomically.

-- ---------------------------------------------------------------------------
-- 1. Admin-managed static wallets (built-in and custom coin/network entries)
-- ---------------------------------------------------------------------------
create table if not exists public.crypto_wallets (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (char_length(code) between 1 and 64),
  asset text not null check (char_length(asset) between 1 and 32),
  network text not null check (char_length(network) between 1 and 64),
  address text not null default '' check (
    char_length(btrim(address)) <= 256
  ),
  qr_image text check (
    qr_image is null or char_length(qr_image) <= 600000
  ),
  -- Optional explorer transaction URL prefix (the part before the tx hash).
  explorer_tx_base_url text check (
    explorer_tx_base_url is null
    or char_length(explorer_tx_base_url) between 8 and 300
  ),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

-- Idempotent upgrades for databases created by earlier versions.
alter table public.crypto_wallets alter column address set default '';

alter table public.crypto_wallets
  drop constraint if exists crypto_wallets_address_check;
alter table public.crypto_wallets
  add constraint crypto_wallets_address_check
  check (char_length(btrim(address)) <= 256);

alter table public.crypto_wallets
  add column if not exists explorer_tx_base_url text;
alter table public.crypto_wallets
  drop constraint if exists crypto_wallets_explorer_tx_base_url_check;
alter table public.crypto_wallets
  add constraint crypto_wallets_explorer_tx_base_url_check
  check (
    explorer_tx_base_url is null
    or char_length(explorer_tx_base_url) between 8 and 300
  );

-- Built-in catalog migration: drop USDT BEP-20, move USDC ERC-20 to Polygon.
delete from public.crypto_wallets
 where code = 'usdt_bep20';

update public.crypto_wallets
   set code = 'usdc_polygon',
       asset = 'USDC',
       network = 'POLYGON POS',
       explorer_tx_base_url = 'https://polygonscan.com/tx/',
       updated_at = now()
 where code = 'usdc_erc20'
   and not exists (
     select 1 from public.crypto_wallets w where w.code = 'usdc_polygon'
   );

delete from public.crypto_wallets
 where code = 'usdc_erc20';

update public.crypto_wallets
   set asset = 'USDC',
       network = 'POLYGON POS',
       explorer_tx_base_url = 'https://polygonscan.com/tx/',
       updated_at = now()
 where code = 'usdc_polygon';

update public.crypto_wallets
   set explorer_tx_base_url = 'https://tronscan.org/#/transaction/'
 where code = 'usdt_trc20'
   and (explorer_tx_base_url is null or btrim(explorer_tx_base_url) = '');

update public.crypto_wallets
   set explorer_tx_base_url = 'https://mempool.space/tx/'
 where code = 'btc'
   and (explorer_tx_base_url is null or btrim(explorer_tx_base_url) = '');

-- One wallet per coin/network pair (case-insensitive, trimmed).
create unique index if not exists crypto_wallets_asset_network_key
  on public.crypto_wallets (lower(btrim(asset)), lower(btrim(network)));

alter table public.crypto_wallets enable row level security;

revoke all on table public.crypto_wallets from anon, authenticated;
grant select on table public.crypto_wallets to anon, authenticated;
grant insert, update, delete on table public.crypto_wallets to authenticated;
grant all on table public.crypto_wallets to service_role;

drop policy if exists "Anyone can view enabled crypto wallets" on public.crypto_wallets;
create policy "Anyone can view enabled crypto wallets"
  on public.crypto_wallets
  for select
  to anon, authenticated
  using (enabled);

drop policy if exists "Admins can view all crypto wallets" on public.crypto_wallets;
create policy "Admins can view all crypto wallets"
  on public.crypto_wallets
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "Admins can insert crypto wallets" on public.crypto_wallets;
create policy "Admins can insert crypto wallets"
  on public.crypto_wallets
  for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "Admins can update crypto wallets" on public.crypto_wallets;
create policy "Admins can update crypto wallets"
  on public.crypto_wallets
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Admins can delete crypto wallets" on public.crypto_wallets;
create policy "Admins can delete crypto wallets"
  on public.crypto_wallets
  for delete
  to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 2. User-submitted crypto deposit proofs
-- ---------------------------------------------------------------------------
create table if not exists public.crypto_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade not null,
  wallet_id uuid references public.crypto_wallets (id) on delete set null,
  wallet_code text not null,
  asset text not null,
  network text not null,
  wallet_address text not null,
  -- Snapshot of the wallet's explorer prefix so historical links keep working
  -- even if the wallet is later edited or removed.
  explorer_tx_base_url text check (
    explorer_tx_base_url is null or char_length(explorer_tx_base_url) <= 300
  ),
  -- USD amount requested by the user at submission time.
  amount_usd numeric(14, 2) not null check (amount_usd > 0),
  -- USD credited when approved; starts equal to amount_usd and can be adjusted
  -- by the admin after checking the on-chain transaction.
  credit_amount numeric(14, 2) not null check (credit_amount > 0),
  -- Optional transaction hash; customers can submit without one.
  tx_hash text check (tx_hash is null or tx_hash ~ '^[0-9a-f]{64}$'),
  -- Client-only screenshot flag: image is never uploaded or stored.
  screenshot_attached boolean not null default false,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  rejection_reason text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  admin_id uuid references auth.users (id)
);

alter table public.crypto_deposits
  add column if not exists explorer_tx_base_url text;
alter table public.crypto_deposits
  drop constraint if exists crypto_deposits_explorer_tx_base_url_check;
alter table public.crypto_deposits
  add constraint crypto_deposits_explorer_tx_base_url_check
  check (
    explorer_tx_base_url is null or char_length(explorer_tx_base_url) <= 300
  );

alter table public.crypto_deposits
  add column if not exists screenshot_attached boolean not null default false;

alter table public.crypto_deposits
  alter column tx_hash drop not null;
alter table public.crypto_deposits
  drop constraint if exists crypto_deposits_tx_hash_check;
alter table public.crypto_deposits
  add constraint crypto_deposits_tx_hash_check
  check (tx_hash is null or tx_hash ~ '^[0-9a-f]{64}$');

drop index if exists public.crypto_deposits_tx_hash_key;
create unique index crypto_deposits_tx_hash_key
  on public.crypto_deposits (tx_hash)
  where tx_hash is not null;

create index if not exists crypto_deposits_user_id_created_at_idx
  on public.crypto_deposits (user_id, created_at desc);

create index if not exists crypto_deposits_status_created_at_idx
  on public.crypto_deposits (status, created_at desc);

alter table public.crypto_deposits enable row level security;

revoke all on table public.crypto_deposits from anon, authenticated;
grant select, insert on table public.crypto_deposits to authenticated;
grant all on table public.crypto_deposits to service_role;

drop policy if exists "Users can submit own crypto deposits" on public.crypto_deposits;
create policy "Users can submit own crypto deposits"
  on public.crypto_deposits
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending'
    and credit_amount = amount_usd
    and amount_usd between 5 and 10000
    and rejection_reason is null
    and processed_at is null
    and admin_id is null
    and wallet_id is not null
    and exists (
      select 1
        from public.crypto_wallets w
       where w.id = crypto_deposits.wallet_id
         and w.enabled
         and w.code = crypto_deposits.wallet_code
         and w.asset = crypto_deposits.asset
         and w.network = crypto_deposits.network
         and w.address = crypto_deposits.wallet_address
         and w.explorer_tx_base_url is not distinct from
             crypto_deposits.explorer_tx_base_url
    )
  );

drop policy if exists "Users can view own crypto deposits" on public.crypto_deposits;
create policy "Users can view own crypto deposits"
  on public.crypto_deposits
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Admins can view all crypto deposits" on public.crypto_deposits;
create policy "Admins can view all crypto deposits"
  on public.crypto_deposits
  for select
  to authenticated
  using (public.is_admin());

-- No user update/delete policies: only the decision RPCs change a row.

-- ---------------------------------------------------------------------------
-- 3. Approve (atomic: lock deposit + profile, credit, log, mark approved)
-- ---------------------------------------------------------------------------
create or replace function public.approve_crypto_deposit(
  p_deposit_id uuid,
  p_credit_amount numeric default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deposit public.crypto_deposits%rowtype;
  v_admin uuid := auth.uid();
  v_previous numeric(14, 2);
  v_new numeric(14, 2);
  v_credit numeric(14, 2);
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  select * into v_deposit
    from public.crypto_deposits
   where id = p_deposit_id
   for update;

  if not found then
    raise exception 'Deposit not found.';
  end if;

  if v_deposit.status <> 'pending' then
    raise exception 'Deposit already processed.';
  end if;

  v_credit := round(
    coalesce(p_credit_amount, v_deposit.credit_amount, v_deposit.amount_usd),
    2
  );
  if v_credit is null or v_credit <= 0 then
    raise exception 'Credit amount must be greater than zero.';
  end if;
  if v_credit > 1000000 then
    raise exception 'Credit amount is too large.';
  end if;

  select balance into v_previous
    from public.profiles
   where id = v_deposit.user_id
   for update;

  if not found then
    raise exception 'User profile not found.';
  end if;

  v_new := round(v_previous + v_credit, 2);

  update public.profiles
     set balance = v_new
   where id = v_deposit.user_id;

  insert into public.balance_logs
    (user_id, admin_id, amount, previous_balance, new_balance, reason)
  values
    (v_deposit.user_id, v_admin, v_credit, v_previous, v_new,
     'Crypto deposit ' || v_deposit.asset || ' ' || coalesce(left(v_deposit.tx_hash, 16), 'no tx ref'));

  update public.crypto_deposits
     set status = 'approved',
         credit_amount = v_credit,
         rejection_reason = null,
         processed_at = now(),
         admin_id = v_admin
   where id = v_deposit.id;
end;
$$;

revoke all on function public.approve_crypto_deposit(uuid, numeric) from public, anon;
grant execute on function public.approve_crypto_deposit(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reject
-- ---------------------------------------------------------------------------
create or replace function public.reject_crypto_deposit(
  p_deposit_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := auth.uid();
  v_deposit public.crypto_deposits%rowtype;
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  select * into v_deposit
    from public.crypto_deposits
   where id = p_deposit_id
   for update;

  if not found then
    raise exception 'Deposit not found.';
  end if;

  if v_deposit.status <> 'pending' then
    raise exception 'Deposit already processed.';
  end if;

  update public.crypto_deposits
     set status = 'rejected',
         rejection_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         processed_at = now(),
         admin_id = v_admin
   where id = v_deposit.id;
end;
$$;

revoke all on function public.reject_crypto_deposit(uuid, text) from public, anon;
grant execute on function public.reject_crypto_deposit(uuid, text) to authenticated;
