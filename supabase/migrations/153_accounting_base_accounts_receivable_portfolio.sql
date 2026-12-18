-- INV-3D — Office portfolio Accounts Receivable complete rollups (Accounting Base).
-- Additive: helpers + grain RPC + paginated rows RPC + supporting index.
-- Financial truth: issued tax_invoice + posted allocations (same semantics as INV-3A/AB).
-- Scope: office-representative docs with represented_client_id IS NOT NULL; exclude self.

-- ---------------------------------------------------------------------------
-- Original amount — mirrors resolveIncomeInvoiceOriginalAmount (numeric JSON only).
-- ---------------------------------------------------------------------------
create or replace function public.accounting_base_income_invoice_original_amount(
  p_totals jsonb
)
returns numeric
language sql
immutable
as $$
  select round(
    case
      when p_totals is null then 0::numeric
      when jsonb_typeof(p_totals -> 'grand_total_reference') = 'number'
        and (p_totals ->> 'grand_total_reference')::numeric >= 0
        then (p_totals ->> 'grand_total_reference')::numeric
      when jsonb_typeof(p_totals -> 'amount_reference') = 'number'
        and (p_totals ->> 'amount_reference')::numeric >= 0
        then (p_totals ->> 'amount_reference')::numeric
      when jsonb_typeof(p_totals -> 'subtotal_reference') = 'number'
        and (p_totals ->> 'subtotal_reference')::numeric >= 0
        then (p_totals ->> 'subtotal_reference')::numeric
      else 0::numeric
    end
  , 2);
$$;

comment on function public.accounting_base_income_invoice_original_amount(jsonb) is
  'INV-3D/AB: original invoice amount from totals_snapshot_json; numeric keys only (matches TS).';

-- ---------------------------------------------------------------------------
-- Aging bucket — mirrors INV-3B resolveAccountsReceivableAgingBucket + INV-2 due.
-- p_today must be canonical backend UTC date (YYYY-MM-DD), not DB timezone.
-- ---------------------------------------------------------------------------
create or replace function public.accounting_base_ar_aging_bucket_key(
  p_due_date date,
  p_today date
)
returns text
language sql
immutable
as $$
  select case
    when p_due_date is null then 'current'
    when p_due_date >= p_today then 'current'
    when (p_today - p_due_date) <= 30 then '1_30'
    when (p_today - p_due_date) <= 60 then '31_60'
    when (p_today - p_due_date) <= 90 then '61_90'
    else '90_plus'
  end;
$$;

comment on function public.accounting_base_ar_aging_bucket_key(date, date) is
  'INV-3D/3B: aging bucket from due_date vs backend today; no due date → current.';

-- Index for office portfolio open A/R scans (additive, non-destructive).
create index if not exists idx_income_documents_ar_portfolio_office
  on public.income_documents (organization_id, represented_client_id, issue_date desc)
  where document_status = 'issued'
    and document_type = 'tax_invoice'
    and represented_client_id is not null;

