-- P0 defense in depth after 191/192. Re-revokes PostgREST grants that later
-- migrations restored (notably 220) and denies browser Storage object access.
-- Backend keeps service_role (BYPASSRLS). First-party WEB uses Auth only.
-- Do not apply to production without explicit approval. Idempotent REVOKE.

-- 1) In-scope Core / Clients / membership tables: no anon/authenticated DML or SELECT.
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients',
    'client_contacts',
    'client_notes',
    'client_tags',
    'entity_file_links',
    'file_assets',
    'organizations',
    'organization_memberships',
    'organization_users',
    'organization_member_client_access',
    'organization_member_client_grants',
    'users',
    'audit_log',
    'user_invitations',
    'privileged_mfa_recovery_codes',
    'security_rate_buckets',
    'user_access_token_revocations',
    'client_annual_report_year_instance_date_revisions'
  ]
  loop
    if exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = t
    ) then
      execute format('revoke all on table public.%I from public, anon, authenticated', t);
    end if;
  end loop;
end
$$;

-- 2) FORCE RLS on tenant tables (does not stop service_role BYPASSRLS).
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients',
    'file_assets',
    'entity_file_links',
    'organization_memberships',
    'organization_member_client_access',
    'organization_member_client_grants'
  ]
  loop
    if exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = t
    ) then
      execute format('alter table public.%I enable row level security', t);
      execute format('alter table public.%I force row level security', t);
    end if;
  end loop;
end
$$;

-- 3) Storage: private buckets stay private; authenticated/anon cannot read/write objects.
-- service_role continues to create signed URLs after API authz.
drop policy if exists storage_objects_deny_anon_select on storage.objects;
drop policy if exists storage_objects_deny_authenticated_select on storage.objects;
drop policy if exists storage_objects_deny_anon_write on storage.objects;
drop policy if exists storage_objects_deny_authenticated_write on storage.objects;

create policy storage_objects_deny_anon_select
  on storage.objects for select to anon using (false);
create policy storage_objects_deny_authenticated_select
  on storage.objects for select to authenticated using (false);
create policy storage_objects_deny_anon_write
  on storage.objects for insert to anon with check (false);
create policy storage_objects_deny_authenticated_write
  on storage.objects for insert to authenticated with check (false);

drop policy if exists storage_objects_deny_anon_update on storage.objects;
drop policy if exists storage_objects_deny_authenticated_update on storage.objects;
drop policy if exists storage_objects_deny_anon_delete on storage.objects;
drop policy if exists storage_objects_deny_authenticated_delete on storage.objects;

create policy storage_objects_deny_anon_update
  on storage.objects for update to anon using (false) with check (false);
create policy storage_objects_deny_authenticated_update
  on storage.objects for update to authenticated using (false) with check (false);
create policy storage_objects_deny_anon_delete
  on storage.objects for delete to anon using (false);
create policy storage_objects_deny_authenticated_delete
  on storage.objects for delete to authenticated using (false);
