-- NodexPro 03A — production read-only data integrity diagnostics.
-- Run manually in the Supabase SQL editor. Do not apply as a migration.
-- Does not INSERT/UPDATE/DELETE. Caps each probe with LIMIT 50.
-- Empty isolated schema is not a substitute for this script.
--
-- Legal repeats that are NOT errors:
--   additional payments with distinct idempotency_key
--   reversal allocations (reversal_of_allocation_id is not null)
--   re-sends / delivery attempts with distinct or pending-then-settled keys
--   posted then reversed credit consume rows
--
-- After running: export the result sets. Do not repair without a separate plan.

set statement_timeout = '8s';
set lock_timeout = '3s';

-- 1. Duplicate income-document source links (same org + document, source/module_entity,
--    income_document:% entries only). Manual AB journal source links to a non-income
--    UUID are out of scope.
select
  'duplicate_income_source_links' as probe,
  l.organization_id,
  l.target_entity_id as income_document_id,
  count(*)::int as n
from public.accounting_entry_links l
join public.accounting_entries e
  on e.id = l.accounting_entry_id
 and e.organization_id = l.organization_id
where l.relation_type = 'source'
  and l.target_entity_type = 'module_entity'
  and e.source_type like 'income_document:%'
group by l.organization_id, l.target_entity_id
having count(*) > 1
limit 50;

-- 2. Duplicate payments sharing (org, idempotency_key). Unique constraint should keep this at 0.
select
  'duplicate_payment_keys' as probe,
  organization_id,
  idempotency_key,
  count(*)::int as n
from public.accounting_payments
where idempotency_key is not null
group by organization_id, idempotency_key
having count(*) > 1
limit 50;

-- 3. Duplicate posted original allocations (not reversals) for the same payment + document.
select
  'duplicate_posted_allocations' as probe,
  organization_id,
  payment_id,
  source_entity_id,
  count(*)::int as n
from public.accounting_payment_allocations
where status = 'posted'
  and reversal_of_allocation_id is null
group by organization_id, payment_id, source_entity_id
having count(*) > 1
limit 50;

-- 4. Duplicate issued income documents (org, issuer, type, number).
select
  'duplicate_issued_documents' as probe,
  organization_id,
  issuer_business_id,
  document_type,
  document_number,
  count(*)::int as n
from public.income_documents
where document_status = 'issued'
  and document_number is not null
group by organization_id, issuer_business_id, document_type, document_number
having count(*) > 1
limit 50;

-- 5. Posted documents missing a matching Accounting Base entry (confirmed mismatch).
select
  'posted_docs_missing_entry' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.document_number,
  d.accounting_posting_status,
  d.accounting_entry_id
from public.income_documents d
where d.accounting_posting_status = 'posted'
  and (
    d.accounting_entry_id is null
    or not exists (
      select 1
      from public.accounting_entries e
      where e.id = d.accounting_entry_id
        and e.organization_id = d.organization_id
    )
  )
limit 50;

-- 6. Posted documents missing a source link to their entry.
select
  'posted_docs_missing_source_link' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.accounting_entry_id,
  d.accounting_entry_link_id
from public.income_documents d
where d.accounting_posting_status = 'posted'
  and d.accounting_entry_id is not null
  and not exists (
    select 1
    from public.accounting_entry_links l
    where l.organization_id = d.organization_id
      and l.accounting_entry_id = d.accounting_entry_id
      and l.target_entity_id = d.id
      and l.target_entity_type = 'module_entity'
      and l.relation_type = 'source'
  )
limit 50;

-- 7. Suspicious: finalized income_document:% entries with no source link (possible orphans
--    from the old sequential path). Confirm before any repair.
select
  'orphan_income_posting_entries' as probe,
  e.organization_id,
  e.id as accounting_entry_id,
  e.source_type,
  e.amount,
  e.entry_date
from public.accounting_entries e
where e.source_type like 'income_document:%'
  and e.posting_state = 'finalized'
  and e.status = 'active'
  and not exists (
    select 1
    from public.accounting_entry_links l
    where l.organization_id = e.organization_id
      and l.accounting_entry_id = e.id
      and l.relation_type = 'source'
      and l.target_entity_type = 'module_entity'
  )
limit 50;

-- 8. Source link exists, document still pending/failed (partial save / lost HTTP).
select
  'partial_posting_link_without_posted_doc' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.accounting_posting_status,
  l.id as link_id,
  l.accounting_entry_id
from public.accounting_entry_links l
join public.income_documents d
  on d.id = l.target_entity_id
 and d.organization_id = l.organization_id
join public.accounting_entries e
  on e.id = l.accounting_entry_id
 and e.organization_id = l.organization_id
where l.relation_type = 'source'
  and l.target_entity_type = 'module_entity'
  and e.source_type like 'income_document:%'
  and d.accounting_posting_status is distinct from 'posted'
limit 50;

-- 9. Tenant mismatch: link vs entry organization_id.
select
  'tenant_mismatch_entry_link' as probe,
  l.id as link_id,
  l.organization_id as link_org,
  e.organization_id as entry_org,
  l.accounting_entry_id
