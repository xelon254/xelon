-- ---------------------------------------------------------------------------
-- Xelon Market — PayHero M-Pesa STK Push payments
-- ---------------------------------------------------------------------------
-- Run after supabase/schema.sql and supabase/payments.sql:
--   docker exec -i supabase-db psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 < supabase/payhero.sql
-- Safe to re-run: every statement is idempotent. Additive migration for
-- existing databases (legacy Daraja columns stay in place, unused).

alter table public.payments
  add column if not exists external_reference text;

alter table public.payments
  add column if not exists provider_reference text;

create unique index if not exists payments_external_reference_key
  on public.payments (external_reference)
  where external_reference is not null;

create unique index if not exists payments_provider_reference_key
  on public.payments (provider_reference)
  where provider_reference is not null;

alter table public.callback_events
  add column if not exists external_reference text;

alter table public.callback_events
  add column if not exists provider_reference text;

alter table public.callback_events
  alter column checkout_request_id drop not null;

create index if not exists callback_events_external_reference_idx
  on public.callback_events (external_reference);

create index if not exists callback_events_provider_reference_idx
  on public.callback_events (provider_reference);

alter table public.deposit_intents
  add column if not exists provider_reference text;

create index if not exists deposit_intents_provider_reference_idx
  on public.deposit_intents (provider_reference);

-- Replace the legacy 3-arg RPC with the PayHero-aware 4-arg version so
-- PostgREST cannot pick an ambiguous overload.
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
