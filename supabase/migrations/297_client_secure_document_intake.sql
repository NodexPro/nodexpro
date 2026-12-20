-- Secure client document collection for Annual/Capital Email intake.
-- Additive. Does not change reporting, PDF, DocFlow, WhatsApp, or /mail compose tokens.
-- Do not apply automatically to production.

create table if not exists public.client_secure_document_intakes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  client_id uuid not null references public.clients (id),
  tab_scope text not null check (tab_scope in ('annual_report', 'capital_declaration')),
  tax_year integer null,
  capital_instance_id uuid null,
  status text not null check (status in ('open', 'closed')) default 'closed',
  accepted_bytes bigint not null default 0 check (accepted_bytes >= 0),
  reserved_bytes bigint not null default 0 check (reserved_bytes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_secure_document_intakes_period_chk check (
    (tab_scope = 'annual_report' and tax_year is not null and capital_instance_id is null)
    or (tab_scope = 'capital_declaration' and capital_instance_id is not null and tax_year is null)
  )
);

create unique index if not exists uq_client_secure_intake_annual
  on public.client_secure_document_intakes (organization_id, client_id, tax_year)
  where tab_scope = 'annual_report';

create unique index if not exists uq_client_secure_intake_capital
  on public.client_secure_document_intakes (organization_id, client_id, capital_instance_id)
  where tab_scope = 'capital_declaration';

create table if not exists public.client_secure_document_intake_links (
  id uuid primary key default gen_random_uuid(),
  intake_id uuid not null references public.client_secure_document_intakes (id) on delete cascade,
  organization_id uuid not null references public.organizations (id),
  token_hash text not null,
  purpose text not null check (purpose = 'secure_document_upload'),
  status text not null check (status in ('active', 'revoked')) default 'active',
  created_at timestamptz not null default now(),
  revoked_at timestamptz null,
  unique (token_hash)
);

create index if not exists idx_client_secure_intake_links_intake
  on public.client_secure_document_intake_links (organization_id, intake_id, status);

create table if not exists public.client_secure_document_intake_sessions (
  id uuid primary key default gen_random_uuid(),
  intake_id uuid not null references public.client_secure_document_intakes (id) on delete cascade,
  link_id uuid not null references public.client_secure_document_intake_links (id) on delete cascade,
  organization_id uuid not null references public.organizations (id),
  client_id uuid not null references public.clients (id),
  session_token_hash text not null,
  status text not null check (status in ('active', 'revoked', 'expired')) default 'active',
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (session_token_hash)
);

create index if not exists idx_client_secure_intake_sessions_lookup
  on public.client_secure_document_intake_sessions (organization_id, status, expires_at);

create table if not exists public.client_secure_document_intake_uploads (
  id uuid primary key default gen_random_uuid(),
  intake_id uuid not null references public.client_secure_document_intakes (id) on delete cascade,
  session_id uuid not null references public.client_secure_document_intake_sessions (id) on delete cascade,
  organization_id uuid not null references public.organizations (id),
  batch_id uuid not null,
  storage_bucket text not null,
  storage_key text not null,
  file_name text not null,
  declared_bytes bigint not null check (declared_bytes > 0),
  reserved_bytes bigint not null check (reserved_bytes >= 0),
  status text not null check (
    status in ('pending_upload', 'scanning', 'accepted', 'duplicate', 'rejected', 'expired', 'aborted')
  ),
  content_sha256 text null,
  file_asset_id uuid null,
  comment_text text null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, storage_key)
);

create index if not exists idx_client_secure_intake_uploads_batch
  on public.client_secure_document_intake_uploads (organization_id, batch_id, status);

create table if not exists public.client_secure_document_received_folders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  client_id uuid not null references public.clients (id),
  tab_scope text not null check (tab_scope in ('annual_report', 'capital_declaration')),
  tax_year integer null,
  capital_instance_id uuid null,
  system_key text not null check (system_key = 'client_received_from_client'),
  created_at timestamptz not null default now()
);

create unique index if not exists uq_client_received_folder_annual
  on public.client_secure_document_received_folders (organization_id, client_id, tax_year)
  where tab_scope = 'annual_report';

create unique index if not exists uq_client_received_folder_capital
  on public.client_secure_document_received_folders (organization_id, client_id, capital_instance_id)
  where tab_scope = 'capital_declaration';

