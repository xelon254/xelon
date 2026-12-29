-- Xelon Market — KYC retention cleanup
-- Run after supabase/kyc.sql and before deploying scripts/kyc-cleanup.mjs.
-- Safe to re-run.
--
-- Approved and rejected submissions keep their status, timestamps, document
-- hashes and id_number_hash for duplicate protection; readable PII, scan
-- details and remaining document bytes are removed after the retention window.

alter table public.kyc_submissions
  add column if not exists id_number_hash text;

alter table public.kyc_submissions
  alter column full_name drop not null,
  alter column id_number drop not null,
  alter column date_of_birth drop not null;

create index if not exists kyc_submissions_id_number_hash_status_idx
  on public.kyc_submissions (id_number_hash, status);

create or replace function public.cleanup_kyc_retention(
  p_retention_hours integer default 24
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hours integer;
  v_cutoff timestamptz;
  v_documents integer := 0;
  v_submissions integer := 0;
  v_profiles integer := 0;
  v_skipped integer := 0;
begin
  v_hours := greatest(coalesce(p_retention_hours, 24), 0);
  v_cutoff := now() - make_interval(hours => v_hours);
  delete from public.kyc_documents d
  using public.kyc_submissions s
  where d.submission_id = s.id
    and s.status in ('approved', 'rejected')
    and s.reviewed_at is not null
    and s.reviewed_at < v_cutoff;
  get diagnostics v_documents = row_count;

  update public.kyc_submissions
     set full_name = null,
         id_number = null,
         date_of_birth = null,
         checks = '{}'::jsonb,
         reject_reason = null
   where status in ('approved', 'rejected')
     and reviewed_at is not null
     and reviewed_at < v_cutoff
     and (id_number is null or id_number_hash is not null)
     and (
       full_name is not null
       or id_number is not null
       or date_of_birth is not null
       or checks <> '{}'::jsonb
       or reject_reason is not null
     );
  get diagnostics v_submissions = row_count;

  select count(*) into v_skipped
    from public.kyc_submissions
   where status in ('approved', 'rejected')
     and reviewed_at is not null
     and reviewed_at < v_cutoff
     and id_number is not null
     and id_number_hash is null;

  update public.profiles
     set kyc_reason = null
   where kyc_status in ('approved', 'rejected')
     and kyc_reviewed_at is not null
     and kyc_reviewed_at < v_cutoff
     and kyc_reason is not null;
  get diagnostics v_profiles = row_count;

  return jsonb_build_object(
    'retention_hours', v_hours,
    'cutoff', v_cutoff,
    'documents_deleted', v_documents,
    'submissions_redacted', v_submissions,
    'profiles_redacted', v_profiles,
    'skipped_missing_id_hash', v_skipped
  );
end;
$$;

revoke all on function public.cleanup_kyc_retention(integer) from public, anon, authenticated;
grant execute on function public.cleanup_kyc_retention(integer) to service_role;
