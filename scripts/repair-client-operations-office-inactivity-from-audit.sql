-- Manual, owner-reviewed repair of Client Operations office inactivity intervals
-- that the selected-tab BUG-004 implementation froze incorrectly.
--
-- NOT a migration. Do not put this in supabase/migrations.
-- Do not run the UPDATE until the preview is reviewed and agreed.
-- Does not invent clients.ended_at. Does not change clients.status.
-- Does not delete historical closed intervals. Tenant-scoped via organization_id.
--
-- Intended from_period_key:
--   payload_json.command_period_key when present (audits after the calendar-month fix)
--   else Asia/Jerusalem YYYY-MM of audit_log.created_at
-- Skip rows whose command wrote ended_at (that path already used last-active-month).
-- Skip rows whose from_period_key already matches the intended calendar month.
-- Skip rows where moving from_period_key forward would pass to_period_key.
--
-- Typical production miss: 12.12.2026 command on tab 11.26 wrote from=2026-11.
-- Repair moves from_period_key to 2026-12.

-- =============================================================================
-- 1) PREVIEW — run this first. No writes.
-- =============================================================================
with audits as (
  select
    a.id as audit_id,
    a.organization_id,
    a.entity_id as client_id,
    a.created_at as audit_at,
    a.payload_json,
    nullif(btrim(a.payload_json->>'command_period_key'), '') as command_period_key,
    to_char(a.created_at at time zone 'Asia/Jerusalem', 'YYYY-MM') as jerusalem_month,
    a.payload_json#>'{changes,ended_at}' as ended_at_change,
    coalesce(a.payload_json#>'{changes,inactivity_periods,after}', '[]'::jsonb) as after_intervals
  from public.audit_log a
  where a.entity_type = 'client_operations_client_office_status'
    and a.action = 'client_operations.client_office_status.updated'
),
matched as (
  select
    i.id as interval_id,
    i.organization_id,
    i.client_id,
    i.from_period_key as stored_from,
    i.to_period_key as stored_to,
    i.created_at as interval_at,
    au.audit_id,
    au.audit_at,
    au.command_period_key,
    au.jerusalem_month,
    coalesce(au.command_period_key, au.jerusalem_month) as intended_from
  from public.client_operations_office_inactivity_periods i
  join audits au
    on au.organization_id = i.organization_id
   and au.client_id = i.client_id::text
  join lateral jsonb_array_elements(au.after_intervals) x on true
  where x->>'from_period_key' = i.from_period_key
    and coalesce(nullif(x->>'to_period_key', ''), '') = coalesce(i.to_period_key, '')
    and au.ended_at_change is null
),
ranked as (
  select
    m.*,
    row_number() over (
      partition by m.interval_id
      order by m.audit_at desc, m.audit_id desc
    ) as rn
  from matched m
)
select
  interval_id,
  organization_id,
  client_id,
  stored_from,
  intended_from,
  stored_to,
  audit_id,
  audit_at,
  command_period_key,
  jerusalem_month
from ranked
where rn = 1
  and intended_from ~ '^\d{4}-(0[1-9]|1[0-2])$'
  and stored_from <> intended_from
  and intended_from > stored_from
  and (stored_to is null or intended_from <= stored_to)
order by audit_at desc;

-- =============================================================================
-- 2) APPLY — keep commented until owner agrees. Run inside BEGIN/COMMIT.
--    Re-run the preview after COMMIT. Rollback if gist overlap errors.
-- =============================================================================
-- begin;
--
-- with audits as (
--   select
--     a.id as audit_id,
--     a.organization_id,
--     a.entity_id as client_id,
--     a.created_at as audit_at,
--     a.payload_json,
--     nullif(btrim(a.payload_json->>'command_period_key'), '') as command_period_key,
--     to_char(a.created_at at time zone 'Asia/Jerusalem', 'YYYY-MM') as jerusalem_month,
--     a.payload_json#>'{changes,ended_at}' as ended_at_change,
--     coalesce(a.payload_json#>'{changes,inactivity_periods,after}', '[]'::jsonb) as after_intervals
--   from public.audit_log a
--   where a.entity_type = 'client_operations_client_office_status'
--     and a.action = 'client_operations.client_office_status.updated'
-- ),
-- matched as (
--   select
--     i.id as interval_id,
--     i.from_period_key as stored_from,
--     i.to_period_key as stored_to,
--     au.audit_id,
--     au.audit_at,
--     coalesce(au.command_period_key, au.jerusalem_month) as intended_from
--   from public.client_operations_office_inactivity_periods i
--   join audits au
--     on au.organization_id = i.organization_id
--    and au.client_id = i.client_id::text
--   join lateral jsonb_array_elements(au.after_intervals) x on true
--   where x->>'from_period_key' = i.from_period_key
--     and coalesce(nullif(x->>'to_period_key', ''), '') = coalesce(i.to_period_key, '')
--     and au.ended_at_change is null
-- ),
-- ranked as (
--   select
--     m.*,
--     row_number() over (
--       partition by m.interval_id
--       order by m.audit_at desc, m.audit_id desc
--     ) as rn
--   from matched m
-- ),
-- to_fix as (
--   select interval_id, intended_from
--   from ranked
--   where rn = 1
--     and intended_from ~ '^\d{4}-(0[1-9]|1[0-2])$'
--     and stored_from <> intended_from
--     and intended_from > stored_from
--     and (stored_to is null or intended_from <= stored_to)
-- )
-- update public.client_operations_office_inactivity_periods i
-- set
--   from_period_key = f.intended_from,
--   updated_at = now()
-- from to_fix f
-- where i.id = f.interval_id;
--
-- -- commit;
-- -- rollback;
