-- INV-13A Phase 1 — Owner Invoice Document Builder foundation.
-- Additive only. No backfill of historical issued documents.

create table if not exists public.owner_invoice_document_layout_versions (
  id uuid primary key default gen_random_uuid(),
  layout_key text not null default 'income_sectioned_il',
  version_number integer not null check (version_number >= 1),
  document_type_group text not null default 'all'
    check (document_type_group in ('all', 'tax_group', 'quote_deal', 'receipt', 'credit')),
  country_code text null,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  layout_definition_json jsonb not null,
  based_on_version_id uuid null
    references public.owner_invoice_document_layout_versions(id) on delete set null,
  published_at timestamptz null,
  archived_at timestamptz null,
  created_by uuid null references public.users(id) on delete set null,
  updated_by uuid null references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_owner_invoice_layout_version_identity
    unique (layout_key, document_type_group, version_number)
);

comment on table public.owner_invoice_document_layout_versions is
  'INV-13A Platform Owner versioned Income document layout definitions (structured JSON only).';

comment on column public.owner_invoice_document_layout_versions.layout_definition_json is
  'Safe structured schema_version=1 layout. No HTML/CSS/script.';

-- At most one published layout per scope (layout_key + document_type_group + country).
create unique index if not exists uq_owner_invoice_layout_one_published
  on public.owner_invoice_document_layout_versions (
    layout_key,
    document_type_group,
    coalesce(country_code, '')
  )
  where status = 'published';

create index if not exists idx_owner_invoice_layout_status
  on public.owner_invoice_document_layout_versions (layout_key, document_type_group, status);

drop trigger if exists owner_invoice_document_layout_versions_updated_at
  on public.owner_invoice_document_layout_versions;
create trigger owner_invoice_document_layout_versions_updated_at
  before update on public.owner_invoice_document_layout_versions
  for each row execute function public.set_updated_at();

-- Future issue freeze only (nullable; historical rows stay null — legacy path).
alter table public.income_documents
  add column if not exists owner_layout_version_id uuid null
    references public.owner_invoice_document_layout_versions(id) on delete set null,
  add column if not exists owner_layout_snapshot_json jsonb null;

comment on column public.income_documents.owner_layout_version_id is
  'INV-13A published Owner layout version frozen at issue (null = legacy render path).';

comment on column public.income_documents.owner_layout_snapshot_json is
  'INV-13A copy of layout_definition_json at issue (null = legacy render path). No backfill.';

create index if not exists idx_income_documents_owner_layout_version
  on public.income_documents (owner_layout_version_id)
  where owner_layout_version_id is not null;

-- Platform-owner table: deny anon/authenticated direct access (API uses service role).
alter table public.owner_invoice_document_layout_versions enable row level security;

drop policy if exists owner_invoice_layout_versions_deny_all
  on public.owner_invoice_document_layout_versions;
create policy owner_invoice_layout_versions_deny_all
  on public.owner_invoice_document_layout_versions
  for all
  using (false)
  with check (false);
