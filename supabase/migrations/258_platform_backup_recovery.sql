-- Platform Owner Backup & Recovery metadata.
-- Derived status only. Not a second dump pipeline. No archive bytes. No backup.key.
-- Not applied by the release pipeline.

create table if not exists public.platform_backup_agents (
  id uuid primary key default gen_random_uuid(),
  label text not null default 'owner-pc',
  token_hash text not null,
  pairing_hash text,
  pairing_expires_at timestamptz,
  last_seen_at timestamptz,
  last_nonce text,
  last_nonce_at timestamptz,
  host_label text,
  registered_at timestamptz not null default now(),
  registered_by uuid,
  revoked_at timestamptz
);

create unique index if not exists platform_backup_agents_token_hash_uidx
  on public.platform_backup_agents (token_hash)
  where revoked_at is null;

create table if not exists public.platform_backup_jobs (
  id uuid primary key default gen_random_uuid(),
  command text not null
    check (command in ('backup.create', 'backup.verify', 'backup.sync_ssd', 'backup.set_schedule')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'claimed', 'done', 'failed', 'expired')),
  idempotency_key text not null,
  requested_by uuid,
  claimed_by_agent_id uuid references public.platform_backup_agents (id),
  claimed_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz not null default now()
);

create unique index if not exists platform_backup_jobs_open_idempotency_uidx
  on public.platform_backup_jobs (idempotency_key)
  where status in ('queued', 'claimed');

create index if not exists platform_backup_jobs_queued_idx
  on public.platform_backup_jobs (created_at)
  where status = 'queued';

create table if not exists public.platform_backup_runs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.platform_backup_jobs (id),
  started_at timestamptz not null,
  finished_at timestamptz,
  duration_sec integer,
  status text not null check (status in ('COMPLETE', 'PARTIAL', 'FAILED')),
  integrity_status text not null default 'unknown'
    check (integrity_status in ('verified', 'failed', 'unknown')),
  ssd_status text not null default 'ABSENT'
    check (ssd_status in ('COPIED', 'ABSENT', 'PARTIAL', 'FAILED')),
  ssd_synced_at timestamptz,
  archive_name text,
  archive_bytes bigint,
  archive_sha256 text,
  kit_name text,
  kit_bytes bigint,
  kit_sha256 text,
  storage_file_count integer,
  components jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  error_text text,
  created_at timestamptz not null default now()
);

create index if not exists platform_backup_runs_started_idx
  on public.platform_backup_runs (started_at desc);

create table if not exists public.platform_backup_settings (
  id smallint primary key default 1 check (id = 1),
  daily_at time not null default '02:30:00',
  timezone text not null default 'Asia/Jerusalem',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.platform_backup_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.platform_backup_agents enable row level security;
alter table public.platform_backup_jobs enable row level security;
alter table public.platform_backup_runs enable row level security;
alter table public.platform_backup_settings enable row level security;

revoke all on public.platform_backup_agents from public, anon, authenticated;
revoke all on public.platform_backup_jobs from public, anon, authenticated;
revoke all on public.platform_backup_runs from public, anon, authenticated;
revoke all on public.platform_backup_settings from public, anon, authenticated;

grant select, insert, update, delete on public.platform_backup_agents to service_role;
grant select, insert, update, delete on public.platform_backup_jobs to service_role;
grant select, insert, update, delete on public.platform_backup_runs to service_role;
grant select, insert, update, delete on public.platform_backup_settings to service_role;

comment on table public.platform_backup_runs is
  'Metadata of local Backup Engine runs. Archive bytes and backup.key never stored.';