create table if not exists public.client_secure_document_received_files (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid not null references public.client_secure_document_received_folders (id) on delete cascade,
  organization_id uuid not null references public.organizations (id),
  client_id uuid not null references public.clients (id),
  file_asset_id uuid not null references public.file_assets (id),
  content_sha256 text not null,
  original_name text not null,
  byte_size bigint not null,
  comment_text text null,
  received_at timestamptz not null default now(),
  unique (folder_id, content_sha256),
  unique (folder_id, file_asset_id)
);

create index if not exists idx_client_received_files_folder_received
  on public.client_secure_document_received_files (organization_id, folder_id, received_at desc, id desc);

create table if not exists public.client_secure_document_read_cursors (
  organization_id uuid not null references public.organizations (id),
  user_id uuid not null,
  folder_id uuid not null references public.client_secure_document_received_folders (id) on delete cascade,
  last_seen_received_at timestamptz not null,
  last_seen_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id, folder_id)
);

alter table public.client_secure_document_intakes enable row level security;
alter table public.client_secure_document_intakes force row level security;
alter table public.client_secure_document_intake_links enable row level security;
alter table public.client_secure_document_intake_links force row level security;
alter table public.client_secure_document_intake_sessions enable row level security;
alter table public.client_secure_document_intake_sessions force row level security;
alter table public.client_secure_document_intake_uploads enable row level security;
alter table public.client_secure_document_intake_uploads force row level security;
alter table public.client_secure_document_received_folders enable row level security;
alter table public.client_secure_document_received_folders force row level security;
alter table public.client_secure_document_received_files enable row level security;
alter table public.client_secure_document_received_files force row level security;
alter table public.client_secure_document_read_cursors enable row level security;
alter table public.client_secure_document_read_cursors force row level security;

revoke all on table public.client_secure_document_intakes from public, anon, authenticated;
revoke all on table public.client_secure_document_intake_links from public, anon, authenticated;
revoke all on table public.client_secure_document_intake_sessions from public, anon, authenticated;
revoke all on table public.client_secure_document_intake_uploads from public, anon, authenticated;
revoke all on table public.client_secure_document_received_folders from public, anon, authenticated;
revoke all on table public.client_secure_document_received_files from public, anon, authenticated;
revoke all on table public.client_secure_document_read_cursors from public, anon, authenticated;

grant select, insert, update, delete on table public.client_secure_document_intakes to service_role;
grant select, insert, update, delete on table public.client_secure_document_intake_links to service_role;
grant select, insert, update, delete on table public.client_secure_document_intake_sessions to service_role;
grant select, insert, update, delete on table public.client_secure_document_intake_uploads to service_role;
grant select, insert, update, delete on table public.client_secure_document_received_folders to service_role;
grant select, insert, update, delete on table public.client_secure_document_received_files to service_role;
grant select, insert, update, delete on table public.client_secure_document_read_cursors to service_role;

