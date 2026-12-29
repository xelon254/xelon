-- ---------------------------------------------------------------------------
-- Xelon Market — Deposit bonus + margin call
-- ---------------------------------------------------------------------------
-- Run LAST, after:
--   schema.sql, payments.sql, admin-tools.sql, kyc.sql, fund-flows.sql,
--   live-trading.sql, manual-deposits.sql, payhero.sql, static-crypto-wallets.sql
--
-- Safe to re-run: every statement is idempotent.
--
-- Rules:
--   * First approved deposit gets a 100% locked bonus automatically.
--   * Later approved deposits get a 50% locked bonus only when opted in.
--   * Bonus credit is usable for margin/trading but never withdrawable.
--   * Live worker closes every open position when equity reaches $0 or below
--     (close_reason = 'margin_call'); the 50% worst-position stop-out remains.

-- ---------------------------------------------------------------------------
-- 1. Profile bonus ledger
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists bonus_balance numeric(14, 2) not null default 0;

alter table public.profiles
  add column if not exists first_deposit_bonus_at timestamptz;

alter table public.profiles
  add column if not exists last_margin_call_at timestamptz;

update public.profiles
   set bonus_balance = least(greatest(coalesce(bonus_balance, 0), 0), greatest(balance, 0))
 where bonus_balance < 0 or bonus_balance > greatest(balance, 0);

-- Existing depositors already had their first-deposit opportunity.
update public.profiles p
   set first_deposit_bonus_at = now()
 where p.first_deposit_bonus_at is null
   and (
     p.balance > 0
     or exists (
       select 1 from public.manual_deposits m
        where m.user_id = p.id and m.status = 'approved'
     )
     or exists (
       select 1 from public.crypto_deposits c
        where c.user_id = p.id and c.status = 'approved'
     )
     or exists (
       select 1 from public.deposit_intents d
        where d.user_id = p.id and d.status = 'completed'
     )
   );

-- ---------------------------------------------------------------------------
-- 2. Deposit records: opt-in + granted bonus audit columns
-- ---------------------------------------------------------------------------
alter table public.manual_deposits
  add column if not exists bonus_opt_in boolean not null default false;
alter table public.manual_deposits
  add column if not exists bonus_amount numeric(14, 2) not null default 0;

alter table public.crypto_deposits
  add column if not exists bonus_opt_in boolean not null default false;
alter table public.crypto_deposits
  add column if not exists bonus_amount numeric(14, 2) not null default 0;

alter table public.deposit_intents
  add column if not exists bonus_opt_in boolean not null default false;
alter table public.deposit_intents
  add column if not exists bonus_amount numeric(14, 2) not null default 0;

