-- Isolated Platform Owner intake fixture. Reuses client_secure_document_* .
-- Does not open CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED for real clients.
-- Additive. Do not apply automatically to production.

alter table public.organizations
  add column if not exists owner_intake_fixture boolean not null default false;

create index if not exists idx_organizations_owner_intake_fixture
  on public.organizations (id)
  where owner_intake_fixture = true;

alter table public.client_secure_document_intakes
  add column if not exists owner_fixture boolean not null default false;

create index if not exists idx_client_secure_intake_owner_fixture
  on public.client_secure_document_intakes (organization_id)
  where owner_fixture = true;

create table if not exists public.owner_intake_fixture_context (
  id smallint primary key default 1 check (id = 1),
  organization_id uuid not null references public.organizations (id),
  client_id uuid not null references public.clients (id),
  tax_year integer not null,
  capital_instance_id uuid not null,
  annual_intake_id uuid not null references public.client_secure_document_intakes (id),
  capital_intake_id uuid not null references public.client_secure_document_intakes (id),
  annual_token text not null,
  capital_token text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.owner_intake_fixture_context is
  'Singleton isolated owner intake fixture. Not a real office. Tokens are opaque collect secrets for this context only.';

comment on column public.organizations.owner_intake_fixture is
  'When true this organization is the Platform Owner intake fixture and must never mix with real client work or finance.';

comment on column public.client_secure_document_intakes.owner_fixture is
  'When true this intake is the isolated owner fixture path. Synthetic SHA-256 allowlist only. Not a live antivirus verdict.';

alter table public.owner_intake_fixture_context enable row level security;
alter table public.owner_intake_fixture_context force row level security;

revoke all on table public.owner_intake_fixture_context from public, anon, authenticated;
grant select, insert, update, delete on table public.owner_intake_fixture_context to service_role;

-- Live scanner claim never touches fixture jobs (fail-closed for real clients).
create or replace function public.client_secure_intake_claim_next_scan(
  p_lock_ms integer,
  p_max_attempts integer,
  p_exclude_orgs uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed public.client_secure_document_intake_uploads%rowtype;
  lock_cutoff timestamptz := now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0);
  new_lease uuid := gen_random_uuid();
begin
  update public.client_secure_document_intakes i
  set reserved_bytes = greatest(i.reserved_bytes - s.released, 0),
      updated_at = now()
  from (
    select u.organization_id, u.intake_id, coalesce(sum(u.reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads u
    inner join public.client_secure_document_intakes ix
      on ix.id = u.intake_id and ix.organization_id = u.organization_id
    where u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and ix.owner_fixture = false
    group by u.organization_id, u.intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads u
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  from public.client_secure_document_intakes i
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and i.owner_fixture = false;

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and i.owner_fixture = false
  order by u.created_at
  for update of u skip locked
  limit 1;

  if claimed.id is null then
    return null;
  end if;

  update public.client_secure_document_intake_uploads
  set processing_locked_at = now(),
      processing_attempts = processing_attempts + 1,
      processing_lease_token = new_lease,
      updated_at = now()
  where id = claimed.id;

  return jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'intake_id', claimed.intake_id,
    'session_id', claimed.session_id,
    'storage_bucket', claimed.storage_bucket,
    'storage_key', claimed.storage_key,
    'file_name', claimed.file_name,
    'declared_bytes', claimed.declared_bytes,
    'claimed_mime', claimed.claimed_mime,
    'comment_text', claimed.comment_text,
    'status', 'scanning',
    'processing_attempts', claimed.processing_attempts + 1,
    'processing_lease_token', new_lease
  );
end;
$$;

-- Fixture-only claim. Never selects real-client uploads.
create or replace function public.client_secure_intake_claim_next_fixture_scan(
  p_lock_ms integer,
  p_max_attempts integer,
  p_exclude_orgs uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed public.client_secure_document_intake_uploads%rowtype;
  lock_cutoff timestamptz := now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0);
  new_lease uuid := gen_random_uuid();
begin
  update public.client_secure_document_intakes i
  set reserved_bytes = greatest(i.reserved_bytes - s.released, 0),
      updated_at = now()
  from (
    select u.organization_id, u.intake_id, coalesce(sum(u.reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads u
    inner join public.client_secure_document_intakes ix
      on ix.id = u.intake_id and ix.organization_id = u.organization_id
    where u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and ix.owner_fixture = true
    group by u.organization_id, u.intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads u
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  from public.client_secure_document_intakes i
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and i.owner_fixture = true;

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and i.owner_fixture = true
  order by u.created_at
  for update of u skip locked
  limit 1;

  if claimed.id is null then
    return null;
  end if;

  update public.client_secure_document_intake_uploads
  set processing_locked_at = now(),
      processing_attempts = processing_attempts + 1,
      processing_lease_token = new_lease,
      updated_at = now()
  where id = claimed.id;

  return jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'intake_id', claimed.intake_id,
    'session_id', claimed.session_id,
    'storage_bucket', claimed.storage_bucket,
    'storage_key', claimed.storage_key,
    'file_name', claimed.file_name,
    'declared_bytes', claimed.declared_bytes,
    'claimed_mime', claimed.claimed_mime,
    'comment_text', claimed.comment_text,
    'status', 'scanning',
    'processing_attempts', claimed.processing_attempts + 1,
    'processing_lease_token', new_lease
  );
end;
$$;

revoke all on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) from public, anon, authenticated;
revoke all on function public.client_secure_intake_claim_next_fixture_scan(integer, integer, uuid[]) from public, anon, authenticated;
grant execute on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) to service_role;
grant execute on function public.client_secure_intake_claim_next_fixture_scan(integer, integer, uuid[]) to service_role;
