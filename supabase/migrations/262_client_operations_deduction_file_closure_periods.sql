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
--
-- Concurrency / freeze point:
--   pg_advisory_xact_lock per org+client+file_kind, then SELECT FOR UPDATE.
--   RPC applies close/reopen from p_selected_period_key against locked current
--   rows. It does not accept a client-built interval list (no lost updates).
--   Period inheritance: the command applies from the selected tab until the
--   next explicit state. Reactivation splits a completed interval. Closure
--   before a later interval fills the gap and merges, it is not ignored.
--   Periods before the selected tab cannot change, including repeated cycles.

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

drop function if exists public.apply_client_operations_deduction_file_closure(uuid, uuid, uuid, text, jsonb);
drop function if exists public.apply_client_operations_deduction_file_closure(uuid, uuid, uuid, text, text, boolean);

create or replace function public.apply_client_operations_deduction_file_closure(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_file_kind text,
  p_selected_period_key text,
  p_inactive boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_selected text;
  v_prev text;
  v_year int;
  v_month int;
  v_currently_closed boolean;
  v_existing jsonb;
  v_next jsonb;
  v_elem jsonb;
  v_before jsonb;
  v_later jsonb;
  v_next_iv jsonb;
  v_new_to text;
  v_raw jsonb;
  v_last jsonb;
  v_last_to text;
  v_last_next text;
  v_item_from text;
  v_item_to text;
  v_union_to text;
  v_cursor text;
  v_min text;
  v_ly int;
  v_lm int;
  v_cy int;
  v_cm int;
  v_existing_covered boolean;
  v_next_covered boolean;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  if p_file_kind is null or p_file_kind not in ('income_tax_deductions', 'national_insurance_deductions') then
    raise exception 'invalid deduction file_kind' using errcode = '22023';
  end if;

  v_selected := nullif(trim(both from coalesce(p_selected_period_key, '')), '');
  if v_selected is null or v_selected !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'operational_period_key must be YYYY-MM' using errcode = '22023';
  end if;
  if p_inactive is null then
    raise exception 'inactive required' using errcode = '22023';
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

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_organization_id::text || ':' || p_client_id::text || ':deduction_file_closure:' || p_file_kind,
      0
    )
  );

  perform 1
  from public.client_operations_deduction_file_closure_periods r
  where r.organization_id = p_organization_id
    and r.client_id = p_client_id
    and r.file_kind = p_file_kind
  for update;

  v_year := split_part(v_selected, '-', 1)::int;
  v_month := split_part(v_selected, '-', 2)::int;
  if v_month = 1 then
    v_prev := (v_year - 1)::text || '-12';
  else
    v_prev := v_year::text || '-' || lpad((v_month - 1)::text, 2, '0');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'from_period_key', e.from_period_key,
        'to_period_key', e.to_period_key
      )
      order by e.from_period_key
    ),
    '[]'::jsonb
  )
  into v_existing
  from public.client_operations_deduction_file_closure_periods e
  where e.organization_id = p_organization_id
    and e.client_id = p_client_id
    and e.file_kind = p_file_kind;

  select exists (
    select 1
    from jsonb_array_elements(v_existing) x
    where v_selected >= x->>'from_period_key'
      and (
        x->>'to_period_key' is null
        or x->>'to_period_key' = ''
        or v_selected <= x->>'to_period_key'
      )
  )
  into v_currently_closed;

  if p_inactive then
    if v_currently_closed then
      v_raw := v_existing;
    else
      v_before := '[]'::jsonb;
      v_later := '[]'::jsonb;
      for v_elem in
        select value
        from jsonb_array_elements(v_existing) as t(value)
        order by value->>'from_period_key'
      loop
        if v_elem->>'to_period_key' is not null
           and v_elem->>'to_period_key' <> ''
           and (v_elem->>'to_period_key') < v_selected then
          v_before := v_before || jsonb_build_array(v_elem);
        elsif (v_elem->>'from_period_key') > v_selected then
          v_later := v_later || jsonb_build_array(v_elem);
        end if;
      end loop;
      if jsonb_array_length(v_later) > 0 then
        v_next_iv := v_later -> 0;
        v_new_to := nullif(v_next_iv->>'to_period_key', '');
        v_later := v_later - 0;
      else
        v_new_to := null;
      end if;
      v_raw := v_before
        || jsonb_build_array(
          jsonb_build_object(
            'from_period_key', v_selected,
            'to_period_key', v_new_to
          )
        )
        || v_later;
    end if;
  else
    if not v_currently_closed then
      v_raw := v_existing;
    else
      v_raw := '[]'::jsonb;
      for v_elem in
        select value
        from jsonb_array_elements(v_existing) as t(value)
        order by value->>'from_period_key'
      loop
        if v_selected >= v_elem->>'from_period_key'
           and (
             v_elem->>'to_period_key' is null
             or v_elem->>'to_period_key' = ''
             or v_selected <= v_elem->>'to_period_key'
           ) then
          if (v_elem->>'from_period_key') < v_selected
             and v_prev is not null
             and v_prev >= v_elem->>'from_period_key' then
            v_raw := v_raw || jsonb_build_array(
              jsonb_build_object(
                'from_period_key', v_elem->>'from_period_key',
                'to_period_key', v_prev
              )
            );
          end if;
        else
          v_raw := v_raw || jsonb_build_array(v_elem);
        end if;
      end loop;
    end if;
  end if;

  v_next := '[]'::jsonb;
  for v_elem in
    select value
    from jsonb_array_elements(v_raw) as t(value)
    order by value->>'from_period_key'
  loop
    if jsonb_array_length(v_next) = 0 then
      v_next := jsonb_build_array(v_elem);
      continue;
    end if;
    v_last := v_next -> -1;
    v_last_to := nullif(v_last->>'to_period_key', '');
    v_item_from := v_elem->>'from_period_key';
    v_item_to := nullif(v_elem->>'to_period_key', '');
    if v_last_to is null then
      continue;
    end if;
    v_ly := split_part(v_last_to, '-', 1)::int;
    v_lm := split_part(v_last_to, '-', 2)::int;
    if v_lm = 12 then
      v_last_next := (v_ly + 1)::text || '-01';
    else
      v_last_next := v_ly::text || '-' || lpad((v_lm + 1)::text, 2, '0');
    end if;
    if v_last_next >= v_item_from then
      if v_item_to is null then
        v_union_to := null;
      elsif v_last_to >= v_item_to then
        v_union_to := v_last_to;
      else
        v_union_to := v_item_to;
      end if;
      v_next := (v_next - (jsonb_array_length(v_next) - 1))
        || jsonb_build_array(
          jsonb_build_object(
            'from_period_key', v_last->>'from_period_key',
            'to_period_key', v_union_to
          )
        );
    else
      v_next := v_next || jsonb_build_array(v_elem);
    end if;
  end loop;

  v_min := least(
    (
      select min(x->>'from_period_key')
      from jsonb_array_elements(v_existing || v_next) x
      where x->>'from_period_key' ~ '^\d{4}-(0[1-9]|1[0-2])$'
    ),
    v_prev
  );
  if v_min is not null and v_min <= v_prev then
    v_cursor := v_min;
    while v_cursor is not null and v_cursor <= v_prev loop
      select exists (
        select 1
        from jsonb_array_elements(v_existing) x
        where v_cursor >= x->>'from_period_key'
          and (
            x->>'to_period_key' is null
            or x->>'to_period_key' = ''
            or v_cursor <= x->>'to_period_key'
          )
      )
      into v_existing_covered;
      select exists (
        select 1
        from jsonb_array_elements(v_next) x
        where v_cursor >= x->>'from_period_key'
          and (
            x->>'to_period_key' is null
            or x->>'to_period_key' = ''
            or v_cursor <= x->>'to_period_key'
          )
      )
      into v_next_covered;
      if v_existing_covered is distinct from v_next_covered then
        raise exception 'cannot rewrite periods before the selected tab'
          using errcode = '22023';
      end if;
      v_cy := split_part(v_cursor, '-', 1)::int;
      v_cm := split_part(v_cursor, '-', 2)::int;
      if v_cm = 12 then
        v_cursor := (v_cy + 1)::text || '-01';
      else
        v_cursor := v_cy::text || '-' || lpad((v_cm + 1)::text, 2, '0');
      end if;
    end loop;
  end if;

  if v_existing is not distinct from v_next then
    return false;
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
    item->>'from_period_key',
    nullif(item->>'to_period_key', ''),
    p_actor_user_id,
    now()
  from jsonb_array_elements(v_next) as item
  where nullif(item->>'from_period_key', '') is not null;

  return true;
end;
$$;

comment on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, text, boolean
) is
  'Lock org+client+file_kind. Apply close/reopen from the selected tab until the next explicit state. Split completed intervals on reopen. Fill the gap before a later closed range. Never rewrite earlier periods.';

revoke all on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, text, boolean
) from public;
revoke all on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, text, boolean
) from anon, authenticated;
grant execute on function public.apply_client_operations_deduction_file_closure(
  uuid, uuid, uuid, text, text, boolean
) to service_role;