-- ---------------------------------------------------------------------------
-- 3. Shared deposit credit + bonus helper
-- ---------------------------------------------------------------------------
create or replace function public._apply_deposit_credit(
  p_user_id uuid,
  p_credit numeric,
  p_bonus_opt_in boolean,
  p_reason text,
  p_admin_id uuid default null
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_credit numeric(14, 2);
  v_old_balance numeric(14, 2);
  v_new_balance numeric(14, 2);
  v_after_credit numeric(14, 2);
  v_previous_bonus numeric(14, 2);
  v_new_bonus numeric(14, 2);
  v_bonus numeric(14, 2) := 0;
  v_rate numeric := 0;
  v_reason text;
begin
  v_credit := round(coalesce(p_credit, 0), 2);
  if v_credit <= 0 then
    raise exception 'Credit amount must be greater than zero.';
  end if;
  if v_credit > 1000000 then
    raise exception 'Credit amount is too large.';
  end if;

  select * into v_profile
    from public.profiles
   where id = p_user_id
   for update;

  if not found then
    raise exception 'User profile not found.';
  end if;

  v_old_balance := round(coalesce(v_profile.balance, 0), 2);
  v_previous_bonus := least(
    greatest(round(coalesce(v_profile.bonus_balance, 0), 2), 0),
    greatest(v_old_balance, 0)
  );

  if v_profile.first_deposit_bonus_at is null then
    v_rate := 1;
  elsif coalesce(p_bonus_opt_in, false) then
    v_rate := 0.5;
  end if;

  v_bonus := round(v_credit * v_rate, 2);
  v_after_credit := round(v_old_balance + v_credit, 2);
  v_new_balance := round(v_after_credit + v_bonus, 2);
  v_new_bonus := least(
    round(v_previous_bonus + v_bonus, 2),
    greatest(v_new_balance, 0)
  );

  update public.profiles
     set balance = v_new_balance,
         bonus_balance = greatest(v_new_bonus, 0),
         first_deposit_bonus_at = coalesce(first_deposit_bonus_at, now())
   where id = p_user_id;

  v_reason := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Deposit');

  insert into public.balance_logs
    (user_id, admin_id, amount, previous_balance, new_balance, reason)
  values
    (p_user_id, p_admin_id, v_credit, v_old_balance, v_after_credit, v_reason);

  if v_bonus > 0 then
    insert into public.balance_logs
      (user_id, admin_id, amount, previous_balance, new_balance, reason)
    values
      (p_user_id, p_admin_id, v_bonus, v_after_credit, v_new_balance,
       case when v_rate >= 1 then 'First deposit 100% bonus'
            else 'Deposit 50% bonus' end);
  end if;

  return v_bonus;
end;
$$;

revoke all on function public._apply_deposit_credit(uuid, numeric, boolean, text, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Manual till approval (replaces supabase/manual-deposits.sql version)
-- ---------------------------------------------------------------------------
create or replace function public.approve_manual_deposit(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deposit public.manual_deposits%rowtype;
  v_admin uuid := auth.uid();
  v_bonus numeric(14, 2);
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  select * into v_deposit
    from public.manual_deposits
   where id = p_deposit_id
   for update;

  if not found then
    raise exception 'Deposit not found.';
  end if;

  if v_deposit.status <> 'pending' then
    raise exception 'Deposit already processed.';
  end if;

  v_bonus := public._apply_deposit_credit(
    v_deposit.user_id,
    v_deposit.credit_amount,
    coalesce(v_deposit.bonus_opt_in, false),
    'Manual till deposit ' || v_deposit.mpesa_receipt,
    v_admin
  );

  update public.manual_deposits
     set status = 'approved',
         bonus_amount = v_bonus,
         processed_at = now(),
         admin_id = v_admin
   where id = v_deposit.id;
end;
$$;

revoke all on function public.approve_manual_deposit(uuid) from public, anon;
grant execute on function public.approve_manual_deposit(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Crypto approval (replaces supabase/static-crypto-wallets.sql version)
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
  v_credit numeric(14, 2);
  v_bonus numeric(14, 2);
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

  v_bonus := public._apply_deposit_credit(
    v_deposit.user_id,
    v_credit,
    coalesce(v_deposit.bonus_opt_in, false),
    'Crypto deposit ' || v_deposit.asset || ' '
      || coalesce(left(v_deposit.tx_hash, 16), 'no tx ref'),
    v_admin
  );

  update public.crypto_deposits
     set status = 'approved',
         credit_amount = v_credit,
         bonus_amount = v_bonus,
         rejection_reason = null,
         processed_at = now(),
         admin_id = v_admin
   where id = v_deposit.id;
end;
$$;

revoke all on function public.approve_crypto_deposit(uuid, numeric) from public, anon;
grant execute on function public.approve_crypto_deposit(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. PayHero finalize (replaces supabase/payhero.sql version)
-- ---------------------------------------------------------------------------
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
  v_credit numeric(14, 2);
  v_bonus numeric(14, 2);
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

  v_credit := round(coalesce(v_intent.credit_amount, p_amount), 2);
  v_bonus := public._apply_deposit_credit(
    v_intent.user_id,
    v_credit,
    coalesce(v_intent.bonus_opt_in, false),
    'M-Pesa deposit ' || coalesce(p_receipt, v_intent.invoice_id),
    null
  );

  update public.deposit_intents
     set status = 'completed',
         mpesa_receipt = p_receipt,
         provider_reference = coalesce(provider_reference, p_provider_reference),
         bonus_amount = v_bonus,
         failure_reason = null,
         completed_at = now()
   where id = v_intent.id;

  return 'completed';
end;
$$;

revoke all on function public.finalize_deposit(text, text, text, numeric)
  from public, anon, authenticated;
grant execute on function public.finalize_deposit(text, text, text, numeric)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. Withdrawal approval: only non-bonus balance is withdrawable
-- ---------------------------------------------------------------------------
create or replace function public.approve_withdrawal(p_withdrawal_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.withdrawal_requests%rowtype;
  v_admin uuid := auth.uid();
  v_previous numeric(14, 2);
  v_bonus numeric(14, 2);
  v_available numeric(14, 2);
  v_new numeric(14, 2);
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  select * into v_request
    from public.withdrawal_requests
   where id = p_withdrawal_id
   for update;

  if not found then
    raise exception 'Withdrawal not found.';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Withdrawal already processed.';
  end if;

  select balance, coalesce(bonus_balance, 0)
    into v_previous, v_bonus
    from public.profiles
   where id = v_request.user_id
   for update;

  if not found then
    raise exception 'User profile not found.';
  end if;

  v_previous := round(coalesce(v_previous, 0), 2);
  v_available := round(
    greatest(
      v_previous - least(greatest(v_bonus, 0), greatest(v_previous, 0)),
      0
    ),
    2
  );

  if v_request.amount > v_available then
    raise exception 'Insufficient withdrawable balance for this withdrawal.';
  end if;

  v_new := round(v_previous - v_request.amount, 2);

  update public.profiles
     set balance = v_new,
         bonus_balance = least(greatest(bonus_balance, 0), greatest(v_new, 0))
   where id = v_request.user_id;

  insert into public.balance_logs
    (user_id, admin_id, amount, previous_balance, new_balance, reason)
  values
    (v_request.user_id, v_admin, -v_request.amount,
     v_previous, v_new,
     'Withdrawal to ' || v_request.phone);

  update public.withdrawal_requests
     set status = 'approved',
         processed_at = now(),
         admin_id = v_admin
   where id = v_request.id;
end;
$$;

revoke all on function public.approve_withdrawal(uuid) from public, anon;
grant execute on function public.approve_withdrawal(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7b. Admin adjustment: keep locked bonus <= total balance
-- ---------------------------------------------------------------------------
create or replace function public.admin_adjust_balance(
  p_user_id uuid,
  p_amount numeric,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := auth.uid();
  v_previous numeric(14, 2);
  v_new numeric(14, 2);
  v_amount numeric(14, 2) := round(coalesce(p_amount, 0), 2);
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  if v_amount = 0 then
    raise exception 'Amount must not be zero.';
  end if;

  select balance into v_previous
    from public.profiles
   where id = p_user_id
   for update;

  if v_previous is null then
    raise exception 'User profile not found.';
  end if;

  v_new := round(v_previous + v_amount, 2);

  if v_new < 0 then
    raise exception 'Balance cannot go below zero.';
  end if;

  update public.profiles
     set balance = v_new,
         bonus_balance = least(
           greatest(coalesce(bonus_balance, 0), 0),
           greatest(v_new, 0)
         )
   where id = p_user_id;

  insert into public.balance_logs
    (user_id, admin_id, amount, previous_balance, new_balance, reason)
  values
    (p_user_id, v_admin, v_amount, v_previous, v_new,
     coalesce(nullif(btrim(p_reason), ''), 'Manual admin adjustment'));
end;
$$;

revoke all on function public.admin_adjust_balance(uuid, numeric, text) from public, anon;
grant execute on function public.admin_adjust_balance(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Settlement: keep locked bonus <= total balance
-- ---------------------------------------------------------------------------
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
     set balance = round(balance + v_pnl, 2),
         bonus_balance = least(
           greatest(coalesce(bonus_balance, 0), 0),
           greatest(round(balance + v_pnl, 2), 0)
         )
   where id = v_pos.user_id;

  return v_pnl;
end;
$$;

revoke all on function public._settle_position(uuid, numeric, text)
  from public, anon, authenticated;

-- Manual close also clamps a wiped-out account at zero once flat.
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

  update public.profiles p
     set balance = 0,
         bonus_balance = 0
   where p.id = auth.uid()
     and p.balance < 0
     and not exists (
       select 1 from public.positions pos where pos.user_id = p.id
     );

  return jsonb_build_object('realized_pnl', v_pnl, 'close_price', v_price);
end;
$$;

revoke all on function public.close_live_position(uuid) from public, anon;
grant execute on function public.close_live_position(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Worker ticks: margin call closes all at equity <= 0; else 50% stop-out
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
  v_margin_called boolean;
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

  -- 3. Margin call at equity <= 0; otherwise stop-out worst while < 50% -----
  for v_user in select distinct user_id from public.positions loop
    v_guard := 0;
    v_margin_called := false;
    loop
      v_guard := v_guard + 1;
      exit when v_guard > 500;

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

      v_equity := v_balance + v_floating;

      if v_equity <= 0 then
        v_margin_called := true;
      end if;

      if v_margin_called then
        -- Close every open position at the latest known quote. Once a margin
        -- call triggers, keep closing even if remaining positions turn green.
        select p.id,
               case when p.side = 'buy'
                    then coalesce(q.bid, p.open_price)
                    else coalesce(q.ask, p.open_price) end as close_price
          into v_worst
          from public.positions p
          left join public.market_quotes q on q.symbol = p.symbol
         where p.user_id = v_user
         order by p.opened_at asc, p.id asc
         limit 1;

        exit when not found;

        perform public._settle_position(v_worst.id, v_worst.close_price, 'margin_call');
        v_actions := v_actions + 1;
        continue;
      end if;

      exit when v_used_total <= 0;
      exit when v_equity / v_used_total >= 0.5;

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

    if v_margin_called and not exists (
      select 1 from public.positions where user_id = v_user
    ) then
      update public.profiles
         set last_margin_call_at = now()
       where id = v_user;
    end if;
  end loop;

  -- A wiped-out balance is capped at zero once no positions remain. Bonus
  -- stays a subset of balance whenever the account is negative.
  update public.profiles p
     set balance = 0,
         bonus_balance = 0
   where p.balance < 0
     and not exists (
       select 1 from public.positions pos where pos.user_id = p.id
     );

  update public.profiles
     set bonus_balance = least(
       greatest(coalesce(bonus_balance, 0), 0),
       greatest(balance, 0)
     )
   where bonus_balance < 0
      or bonus_balance > greatest(balance, 0);

  return v_actions;
end;
$$;

revoke all on function public.process_live_ticks(jsonb) from public, anon, authenticated;
grant execute on function public.process_live_ticks(jsonb) to service_role;
