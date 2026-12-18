-- INV-5B — Income payment orchestration: document lineage + recoverable operation state.
-- Financial truth remains in Accounting Base (migration 148).

-- 1) Issued document notes (used by unified PDF renderer for פרטים / notes)
alter table public.income_documents
  add column if not exists notes text null;

-- 2) Structured document lineage (invoice ↔ receipt ↔ payment/allocation)
create table if not exists public.income_document_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  relationship_key text not null
    check (relationship_key = 'payment_receipt_for_invoice'),
  relationship_label text not null,
  source_document_id uuid not null references public.income_documents(id) on delete restrict,
  target_document_id uuid not null references public.income_documents(id) on delete restrict,
  payment_id uuid not null,
  allocation_id uuid not null,
  allocated_amount numeric(14, 2) not null check (allocated_amount >= 0),
  currency char(3) not null,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint income_document_links_source_target_distinct
    check (source_document_id <> target_document_id),
  constraint income_document_links_org_payment_unique
    unique (organization_id, payment_id),
  constraint income_document_links_org_target_unique
    unique (organization_id, target_document_id),
  constraint income_document_links_org_allocation_unique
    unique (organization_id, allocation_id)
);

create index if not exists idx_income_document_links_org_source
  on public.income_document_links (organization_id, source_document_id, created_at desc);

create index if not exists idx_income_document_links_org_target
  on public.income_document_links (organization_id, target_document_id);

alter table public.income_document_links enable row level security;

drop policy if exists income_document_links_select_org_member on public.income_document_links;
create policy income_document_links_select_org_member
  on public.income_document_links for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists income_document_links_insert_org_member on public.income_document_links;
create policy income_document_links_insert_org_member
  on public.income_document_links for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

-- 3) Recoverable orchestration state (not a second financial ledger)
create table if not exists public.income_document_payment_operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  idempotency_key text not null,
  command_type text not null default 'record_income_document_payment',
  invoice_document_id uuid not null references public.income_documents(id) on delete restrict,
  payment_id uuid null,
  allocation_id uuid null,
  receipt_draft_id uuid null references public.income_document_drafts(id) on delete set null,
  receipt_document_id uuid null references public.income_documents(id) on delete set null,
  status text not null
    check (status in (
      'started',
      'payment_allocated',
      'receipt_issued',
      'completed',
      'failed'
    )),
  amount numeric(14, 2) not null check (amount > 0),
  currency char(3) not null,
  payment_date date not null,
  payment_method_key text not null,
  reference_number text null,
  note text null,
  failure_reason text null,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint income_document_payment_operations_org_idempotency_unique
    unique (organization_id, idempotency_key)
);

create index if not exists idx_income_document_payment_operations_org_invoice
  on public.income_document_payment_operations (
    organization_id,
    invoice_document_id,
    created_at desc
  );

create index if not exists idx_income_document_payment_operations_org_status
  on public.income_document_payment_operations (organization_id, status);

drop trigger if exists income_document_payment_operations_updated_at
  on public.income_document_payment_operations;
create trigger income_document_payment_operations_updated_at
  before update on public.income_document_payment_operations
  for each row execute function public.set_updated_at();

alter table public.income_document_payment_operations enable row level security;

drop policy if exists income_document_payment_operations_select_org_member
  on public.income_document_payment_operations;
create policy income_document_payment_operations_select_org_member
  on public.income_document_payment_operations for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists income_document_payment_operations_insert_org_member
  on public.income_document_payment_operations;
create policy income_document_payment_operations_insert_org_member
  on public.income_document_payment_operations for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists income_document_payment_operations_update_org_member
  on public.income_document_payment_operations;
create policy income_document_payment_operations_update_org_member
  on public.income_document_payment_operations for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));
