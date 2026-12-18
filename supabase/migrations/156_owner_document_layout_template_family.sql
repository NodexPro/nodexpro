-- INV-13C — Universal Document Platform foundation.
-- Additive template_family on existing Owner layout versions (invoice remains default).
-- No backfill rewrite of historical issued documents.

alter table public.owner_invoice_document_layout_versions
  add column if not exists template_family text not null default 'invoice';

comment on column public.owner_invoice_document_layout_versions.template_family is
  'INV-13C Universal Document Platform template family (invoice first; others register later).';

create index if not exists idx_owner_invoice_layout_template_family
  on public.owner_invoice_document_layout_versions (template_family, status);
