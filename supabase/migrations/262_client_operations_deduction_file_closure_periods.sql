-- Client Operations: close / reopen תיק ניכויים from the selected operational tab.
-- Reuses the 260 interval model (from/to YYYY-MM, one open range, no overlap)
-- for two independent files: income_tax_deductions and national_insurance_deductions.
-- Start of close/reactivate is operational_period_key of the selected work tab.
-- Does not rewrite previous months. Does not delete file numbers or history.
-- Additive. No backfill. Do not apply until owner review.
--
-- Tenant isolation / RLS / RBAC:
--   RLS + FORCE RLS. Intentionally no CREATE POLICY.
--   Authenticated/anon/public have no table privileges: no PostgREST SELECT,
--   INSERT, UPDATE, or DELETE. Assigned-client RBAC cannot be bypassed here.
--   Reads: backend aggregate via service_role (BYPASSRLS).
--   Writes: named commands via security-definer RPC, EXECUTE service_role only,
--   after client_operations.edit + assertCanAccessClientFromContext.
--   RPC requires active organization membership and client.organization_id match.
--   Trigger rejects cross-tenant client_id / organization_id pairs.

create extension if not exists btree_gist;

create table if not exists public.client_operations_deduction_file_closure_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  file_kind text not null
    check (file_kind in ('income_tax_deductions', 'national_insurance_deductions')),
  from_period_key text not null
    check (from_period_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  to_period_key text null
    check (
      to_period_key is null
      or to_period_key ~ '^\d{4}-(0[1-9]|1[0-2])$'
    ),
  closure_range int4range generated always as (
    int4range(
      (split_part(from_period_key, '-', 1)::int * 12 + split_part(from_period_key, '-', 2)::int),
      case
        when to_period_key is null then 2147483647
        else (split_part(to_period_key, '-', 1)::int * 12 + split_part(to_period_key, '-', 2)::int) + 1
      end,
      '[)'
    )
  ) stored,
  created_at timestamptz not null default now(),
  created_by uuid null references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (to_period_key is null or to_period_key >= from_period_key)
);

comment on table public.client_operations_deduction_file_closure_periods is
  'Client Operations תיק ניכויים closed ranges by selected operational YYYY-MM. Independent per file_kind. Survives reopen. Does not delete file numbers.';

create index if not exists idx_co_deduction_file_closure_org_client_kind
  on public.client_operations_deduction_file_closure_periods (organization_id, client_id, file_kind);

create unique index if not exists idx_co_deduction_file_closure_one_open
  on public.client_operations_deduction_file_closure_periods (organization_id, client_id, file_kind)
  where to_period_key is null;

alter table public.client_operations_deduction_file_closure_periods
  drop constraint if exists co_deduction_file_closure_no_overlap;

alter table public.client_operations_deduction_file_closure_periods
  add constraint co_deduction_file_closure_no_overlap
  exclude using gist (
    organization_id with =,
    client_id with =,
    file_kind with =,
    closure_range with &&
  );

create or replace function public.client_operations_deduction_file_closure_assert_tenant()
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
    raise exception 'deduction_file_closure organization_id must match clients.organization_id'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists client_operations_deduction_file_closure_assert_tenant
  on public.client_operations_deduction_file_closure_periods;
create trigger client_operations_deduction_file_closure_assert_tenant
  before insert or update on public.client_operations_deduction_file_closure_periods
  for each row execute function public.client_operations_deduction_file_closure_assert_tenant();

alter table public.client_operations_deduction_file_closure_periods enable row level security;
alter table public.client_operations_deduction_file_closure_periods force row level security;

revoke all on table public.client_operations_deduction_file_closure_periods from public;
revoke all on table public.client_operations_deduction_file_closure_periods from anon;
revoke all on table public.client_operations_deduction_file_closure_periods from authenticated;
grant all on table public.client_operations_deduction_file_closure_periods to service_role;

create or replace function public.apply_client_operations_deduction_file_closure(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_file_kind text,
  p_intervals jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intervals jsonb;
  v_item jsonb;
  v_from text;
  v_to text;
  v_open_count int := 0;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  if p_file_kind is null or p_file_kind not in ('income_tax_deductions', 'national_insurance_deductions') then
    raise exception 'invalid deduction file_kind' using errcode = '22023';
  end if;

  v_intervals := coalesce(p_intervals, '[]'::jsonb);
  if jsonb_typeof(v_intervals) <> 'array' then
    raise exception 'intervals must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(v_intervals) > 240 then
    raise exception 'intervals bulk size invalid' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = p_actor_user_id
      and m.status = 'active'
  ) then
    raise exception 'user is not an active member of organization' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.clients c
    where c.id = p_client_id
      and c.organization_id = p_organization_id
      and coalesce(c.is_archived, false) = false
  ) then
    raise exception 'client not found in organization' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(v_intervals)
  loop
    v_from := nullif(trim(both from coalesce(v_item->>'from_period_key', '')), '');
    v_to := nullif(trim(both from coalesce(v_item->>'to_period_key', '')), '');
    if v_from is null or v_from !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'invalid from_period_key' using errcode = '22023';
    end if;
    if v_to is not null and v_to !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'invalid to_period_key' using errcode = '22023';
    end if;
    if v_to is not null and v_to < v_from then
      raise exception 'to_period_key before from_period_key' using errcode = '22023';
    end if;
    if v_to is null then
      v_open_count := v_open_count + 1;
    end if;
  end loop;

  if v_open_count > 1 then
    raise exception 'only one open closure interval is allowed' using errcode = '22023';
  end if;

  delete from public.client_operations_deduction_file_closure_periods
  where organization_id = p_organization_id
    and client_id = p_client_id
    and file_kind = p_file_kind;

  insert into public.client_operations_deduction_file_closure_periods (
    organization_id,
    client_id,
    file_kind,
    from_period_key,
    to_period_key,
    created_by,
    updated_at
  )
  select
    p_organization_id,
    p_client_id,
    p_file_kind,
    nullif(trim(both from coalesce(item->>'from_period_key', '')), ''),
    nullif(trim(both from coalesce(item->>'to_period_key', '')), ''),
    p_actor_user_id,
    now()
  from jsonb_array_elements(v_intervals) as item
  where nullif(trim(both from coalesce(item->>'from_period_key', '')), '') is not null;
end;
$$;

comment on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, jsonb
) is
  'Atomic תיק ניכויים close/reopen intervals for one file_kind. Selected-tab start. One open interval. No overlap.';

revoke all on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, jsonb
) from public;
revoke all on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, jsonb
) from anon, authenticated;
grant execute on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, jsonb
) to service_role;