from public.accounting_entry_links l
join public.accounting_entries e on e.id = l.accounting_entry_id
where e.organization_id is distinct from l.organization_id
limit 50;

-- 10. Tenant mismatch: payment vs allocation.
select
  'tenant_mismatch_payment_allocation' as probe,
  a.id as allocation_id,
  a.organization_id as allocation_org,
  p.organization_id as payment_org,
  a.payment_id
from public.accounting_payment_allocations a
join public.accounting_payments p on p.id = a.payment_id
where p.organization_id is distinct from a.organization_id
limit 50;

-- 11. Allocation points at a missing payment (orphan allocation).
select
  'orphan_allocations' as probe,
  a.organization_id,
  a.id as allocation_id,
  a.payment_id
from public.accounting_payment_allocations a
where not exists (
  select 1 from public.accounting_payments p
   where p.id = a.payment_id and p.organization_id = a.organization_id
)
limit 50;

-- 12. Posted allocations whose sum exceeds the payment amount (confirmed invariant break).
--     Remaining unused payment is legal; over-allocation is not.
select
  'allocation_exceeds_payment' as probe,
  p.organization_id,
  p.id as payment_id,
  p.amount as payment_amount,
  sum(a.allocated_amount)::numeric as posted_allocated
from public.accounting_payments p
join public.accounting_payment_allocations a
  on a.payment_id = p.id
 and a.organization_id = p.organization_id
where a.status = 'posted'
  and a.reversal_of_allocation_id is null
group by p.organization_id, p.id, p.amount
having sum(a.allocated_amount) > p.amount + 0.009
limit 50;

-- 13. Issued credit links with null/non-positive credited amount (suspicious).
select
  'issued_credit_missing_amount' as probe,
  organization_id,
  id as credit_link_id,
  source_invoice_id,
  status,
  credited_amount_reference
from public.income_document_credit_links
where status = 'issued'
  and coalesce(credited_amount_reference, 0) <= 0
limit 50;

-- 14. Reversal allocations without a posted original (suspicious). Legal reversals have an original.
select
  'reversal_without_original' as probe,
  a.organization_id,
  a.id as allocation_id,
  a.reversal_of_allocation_id
from public.accounting_payment_allocations a
where a.reversal_of_allocation_id is not null
  and not exists (
    select 1
    from public.accounting_payment_allocations orig
    where orig.id = a.reversal_of_allocation_id
      and orig.organization_id = a.organization_id
  )
limit 50;

-- 15. Fee lines whose agreement is missing or belongs to another tenant/client.
select
  'orphan_or_cross_tenant_fee_lines' as probe,
  l.organization_id,
  l.id as line_id,
  l.client_id,
  l.agreement_id
from public.client_fee_service_lines l
where not exists (
  select 1
  from public.client_fee_agreements a
  where a.id = l.agreement_id
    and a.organization_id = l.organization_id
    and a.client_id = l.client_id
)
limit 50;

-- 16. Unknown-result posting: pending/failed issued documents that require posting.
select
  'unfinished_income_posting' as probe,
  organization_id,
  id as income_document_id,
  document_type,
  document_number,
  accounting_posting_status,
  accounting_posting_error
from public.income_documents
where document_status = 'issued'
  and document_type in ('tax_invoice', 'receipt', 'tax_invoice_receipt', 'credit_tax_invoice')
  and accounting_posting_status in ('pending', 'failed')
limit 50;

-- 17. Posted entry amount vs canonical AB posting amount (net).
--     Canonical net = subtotal_reference when > 0, else sum of positive
--     line amount_reference (same fallback as 286 / extractPostingAmountFromTotals).
--     AR collectible remains grand_total_reference and is not compared here.
--     Not auto-repair. Known production net credit rows (entry 2000 vs grand
--     2360; entry 100 vs grand 118) match canonical net and must not appear.
select
  'posted_amount_vs_document_totals' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.document_type,
  e.amount as entry_amount,
  (d.totals_snapshot_json->>'subtotal_reference')::numeric as subtotal_amount,
  (d.totals_snapshot_json->>'grand_total_reference')::numeric as grand_total_amount,
  round(
    case
      when coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
        then (d.totals_snapshot_json->>'subtotal_reference')::numeric
      else coalesce((
        select sum((elem->>'amount_reference')::numeric)
          from jsonb_array_elements(coalesce(d.lines_snapshot_json, '[]'::jsonb)) as elem
         where jsonb_typeof(elem) = 'object'
           and (elem->>'amount_reference')::numeric > 0
      ), 0)
    end,
    2
  ) as canonical_net_amount
from public.income_documents d
join public.accounting_entries e
  on e.id = d.accounting_entry_id
 and e.organization_id = d.organization_id
where d.accounting_posting_status = 'posted'
  and d.document_type in ('tax_invoice', 'receipt', 'tax_invoice_receipt', 'credit_tax_invoice')
  and e.amount is distinct from round(
    case
      when coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
        then (d.totals_snapshot_json->>'subtotal_reference')::numeric
      else coalesce((
        select sum((elem->>'amount_reference')::numeric)
          from jsonb_array_elements(coalesce(d.lines_snapshot_json, '[]'::jsonb)) as elem
         where jsonb_typeof(elem) = 'object'
           and (elem->>'amount_reference')::numeric > 0
      ), 0)
    end,
    2
  )
