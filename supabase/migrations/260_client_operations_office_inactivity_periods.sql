-- Client Operations: persisted office inactivity intervals by operational period.
-- Core clients.status is current membership only. activity_timeline / audit_log are
-- timestamps, not YYYY-MM work-tab membership. Do not invent clients.ended_at.
-- Additive. No backfill. Do not apply until owner review.
--
-- Existing inactive clients without rows here keep clients.status and are treated as
-- globally inactive in every work tab until a named command writes an interval.
-- Production API without this table still updates clients.status; interval I/O no-ops.
--
-- RLS / RBAC / tenant isolation:
--   SELECT for authenticated org members via organizations_for_current_auth_user.
--   INSERT/UPDATE/DELETE have no authenticated policies (RLS deny).
--   Writes go through security-definer RPC, service_role execute only.
--   RPC requires active organization membership and client.organization_id match.

create extension if not exists btree_gist;

create table if not exists public.client_operations_office_inactivity_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  from_period_key text not null
    check (from_period_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  to_period_key text null
    check (
      to_period_key is null
      or to_period_key ~ '^\d{4}-(0[1-9]|1[0-2])$'
    ),
  inactivity_range int4range generated always as (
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

comment on table public.client_operations_office_inactivity_periods is
  'Client Operations work-tab inactivity ranges (YYYY-MM). Survives reactivation. Not clients.ended_at and not Core timeline.';

alter table public.client_operations_office_inactivity_periods
  add column if not exists inactivity_range int4range generated always as (
    int4range(
      (split_part(from_period_key, '-', 1)::int * 12 + split_part(from_period_key, '-', 2)::int),
      case
        when to_period_key is null then 2147483647
        else (split_part(to_period_key, '-', 1)::int * 12 + split_part(to_period_key, '-', 2)::int) + 1
      end,
      '[)'
    )
  ) stored;

create index if not exists idx_co_office_inactivity_org_client
  on public.client_operations_office_inactivity_periods (organization_id, client_id);

create unique index if not exists idx_co_office_inactivity_one_open
  on public.client_operations_office_inactivity_periods (organization_id, client_id)
  where to_period_key is null;

alter table public.client_operations_office_inactivity_periods
  drop constraint if exists co_office_inactivity_no_overlap;

alter table public.client_operations_office_inactivity_periods
  add constraint co_office_inactivity_no_overlap
  exclude using gist (
    organization_id with =,
    client_id with =,
    inactivity_range with &&
  );

alter table public.client_operations_office_inactivity_periods enable row level security;

drop policy if exists co_office_inactivity_select_org_member on public.client_operations_office_inactivity_periods;
create policy co_office_inactivity_select_org_member
  on public.client_operations_office_inactivity_periods for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_office_inactivity_periods from public;
revoke all on table public.client_operations_office_inactivity_periods from anon;
grant select on table public.client_operations_office_inactivity_periods to authenticated;
grant all on table public.client_operations_office_inactivity_periods to service_role;

create or replace function public.apply_client_operations_office_status(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_status text,
  p_ended_at timestamptz,
  p_write_ended_at boolean,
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

  if p_status is null or p_status not in ('active', 'inactive', 'pending') then
    raise exception 'invalid client status' using errcode = '22023';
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
    raise exception 'only one open inactivity interval is allowed' using errcode = '22023';
  end if;

  update public.clients
  set
    status = p_status,
    ended_at = case when coalesce(p_write_ended_at, false) then p_ended_at else ended_at end,
    updated_at = now()
  where id = p_client_id
    and organization_id = p_organization_id
    and coalesce(is_archived, false) = false;

  if not found then
    raise exception 'client not found in organization' using errcode = '22023';
  end if;

  delete from public.client_operations_office_inactivity_periods
  where organization_id = p_organization_id
    and client_id = p_client_id;

  insert into public.client_operations_office_inactivity_periods (
    organization_id,
    client_id,
    from_period_key,
    to_period_key,
    created_by,
    updated_at
  )
  select
    p_organization_id,
    p_client_id,
    nullif(trim(both from coalesce(item->>'from_period_key', '')), ''),
    nullif(trim(both from coalesce(item->>'to_period_key', '')), ''),
    p_actor_user_id,
    now()
  from jsonb_array_elements(v_intervals) as item
  where nullif(trim(both from coalesce(item->>'from_period_key', '')), '') is not null;
end;
$$;

comment on function public.apply_client_operations_office_status(
  uuid, uuid, uuid, text, timestamptz, boolean, jsonb
) is
  'Atomic office status + inactivity intervals. One open interval. No overlapping ranges. Never invents ended_at.';

revoke all on function public.apply_client_operations_office_status(
  uuid, uuid, uuid, text, timestamptz, boolean, jsonb
) from public;
revoke all on function public.apply_client_operations_office_status(
  uuid, uuid, uuid, text, timestamptz, boolean, jsonb
) from anon, authenticated;
grant execute on function public.apply_client_operations_office_status(
  uuid, uuid, uuid, text, timestamptz, boolean, jsonb
) to service_role;

-- Rollback (do not run with this file; owner-only)
-- After apply, interval rows may exist. Do not drop the table if API/Web already wrote history.
-- Safe rollback of BUG-004 is API + Web only: deploy the previous SHA and leave this additive schema.
-- Old API ignores the table and does not call this RPC.
