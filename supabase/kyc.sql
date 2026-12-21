-- ---------------------------------------------------------------------------
-- Xelon Market — Identity verification (KYC)
-- ---------------------------------------------------------------------------
-- Run once in the Supabase SQL editor after supabase/fund-flows.sql.
-- Safe to re-run. Re-run this file if fund-flows.sql is re-run, because the
-- withdrawal insert policy below adds the approved-KYC requirement.
--
-- Scope: live withdrawals require an approved National ID check. Deposits are
-- never blocked, and practice accounts are unaffected.

-- ---------------------------------------------------------------------------
-- 1. Profiles: KYC state
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists kyc_status text not null default 'unverified';

alter table public.profiles
  drop constraint if exists profiles_kyc_status_check;
alter table public.profiles
  add constraint profiles_kyc_status_check
  check (kyc_status in ('unverified', 'pending', 'approved', 'rejected'));

alter table public.profiles
  add column if not exists kyc_reason text;

alter table public.profiles
  add column if not exists kyc_reviewed_at timestamptz;

-- The existing "Users can update own profile" policy lets a user update their
-- own row, so a plain column would let them set kyc_status themselves. Pin the
-- privileged columns for non-admin users; full_name/country remain editable.
create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and auth.uid() = old.id
     and not public.is_admin() then
    new.balance := old.balance;
    new.is_admin := old.is_admin;
    new.email := old.email;
    new.kyc_status := old.kyc_status;
    new.kyc_reason := old.kyc_reason;
    new.kyc_reviewed_at := old.kyc_reviewed_at;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_privileged_columns on public.profiles;
create trigger guard_profile_privileged_columns
  before update on public.profiles
  for each row
  execute procedure public.guard_profile_privileged_columns();

-- ---------------------------------------------------------------------------
-- 2. KYC submissions
-- ---------------------------------------------------------------------------
create table if not exists public.kyc_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  doc_type text not null default 'national_id'
    check (doc_type in ('national_id')),
  full_name text not null,
  id_number text not null,
  date_of_birth date not null,
  -- SHA-256 of the uploaded JPEGs plus 64-bit difference hashes used to spot
  -- reused documents across accounts.
  front_hash text not null,
  back_hash text not null,
  selfie_hash text not null,
  front_phash text not null,
  back_phash text not null,
  selfie_phash text not null,
  -- Automated scan report (client OCR/face checks + server image metrics).
  checks jsonb not null default '{}'::jsonb,
  reject_reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id)
);

create index if not exists kyc_submissions_user_id_created_at_idx
  on public.kyc_submissions (user_id, created_at desc);

create index if not exists kyc_submissions_status_created_at_idx
  on public.kyc_submissions (status, created_at desc);

create unique index if not exists kyc_submissions_one_pending_per_user_idx
  on public.kyc_submissions (user_id)
  where status = 'pending';

alter table public.kyc_submissions enable row level security;

drop policy if exists "Users can view own KYC submissions" on public.kyc_submissions;
create policy "Users can view own KYC submissions"
  on public.kyc_submissions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Admins can view all KYC submissions" on public.kyc_submissions;
create policy "Admins can view all KYC submissions"
  on public.kyc_submissions
  for select
  to authenticated
  using (public.is_admin());

-- No insert/update/delete policies for users on purpose: the upload route
-- writes through the service role and admins decide through the RPC below.

-- Drop the Storage path columns from the earlier draft of this file; this
-- self-hosted stack has no Storage service, documents live in kyc_documents.
alter table public.kyc_submissions
  drop column if exists front_path,
  drop column if exists back_path,
  drop column if exists selfie_path;

-- ---------------------------------------------------------------------------
-- 3. Private document bytes
-- ---------------------------------------------------------------------------
-- JPEG bytes for the three uploads. No RLS policies are defined: only the
-- service role (upload route + admin-only preview route) may read or write.
create table if not exists public.kyc_documents (
  submission_id uuid not null references public.kyc_submissions (id) on delete cascade,
  kind text not null check (kind in ('front', 'back', 'selfie')),
  content_type text not null default 'image/jpeg',
  byte_size integer not null check (byte_size > 0 and byte_size <= 8388608),
  data bytea not null,
  created_at timestamptz not null default now(),
  primary key (submission_id, kind)
);

alter table public.kyc_documents enable row level security;

revoke all on table public.kyc_documents from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Approved-KYC helper + withdrawal gate
-- ---------------------------------------------------------------------------
create or replace function public.has_approved_kyc()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.kyc_status = 'approved' from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

revoke all on function public.has_approved_kyc() from public, anon;
grant execute on function public.has_approved_kyc() to authenticated;

drop policy if exists "Users can request own withdrawals" on public.withdrawal_requests;
create policy "Users can request own withdrawals"
  on public.withdrawal_requests
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending'
    and public.has_approved_kyc()
  );

-- ---------------------------------------------------------------------------
-- 5. Admin review (approve / reject a submission atomically)
-- ---------------------------------------------------------------------------
create or replace function public.review_kyc_submission(
  p_submission_id uuid,
  p_approve boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := auth.uid();
  v_submission public.kyc_submissions%rowtype;
  v_reason text;
begin
  if v_admin is null or not public.is_admin() then
    raise exception 'Access denied.';
  end if;

  select * into v_submission
    from public.kyc_submissions
   where id = p_submission_id
   for update;

  if not found then
    raise exception 'KYC submission not found.';
  end if;

  if v_submission.status <> 'pending' then
    raise exception 'This submission has already been reviewed.';
  end if;

  if p_approve then
    update public.kyc_submissions
       set status = 'approved',
           reject_reason = null,
           reviewed_at = now(),
           reviewed_by = v_admin
     where id = v_submission.id;

    update public.profiles
       set kyc_status = 'approved',
           kyc_reason = null,
           kyc_reviewed_at = now()
     where id = v_submission.user_id;

    -- Free the stored JPEG bytes once the check is approved; the submission
    -- row (hashes, checks, review metadata) stays for history and duplicate
    -- detection.
    delete from public.kyc_documents
     where submission_id = v_submission.id;
  else
    v_reason := coalesce(
      nullif(btrim(coalesce(p_reason, '')), ''),
      'Verification was not approved.'
    );

    update public.kyc_submissions
       set status = 'rejected',
           reject_reason = v_reason,
           reviewed_at = now(),
           reviewed_by = v_admin
     where id = v_submission.id;

    update public.profiles
       set kyc_status = 'rejected',
           kyc_reason = v_reason,
           kyc_reviewed_at = now()
     where id = v_submission.user_id;
  end if;
end;
$$;

revoke all on function public.review_kyc_submission(uuid, boolean, text) from public, anon;
grant execute on function public.review_kyc_submission(uuid, boolean, text) to authenticated;
