-- Client Operations annual workspace.
-- 1) Opened operational-period tab identities (YYYY-MM).
-- 2) Core write-once office work-start (month + year chosen by admin on first CO open).
-- Tab identity only. Does not freeze tax settings, snapshots, material facts,
-- obligations, or legal dues. Does not backfill skipped historical months
-- and does not invent fictitious historical obligations for existing offices.
-- DO NOT APPLY until release approval.

-- ---------------------------------------------------------------------------
-- Opened work-year period identities
-- ---------------------------------------------------------------------------
create table if not exists public.client_operations_opened_operational_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  work_year integer not null
    check (work_year >= 2000 and work_year <= 2100),
  opened_at timestamptz not null default now(),
  opened_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, operational_period_key)
);

comment on table public.client_operations_opened_operational_periods is
  'CO-232: opened Client Operations work-year tab identities (YYYY-MM). Not applicability snapshots and not legal dues.';

create index if not exists idx_co_opened_periods_org_year
  on public.client_operations_opened_operational_periods (organization_id, work_year);

alter table public.client_operations_opened_operational_periods enable row level security;
alter table public.client_operations_opened_operational_periods force row level security;

drop policy if exists "co_opened_periods_select_org_member"
  on public.client_operations_opened_operational_periods;
create policy "co_opened_periods_select_org_member"
  on public.client_operations_opened_operational_periods for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "co_opened_periods_insert_org_member"
  on public.client_operations_opened_operational_periods;

revoke all on table public.client_operations_opened_operational_periods from anon, authenticated;
grant select on table public.client_operations_opened_operational_periods to authenticated;
grant all on table public.client_operations_opened_operational_periods to service_role;

-- ---------------------------------------------------------------------------
-- Core office work-start (admin-chosen YYYY-MM). Write-once. No historical backfill.
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column if not exists client_operations_work_start_period_key text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'organizations_client_operations_work_start_period_key_check'
  ) then
    alter table public.organizations
      add constraint organizations_client_operations_work_start_period_key_check
      check (
        client_operations_work_start_period_key is null
        or client_operations_work_start_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      );
  end if;
end
$$;

comment on column public.organizations.client_operations_work_start_period_key is
  'CO-232: admin-chosen Client Operations work-start YYYY-MM on first open. Write-once. Not created_at and not a legal due.';

create or replace function public.client_operations_work_start_freeze()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE'
     and OLD.client_operations_work_start_period_key is not null
     and NEW.client_operations_work_start_period_key is distinct from OLD.client_operations_work_start_period_key
  then
    raise exception 'CLIENT_OPERATIONS_WORK_START_IMMUTABLE'
      using errcode = 'P0001';
  end if;
  return NEW;
end;
$$;

comment on function public.client_operations_work_start_freeze() is
  'CO-232: office work-start period key is write-once after the first named command.';

drop trigger if exists trg_co_work_start_freeze on public.organizations;
create trigger trg_co_work_start_freeze
  before update on public.organizations
  for each row execute function public.client_operations_work_start_freeze();

revoke all on function public.client_operations_work_start_freeze() from public;
revoke all on function public.client_operations_work_start_freeze() from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Known operational period keys: snapshots ∪ material facts ∪ opened identities.
-- Persistence read only. GET must not write.
-- ---------------------------------------------------------------------------
create or replace function public.list_client_operations_known_period_keys(
  p_organization_id uuid
)
returns table(operational_period_key text)
language sql
stable
security definer
set search_path = public
as $$
  select s.operational_period_key
  from (
    select snap.operational_period_key
    from public.client_operations_period_applicability_snapshots snap
    where snap.organization_id = p_organization_id
    union
    select facts.operational_period_key
    from public.client_operations_period_material_facts facts
    where facts.organization_id = p_organization_id
    union
    select opened.operational_period_key
    from public.client_operations_opened_operational_periods opened
    where opened.organization_id = p_organization_id
  ) s
  where s.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
$$;

comment on function public.list_client_operations_known_period_keys(uuid) is
  'CO-232: distinct Client Operations operational_period_key values (snapshots, material facts, opened work-year identities). Persistence read only.';

revoke all on function public.list_client_operations_known_period_keys(uuid) from public;
revoke all on function public.list_client_operations_known_period_keys(uuid) from anon, authenticated;
grant execute on function public.list_client_operations_known_period_keys(uuid) to service_role;

-- Org×period obligation lookup. Kept here so Performance does not occupy 229–231
-- (reserved by the unreleased Security catalog). Idempotent.
create index if not exists idx_client_obligations_org_period
  on public.client_obligations (organization_id, period_key);
