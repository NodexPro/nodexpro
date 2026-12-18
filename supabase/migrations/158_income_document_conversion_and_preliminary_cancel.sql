-- Quote / Deal Invoice conversion + preliminary cancel (not hard delete).
-- Target conversion always starts as draft. Lineage is explicit (not inferred).
-- Tax invoices remain immutable; no fake cancel for tax_invoice / tax_invoice_receipt.

-- 1) Customer PO / external purchase-order reference (not NodexPro-issued PO)
alter table public.income_document_drafts
  add column if not exists customer_po_reference text null;

alter table public.income_documents
  add column if not exists customer_po_reference text null,
  add column if not exists cancelled_at timestamptz null,
  add column if not exists cancelled_by_user_id uuid null references public.users(id) on delete set null,
  add column if not exists cancel_reason text null;

comment on column public.income_document_drafts.customer_po_reference is
  'Customer external PO/reference; not a NodexPro-issued purchase order.';
comment on column public.income_documents.customer_po_reference is
  'Customer external PO/reference carried from draft/source conversion.';

-- 2) Allow issued → cancelled_future ONLY for quote / deal_invoice (+ cancel metadata)
create or replace function public.income_documents_immutable_after_issue()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE' then
    -- Preliminary cancel exception (quote / deal_invoice only).
    if (
      OLD.document_status = 'issued'
      and NEW.document_status = 'cancelled_future'
      and OLD.document_type in ('quote', 'deal_invoice')
      and OLD.organization_id is not distinct from NEW.organization_id
      and OLD.represented_client_id is not distinct from NEW.represented_client_id
      and OLD.issuer_business_id is not distinct from NEW.issuer_business_id
      and OLD.actor_user_id is not distinct from NEW.actor_user_id
      and OLD.acting_mode is not distinct from NEW.acting_mode
      and OLD.income_customer_id is not distinct from NEW.income_customer_id
      and OLD.customer_snapshot_json is not distinct from NEW.customer_snapshot_json
      and OLD.document_type is not distinct from NEW.document_type
      and OLD.document_number is not distinct from NEW.document_number
      and OLD.issue_date is not distinct from NEW.issue_date
      and OLD.currency is not distinct from NEW.currency
      and OLD.language is not distinct from NEW.language
      and OLD.lines_snapshot_json is not distinct from NEW.lines_snapshot_json
      and OLD.totals_snapshot_json is not distinct from NEW.totals_snapshot_json
      and OLD.legal_snapshot_json is not distinct from NEW.legal_snapshot_json
      and OLD.issuer_snapshot_json is not distinct from NEW.issuer_snapshot_json
      and OLD.source_draft_id is not distinct from NEW.source_draft_id
    ) then
      return NEW;
    end if;

    if (
      OLD.organization_id is distinct from NEW.organization_id
      or OLD.represented_client_id is distinct from NEW.represented_client_id
      or OLD.issuer_business_id is distinct from NEW.issuer_business_id
      or OLD.actor_user_id is distinct from NEW.actor_user_id
      or OLD.acting_mode is distinct from NEW.acting_mode
      or OLD.income_customer_id is distinct from NEW.income_customer_id
      or OLD.customer_snapshot_json is distinct from NEW.customer_snapshot_json
      or OLD.document_type is distinct from NEW.document_type
      or OLD.document_number is distinct from NEW.document_number
      or OLD.document_status is distinct from NEW.document_status
      or OLD.issue_date is distinct from NEW.issue_date
      or OLD.currency is distinct from NEW.currency
      or OLD.language is distinct from NEW.language
      or OLD.lines_snapshot_json is distinct from NEW.lines_snapshot_json
      or OLD.totals_snapshot_json is distinct from NEW.totals_snapshot_json
      or OLD.legal_snapshot_json is distinct from NEW.legal_snapshot_json
      or OLD.issuer_snapshot_json is distinct from NEW.issuer_snapshot_json
      or OLD.source_draft_id is distinct from NEW.source_draft_id
      or OLD.customer_po_reference is distinct from NEW.customer_po_reference
    ) then
      raise exception 'income_documents business fields are immutable after issue';
    end if;
    return NEW;
  end if;
  return NEW;
end;
$$;

-- 3) Explicit conversion lineage + idempotency (draft target first)
create table if not exists public.income_document_conversions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_document_id uuid not null references public.income_documents(id) on delete restrict,
  source_document_type text not null
    check (source_document_type in ('quote', 'deal_invoice')),
  target_document_type text not null
    check (target_document_type in ('deal_invoice', 'tax_invoice', 'tax_invoice_receipt')),
  conversion_type text not null,
  target_draft_id uuid not null references public.income_document_drafts(id) on delete restrict,
  target_document_id uuid null references public.income_documents(id) on delete set null,
  status text not null default 'draft_created'
    check (status in ('draft_created', 'target_issued', 'failed')),
  idempotency_key text not null,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint income_document_conversions_org_idempotency_unique
    unique (organization_id, idempotency_key),
  constraint income_document_conversions_source_target_types_valid
    check (
      (source_document_type = 'quote'
        and target_document_type in ('deal_invoice', 'tax_invoice', 'tax_invoice_receipt'))
      or (source_document_type = 'deal_invoice'
        and target_document_type in ('tax_invoice', 'tax_invoice_receipt'))
    )
);

create index if not exists idx_income_document_conversions_org_source
  on public.income_document_conversions (organization_id, source_document_id, created_at desc);

create index if not exists idx_income_document_conversions_org_draft
  on public.income_document_conversions (organization_id, target_draft_id);

-- One open draft conversion per source + target type (safe V1 anti-duplicate beyond idempotency key)
create unique index if not exists idx_income_document_conversions_open_draft_unique
  on public.income_document_conversions (organization_id, source_document_id, target_document_type)
  where status = 'draft_created' and target_document_id is null;

alter table public.income_document_conversions enable row level security;

drop policy if exists income_document_conversions_select_org_member on public.income_document_conversions;
create policy income_document_conversions_select_org_member
  on public.income_document_conversions for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists income_document_conversions_insert_org_member on public.income_document_conversions;
create policy income_document_conversions_insert_org_member
  on public.income_document_conversions for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists income_document_conversions_update_org_member on public.income_document_conversions;
create policy income_document_conversions_update_org_member
  on public.income_document_conversions for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));

comment on table public.income_document_conversions is
  'Explicit quote/deal → target draft conversion lineage. Multiple historical conversions allowed; open draft per (source, target_type) unique; idempotency_key dedupes retries.';
