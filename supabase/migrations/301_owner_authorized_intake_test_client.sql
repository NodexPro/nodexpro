-- Authorize one real-office test client for SHA-256 allowlist intake before ClamAV.
-- Does not open CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED for other clients.
-- Does not rewrite migration 300. Isolated fixture org/data stay unused by UI.
-- Additive. Do not apply automatically to production.

alter table public.clients
  add column if not exists owner_authorized_intake_test boolean not null default false;

comment on column public.clients.owner_authorized_intake_test is
  'When true this real-office client may use SHA-256 allowlist collect while the production intake gate stays OFF. Not a live antivirus verdict. Not the isolated owner_intake_fixture organization.';

create unique index if not exists uq_clients_owner_authorized_intake_test
  on public.clients (organization_id)
  where owner_authorized_intake_test = true;

create index if not exists idx_clients_owner_authorized_intake_test
  on public.clients (organization_id)
  where owner_authorized_intake_test = true;

create or replace function public.nx_owner_authorized_intake_test_guard()
returns trigger
language plpgsql
as $$
declare
  org_fixture boolean;
begin
  if tg_op = 'UPDATE'
     and new.owner_authorized_intake_test is not distinct from old.owner_authorized_intake_test then
    return new;
  end if;
  if new.owner_authorized_intake_test is not true and tg_op = 'INSERT' then
    return new;
  end if;

  if current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'owner_authorized_intake_test_forbidden';
  end if;

  if new.owner_authorized_intake_test is true then
    select o.owner_intake_fixture into org_fixture
    from public.organizations o
    where o.id = new.organization_id;
    if coalesce(org_fixture, false) then
      raise exception 'owner_authorized_intake_test_fixture_org_forbidden';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists clients_owner_authorized_intake_test_guard on public.clients;
create trigger clients_owner_authorized_intake_test_guard
  before insert or update on public.clients
  for each row execute function public.nx_owner_authorized_intake_test_guard();

-- Live scanner never claims authorized test-client jobs (allowlist worker only).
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
    inner join public.organizations ox
      on ox.id = ix.organization_id and ox.owner_intake_fixture = false
    inner join public.clients cx
      on cx.id = ix.client_id
      and cx.organization_id = ix.organization_id
      and cx.owner_authorized_intake_test = false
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
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  inner join public.clients c
    on c.id = i.client_id
    and c.organization_id = i.organization_id
    and c.owner_authorized_intake_test = false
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
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  inner join public.clients c
    on c.id = i.client_id
    and c.organization_id = i.organization_id
    and c.owner_authorized_intake_test = false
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

-- Allowlist claim: isolated fixture org OR one authorized real-office test client.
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
    inner join public.organizations ox on ox.id = ix.organization_id
    inner join public.clients cx
      on cx.id = ix.client_id and cx.organization_id = ix.organization_id
    where u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and (
        (ox.owner_intake_fixture = true and ix.owner_fixture = true)
        or (
          ox.owner_intake_fixture = false
          and ix.owner_fixture = false
          and cx.owner_authorized_intake_test = true
        )
      )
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
  inner join public.organizations o on o.id = i.organization_id
  inner join public.clients c
    on c.id = i.client_id and c.organization_id = i.organization_id
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and (
      (o.owner_intake_fixture = true and i.owner_fixture = true)
      or (
        o.owner_intake_fixture = false
        and i.owner_fixture = false
        and c.owner_authorized_intake_test = true
      )
    );

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  inner join public.organizations o on o.id = i.organization_id
  inner join public.clients c
    on c.id = i.client_id and c.organization_id = i.organization_id
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and (
      (o.owner_intake_fixture = true and i.owner_fixture = true)
      or (
        o.owner_intake_fixture = false
        and i.owner_fixture = false
        and c.owner_authorized_intake_test = true
      )
    )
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
