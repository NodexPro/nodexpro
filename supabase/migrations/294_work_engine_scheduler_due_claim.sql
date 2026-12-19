-- Hybrid Work Engine scheduler: action-time due-claim (not a 30-day lookahead).
-- A work item is selected only when a concrete action time has arrived:
--   due/overdue, due-soon (work-type threshold minutes), reminder cadence
--   (anchor + offset_minutes, and that step has no candidate yet),
--   expired snooze, recurring advance_days, send-followup grace.
-- Does not change SLA policy, reminder cadence, financial truth, or RLS.
-- service_role execute only. Additive indexes + RPCs.

create index if not exists idx_work_items_due_at_active
  on public.work_items (due_at)
  where work_state not in ('done', 'archived') and due_at is not null;

create index if not exists idx_work_reminder_candidates_org_snoozed_until
  on public.work_reminder_candidates (org_id, snoozed_until)
  where status = 'snoozed';

create index if not exists idx_income_recurring_profiles_org_next_date
  on public.income_recurring_document_profiles (organization_id, next_document_date)
  where status = 'active';

create or replace function public.work_engine_scheduler_due_org_ids(
  p_now timestamptz default clock_timestamp(),
  p_look_ahead interval default interval '0 seconds'
)
returns uuid[]
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(array_agg(org_id order by org_id), '{}'::uuid[])
    from (
      select distinct wi.org_id
        from public.work_items wi
       where wi.work_state not in ('done', 'archived')
         and wi.due_at is not null
         and wi.due_at <= p_now
      union
      select distinct o.org_id
        from public.work_sla_obligations o
       where o.status in ('active', 'breached')
         and o.due_at <= p_now
      union
      select distinct o.org_id
        from public.work_sla_obligations o
        join public.work_items wi
          on wi.id = o.work_item_id
         and wi.org_id = o.org_id
        left join public.work_engine_work_type_policies pol
          on pol.org_id = o.org_id
         and pol.work_type = wi.work_type
       where o.status = 'active'
         and o.paused_at is null
         and o.due_at > p_now
         and o.due_at <= p_now + make_interval(mins => coalesce(pol.due_soon_threshold_minutes, 60))
      union
      select distinct o.org_id
        from public.work_sla_obligations o
        join public.organization_country_settings s
          on s.organization_id = o.org_id
        join public.country_legal_value_versions v
          on v.country_pack_ruleset_id = s.active_ruleset_id
         and v.status = 'active'
        join public.country_legal_values lv
          on lv.id = v.legal_value_id
         and lv.category = 'Operational Communication Policies'
        cross join lateral jsonb_array_elements(coalesce(v.value_payload_json -> 'workflows', '[]'::jsonb)) wf
        cross join lateral jsonb_array_elements(coalesce(wf -> 'cadence_steps', '[]'::jsonb)) step
       where o.status in ('active', 'breached')
         and o.paused_at is null
         and coalesce((wf ->> 'enabled')::boolean, true)
         and (
           case coalesce(wf ->> 'anchor', 'obligation_starts_at')
             when 'obligation_due_at' then o.due_at
             else o.starts_at
           end
           + make_interval(mins => greatest(coalesce((step ->> 'offset_minutes')::integer, 0), 0))
         ) <= p_now
         and not exists (
           select 1
             from public.work_reminder_candidates c
            where c.org_id = o.org_id
              and c.work_item_id = o.work_item_id
              and c.workflow_type = wf ->> 'workflow_type'
              and c.step_key = step ->> 'step_key'
         )
      union
      select distinct c.org_id
        from public.work_reminder_candidates c
       where c.status = 'snoozed'
         and c.snoozed_until is not null
         and c.snoozed_until <= p_now
      union
      select distinct we.org_id
        from public.work_events we
       where we.work_item_id is null
         and we.processing_outcome in (
           'accepted_pending_mapping',
           'unknown_event_mapping',
           'missing_period_key'
         )
      union
      select distinct p.organization_id
        from public.income_recurring_document_profiles p
       where p.status = 'active'
         and p.document_template_snapshot is not null
         and (p.next_document_date - make_interval(days => greatest(coalesce(p.advance_days, 0), 0)))
             <= ((p_now at time zone 'Asia/Jerusalem')::date)
      union
      select distinct cyc.organization_id
        from public.income_recurring_document_cycles cyc
       where cyc.approved_at is not null
         and cyc.status not in ('cancelled', 'failed')
         and cyc.approved_at <= p_now - interval '2 days'
    ) s
    where org_id is not null;