-- ---------------------------------------------------------------------------
-- Grain rollup: complete filtered open A/R stats (no candidate cap).
-- ---------------------------------------------------------------------------
create or replace function public.accounting_base_accounts_receivable_portfolio_grain(
  p_organization_id uuid,
  p_today date,
  p_represented_client_id uuid default null,
  p_payment_state text default 'all_open',
  p_overdue text default 'all',
  p_aging_bucket text default 'all',
  p_currency text default null,
  p_due_date_from date default null,
  p_due_date_to date default null,
  p_issue_date_from date default null,
  p_issue_date_to date default null
)
returns table (
  represented_client_id uuid,
  currency text,
  aging_bucket_key text,
  payment_state_key text,
  overdue boolean,
  invoice_count integer,
  original_amount numeric,
  paid_amount numeric,
  remaining_balance numeric,
  overdue_remaining_balance numeric
)
language sql
stable
as $$
  with office_docs as (
    select
      d.id,
      d.represented_client_id,
      d.issue_date,
      d.due_date,
      upper(coalesce(nullif(trim(d.currency), ''), 'ILS')) as currency,
      public.accounting_base_income_invoice_original_amount(d.totals_snapshot_json) as original_amount
    from public.income_documents d
    where d.organization_id = p_organization_id
      and d.document_status = 'issued'
      and d.document_type = 'tax_invoice'
      and d.represented_client_id is not null
      and d.acting_mode is distinct from 'self'
      and (
        d.acting_mode = 'office_representative'
        or (
          d.acting_mode is null
          and d.issuer_business_id = d.represented_client_id
        )
      )
      and (p_represented_client_id is null or d.represented_client_id = p_represented_client_id)
      and (p_currency is null or upper(coalesce(nullif(trim(d.currency), ''), 'ILS')) = upper(p_currency))
      and (p_due_date_from is null or (d.due_date is not null and d.due_date >= p_due_date_from))
      and (p_due_date_to is null or (d.due_date is not null and d.due_date <= p_due_date_to))
      and (p_issue_date_from is null or (d.issue_date is not null and d.issue_date >= p_issue_date_from))
      and (p_issue_date_to is null or (d.issue_date is not null and d.issue_date <= p_issue_date_to))
  ),
  paid as (
    select
      a.source_entity_id as income_document_id,
      round(coalesce(sum(a.allocated_amount), 0)::numeric, 2) as paid_amount
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.source_module = 'income'
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null
      and a.source_entity_id in (select id from office_docs)
    group by a.source_entity_id
  ),
  open_rows as (
    select
      od.represented_client_id,
      od.currency,
      od.original_amount,
      coalesce(p.paid_amount, 0::numeric) as paid_amount,
      greatest(
        0::numeric,
        round(od.original_amount, 2) - round(coalesce(p.paid_amount, 0::numeric), 2)
      ) as remaining_balance,
      case
        when greatest(
          0::numeric,
          round(od.original_amount, 2) - round(coalesce(p.paid_amount, 0::numeric), 2)
        ) <= 0
          then 'paid'
        when coalesce(p.paid_amount, 0::numeric) > 0
          then 'partial'
        else 'unpaid'
      end as payment_state_key,
      case
        when od.due_date is null then false
        when od.due_date >= p_today then false
        else true
      end as overdue,
      public.accounting_base_ar_aging_bucket_key(od.due_date, p_today) as aging_bucket_key
    from office_docs od
    left join paid p on p.income_document_id = od.id
  ),
  filtered as (
    select *
    from open_rows r
    where r.remaining_balance > 0
      and (
        p_payment_state = 'all_open'
        or (p_payment_state = 'unpaid' and r.payment_state_key = 'unpaid')
        or (p_payment_state = 'partial' and r.payment_state_key = 'partial')
      )
      and (
        p_overdue = 'all'
        or (p_overdue = 'true' and r.overdue = true)
        or (p_overdue = 'false' and r.overdue = false)
      )
      and (
        p_aging_bucket = 'all'
        or r.aging_bucket_key = p_aging_bucket
      )
  )
  select
    f.represented_client_id,
    f.currency,
    f.aging_bucket_key,
    f.payment_state_key,
    f.overdue,
    count(*)::integer as invoice_count,
    round(sum(f.original_amount), 2) as original_amount,
    round(sum(f.paid_amount), 2) as paid_amount,
    round(sum(f.remaining_balance), 2) as remaining_balance,
    round(sum(case when f.overdue then f.remaining_balance else 0::numeric end), 2)
      as overdue_remaining_balance
  from filtered f
  group by
    f.represented_client_id,
    f.currency,
    f.aging_bucket_key,
    f.payment_state_key,
    f.overdue;
$$;

revoke all on function public.accounting_base_accounts_receivable_portfolio_grain(
  uuid, date, uuid, text, text, text, text, date, date, date, date
) from public;
grant execute on function public.accounting_base_accounts_receivable_portfolio_grain(
  uuid, date, uuid, text, text, text, text, date, date, date, date
) to service_role;

comment on function public.accounting_base_accounts_receivable_portfolio_grain(
  uuid, date, uuid, text, text, text, text, date, date, date, date
) is
  'INV-3D: complete office portfolio A/R grain (client×currency×aging×payment×overdue). No candidate cap.';

