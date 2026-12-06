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

alter table public.document_upload_sessions
  add column if not exists processing_attempts integer not null default 0;

alter table public.document_upload_sessions
  add column if not exists processing_locked_at timestamptz null;

alter table public.document_upload_sessions
  add column if not exists published_storage_key text null;

create or replace function public.office_storage_usage_apply(
  p_organization_id uuid,
  p_used_bytes bigint,
  p_document_count bigint,
  p_version_bytes bigint,
  p_quarantine_bytes bigint
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.office_storage_usage as u (
    organization_id, used_bytes, document_count, version_bytes, quarantine_bytes, updated_at
  ) values (
    p_organization_id,
    greatest(0, p_used_bytes),
    greatest(0, p_document_count),
    greatest(0, p_version_bytes),
    greatest(0, p_quarantine_bytes),
    now()
  )
  on conflict (organization_id) do update set
    used_bytes = greatest(0, u.used_bytes + p_used_bytes),
    document_count = greatest(0, u.document_count + p_document_count),
    version_bytes = greatest(0, u.version_bytes + p_version_bytes),
    quarantine_bytes = greatest(0, u.quarantine_bytes + p_quarantine_bytes),
    updated_at = now();
end;
$$;

revoke all on function public.office_storage_usage_apply(uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.office_storage_usage_apply(uuid, bigint, bigint, bigint, bigint) to service_role;
