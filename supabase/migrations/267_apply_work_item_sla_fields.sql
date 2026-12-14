-- PERF-03: skip work_items writes when sla_status and due_at are unchanged.
-- Stale overwrite guard uses existing work_items.version plus observed sla_status and due_at.
-- Does not increment version (background SLA must not invalidate in-flight commands).
-- Does not change SLA rules, reminders, escalation, follow-up, or workflow.
-- Tenant: org_id is required in WHERE. service_role only.

drop function if exists public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz);
drop function if exists public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz, integer, text);

create or replace function public.apply_work_item_sla_fields(
  p_org_id uuid,
  p_work_item_id uuid,
  p_sla_status text,
  p_due_at timestamptz,
  p_expected_version integer,
  p_observed_sla_status text,
  p_observed_due_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  updated_count integer := 0;
begin
  if p_org_id is null or p_work_item_id is null then
    raise exception 'org_id and work_item_id are required';
  end if;
  if p_expected_version is null then
    raise exception 'expected_version is required';
  end if;
  if p_sla_status is null or p_sla_status not in ('none', 'on_track', 'due_soon', 'overdue', 'breached') then
    raise exception 'invalid sla_status';
  end if;

  update public.work_items
  set
    sla_status = p_sla_status,
    due_at = coalesce(p_due_at, due_at)
  where id = p_work_item_id
    and org_id = p_org_id
    and version = p_expected_version
    and sla_status is not distinct from p_observed_sla_status
    and due_at is not distinct from p_observed_due_at
    and (
      sla_status is distinct from p_sla_status
      or (p_due_at is not null and due_at is distinct from p_due_at)
    );

  get diagnostics updated_count = row_count;
  return jsonb_build_object(
    'updated', updated_count > 0,
    'updated_count', updated_count,
    'stale', updated_count = 0
  );
end;
$$;

comment on function public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz, integer, text, timestamptz) is
  'Persist work_items.sla_status/due_at only when values change and observed version/status/due_at still match. No SLA policy change. Does not increment version.';

revoke all on function public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz, integer, text, timestamptz) from public;
revoke all on function public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz, integer, text, timestamptz) from anon, authenticated;
grant execute on function public.apply_work_item_sla_fields(uuid, uuid, text, timestamptz, integer, text, timestamptz) to service_role;