create or replace function public.client_secure_intake_reserve_batch(
  p_organization_id uuid,
  p_intake_id uuid,
  p_session_id uuid,
  p_batch_id uuid,
  p_files jsonb,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intake public.client_secure_document_intakes%rowtype;
  v_session public.client_secure_document_intake_sessions%rowtype;
  v_link public.client_secure_document_intake_links%rowtype;
  v_file jsonb;
  v_bytes bigint := 0;
  v_count integer := 0;
  v_declared bigint;
  v_upload_id uuid;
  v_items jsonb := '[]'::jsonb;
begin
  if p_organization_id is null or p_intake_id is null or p_session_id is null or p_batch_id is null then
    raise exception 'invalid_intake_reserve';
  end if;

  select * into v_intake
  from public.client_secure_document_intakes
  where id = p_intake_id and organization_id = p_organization_id
  for update;
  if not found then
    raise exception 'intake_not_found';
  end if;
  if v_intake.status <> 'open' then
    raise exception 'intake_closed';
  end if;

  update public.client_secure_document_intakes i
  set reserved_bytes = greatest(i.reserved_bytes - s.expired_bytes, 0),
      updated_at = now()
  from (
    select coalesce(sum(reserved_bytes), 0) as expired_bytes
    from public.client_secure_document_intake_uploads
    where intake_id = p_intake_id
      and organization_id = p_organization_id
      and status in ('pending_upload', 'scanning')
      and expires_at <= now()
  ) s
  where i.id = p_intake_id
    and i.organization_id = p_organization_id
    and s.expired_bytes > 0;

  update public.client_secure_document_intake_uploads
  set status = 'expired',
      reserved_bytes = 0,
      updated_at = now()
  where intake_id = p_intake_id
    and organization_id = p_organization_id
    and status in ('pending_upload', 'scanning')
    and expires_at <= now();

  select * into v_intake
  from public.client_secure_document_intakes
  where id = p_intake_id and organization_id = p_organization_id
  for update;

  select * into v_session
  from public.client_secure_document_intake_sessions
  where id = p_session_id
    and organization_id = p_organization_id
    and intake_id = p_intake_id
  for update;
  if not found or v_session.status <> 'active' or v_session.expires_at <= now() then
    raise exception 'intake_session_invalid';
  end if;

  select * into v_link
  from public.client_secure_document_intake_links
  where id = v_session.link_id
    and organization_id = p_organization_id
    and intake_id = p_intake_id;
  if not found or v_link.status <> 'active' then
    raise exception 'intake_link_revoked';
  end if;

  if jsonb_typeof(p_files) <> 'array' then
    raise exception 'invalid_intake_files';
  end if;

  for v_file in select * from jsonb_array_elements(p_files)
  loop
    v_count := v_count + 1;
    v_declared := coalesce((v_file->>'declared_bytes')::bigint, 0);
    if v_declared <= 0 or v_declared > 10485760 then
      raise exception 'intake_file_limit';
    end if;
    v_bytes := v_bytes + v_declared;
  end loop;

  if v_count = 0 or v_count > 50 then
    raise exception 'intake_batch_file_limit';
  end if;
  if v_bytes > 52428800 then
    raise exception 'intake_batch_byte_limit';
  end if;
  if v_intake.accepted_bytes + v_intake.reserved_bytes + v_bytes > 104857600 then
    raise exception 'intake_link_byte_limit';
  end if;

  update public.client_secure_document_intakes
  set reserved_bytes = reserved_bytes + v_bytes,
      updated_at = now()
  where id = v_intake.id
    and organization_id = p_organization_id;

  for v_file in select * from jsonb_array_elements(p_files)
  loop
    v_upload_id := gen_random_uuid();
    insert into public.client_secure_document_intake_uploads (
      id, intake_id, session_id, organization_id, batch_id, storage_bucket, storage_key,
      file_name, declared_bytes, reserved_bytes, status, comment_text, expires_at
    ) values (
      v_upload_id,
      p_intake_id,
      p_session_id,
      p_organization_id,
      p_batch_id,
      coalesce(v_file->>'storage_bucket', 'client-files'),
      v_file->>'storage_key',
      left(coalesce(v_file->>'file_name', 'document'), 180),
      (v_file->>'declared_bytes')::bigint,
      (v_file->>'declared_bytes')::bigint,
      'pending_upload',
      nullif(v_file->>'comment_text', ''),
      p_expires_at
    );
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'upload_id', v_upload_id,
      'storage_key', v_file->>'storage_key',
      'declared_bytes', (v_file->>'declared_bytes')::bigint
    ));
  end loop;

  return jsonb_build_object('ok', true, 'reserved_bytes', v_bytes, 'items', v_items);
end;
$$;

