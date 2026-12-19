-- Package 4 closer: overdue unpaid tax invoices must enter the scheduler due-set
-- even when the org has no other due work items.
-- Reuses INC-8 index family and existing due_org_ids unions. Remaining-amount
-- eligibility stays in TypeScript scanAndEmitIncomeInvoiceOverdueForOrg (INV-4A).
-- This SQL only discovers candidate orgs (issued tax_invoice past due_date).
-- service_role execute only. Do not apply from this package.

create index if not exists idx_income_documents_overdue_invoice_org
  on public.income_documents (due_date, organization_id)
  where document_status = 'issued'
    and document_type = 'tax_invoice'
    and due_date is not null
    and represented_client_id is not null;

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
      select distinct rows.org_id
        from public.work_engine_scheduler_due_item_rows(p_now, null) rows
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
      union
      select distinct d.organization_id
        from public.income_documents d
       where d.document_status = 'issued'
         and d.document_type = 'tax_invoice'
         and d.represented_client_id is not null
         and d.due_date is not null
         and d.due_date < ((p_now at time zone 'Asia/Jerusalem')::date)
    ) s
    where org_id is not null;
$$;

revoke all on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_due_org_ids(timestamptz, interval) to service_role;