-- ---------------------------------------------------------------------------
-- Paginated open invoice rows (same filter semantics as grain).
-- ---------------------------------------------------------------------------
create or replace function public.accounting_base_accounts_receivable_portfolio_rows(
  p_organization_id uuid,
  p_today date,
  p_limit integer default 50,
  p_offset integer default 0,
  p_represented_client_id uuid default null,
  p_payment_state text default 'all_open',
  p_overdue text default 'all',
  p_aging_bucket text default 'all',
  p_currency text default null,
  p_due_date_from date default null,
  p_due_date_to date default null,
  p_issue_date_from date default null,
  p_issue_date_to date default null
)
returns table (
  income_document_id uuid,
  represented_client_id uuid,
  document_number text,
  document_type text,
  issue_date date,
  due_date date,
  currency text,
  original_amount numeric,
  paid_amount numeric,
  remaining_balance numeric,
  payment_state_key text,
  due_state_key text,
  overdue boolean,
  overdue_since date,
  days_overdue integer,
  aging_bucket_key text,
  total_count bigint
)
language sql
stable
as $$
  with office_docs as (
    select
      d.id,
      d.represented_client_id,
      d.document_number,
      d.document_type,
      d.issue_date,
      d.due_date,
      upper(coalesce(nullif(trim(d.currency), ''), 'ILS')) as currency,
      public.accounting_base_income_invoice_original_amount(d.totals_snapshot_json) as original_amount
    from public.income_documents d
    where d.organization_id = p_organization_id
      and d.document_status = 'issued'
      and d.document_type = 'tax_invoice'
      and d.represented_client_id is not null
      and d.acting_mode is distinct from 'self'
      and (
        d.acting_mode = 'office_representative'
        or (
          d.acting_mode is null
          and d.issuer_business_id = d.represented_client_id
        )
      )
      and (p_represented_client_id is null or d.represented_client_id = p_represented_client_id)
      and (p_currency is null or upper(coalesce(nullif(trim(d.currency), ''), 'ILS')) = upper(p_currency))
      and (p_due_date_from is null or (d.due_date is not null and d.due_date >= p_due_date_from))
      and (p_due_date_to is null or (d.due_date is not null and d.due_date <= p_due_date_to))
      and (p_issue_date_from is null or (d.issue_date is not null and d.issue_date >= p_issue_date_from))
      and (p_issue_date_to is null or (d.issue_date is not null and d.issue_date <= p_issue_date_to))
  ),
  paid as (
    select
      a.source_entity_id as income_document_id,
      round(coalesce(sum(a.allocated_amount), 0)::numeric, 2) as paid_amount
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.source_module = 'income'
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null
      and a.source_entity_id in (select id from office_docs)
    group by a.source_entity_id
  ),
  open_rows as (
    select
      od.id as income_document_id,
      od.represented_client_id,
      od.document_number,
      od.document_type,
      od.issue_date,
      od.due_date,
      od.currency,
      od.original_amount,
      coalesce(p.paid_amount, 0::numeric) as paid_amount,
      greatest(
        0::numeric,
        round(od.original_amount, 2) - round(coalesce(p.paid_amount, 0::numeric), 2)
      ) as remaining_balance,
      case
        when greatest(
          0::numeric,
          round(od.original_amount, 2) - round(coalesce(p.paid_amount, 0::numeric), 2)
        ) <= 0
          then 'paid'
        when coalesce(p.paid_amount, 0::numeric) > 0
          then 'partial'
        else 'unpaid'
      end as payment_state_key,
      case
        when od.due_date is null then false
        when od.due_date >= p_today then false
        else true
      end as overdue,
      case
        when od.due_date is null then null::date
        when od.due_date >= p_today then null::date
        else od.due_date
      end as overdue_since,
      case
        when od.due_date is null then null::integer
        when od.due_date >= p_today then null::integer
        else (p_today - od.due_date)::integer
      end as days_overdue,
      case
        when od.due_date is null then 'not_applicable'
        when od.due_date >= p_today then 'not_due'
        else 'overdue'
      end as due_state_key,
      public.accounting_base_ar_aging_bucket_key(od.due_date, p_today) as aging_bucket_key
    from office_docs od
    left join paid p on p.income_document_id = od.id
  ),
  filtered as (
    select *
    from open_rows r
    where r.remaining_balance > 0
      and (
        p_payment_state = 'all_open'
        or (p_payment_state = 'unpaid' and r.payment_state_key = 'unpaid')
        or (p_payment_state = 'partial' and r.payment_state_key = 'partial')
      )
      and (
        p_overdue = 'all'
        or (p_overdue = 'true' and r.overdue = true)
        or (p_overdue = 'false' and r.overdue = false)
      )
      and (
        p_aging_bucket = 'all'
        or r.aging_bucket_key = p_aging_bucket
      )
  ),
  counted as (
    select f.*, count(*) over () as total_count
    from filtered f
  )
  select
    c.income_document_id,
    c.represented_client_id,
    c.document_number,
    c.document_type,
    c.issue_date,
    c.due_date,
    c.currency,
    c.original_amount,
    c.paid_amount,
    c.remaining_balance,
    c.payment_state_key,
    c.due_state_key,
    c.overdue,
    c.overdue_since,
    c.days_overdue,
    c.aging_bucket_key,
    c.total_count
  from counted c
  order by
    c.overdue desc,
    c.days_overdue desc nulls last,
    c.due_date asc nulls last,
    c.issue_date asc nulls last,
    c.document_number asc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.accounting_base_accounts_receivable_portfolio_rows(
  uuid, date, integer, integer, uuid, text, text, text, text, date, date, date, date
) from public;
grant execute on function public.accounting_base_accounts_receivable_portfolio_rows(
  uuid, date, integer, integer, uuid, text, text, text, text, date, date, date, date
) to service_role;

comment on function public.accounting_base_accounts_receivable_portfolio_rows(
  uuid, date, integer, integer, uuid, text, text, text, text, date, date, date, date
) is
  'INV-3D: paginated office portfolio open A/R rows; same filters as grain; total_count via window.';
