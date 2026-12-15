-- Per-client custom fields + notes for accounting block "עריכת הכנסות".
-- Separate from expense_management custom fields (em_cf_*). Prefix inc_cf_*.
-- Notes stay on client_accounting_settings. Does not create Work Engine tasks from notes.
--
-- Security (261 protected-backend pattern):
--   FORCE RLS, no authenticated/anon policies, revoke public/anon/authenticated,
--   grant service_role only. Direct PostgREST bypass of named commands is denied.
-- Writes: named commands add_income_custom_field / remove_income_custom_field /
--   save_accounting_income_block via supabaseAdmin (service_role).
-- Tenant: organization_id must match clients.organization_id (trigger).
-- Concurrency: INSERT locks parent client_accounting_settings FOR UPDATE, then
--   rejects when 8 fields already exist for the org+client.

alter table public.client_accounting_settings
  add column if not exists income_management_notes text null;

comment on column public.client_accounting_settings.income_management_notes is
  'Free-text notes for the income accounting block; written only via named income-block save (service_role). Not a Work Engine reminder source.';

create table if not exists public.client_accounting_income_custom_fields (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  field_key text not null,
  label_he text not null check (char_length(label_he) >= 1 and char_length(label_he) <= 80),
  field_type text not null check (field_type in ('text', 'enum_single', 'boolean', 'enum_multi')),
  options_json jsonb null,
  value_text text null,
  value_enum text null,
  value_bool boolean null,
  value_selected_json jsonb null,
  sort_order int not null default 0 check (sort_order >= 0 and sort_order < 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid null references public.users(id) on delete set null,
  updated_by uuid null references public.users(id) on delete set null,
  unique (organization_id, client_id, field_key)
);

comment on table public.client_accounting_income_custom_fields is
  'Protected income-block custom fields (definitions + values). Isolated from expense_management. Direct authenticated/anon access revoked; named commands only. Max 8 fields per org+client enforced on INSERT with parent-row lock.';

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'client_accounting_income_custom_fields_key_prefix'
       and conrelid = 'public.client_accounting_income_custom_fields'::regclass
  ) then
    alter table public.client_accounting_income_custom_fields
      add constraint client_accounting_income_custom_fields_key_prefix
      check (field_key like 'inc_cf_%');
  end if;
end $$;

create index if not exists idx_client_acct_inc_cf_org_client
  on public.client_accounting_income_custom_fields (organization_id, client_id, sort_order);

drop trigger if exists client_accounting_income_custom_fields_updated_at
  on public.client_accounting_income_custom_fields;

create trigger client_accounting_income_custom_fields_updated_at
  before update on public.client_accounting_income_custom_fields
  for each row execute function public.set_updated_at();

-- Tenant match + serialized 8-field cap. SECURITY DEFINER so parent FOR UPDATE
-- is not blocked by parent-table RLS; search_path pinned.
-- organization_id / client_id are immutable after INSERT so UPDATE cannot
-- move a row onto another client and bypass the 8-field cap.
create or replace function public.client_accounting_income_custom_fields_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
  client_org uuid;
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_op = 'UPDATE'
     and (
       new.organization_id is distinct from old.organization_id
       or new.client_id is distinct from old.client_id
     ) then
    raise exception 'client_accounting_income_custom_fields: organization_id and client_id are immutable'
      using errcode = '23514';
  end if;

  if new.organization_id is null or new.client_id is null then
    raise exception 'client_accounting_income_custom_fields: organization_id and client_id are required'
      using errcode = '23514';
  end if;

  select c.organization_id
    into client_org
    from public.clients c
   where c.id = new.client_id;

  if client_org is null then
    raise exception 'client_accounting_income_custom_fields: client not found'
      using errcode = '23503';
  end if;

  if client_org is distinct from new.organization_id then
    raise exception 'client_accounting_income_custom_fields: organization_id must match clients.organization_id'
      using errcode = '23514';
  end if;

  if new.field_key is null or new.field_key not like 'inc_cf_%' then
    raise exception 'client_accounting_income_custom_fields: field_key must use inc_cf_ prefix'
      using errcode = '23514';
  end if;

  perform 1
    from public.client_accounting_settings s
   where s.organization_id = new.organization_id
     and s.client_id = new.client_id
   for update;

  if not found then
    raise exception 'client_accounting_income_custom_fields: parent client_accounting_settings row required'
      using errcode = '23503';
  end if;

  if tg_op = 'INSERT' then
    select count(*)::int
      into n
      from public.client_accounting_income_custom_fields f
     where f.organization_id = new.organization_id
       and f.client_id = new.client_id;

    if n >= 8 then
      raise exception 'client_accounting_income_custom_fields: at most 8 fields per client'
        using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists client_accounting_income_custom_fields_guard
  on public.client_accounting_income_custom_fields;

create trigger client_accounting_income_custom_fields_guard
  before insert or update on public.client_accounting_income_custom_fields
  for each row execute function public.client_accounting_income_custom_fields_guard();

-- Column-level write fence: JWT roles cannot INSERT or UPDATE notes even if
-- parent-table org-member policies from 039 remain.
create or replace function public.client_accounting_settings_income_notes_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and new.income_management_notes is not null then
      raise exception 'income_management_notes writes only via named backend commands'
        using errcode = '42501';
    end if;
    if tg_op = 'UPDATE'
       and new.income_management_notes is distinct from old.income_management_notes then
      raise exception 'income_management_notes writes only via named backend commands'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists client_accounting_settings_income_notes_guard
  on public.client_accounting_settings;

create trigger client_accounting_settings_income_notes_guard
  before insert or update on public.client_accounting_settings
  for each row execute function public.client_accounting_settings_income_notes_guard();

alter table public.client_accounting_income_custom_fields enable row level security;
alter table public.client_accounting_income_custom_fields force row level security;

do $$
declare
  r record;
begin
  for r in
    select policyname
      from pg_policies
     where schemaname = 'public'
       and tablename = 'client_accounting_income_custom_fields'
  loop
    execute format(
      'drop policy if exists %I on public.client_accounting_income_custom_fields',
      r.policyname
    );
  end loop;
end $$;

revoke all on table public.client_accounting_income_custom_fields from public;
revoke all on table public.client_accounting_income_custom_fields from anon;
revoke all on table public.client_accounting_income_custom_fields from authenticated;
grant all on table public.client_accounting_income_custom_fields to service_role;

revoke all on function public.client_accounting_income_custom_fields_guard() from public;
revoke all on function public.client_accounting_income_custom_fields_guard() from anon;
revoke all on function public.client_accounting_income_custom_fields_guard() from authenticated;

revoke all on function public.client_accounting_settings_income_notes_guard() from public;
revoke all on function public.client_accounting_settings_income_notes_guard() from anon;
revoke all on function public.client_accounting_settings_income_notes_guard() from authenticated;
