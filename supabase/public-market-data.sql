-- Xelon Market — public market data read access
-- Run after supabase/live-trading.sql. Safe to re-run.
--
-- /api/quotes and /api/candles use a cookie-free anon client so public pages
-- and market polls do not trigger Supabase Auth on every request.

drop policy if exists "Read quotes anonymously" on public.market_quotes;
create policy "Read quotes anonymously"
  on public.market_quotes
  for select
  to anon
  using (true);

drop policy if exists "Read candles anonymously" on public.candles;
create policy "Read candles anonymously"
  on public.candles
  for select
  to anon
  using (true);
