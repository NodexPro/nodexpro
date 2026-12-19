-- Hybrid Work Engine scheduler: unperformed action-time due-claim.
-- Selects a work item only when a concrete action is due AND its marker is still open:
--   SLA status lag (due_soon / overdue / breached persist),
--   auto-escalation (work_state is not yet escalated),
--   reminder cadence step with no candidate (applicable workflow + effective Country Pack version),
--   expired snooze.
-- Org-level: retryable pending mapping, recurring draft due, send-followup without existing work item / delivery.
-- Does not re-claim unchanged overdue items. Does not duplicate Country Pack write-path.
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

-- Claim predicate: unperformed arrived actions only. Reminders use Country Pack tables
-- (effective version, value_key, country, ruleset) plus Work Engine SLA-kind applicability.
-- Writes remain in TypeScript evaluateRemindersForWorkItem / SLA / escalation.
create or replace function public.work_engine_scheduler_item_has_unperformed_action(
  p_org_id uuid,
  p_work_item_id uuid,
  p_now timestamptz
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    exists (
      select 1
        from public.work_items wi
        join public.work_sla_obligations o
          on o.org_id = wi.org_id
         and o.work_item_id = wi.id
        left join public.work_engine_work_type_policies pol
          on pol.org_id = wi.org_id
         and pol.work_type = wi.work_type
       where wi.org_id = p_org_id
         and wi.id = p_work_item_id
         and wi.work_state not in ('done', 'archived')
         and (
           (
             o.status = 'active'
             and o.paused_at is null
             and o.due_at <= p_now
             and wi.sla_status not in ('overdue', 'breached')
           )
           or (
             o.status = 'active'
             and o.paused_at is null
             and o.due_at > p_now
             and o.due_at <= p_now + make_interval(mins => coalesce(pol.due_soon_threshold_minutes, 60))
             and wi.sla_status not in ('due_soon', 'overdue', 'breached')
           )
           or (
             o.status = 'breached'
             and wi.sla_status is distinct from 'breached'
           )
         )
    )
    or exists (
      select 1
        from public.work_items wi
       where wi.org_id = p_org_id
         and wi.id = p_work_item_id
         and wi.work_state not in ('escalated', 'done', 'archived')
         and (
           wi.sla_status = 'breached'
           or exists (
             select 1
               from public.work_sla_obligations o
              where o.org_id = p_org_id
                and o.work_item_id = p_work_item_id
                and o.status = 'breached'
           )
         )
    )
    or exists (
      select 1
        from public.work_items wi
        join public.work_sla_obligations o
          on o.org_id = wi.org_id
         and o.work_item_id = wi.id
         and o.status = 'active'
         and o.paused_at is null
        join public.organization_country_settings s
          on s.organization_id = wi.org_id
        join public.country_pack_rulesets rs
          on rs.id = s.active_ruleset_id
         and rs.country_pack_id = s.active_country_pack_id
         and rs.status = 'active'
         and rs.effective_from <= ((p_now at time zone 'Asia/Jerusalem')::date)
         and (rs.effective_to is null or rs.effective_to >= ((p_now at time zone 'Asia/Jerusalem')::date))
        join public.country_legal_value_versions v
          on v.country_pack_ruleset_id = rs.id
         and v.status = 'active'
         and v.effective_from <= ((p_now at time zone 'Asia/Jerusalem')::date)
         and (v.effective_to is null or v.effective_to >= ((p_now at time zone 'Asia/Jerusalem')::date))
        join public.country_legal_values lv
          on lv.id = v.legal_value_id
         and lv.country_code = s.country_code
         and lv.category = 'Operational Communication Policies'
         and lv.value_key = 'comm.reminder.policy'
        cross join lateral jsonb_array_elements(coalesce(v.value_payload_json -> 'workflows', '[]'::jsonb)) wf
        cross join lateral jsonb_array_elements(coalesce(wf -> 'cadence_steps', '[]'::jsonb)) step
       where wi.org_id = p_org_id
         and wi.id = p_work_item_id
         and coalesce((wf ->> 'enabled')::boolean, true)
         and (
           (wf ->> 'workflow_type' = 'waiting_client' and o.kind = 'waiting_client')
           or (wf ->> 'workflow_type' = 'response_sla' and o.kind = 'response')
           or (wf ->> 'workflow_type' = 'review_sla' and o.kind = 'review')
         )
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
              and c.work_item_id = p_work_item_id
              and c.workflow_type = wf ->> 'workflow_type'
              and c.step_key = step ->> 'step_key'
         )
    )
    or exists (
      select 1
        from public.work_reminder_candidates c
       where c.org_id = p_org_id
         and c.work_item_id = p_work_item_id
         and c.status = 'snoozed'
         and c.snoozed_until is not null
         and c.snoozed_until <= p_now
    );
$$;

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
         and public.work_engine_scheduler_item_has_unperformed_action(wi.org_id, wi.id, p_now)
      union
      select distinct we.org_id
        from public.work_events we
       where we.work_item_id is null
         and we.processing_outcome = 'accepted_pending_mapping'
      union
      select distinct p.organization_id
        from public.income_recurring_document_profiles p
       where p.status = 'active'
         and p.document_template_snapshot is not null
         and (p.next_document_date - make_interval(days => greatest(coalesce(p.advance_days, 0), 0)))
             <= ((p_now at time zone 'Asia/Jerusalem')::date)
         and p.last_scheduler_cycle_key is distinct from (p.id::text || ':' || p.next_document_date::text)
      union
      select distinct cyc.organization_id
        from public.income_recurring_document_cycles cyc
       where cyc.approved_at is not null
         and cyc.status not in ('cancelled', 'failed')
         and cyc.generated_draft_id is not null
         and cyc.approved_at <= p_now - interval '2 days'
         and not exists (
           select 1
             from public.work_items wi
            where wi.org_id = cyc.organization_id
              and wi.module_key = 'income'
              and wi.work_type = 'recurring_document_send_followup'
              and wi.period_key = concat(
                    'retainer:profile:',
                    cyc.recurring_profile_id::text,
                    ':cycle:',
                    cyc.scheduled_document_date::text
                  )
         )
         and not exists (
           select 1
             from public.income_documents d
             join public.delivery_attempts da
               on da.organization_id = d.organization_id
              and da.source_module = 'income'
              and da.source_entity_type = 'income_document'
              and da.source_entity_id = d.id
              and da.result = 'sent'
              and da.channel in ('email', 'docflow')
            where d.organization_id = cyc.organization_id
              and d.document_status = 'issued'
              and (
                d.id = cyc.generated_document_id
                or d.source_draft_id = cyc.generated_draft_id
              )
         )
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
         and public.work_engine_scheduler_item_has_unperformed_action(p_org_id, wi.id, p_now)
       order by
         case when wi.sla_status in ('overdue', 'breached') then 1 else 0 end,
         wi.due_at asc nulls last,
         wi.id
       limit greatest(least(coalesce(p_limit, 50), 5000), 1)
    ) x;
$$;

revoke all on function public.work_engine_scheduler_item_has_unperformed_action(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_item_has_unperformed_action(uuid, uuid, timestamptz) to service_role;
revoke all on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) to service_role;
revoke all on function public.work_engine_scheduler_due_work_item_ids(uuid, timestamptz, interval, integer) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_due_work_item_ids(uuid, timestamptz, interval, integer) to service_role;