$$;

create or replace function public.work_engine_scheduler_due_work_item_ids(
  p_org_id uuid,
  p_now timestamptz default clock_timestamp(),
  p_look_ahead interval default interval '0 seconds',
  p_limit integer default 50
)
returns uuid[]
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(array_agg(id), '{}'::uuid[])
    from (
      select wi.id
        from public.work_items wi
       where wi.org_id = p_org_id
         and wi.work_state not in ('done', 'archived')
         and (
           (wi.due_at is not null and wi.due_at <= p_now)
           or exists (
             select 1
               from public.work_sla_obligations o
              where o.org_id = p_org_id
                and o.work_item_id = wi.id
                and o.status in ('active', 'breached')
                and o.due_at <= p_now
           )
           or exists (
             select 1
               from public.work_sla_obligations o
               left join public.work_engine_work_type_policies pol
                 on pol.org_id = p_org_id
                and pol.work_type = wi.work_type
              where o.org_id = p_org_id
                and o.work_item_id = wi.id
                and o.status = 'active'
                and o.paused_at is null
                and o.due_at > p_now
                and o.due_at <= p_now + make_interval(mins => coalesce(pol.due_soon_threshold_minutes, 60))
           )
           or exists (
             select 1
               from public.work_sla_obligations o
               join public.organization_country_settings s
                 on s.organization_id = p_org_id
               join public.country_legal_value_versions v
                 on v.country_pack_ruleset_id = s.active_ruleset_id
                and v.status = 'active'
               join public.country_legal_values lv
                 on lv.id = v.legal_value_id
                and lv.category = 'Operational Communication Policies'
               cross join lateral jsonb_array_elements(coalesce(v.value_payload_json -> 'workflows', '[]'::jsonb)) wf
               cross join lateral jsonb_array_elements(coalesce(wf -> 'cadence_steps', '[]'::jsonb)) step
              where o.org_id = p_org_id
                and o.work_item_id = wi.id
                and o.status in ('active', 'breached')
                and o.paused_at is null
                and coalesce((wf ->> 'enabled')::boolean, true)
                and (
                  case coalesce(wf ->> 'anchor', 'obligation_starts_at')
                    when 'obligation_due_at' then o.due_at
                    else o.starts_at
                  end
                  + make_interval(mins => greatest(coalesce((step ->> 'offset_minutes')::integer, 0), 0))
                ) <= p_now
                and not exists (
                  select 1
                    from public.work_reminder_candidates c
                   where c.org_id = p_org_id
                     and c.work_item_id = wi.id
                     and c.workflow_type = wf ->> 'workflow_type'
                     and c.step_key = step ->> 'step_key'
                )
           )
           or exists (
             select 1
               from public.work_reminder_candidates c
              where c.org_id = p_org_id
                and c.work_item_id = wi.id
                and c.status = 'snoozed'
                and c.snoozed_until is not null
                and c.snoozed_until <= p_now
           )
         )
       order by wi.updated_at asc
       limit greatest(least(coalesce(p_limit, 50), 5000), 1)
    ) x;
$$;

revoke all on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) to service_role;
revoke all on function public.work_engine_scheduler_due_work_item_ids(uuid, timestamptz, interval, integer) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_due_work_item_ids(uuid, timestamptz, interval, integer) to service_role;
