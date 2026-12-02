-- Idempotent backfill of canonical client-document system folders for every
-- existing client in every organization, including archived clients and clients
-- whose cards were never opened. Tenant-scoped via clients.organization_id.
-- Does not mix organizations. Does not delete, rename, or reorder user folders,
-- documents, or already-present system folders (names and sort_order stay).
-- GET remains read-only; this is a one-time data repair, not a read path.

insert into public.client_document_profiles (organization_id, client_id, open_folder_id, read_model_version)
select c.organization_id, c.id, null, 1
from public.clients c
where not exists (
  select 1
  from public.client_document_profiles p
  where p.organization_id = c.organization_id
    and p.client_id = c.id
)
on conflict (organization_id, client_id) do nothing;

insert into public.client_document_folders (organization_id, client_id, system_key, name_he, sort_order, archived_at)
select c.organization_id, c.id, f.system_key, f.name_he, f.sort_order, null
from public.clients c
cross join (
  values
    ('opening_dossier', 'פתיחת תיק', 10),
    ('withholdings', 'תיק ניכויים', 20),
    ('id_and_license', 'ת.ז ורישיון נהיגה', 30),
    ('business_certificate', 'תעודת עוסק', 40),
    ('letters', 'מכתבים', 50),
    ('forms', 'טפסים', 60),
    ('assessments', 'שומות', 70),
    ('payroll', 'שכר', 80),
    ('case_closure', 'סגירת תיק', 90),
    ('vat_filings', 'דיווח מע״מ', 100),
    ('income_tax_advance_filings', 'דיווח מקדמות', 110),
    ('ni_deductions_filings', 'דיווחים מ"ה וב"ל ניכויים', 120)
) as f(system_key, name_he, sort_order)
where not exists (
  select 1
  from public.client_document_folders d
  where d.organization_id = c.organization_id
    and d.client_id = c.id
    and d.system_key = f.system_key
)
on conflict (organization_id, client_id, system_key) do nothing;

-- Make the canonical set visible if a system folder row exists but was archived.
-- Does not change name_he, sort_order, user folders, or documents.
update public.client_document_folders
set archived_at = null
where archived_at is not null
  and system_key in (
    'opening_dossier',
    'withholdings',
    'id_and_license',
    'business_certificate',
    'letters',
    'forms',
    'assessments',
    'payroll',
    'case_closure',
    'vat_filings',
    'income_tax_advance_filings',
    'ni_deductions_filings'
  );
