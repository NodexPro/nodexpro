-- Client Operations: first-year historical Excel identities for unambiguous legacy offices.
-- Existing offices that already have working periods never received work-start
-- (set_office_work_start is blocked by OFFICE_ALREADY_HAS_PERIODS). Migration 233
-- therefore did not fill January–(start-1) of the first year.
--
-- Work-start is recorded only when the first opened year is a contiguous suffix
-- through December (August–December qualifies; 02+05 or a lone 08 does not).
-- Ambiguous first years wait for Owner/Admin confirmation. Then insert only
-- months of that first year that are strictly before work-start. Those months
-- are historical Excel identities. Existing working months are not converted.
-- Missing working months after the start are not invented here. Does not invent
-- years the office never opened. GET remains read-only. Do not edit 233.
-- DO NOT APPLY until release approval.

with keys as (
  select distinct k.organization_id, k.operational_period_key
  from (
    select o.organization_id, o.operational_period_key
    from public.client_operations_opened_operational_periods o
    union
    select s.organization_id, s.operational_period_key
    from public.client_operations_period_applicability_snapshots s
    union
    select f.organization_id, f.operational_period_key
    from public.client_operations_period_material_facts f
  ) k
  where k.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
),
first_per_org as (
  select organization_id, min(operational_period_key) as first_period
  from keys
  group by organization_id
),
unambiguous as (
  select f.organization_id, f.first_period
  from first_per_org f
  join public.organizations org on org.id = f.organization_id
  where org.client_operations_work_start_period_key is null
    and f.first_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    and not exists (
      select 1
      from generate_series(
        substring(f.first_period from 6 for 2)::int,
        12
      ) as gs(m)
      where not exists (
        select 1
        from keys k
        where k.organization_id = f.organization_id
          and k.operational_period_key =
            substring(f.first_period from 1 for 4)
            || '-' || lpad(gs.m::text, 2, '0')
      )
    )
)
update public.organizations org
set client_operations_work_start_period_key = u.first_period
from unambiguous u
where org.id = u.organization_id
  and org.client_operations_work_start_period_key is null;

-- Historical identities: first-year months strictly before the recorded start.
insert into public.client_operations_opened_operational_periods (
  organization_id,
  operational_period_key,
  work_year,
  opened_by
)
select
  org.id,
  period_key,
  substring(org.client_operations_work_start_period_key from 1 for 4)::int,
  null
from public.organizations org
cross join generate_series(1, 12) as gs(m)
cross join lateral (
  select
    substring(org.client_operations_work_start_period_key from 1 for 4)
      || '-' || lpad(gs.m::text, 2, '0') as period_key
) p
where org.client_operations_work_start_period_key is not null
  and org.client_operations_work_start_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  and p.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  and p.period_key < org.client_operations_work_start_period_key
on conflict (organization_id, operational_period_key) do nothing;