create or replace function public.client_secure_intake_finalize_upload(
  p_organization_id uuid,
  p_upload_id uuid,
  p_content_sha256 text,
  p_file_asset_id uuid,
  p_byte_size bigint,
  p_original_name text,
  p_duplicate boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.client_secure_document_intake_uploads%rowtype;
  v_intake public.client_secure_document_intakes%rowtype;
  v_folder_id uuid;
  v_file_id uuid;
  v_created boolean := false;
begin
  select * into v_upload
  from public.client_secure_document_intake_uploads
  where id = p_upload_id and organization_id = p_organization_id
  for update;
  if not found or v_upload.status <> 'pending_upload' then
    raise exception 'intake_upload_not_pending';
  end if;

  select * into v_intake
  from public.client_secure_document_intakes
  where id = v_upload.intake_id and organization_id = p_organization_id
  for update;

  update public.client_secure_document_intakes
  set reserved_bytes = greatest(reserved_bytes - v_upload.reserved_bytes, 0),
      accepted_bytes = accepted_bytes + case when p_duplicate then 0 else p_byte_size end,
      updated_at = now()
  where id = v_intake.id;

  if p_duplicate then
    update public.client_secure_document_intake_uploads
    set status = 'duplicate',
        content_sha256 = p_content_sha256,
        reserved_bytes = 0,
        updated_at = now()
    where id = v_upload.id;
    return jsonb_build_object('ok', true, 'duplicate', true, 'received_file_id', null);
  end if;

  insert into public.client_secure_document_received_folders (
    organization_id, client_id, tab_scope, tax_year, capital_instance_id, system_key
  ) values (
    v_intake.organization_id,
    v_intake.client_id,
    v_intake.tab_scope,
    v_intake.tax_year,
    v_intake.capital_instance_id,
    'client_received_from_client'
  )
  on conflict do nothing;

  select id into v_folder_id
  from public.client_secure_document_received_folders
  where organization_id = v_intake.organization_id
    and client_id = v_intake.client_id
    and tab_scope = v_intake.tab_scope
    and coalesce(tax_year, -1) = coalesce(v_intake.tax_year, -1)
    and coalesce(capital_instance_id, '00000000-0000-0000-0000-000000000000'::uuid)
      = coalesce(v_intake.capital_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);

  insert into public.client_secure_document_received_files (
    folder_id, organization_id, client_id, file_asset_id, content_sha256, original_name, byte_size, comment_text
  ) values (
    v_folder_id,
    v_intake.organization_id,
    v_intake.client_id,
    p_file_asset_id,
    p_content_sha256,
    left(coalesce(p_original_name, 'document'), 180),
    p_byte_size,
    v_upload.comment_text
  )
  on conflict (folder_id, content_sha256) do nothing
  returning id into v_file_id;

  if v_file_id is null then
    select id into v_file_id
    from public.client_secure_document_received_files
    where folder_id = v_folder_id and content_sha256 = p_content_sha256;
    update public.client_secure_document_intakes
    set accepted_bytes = greatest(accepted_bytes - p_byte_size, 0),
        updated_at = now()
    where id = v_intake.id;
    update public.client_secure_document_intake_uploads
    set status = 'duplicate',
        content_sha256 = p_content_sha256,
        reserved_bytes = 0,
        updated_at = now()
    where id = v_upload.id;
    return jsonb_build_object('ok', true, 'duplicate', true, 'received_file_id', v_file_id, 'folder_id', v_folder_id);
  end if;

  v_created := true;
  update public.client_secure_document_intake_uploads
  set status = 'accepted',
      content_sha256 = p_content_sha256,
      file_asset_id = p_file_asset_id,
      reserved_bytes = 0,
      updated_at = now()
  where id = v_upload.id;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'created', v_created,
    'received_file_id', v_file_id,
    'folder_id', v_folder_id
  );
end;
$$;

create or replace function public.client_secure_intake_release_upload(
  p_organization_id uuid,
  p_upload_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.client_secure_document_intake_uploads%rowtype;
begin
  select * into v_upload
  from public.client_secure_document_intake_uploads
  where id = p_upload_id and organization_id = p_organization_id
  for update;
  if not found then
    return;
  end if;
  if v_upload.status not in ('pending_upload', 'scanning') then
    return;
  end if;
  update public.client_secure_document_intakes
  set reserved_bytes = greatest(reserved_bytes - v_upload.reserved_bytes, 0),
      updated_at = now()
  where id = v_upload.intake_id
    and organization_id = p_organization_id;
  update public.client_secure_document_intake_uploads
  set status = coalesce(nullif(p_status, ''), 'rejected'),
      reserved_bytes = 0,
      updated_at = now()
  where id = v_upload.id;
end;
$$;

create or replace function public.client_secure_intake_ack_cursor(
  p_organization_id uuid,
  p_user_id uuid,
  p_folder_id uuid,
  p_seen_through_at timestamptz,
  p_seen_through_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.client_secure_document_read_cursors (
    organization_id, user_id, folder_id, last_seen_received_at, last_seen_id, updated_at
  ) values (
    p_organization_id, p_user_id, p_folder_id, p_seen_through_at, p_seen_through_id, now()
  )
  on conflict (organization_id, user_id, folder_id)
  do update set
    last_seen_received_at = excluded.last_seen_received_at,
    last_seen_id = excluded.last_seen_id,
    updated_at = now()
  where
    excluded.last_seen_received_at > public.client_secure_document_read_cursors.last_seen_received_at
    or (
      excluded.last_seen_received_at = public.client_secure_document_read_cursors.last_seen_received_at
      and excluded.last_seen_id > public.client_secure_document_read_cursors.last_seen_id
    );
end;
$$;

revoke all on function public.client_secure_intake_reserve_batch(uuid, uuid, uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) from public, anon, authenticated;
revoke all on function public.client_secure_intake_release_upload(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.client_secure_intake_ack_cursor(uuid, uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.client_secure_intake_reserve_batch(uuid, uuid, uuid, uuid, jsonb, timestamptz) to service_role;
grant execute on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) to service_role;
grant execute on function public.client_secure_intake_release_upload(uuid, uuid, text) to service_role;
grant execute on function public.client_secure_intake_ack_cursor(uuid, uuid, uuid, timestamptz, uuid) to service_role;
