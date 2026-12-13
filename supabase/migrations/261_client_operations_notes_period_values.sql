-- Client Operations הערות: period-scoped Excel cell values.
-- Reuses custom-column forward inheritance (exact period row wins, including
-- explicit empty which stops later tabs and blocks legacy NULL-period notes).
-- Does not copy text into future months. Additive. No backfill. Do not delete
-- history. Do not apply until owner review.
--
-- Legacy rows keep operational_period_key NULL. They remain visible only on
-- tabs with no period pin at or before them.
--
-- Tenant isolation / RLS / RBAC:
--   RLS + FORCE RLS. All authenticated table policies from 033 are dropped.
--   Authenticated/anon/public have no table privileges: no PostgREST SELECT,
--   INSERT, UPDATE, or DELETE. Assigned-client RBAC cannot be bypassed here.
--   Reads: backend aggregate / loadNotesAggregatesByClient via service_role.
--   Writes: named commands via service_role + assertCanAccessClientFromContext.
--   Registry RPC client_operations_registry_facts is SECURITY DEFINER and
--   EXECUTE is granted only to service_role (244/246). It does not depend on
--   authenticated SELECT. API uses supabaseAdmin (BYPASSRLS).
--   Trigger below rejects cross-tenant client_id / organization_id pairs.
--   Unique index: at most one period-scoped row per org+client+YYYY-MM.
--   Multiple NULL-period history rows remain allowed.
--
-- Registry RPC 244 notes payload is not rewritten here.
-- API loadNotesAggregatesByClient reads this column after apply.

alter table public.client_operational_notes
  add column if not exists operational_period_key text null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'client_operational_notes_period_key_format'
  ) then
    alter table public.client_operational_notes
      add constraint client_operational_notes_period_key_format
      check (
        operational_period_key is null
        or operational_period_key ~ '^\d{4}-(0[1-9]|1[0-2])$'
      );
  end if;
end
$$;

create unique index if not exists idx_client_operational_notes_org_client_period
  on public.client_operational_notes (organization_id, client_id, operational_period_key)
  where operational_period_key is not null;

create or replace function public.client_operational_notes_assert_tenant()
returns trigger
language plpgsql
as $$
begin
  if new.organization_id is null or new.client_id is null then
    raise exception 'organization_id and client_id required' using errcode = '23502';
  end if;
  if not exists (
    select 1
    from public.clients c
    where c.id = new.client_id
      and c.organization_id = new.organization_id
  ) then
    raise exception 'client_operational_notes organization_id must match clients.organization_id'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists client_operational_notes_assert_tenant on public.client_operational_notes;
create trigger client_operational_notes_assert_tenant
  before insert or update on public.client_operational_notes
  for each row execute function public.client_operational_notes_assert_tenant();

alter table public.client_operational_notes enable row level security;
alter table public.client_operational_notes force row level security;

drop policy if exists "client_operational_notes_select_org_member" on public.client_operational_notes;
drop policy if exists "client_operational_notes_insert_org_member" on public.client_operational_notes;
drop policy if exists "client_operational_notes_update_org_member" on public.client_operational_notes;
drop policy if exists "client_operational_notes_delete_org_member" on public.client_operational_notes;

revoke all on table public.client_operational_notes from public;
revoke all on table public.client_operational_notes from anon;
revoke all on table public.client_operational_notes from authenticated;
grant all on table public.client_operational_notes to service_role;

comment on column public.client_operational_notes.operational_period_key is
  'YYYY-MM work tab for Excel הערות. NULL = legacy unscoped note. Empty body is an explicit clear that stops forward inheritance, including over legacy NULL rows.';
