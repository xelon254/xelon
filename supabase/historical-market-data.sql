-- Xelon Market — provider-sourced historical OHLCV candles
-- Run after supabase/live-trading.sql. Safe to re-run.
--
-- Kept separate from public.candles (the live worker feed) so imports never
-- overwrite bars used by live execution or the real-time chart.

create table if not exists public.historical_candles (
  symbol text not null references public.instruments (symbol) on delete cascade,
  interval text not null check (interval in ('M1','M5','M15','M30','H1','H4','D')),
  open_time timestamptz not null,
  open numeric not null,
  high numeric not null,
  low numeric not null,
  close numeric not null,
  volume numeric not null default 0 check (volume >= 0),
  source text not null,
  imported_at timestamptz not null default now(),
  primary key (symbol, interval, open_time)
);

create index if not exists historical_candles_lookup_idx
  on public.historical_candles (symbol, interval, open_time desc);

alter table public.historical_candles enable row level security;

drop policy if exists "Read historical candles" on public.historical_candles;
create policy "Read historical candles"
  on public.historical_candles
  for select
  to authenticated
  using (true);

drop policy if exists "Read historical candles anonymously" on public.historical_candles;
create policy "Read historical candles anonymously"
  on public.historical_candles
  for select
  to anon
  using (true);

grant select on public.historical_candles to anon, authenticated;
grant select, insert, update, delete on public.historical_candles to service_role;
