-- P11.3: Work Engine module registry (required for requireModuleActive('work_engine')).
-- RBAC permission codes were seeded in 109_work_engine_foundation.sql.

insert into public.modules (
  code,
  name,
  description,
  scope_type,
  is_active,
  is_sellable,
  default_visibility,
  is_system
) values (
  'work_engine',
  'Work Engine',
  'Workflow orchestration, SLA, reminders, and escalations',
  'global',
  true,
  false,
  'visible',
  true
) on conflict (code) do update set
  name = excluded.name,
  description = excluded.description,
  is_active = excluded.is_active,
  is_sellable = excluded.is_sellable,
  default_visibility = excluded.default_visibility,
  is_system = excluded.is_system;

-- Preserve implicit access for existing tenants.
insert into public.organization_modules (organization_id, module_id, status, activated_at)
select o.id, m.id, 'active', now()
from public.organizations o
cross join public.modules m
where m.code = 'work_engine'
  and not exists (
    select 1
    from public.organization_modules om
    where om.organization_id = o.id
      and om.module_id = m.id
  );

-- Legacy org bootstrap via starter/pro/enterprise plans.
insert into public.plan_modules (plan_id, module_id)
select p.id, m.id
from public.plans p
cross join public.modules m
where m.code = 'work_engine'
  and p.code in ('starter', 'pro', 'enterprise')
on conflict (plan_id, module_id) do nothing;
