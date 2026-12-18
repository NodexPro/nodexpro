-- INV-1 P1 — module-agnostic delivery attempt ledger (platform dispatch spine).

create table if not exists public.delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  represented_client_id uuid not null references public.clients(id) on delete cascade,
  source_module text not null,
  source_entity_type text not null,
  source_entity_id uuid not null,
  channel text not null check (channel in ('email', 'docflow')),
  recipient_email text null,
  result text not null default 'pending' check (result in ('pending', 'sent', 'failed')),
  failure_reason text null,
  sender_snapshot_json jsonb not null default '{}'::jsonb,
  message_snapshot_json jsonb not null default '{}'::jsonb,
  attachment_refs_json jsonb not null default '[]'::jsonb,
  provider_message_id text null,
  docflow_thread_id uuid null,
  docflow_message_id uuid null,
  idempotency_key text not null,
  sent_by_user_id uuid null references public.users(id) on delete set null,
  sent_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint delivery_attempts_org_idempotency_key_unique
    unique (organization_id, idempotency_key)
);

create index if not exists idx_delivery_attempts_org_client_channel_sent
  on public.delivery_attempts (organization_id, represented_client_id, channel, sent_at desc nulls last);

create index if not exists idx_delivery_attempts_org_source_channel
  on public.delivery_attempts (
    organization_id,
    source_module,
    source_entity_type,
    source_entity_id,
    channel
  );

create index if not exists idx_delivery_attempts_org_created
  on public.delivery_attempts (organization_id, created_at desc);

drop trigger if exists delivery_attempts_updated_at on public.delivery_attempts;
create trigger delivery_attempts_updated_at
  before update on public.delivery_attempts
  for each row execute function public.set_updated_at();

create or replace function public.delivery_attempts_immutable_guard()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE' then
    if OLD.organization_id is distinct from NEW.organization_id
      or OLD.represented_client_id is distinct from NEW.represented_client_id
      or OLD.source_module is distinct from NEW.source_module
      or OLD.source_entity_type is distinct from NEW.source_entity_type
      or OLD.source_entity_id is distinct from NEW.source_entity_id
      or OLD.channel is distinct from NEW.channel
      or OLD.recipient_email is distinct from NEW.recipient_email
      or OLD.sender_snapshot_json is distinct from NEW.sender_snapshot_json
      or OLD.message_snapshot_json is distinct from NEW.message_snapshot_json
      or OLD.attachment_refs_json is distinct from NEW.attachment_refs_json
      or OLD.idempotency_key is distinct from NEW.idempotency_key
      or OLD.sent_by_user_id is distinct from NEW.sent_by_user_id
      or OLD.created_at is distinct from NEW.created_at
    then
      raise exception 'delivery_attempts immutable fields cannot be changed';
    end if;

    if OLD.result is distinct from 'pending' and OLD.result is distinct from NEW.result then
      raise exception 'delivery_attempts result is terminal';
    end if;

    if OLD.result = 'pending' and NEW.result not in ('sent', 'failed') then
      raise exception 'delivery_attempts invalid result transition';
    end if;

    if OLD.result = 'pending' and NEW.result in ('sent', 'failed') and NEW.sent_at is null then
      NEW.sent_at := now();
    end if;
  end if;

  return NEW;
end;
$$;

drop trigger if exists delivery_attempts_immutable_guard on public.delivery_attempts;
create trigger delivery_attempts_immutable_guard
  before update on public.delivery_attempts
  for each row execute function public.delivery_attempts_immutable_guard();

alter table public.delivery_attempts enable row level security;

drop policy if exists "delivery_attempts_select_org_member" on public.delivery_attempts;
create policy "delivery_attempts_select_org_member"
  on public.delivery_attempts for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "delivery_attempts_insert_org_member" on public.delivery_attempts;
create policy "delivery_attempts_insert_org_member"
  on public.delivery_attempts for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "delivery_attempts_update_org_member" on public.delivery_attempts;
create policy "delivery_attempts_update_org_member"
  on public.delivery_attempts for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));
