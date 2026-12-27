-- Xelon Market — live trading engine
--
-- Run in the Supabase SQL editor after schema.sql, manual-deposits.sql,
-- admin-tools.sql, fund-flows.sql and kyc.sql. Everything here is idempotent.
--
-- Model: orders are CFD positions on the account's USD balance. Prices come
-- from the market_quotes table, written every ~2s by scripts/trading-worker.mjs
-- from the Deriv tick stream. All price, margin and settlement logic lives in
-- SECURITY DEFINER functions so a browser cannot bypass it by calling the REST
-- API directly.

-- ---------------------------------------------------------------------------
-- Instrument reference data (authority for contract size and precision)
-- ---------------------------------------------------------------------------

create table if not exists public.instruments (
  symbol text primary key,
  name text not null,
  category text not null check (category in ('Forex','Metals','Crypto','Synthetics')),
  contract_size numeric not null check (contract_size > 0),
  precision integer not null default 5,
  spread numeric not null default 0,
  pip_size numeric not null default 0.0001
);

insert into public.instruments (symbol, name, category, contract_size, precision, spread, pip_size) values
  ('EURUSD', 'Euro / US Dollar', 'Forex', 100000, 5, 0, 0.0001),
  ('GBPUSD', 'Pound / US Dollar', 'Forex', 100000, 5, 0, 0.0001),
  ('USDJPY', 'US Dollar / Yen', 'Forex', 100000, 3, 0, 0.01),
  ('AUDUSD', 'Australian Dollar / US Dollar', 'Forex', 100000, 5, 0, 0.0001),
  ('USDCAD', 'US Dollar / Canadian Dollar', 'Forex', 100000, 5, 0, 0.0001),
  ('USDCHF', 'US Dollar / Swiss Franc', 'Forex', 100000, 5, 0, 0.0001),
  ('NZDUSD', 'New Zealand Dollar / US Dollar', 'Forex', 100000, 5, 0, 0.0001),
  ('EURGBP', 'Euro / Pound', 'Forex', 100000, 5, 0, 0.0001),
  ('EURJPY', 'Euro / Yen', 'Forex', 100000, 3, 0, 0.01),
  ('GBPJPY', 'Pound / Yen', 'Forex', 100000, 3, 0, 0.01),
  ('XAUUSD', 'Gold / US Dollar', 'Metals', 100, 2, 0, 0.1),
  ('XAGUSD', 'Silver / US Dollar', 'Metals', 100, 3, 0, 0.01),
  ('BTCUSD', 'Bitcoin / US Dollar', 'Crypto', 1, 2, 0, 1),
  ('ETHUSD', 'Ethereum / US Dollar', 'Crypto', 1, 2, 0, 0.1),
  ('R_10', 'Volatility 10 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('R_25', 'Volatility 25 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('R_50', 'Volatility 50 Index', 'Synthetics', 1, 3, 0, 0.001),
  ('R_75', 'Volatility 75 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('1HZ75V', 'Volatility 75 (1s) Index', 'Synthetics', 1, 2, 0, 0.01),
  ('R_100', 'Volatility 100 (Live) Index', 'Synthetics', 1, 2, 0, 0.01),
  ('VOL_30', 'Volatility 30 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('VOL_55', 'Volatility 55 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('VOL_70', 'Volatility 70 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('VOL_90', 'Volatility 90 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('VOL_100', 'Volatility 100 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('BOOM1000', 'Boom 1000 Index', 'Synthetics', 1, 2, 0, 0.01),
  ('CRASH500', 'Crash 500 Index', 'Synthetics', 1, 2, 0, 0.01)
on conflict (symbol) do update set
  name = excluded.name,
  category = excluded.category,
  contract_size = excluded.contract_size,
  precision = excluded.precision,
  spread = excluded.spread,
  pip_size = excluded.pip_size;

alter table public.instruments enable row level security;

drop policy if exists "Read instruments" on public.instruments;
create policy "Read instruments"
  on public.instruments
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Latest quotes written by the trading worker
-- ---------------------------------------------------------------------------

create table if not exists public.market_quotes (
  symbol text primary key references public.instruments (symbol) on delete cascade,
  bid numeric not null check (bid > 0),
  ask numeric not null check (ask > 0),
  change_pct numeric not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.market_quotes enable row level security;

drop policy if exists "Read quotes" on public.market_quotes;
create policy "Read quotes"
  on public.market_quotes
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Candles aggregated by the trading worker from the same ticks that price
-- executions. The chart reads this table, so it always matches fills.
-- ---------------------------------------------------------------------------

create table if not exists public.candles (
  symbol text not null references public.instruments (symbol) on delete cascade,
  interval text not null check (interval in ('M1','M5','M15','M30','H1','H4','D')),
  open_time timestamptz not null,
  open numeric not null,
  high numeric not null,
  low numeric not null,
  close numeric not null,
  primary key (symbol, interval, open_time)
);

-- Widen the interval check on existing databases (weekly/monthly are derived
-- in /api/candles from the daily rows).
alter table public.candles drop constraint if exists candles_interval_check;
alter table public.candles
  add constraint candles_interval_check
  check (interval in ('M1','M5','M15','M30','H1','H4','D'));

alter table public.candles enable row level security;

drop policy if exists "Read candles" on public.candles;
create policy "Read candles"
  on public.candles
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Position / history extensions
-- ---------------------------------------------------------------------------

alter table public.positions
  add column if not exists leverage numeric not null default 100;
alter table public.positions
  add column if not exists used_margin numeric not null default 0;
alter table public.positions
  add column if not exists contract_size numeric not null default 1;

alter table public.trade_history
  add column if not exists close_reason text;

create table if not exists public.pending_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  symbol text not null references public.instruments (symbol),
  type text not null check (type in (
    'buy_limit','sell_limit','buy_stop','sell_stop','buy_stop_limit','sell_stop_limit'
  )),
  lots numeric(12, 4) not null check (lots > 0),
  trigger_price numeric(18, 6) not null,
  limit_price numeric(18, 6),
  stop_loss numeric(18, 6),
  take_profit numeric(18, 6),
  leverage numeric not null default 100,
  contract_size numeric not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists pending_orders_user_id_created_at_idx
  on public.pending_orders (user_id, created_at desc);

alter table public.pending_orders enable row level security;

drop policy if exists "Users can view own pending orders" on public.pending_orders;
create policy "Users can view own pending orders"
  on public.pending_orders
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Retire instruments that are no longer listed. Skip any that still have a
-- pending order referencing them so the foreign key never breaks the script.
delete from public.instruments
 where symbol in ('VOL_80', 'VOL_88')
   and not exists (
     select 1 from public.pending_orders po
      where po.symbol = public.instruments.symbol
   );

-- ---------------------------------------------------------------------------
-- Lock down direct writes: trading state can only change through the RPCs
-- below (security definer). Without this, a browser could insert positions or
-- credit its own balance through the REST API.
-- ---------------------------------------------------------------------------

revoke insert, update, delete on table public.positions from anon, authenticated;
revoke insert, update, delete on table public.trade_history from anon, authenticated;
revoke insert, update, delete on table public.pending_orders from anon, authenticated;

drop policy if exists "Users can insert own positions" on public.positions;
drop policy if exists "Users can update own positions" on public.positions;
drop policy if exists "Users can delete own positions" on public.positions;
drop policy if exists "Users can insert own trade history" on public.trade_history;

revoke update on table public.profiles from anon, authenticated;
grant update (full_name, country) on table public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Latest quote, or an exception when the worker is down or the market is idle.
create or replace function public._fresh_quote(p_symbol text)
returns public.market_quotes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quote public.market_quotes;
begin
  select *
    into v_quote
    from public.market_quotes
   where symbol = p_symbol
     and updated_at > now() - interval '20 seconds';

  if not found then
    raise exception 'Market data is unavailable right now. Try again in a moment.';
  end if;

  return v_quote;
end;
$$;

revoke all on function public._fresh_quote(text) from public, anon, authenticated;

-- USD value of one unit of an instrument's quote currency. Balances are in
-- USD, so P/L and margin on JPY/GBP/EUR-quoted pairs must be converted before
-- they are credited or compared.
create or replace function public._quote_to_usd(p_symbol text)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category text;
  v_quote text;
  v_rate numeric;
begin
  select category into v_category from public.instruments where symbol = p_symbol;
  if v_category is null then
    raise exception 'Unknown instrument.';
  end if;
  if v_category in ('Crypto', 'Synthetics') then
    return 1;
  end if;

  v_quote := right(p_symbol, 3);
  if v_quote = 'USD' then
    return 1;
  elsif v_quote = 'JPY' then
    select 1 / bid into v_rate from public.market_quotes where symbol = 'USDJPY' and bid > 0;
  elsif v_quote = 'GBP' then
    select bid into v_rate from public.market_quotes where symbol = 'GBPUSD' and bid > 0;
  elsif v_quote = 'EUR' then
    select bid into v_rate from public.market_quotes where symbol = 'EURUSD' and bid > 0;
  elsif v_quote = 'AUD' then
    select bid into v_rate from public.market_quotes where symbol = 'AUDUSD' and bid > 0;
  elsif v_quote = 'NZD' then
    select bid into v_rate from public.market_quotes where symbol = 'NZDUSD' and bid > 0;
  elsif v_quote = 'CAD' then
    select 1 / bid into v_rate from public.market_quotes where symbol = 'USDCAD' and bid > 0;
  elsif v_quote = 'CHF' then
    select 1 / bid into v_rate from public.market_quotes where symbol = 'USDCHF' and bid > 0;
  else
    raise exception 'Unsupported quote currency for %.', p_symbol;
  end if;

  if v_rate is null or v_rate <= 0 then
    raise exception 'Exchange rate is unavailable right now. Try again in a moment.';
  end if;

  return v_rate;
end;
$$;

revoke all on function public._quote_to_usd(text) from public, anon, authenticated;

-- Internal settle: writes history, removes the position and applies P/L.
create or replace function public._settle_position(
  p_position_id uuid,
  p_close_price numeric,
  p_reason text
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pos public.positions%rowtype;
  v_pnl numeric;
  v_rate numeric;
begin
  select *
    into v_pos
    from public.positions
   where id = p_position_id
     for update;

  if not found then
    return null;
  end if;

  v_rate := public._quote_to_usd(v_pos.symbol);
  v_pnl := round(
    (p_close_price - v_pos.open_price)
      * case when v_pos.side = 'buy' then 1 else -1 end
      * v_pos.lots
      * v_pos.contract_size
      * v_rate,
    2
  );

  insert into public.trade_history (
    user_id, symbol, side, lots, open_price, opened_at,
    close_price, closed_at, realized_pnl, close_reason
  ) values (
    v_pos.user_id, v_pos.symbol, v_pos.side, v_pos.lots, v_pos.open_price, v_pos.opened_at,
    p_close_price, now(), v_pnl, p_reason
  );

  delete from public.positions where id = v_pos.id;

  update public.profiles
     set balance = balance + v_pnl
   where id = v_pos.user_id;

  return v_pnl;
end;
$$;

revoke all on function public._settle_position(uuid, numeric, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Open / protect / close positions
-- ---------------------------------------------------------------------------

create or replace function public.open_live_position(
  p_symbol text,
  p_side text,
  p_lots numeric,
  p_stop_loss numeric default null,
  p_take_profit numeric default null,
  p_leverage numeric default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_inst public.instruments%rowtype;
  v_quote public.market_quotes;
  v_price numeric;
  v_margin numeric;
  v_balance numeric;
  v_used numeric;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Sign in to trade.';
  end if;
  if not public.has_approved_kyc() then
    raise exception 'Identity verification required to trade. Verify your National ID under Verification first.';
  end if;
  if p_side not in ('buy', 'sell') then
    raise exception 'Invalid order side.';
  end if;
  if p_lots is null or p_lots <= 0 or p_lots > 1000 then
    raise exception 'Enter a lot size greater than 0.';
  end if;
  if p_leverage is null or p_leverage < 0 or p_leverage > 2000 then
    raise exception 'Invalid leverage.';
  end if;

  select * into v_inst from public.instruments where symbol = p_symbol;
  if not found then
    raise exception 'Unknown instrument.';
  end if;

  v_quote := public._fresh_quote(p_symbol);
  v_price := case when p_side = 'buy' then v_quote.ask else v_quote.bid end;

  if p_stop_loss is not null then
    if p_side = 'buy' and p_stop_loss >= v_price then
      raise exception 'Stop loss must be below the entry price for a buy.';
    end if;
    if p_side = 'sell' and p_stop_loss <= v_price then
      raise exception 'Stop loss must be above the entry price for a sell.';
    end if;
  end if;
  if p_take_profit is not null then
    if p_side = 'buy' and p_take_profit <= v_price then
      raise exception 'Take profit must be above the entry price for a buy.';
    end if;
    if p_side = 'sell' and p_take_profit >= v_price then
      raise exception 'Take profit must be below the entry price for a sell.';
    end if;
  end if;

  v_margin := case
    when p_leverage = 0 then 0
    else round(
      p_lots * v_inst.contract_size * v_price / p_leverage
        * public._quote_to_usd(p_symbol),
      2
    )
  end;

  select balance into v_balance from public.profiles where id = v_user for update;
  if v_balance is null then
    raise exception 'Account not found.';
  end if;

  select coalesce(sum(used_margin), 0) into v_used
    from public.positions
   where user_id = v_user;

  if v_balance - v_used < v_margin then
    raise exception 'Insufficient free margin for this order.';
  end if;

  insert into public.positions (
    user_id, symbol, side, lots, open_price, stop_loss, take_profit,
    leverage, used_margin, contract_size
  ) values (
    v_user, p_symbol, p_side, p_lots, v_price, p_stop_loss, p_take_profit,
    p_leverage, v_margin, v_inst.contract_size
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'open_price', v_price, 'used_margin', v_margin);
end;
$$;

create or replace function public.set_live_protection(
  p_position_id uuid,
  p_stop_loss numeric,
  p_take_profit numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pos public.positions%rowtype;
  v_quote public.market_quotes;
  v_ref numeric;
begin
  select * into v_pos
    from public.positions
   where id = p_position_id
     and user_id = auth.uid()
     for update;

  if not found then
    raise exception 'Position not found.';
  end if;

  v_quote := public._fresh_quote(v_pos.symbol);
  v_ref := case when v_pos.side = 'buy' then v_quote.bid else v_quote.ask end;

  if p_stop_loss is not null then
    if v_pos.side = 'buy' and p_stop_loss >= v_ref then
      raise exception 'Stop loss must be below the current price for a buy.';
    end if;
    if v_pos.side = 'sell' and p_stop_loss <= v_ref then
      raise exception 'Stop loss must be above the current price for a sell.';
    end if;
  end if;
  if p_take_profit is not null then
    if v_pos.side = 'buy' and p_take_profit <= v_ref then
      raise exception 'Take profit must be above the current price for a buy.';
    end if;
    if v_pos.side = 'sell' and p_take_profit >= v_ref then
      raise exception 'Take profit must be below the current price for a sell.';
    end if;
  end if;

  update public.positions
     set stop_loss = p_stop_loss,
         take_profit = p_take_profit
   where id = v_pos.id;
end;
$$;

create or replace function public.close_live_position(p_position_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pos public.positions%rowtype;
  v_quote public.market_quotes;
  v_price numeric;
  v_pnl numeric;
begin
  select * into v_pos
    from public.positions
   where id = p_position_id
     and user_id = auth.uid();

  if not found then
    raise exception 'Position not found.';
  end if;

  v_quote := public._fresh_quote(v_pos.symbol);
  v_price := case when v_pos.side = 'buy' then v_quote.bid else v_quote.ask end;
  v_pnl := public._settle_position(v_pos.id, v_price, 'manual');

  if v_pnl is null then
    raise exception 'Position not found.';
  end if;

  return jsonb_build_object('realized_pnl', v_pnl, 'close_price', v_price);
end;
$$;

-- ---------------------------------------------------------------------------
-- Pending orders
-- ---------------------------------------------------------------------------

create or replace function public.place_live_pending(
  p_symbol text,
  p_type text,
  p_lots numeric,
  p_trigger_price numeric,
  p_limit_price numeric default null,
  p_stop_loss numeric default null,
  p_take_profit numeric default null,
  p_leverage numeric default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_inst public.instruments%rowtype;
  v_quote public.market_quotes;
  v_side text;
  v_entry numeric;
  v_margin numeric;
  v_balance numeric;
  v_used numeric;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Sign in to trade.';
  end if;
  if not public.has_approved_kyc() then
    raise exception 'Identity verification required to trade. Verify your National ID under Verification first.';
  end if;
  if p_type not in ('buy_limit','sell_limit','buy_stop','sell_stop','buy_stop_limit','sell_stop_limit') then
    raise exception 'Invalid pending order type.';
  end if;
  if p_lots is null or p_lots <= 0 or p_lots > 1000 then
    raise exception 'Enter a lot size greater than 0.';
  end if;
  if p_leverage is null or p_leverage < 0 or p_leverage > 2000 then
    raise exception 'Invalid leverage.';
  end if;
  if p_trigger_price is null or p_trigger_price <= 0 then
    raise exception 'Enter a trigger price greater than 0.';
  end if;

  select * into v_inst from public.instruments where symbol = p_symbol;
  if not found then
    raise exception 'Unknown instrument.';
  end if;

  v_quote := public._fresh_quote(p_symbol);
  v_side := case when p_type like 'buy%' then 'buy' else 'sell' end;

  if p_type = 'buy_limit' and p_trigger_price >= v_quote.ask then
    raise exception 'Buy limit must be placed below the current ask.';
  elsif p_type = 'sell_limit' and p_trigger_price <= v_quote.bid then
    raise exception 'Sell limit must be placed above the current bid.';
  elsif p_type = 'buy_stop' and p_trigger_price <= v_quote.ask then
    raise exception 'Buy stop must be placed above the current ask.';
  elsif p_type = 'sell_stop' and p_trigger_price >= v_quote.bid then
    raise exception 'Sell stop must be placed below the current bid.';
  elsif p_type in ('buy_stop_limit','sell_stop_limit') then
    if p_type = 'buy_stop_limit' and p_trigger_price <= v_quote.ask then
      raise exception 'Buy stop must be placed above the current ask.';
    end if;
    if p_type = 'sell_stop_limit' and p_trigger_price >= v_quote.bid then
      raise exception 'Sell stop must be placed below the current bid.';
    end if;
    if p_limit_price is null or p_limit_price <= 0 then
      raise exception 'Enter a limit price greater than 0.';
    end if;
    if p_type = 'buy_stop_limit' and p_limit_price > p_trigger_price then
      raise exception 'Limit price must be at or below the stop price.';
    end if;
    if p_type = 'sell_stop_limit' and p_limit_price < p_trigger_price then
      raise exception 'Limit price must be at or above the stop price.';
    end if;
  end if;

  v_entry := coalesce(p_limit_price, p_trigger_price);

  if p_stop_loss is not null then
    if v_side = 'buy' and p_stop_loss >= v_entry then
      raise exception 'Stop loss must be below the entry price for a buy.';
    end if;
    if v_side = 'sell' and p_stop_loss <= v_entry then
      raise exception 'Stop loss must be above the entry price for a sell.';
    end if;
  end if;
  if p_take_profit is not null then
    if v_side = 'buy' and p_take_profit <= v_entry then
      raise exception 'Take profit must be above the entry price for a buy.';
    end if;
    if v_side = 'sell' and p_take_profit >= v_entry then
      raise exception 'Take profit must be below the entry price for a sell.';
    end if;
  end if;

  v_margin := case
    when p_leverage = 0 then 0
    else round(
      p_lots * v_inst.contract_size * v_entry / p_leverage
        * public._quote_to_usd(p_symbol),
      2
    )
  end;

  select balance into v_balance from public.profiles where id = v_user for update;
  if v_balance is null then
    raise exception 'Account not found.';
  end if;
  select coalesce(sum(used_margin), 0) into v_used
    from public.positions
   where user_id = v_user;

  if v_balance - v_used < v_margin then
    raise exception 'Insufficient free margin for this order.';
  end if;

  insert into public.pending_orders (
    user_id, symbol, type, lots, trigger_price, limit_price,
    stop_loss, take_profit, leverage, contract_size
  ) values (
    v_user, p_symbol, p_type, p_lots, p_trigger_price, p_limit_price,
    p_stop_loss, p_take_profit, p_leverage, v_inst.contract_size
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.modify_live_pending(
  p_order_id uuid,
  p_trigger_price numeric,
  p_limit_price numeric,
  p_stop_loss numeric,
  p_take_profit numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.pending_orders%rowtype;
  v_quote public.market_quotes;
  v_side text;
  v_entry numeric;
begin
  if auth.uid() is null then
    raise exception 'Sign in to trade.';
  end if;
  if not public.has_approved_kyc() then
    raise exception 'Identity verification required to trade. Verify your National ID under Verification first.';
  end if;

  select * into v_order
    from public.pending_orders
   where id = p_order_id
     and user_id = auth.uid()
     for update;

  if not found then
    raise exception 'Pending order not found.';
  end if;

  v_quote := public._fresh_quote(v_order.symbol);
  v_side := case when v_order.type like 'buy%' then 'buy' else 'sell' end;

  if p_trigger_price is null or p_trigger_price <= 0 then
    raise exception 'Enter a trigger price greater than 0.';
  end if;

  if v_order.type = 'buy_limit' and p_trigger_price >= v_quote.ask then
    raise exception 'Buy limit must be placed below the current ask.';
  elsif v_order.type = 'sell_limit' and p_trigger_price <= v_quote.bid then
    raise exception 'Sell limit must be placed above the current bid.';
  elsif v_order.type = 'buy_stop' and p_trigger_price <= v_quote.ask then
    raise exception 'Buy stop must be placed above the current ask.';
  elsif v_order.type = 'sell_stop' and p_trigger_price >= v_quote.bid then
    raise exception 'Sell stop must be placed below the current bid.';
  end if;

  v_entry := coalesce(p_limit_price, p_trigger_price);

  if p_stop_loss is not null then
    if v_side = 'buy' and p_stop_loss >= v_entry then
      raise exception 'Stop loss must be below the entry price for a buy.';
    end if;
    if v_side = 'sell' and p_stop_loss <= v_entry then
      raise exception 'Stop loss must be above the entry price for a sell.';
    end if;
  end if;
  if p_take_profit is not null then
    if v_side = 'buy' and p_take_profit <= v_entry then
      raise exception 'Take profit must be above the entry price for a buy.';
    end if;
    if v_side = 'sell' and p_take_profit >= v_entry then
      raise exception 'Take profit must be below the entry price for a sell.';
    end if;
  end if;

  update public.pending_orders
     set trigger_price = p_trigger_price,
         limit_price = p_limit_price,
         stop_loss = p_stop_loss,
         take_profit = p_take_profit
   where id = v_order.id;
end;
$$;

create or replace function public.cancel_live_pending(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.pending_orders
   where id = p_order_id
     and user_id = auth.uid();

  if not found then
    raise exception 'Pending order not found.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Worker: fills pending orders, applies SL/TP and stop-out on every tick batch
-- ---------------------------------------------------------------------------

create or replace function public.process_live_ticks(p_quotes jsonb default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec record;
  v_order public.pending_orders%rowtype;
  v_pos public.positions%rowtype;
  v_side text;
  v_fill numeric;
  v_margin numeric;
  v_balance numeric;
  v_used numeric;
  v_hit numeric;
  v_reason text;
  v_user uuid;
  v_equity numeric;
  v_floating numeric;
  v_used_total numeric;
  v_worst record;
  v_actions integer := 0;
  v_guard integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('xelon-live-ticks')) then
    return 0;
  end if;

  -- 1. Pending orders -------------------------------------------------------
  for v_rec in
    select po.id
      from public.pending_orders po
      join public.market_quotes q on q.symbol = po.symbol
     where q.updated_at > now() - interval '30 seconds'
  loop
    select * into v_order from public.pending_orders where id = v_rec.id for update;
    continue when not found;
    if not exists (
      select 1 from public.profiles p
       where p.id = v_order.user_id and p.kyc_status = 'approved'
    ) then
      continue;
    end if;

    select
      case when v_order.type like 'buy%' then q.ask else q.bid end
      into v_fill
      from public.market_quotes q
     where q.symbol = v_order.symbol
       and q.updated_at > now() - interval '30 seconds';
    continue when v_fill is null;

    -- Not triggered yet?
    if v_order.type = 'buy_limit' then
      if v_fill > v_order.trigger_price then continue; end if;
    elsif v_order.type = 'sell_limit' then
      select q.bid into v_fill from public.market_quotes q where q.symbol = v_order.symbol;
      if v_fill < v_order.trigger_price then continue; end if;
    elsif v_order.type in ('buy_stop','buy_stop_limit') then
      if v_fill < v_order.trigger_price then continue; end if;
    else
      select q.bid into v_fill from public.market_quotes q where q.symbol = v_order.symbol;
      if v_fill > v_order.trigger_price then continue; end if;
    end if;

    -- Stop-limit: first leg triggers, then convert to a plain limit order.
    if v_order.type in ('buy_stop_limit','sell_stop_limit') then
      update public.pending_orders
         set type = case when v_order.type = 'buy_stop_limit' then 'buy_limit' else 'sell_limit' end,
             trigger_price = coalesce(v_order.limit_price, v_order.trigger_price),
             limit_price = null
       where id = v_order.id;
      v_actions := v_actions + 1;
      continue;
    end if;

    v_side := case when v_order.type like 'buy%' then 'buy' else 'sell' end;

    select case
             when v_side = 'buy' and v_order.type = 'buy_limit' then least(q.ask, v_order.trigger_price)
             when v_side = 'buy' then q.ask
             when v_order.type = 'sell_limit' then greatest(q.bid, v_order.trigger_price)
             else q.bid
           end
      into v_fill
      from public.market_quotes q
     where q.symbol = v_order.symbol;

    v_margin := case
      when v_order.leverage = 0 then 0
      else round(
        v_order.lots * v_order.contract_size * v_fill / v_order.leverage
          * public._quote_to_usd(v_order.symbol),
        2
      )
    end;

    select balance into v_balance from public.profiles where id = v_order.user_id for update;
    select coalesce(sum(used_margin), 0) into v_used
      from public.positions
     where user_id = v_order.user_id;

    if v_balance - v_used >= v_margin then
      insert into public.positions (
        user_id, symbol, side, lots, open_price, stop_loss, take_profit,
        leverage, used_margin, contract_size
      ) values (
        v_order.user_id, v_order.symbol, v_side, v_order.lots, v_fill,
        v_order.stop_loss, v_order.take_profit,
        v_order.leverage, v_margin, v_order.contract_size
      );
    end if;

    delete from public.pending_orders where id = v_order.id;
    v_actions := v_actions + 1;
  end loop;

  -- 2. Stop loss / take profit ---------------------------------------------
  for v_rec in
    select p.id
      from public.positions p
      join public.market_quotes q on q.symbol = p.symbol
     where q.updated_at > now() - interval '30 seconds'
  loop
    select * into v_pos from public.positions where id = v_rec.id for update;
    continue when not found;

    select
      case when v_pos.side = 'buy' then q.bid else q.ask end,
      q.bid, q.ask
      into v_hit, v_fill, v_margin
      from public.market_quotes q
     where q.symbol = v_pos.symbol
       and q.updated_at > now() - interval '30 seconds';
    continue when v_hit is null;

    v_reason := null;
    if v_pos.side = 'buy' then
      if v_pos.stop_loss is not null and v_fill <= v_pos.stop_loss then
        v_hit := v_fill; v_reason := 'stop_loss';
      elsif v_pos.take_profit is not null and v_fill >= v_pos.take_profit then
        v_hit := v_fill; v_reason := 'take_profit';
      end if;
    else
      if v_pos.stop_loss is not null and v_margin >= v_pos.stop_loss then
        v_hit := v_margin; v_reason := 'stop_loss';
      elsif v_pos.take_profit is not null and v_margin <= v_pos.take_profit then
        v_hit := v_margin; v_reason := 'take_profit';
      end if;
    end if;

    if v_reason is not null then
      perform public._settle_position(v_pos.id, v_hit, v_reason);
      v_actions := v_actions + 1;
    end if;
  end loop;

  -- 3. Stop-out: close the worst position while margin level < 50% ---------
  for v_user in select distinct user_id from public.positions loop
    v_guard := 0;
    loop
      v_guard := v_guard + 1;
      exit when v_guard > 50;

      select balance into v_balance from public.profiles where id = v_user;
      exit when v_balance is null;

      select
        coalesce(sum(
          (case when p.side = 'buy'
               then (q.bid - p.open_price) else (p.open_price - q.ask) end)
          * p.lots * p.contract_size * public._quote_to_usd(p.symbol)
        ), 0),
        coalesce(sum(p.used_margin), 0)
        into v_floating, v_used_total
        from public.positions p
        join public.market_quotes q on q.symbol = p.symbol
       where p.user_id = v_user
         and q.updated_at > now() - interval '30 seconds';

      exit when v_used_total <= 0;
      exit when (v_balance + v_floating) / v_used_total >= 0.5;

      select p.id,
             case when p.side = 'buy' then q.bid else q.ask end as close_price
        into v_worst
        from public.positions p
        join public.market_quotes q on q.symbol = p.symbol
       where p.user_id = v_user
         and q.updated_at > now() - interval '30 seconds'
       order by
         (case when p.side = 'buy'
               then (q.bid - p.open_price) else (p.open_price - q.ask) end)
         * p.lots * p.contract_size * public._quote_to_usd(p.symbol) asc
       limit 1;

      exit when not found;

      perform public._settle_position(v_worst.id, v_worst.close_price, 'stop_out');
      v_actions := v_actions + 1;
    end loop;
  end loop;

  return v_actions;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.open_live_position(text, text, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.open_live_position(text, text, numeric, numeric, numeric, numeric) to authenticated;

revoke all on function public.set_live_protection(uuid, numeric, numeric) from public, anon;
grant execute on function public.set_live_protection(uuid, numeric, numeric) to authenticated;

revoke all on function public.close_live_position(uuid) from public, anon;
grant execute on function public.close_live_position(uuid) to authenticated;

revoke all on function public.place_live_pending(text, text, numeric, numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.place_live_pending(text, text, numeric, numeric, numeric, numeric, numeric, numeric) to authenticated;

revoke all on function public.modify_live_pending(uuid, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.modify_live_pending(uuid, numeric, numeric, numeric, numeric) to authenticated;

revoke all on function public.cancel_live_pending(uuid) from public, anon;
grant execute on function public.cancel_live_pending(uuid) to authenticated;

revoke all on function public.process_live_ticks(jsonb) from public, anon, authenticated;
grant execute on function public.process_live_ticks(jsonb) to service_role;

-- Table privileges (explicit so the worker and the app never depend on
-- project-level default grants).
grant select on public.instruments, public.market_quotes, public.candles,
  public.pending_orders to authenticated;
grant select, insert, update, delete on public.instruments, public.market_quotes,
  public.candles, public.pending_orders, public.positions, public.trade_history
  to service_role;