limit 50;

-- 18. Posted income entries missing accounting_base.entry_created audit.
select
  'posted_entry_missing_audit' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.accounting_entry_id
from public.income_documents d
where d.accounting_posting_status = 'posted'
  and d.accounting_entry_id is not null
  and not exists (
    select 1
    from public.audit_log a
    where a.organization_id = d.organization_id
      and a.entity_type = 'accounting_entry'
      and a.entity_id = d.accounting_entry_id::text
      and a.action = 'accounting_base.entry_created'
  )
limit 50;

-- 19. Posted entry currency/client/date vs income document.
select
  'posted_entry_document_mismatch' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.accounting_entry_id,
  d.currency as document_currency,
  e.currency as entry_currency,
  d.represented_client_id as document_client_id,
  e.client_id as entry_client_id,
  d.issue_date,
  e.entry_date
from public.income_documents d
join public.accounting_entries e
  on e.id = d.accounting_entry_id
 and e.organization_id = d.organization_id
where d.accounting_posting_status = 'posted'
  and (
    (d.currency is not null and upper(e.currency) is distinct from upper(d.currency))
    or e.client_id is distinct from d.represented_client_id
    or e.entry_date is distinct from d.issue_date
  )
limit 50;

-- 20. Posted entry period does not cover the document issue date (tenant-owned period).
select
  'posted_entry_period_mismatch' as probe,
  d.organization_id,
  d.id as income_document_id,
  e.id as accounting_entry_id,
  e.period_id,
  d.issue_date,
  p.period_start,
  p.period_end,
  p.organization_id as period_org
from public.income_documents d
join public.accounting_entries e
  on e.id = d.accounting_entry_id
 and e.organization_id = d.organization_id
left join public.accounting_periods p
  on p.id = e.period_id
where d.accounting_posting_status = 'posted'
  and (
    p.id is null
    or p.organization_id is distinct from d.organization_id
    or p.period_start > d.issue_date
    or p.period_end < d.issue_date
  )
limit 50;

-- 21. Fee history rows pointing at a line from another tenant/client.
select
  'cross_tenant_fee_history' as probe,
  h.organization_id,
  h.id as history_id,
  h.client_id,
  h.service_line_id,
  l.organization_id as line_org,
  l.client_id as line_client
from public.client_fee_price_history h
join public.client_fee_service_lines l
  on l.id = h.service_line_id
where h.service_line_id is not null
  and (
    l.organization_id is distinct from h.organization_id
    or l.client_id is distinct from h.client_id
  )
limit 50;

-- 22. Credit notes posted at grand_total (gross, with VAT) instead of canonical net.
--     Canonical net uses the same subtotal / positive-line fallback as probe 17.
--     Read-only. Do not repair these rows in this script.
select
  'credit_posted_gross_instead_of_net' as probe,
  d.organization_id,
  d.id as income_document_id,
  d.document_number,
  e.amount as entry_amount,
  (d.totals_snapshot_json->>'subtotal_reference')::numeric as subtotal_amount,
  (d.totals_snapshot_json->>'grand_total_reference')::numeric as grand_total_amount,
  round(
    case
      when coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
        then (d.totals_snapshot_json->>'subtotal_reference')::numeric
      else coalesce((
        select sum((elem->>'amount_reference')::numeric)
          from jsonb_array_elements(coalesce(d.lines_snapshot_json, '[]'::jsonb)) as elem
         where jsonb_typeof(elem) = 'object'
           and (elem->>'amount_reference')::numeric > 0
      ), 0)
    end,
    2
  ) as canonical_net_amount
from public.income_documents d
join public.accounting_entries e
  on e.id = d.accounting_entry_id
 and e.organization_id = d.organization_id
where d.accounting_posting_status = 'posted'
  and d.document_type = 'credit_tax_invoice'
  and round(
        case
          when coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
            then (d.totals_snapshot_json->>'subtotal_reference')::numeric
          else coalesce((
            select sum((elem->>'amount_reference')::numeric)
              from jsonb_array_elements(coalesce(d.lines_snapshot_json, '[]'::jsonb)) as elem
             where jsonb_typeof(elem) = 'object'
               and (elem->>'amount_reference')::numeric > 0
          ), 0)
        end,
        2
      ) > 0
  and round(coalesce((d.totals_snapshot_json->>'grand_total_reference')::numeric, 0), 2)
      is distinct from round(
        case
          when coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
            then (d.totals_snapshot_json->>'subtotal_reference')::numeric
          else coalesce((
            select sum((elem->>'amount_reference')::numeric)
              from jsonb_array_elements(coalesce(d.lines_snapshot_json, '[]'::jsonb)) as elem
             where jsonb_typeof(elem) = 'object'
               and (elem->>'amount_reference')::numeric > 0
          ), 0)
        end,
        2
      )
  and e.amount is not distinct from round(
    (d.totals_snapshot_json->>'grand_total_reference')::numeric,
    2
  )
limit 50;
