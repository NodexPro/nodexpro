-- Isolated SQL harness for migration 256. Not applied to production.
-- Creates stub tables (no FKs) and executes public.smart_archive_search.

create extension if not exists pg_trgm;

create table if not exists public.organizations (id uuid primary key);
create table if not exists public.clients (
  id uuid primary key,
  organization_id uuid not null,
  display_name text,
  legal_name text,
  tax_id text
);
create table if not exists public.documents (
  id uuid primary key,
  organization_id uuid not null,
  primary_client_id uuid,
  is_archived boolean not null default false,
  title text,
  document_type_code text,
  document_code text,
  external_reference text,
  document_date date,
  issue_date date
);
create table if not exists public.document_versions (
  id uuid primary key,
  document_id uuid not null,
  organization_id uuid not null,
  is_current boolean not null default true,
  file_asset_id uuid,
  original_file_name text,
  created_at timestamptz not null default now(),
  version_number integer
);
create table if not exists public.file_assets (
  id uuid primary key,
  organization_id uuid not null,
  mime_type text,
  scan_status text,
  file_name text,
  archived_at timestamptz
);
create table if not exists public.client_document_folders (
  id uuid primary key,
  organization_id uuid not null,
  name_he text,
  system_key text
);
create table if not exists public.client_documents (
  id uuid primary key,
  organization_id uuid not null,
  client_id uuid not null,
  file_asset_id uuid not null,
  folder_id uuid not null,
  deleted_at timestamptz,
  filing_kind text,
  evidence_kind text,
  reporting_period_key text,
  operational_period_key text,
  display_label_he text,
  created_at timestamptz not null default now()
);
create table if not exists public.document_smart_archive_projection (
  organization_id uuid not null,
  source_kind text not null,
  record_id uuid not null,
  version_id uuid not null default '00000000-0000-0000-0000-000000000000',
  content_text text not null default '',
  content_status text not null default 'none'
);

create or replace function public.smart_archive_normalize(p_text text)
returns text
language sql
immutable
parallel safe
as $$
  select trim(both from regexp_replace(
    lower(
      replace(replace(replace(replace(replace(replace(
        coalesce(p_text, ''),
        '״', ''),
        '׳', ''),
        '"', ''),
        '''', ''),
        '–', ' '),
        '—', ' ')
    ),
    '[\s.,;:!?()\[\]{}|/\\־−-]+',
    ' ',
    'g'
  ));
$$;
