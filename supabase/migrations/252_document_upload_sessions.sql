-- Enterprise document storage: upload sessions, reserved quota, checksums.
-- Additive only. Does not change folder assignment, tariffs, or existing file_assets rows.
-- Do not apply automatically to production.

create table if not exists public.document_upload_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  actor_user_id uuid not null,
  client_id uuid null,
  document_id uuid null,
  kind text not null check (kind in ('create', 'new_version')),
  bucket text not null,
  storage_key text not null,
  file_name text not null,
  claimed_mime text null,
  declared_size bigint not null check (declared_size > 0),
  reserved_bytes bigint not null check (reserved_bytes >= 0),
  status text not null check (
    status in (
      'pending_upload',
      'uploaded',
      'scanning',
      'completed',
      'rejected',
      'expired',
      'failed'
    )
  ),
  scan_status text null,
  checksum text null,
  file_asset_id uuid null,
  completed_document_id uuid null,
  completed_version_id uuid null,
  expires_at timestamptz not null,
  completed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, storage_key)
);

create index if not exists idx_document_upload_sessions_org_status
  on public.document_upload_sessions (organization_id, status, expires_at);

create index if not exists idx_document_upload_sessions_expires
  on public.document_upload_sessions (expires_at)
  where status in ('pending_upload', 'uploaded', 'scanning');

comment on table public.document_upload_sessions is
  'Server-owned direct-to-storage upload sessions. Object keys are never client-chosen.';

alter table public.document_upload_sessions enable row level security;
alter table public.document_upload_sessions force row level security;
revoke all on table public.document_upload_sessions from public, anon, authenticated;
grant select, insert, update on table public.document_upload_sessions to service_role;

create index if not exists idx_file_assets_org_scan_status
  on public.file_assets (organization_id, scan_status)
  where archived_at is null;

create index if not exists idx_documents_org_created_at
  on public.documents (organization_id, created_at desc);

create index if not exists idx_documents_org_primary_client
  on public.documents (organization_id, primary_client_id);

create index if not exists idx_document_versions_org_document
  on public.document_versions (organization_id, document_id, version_number desc);

create table if not exists public.office_storage_usage (
  organization_id uuid primary key references public.organizations (id),
  used_bytes bigint not null default 0,
  document_count bigint not null default 0,
  version_bytes bigint not null default 0,
  quarantine_bytes bigint not null default 0,
  reconciled_at timestamptz null,
  updated_at timestamptz not null default now()
);

comment on table public.office_storage_usage is
  'Backend-owned office storage accounting. Does not change subscription tariffs.';

alter table public.office_storage_usage enable row level security;
alter table public.office_storage_usage force row level security;
revoke all on table public.office_storage_usage from public, anon, authenticated;
grant select, insert, update on table public.office_storage_usage to service_role;
