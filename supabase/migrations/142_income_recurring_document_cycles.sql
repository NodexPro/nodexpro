-- Retainer profile cycle history — links generated drafts/documents to recurring profiles.

create table if not exists public.income_recurring_document_cycles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  recurring_profile_id uuid not null references public.income_recurring_document_profiles(id) on delete cascade,
  cycle_number integer not null check (cycle_number > 0),
  scheduled_document_date date not null,
  draft_creation_date date not null,
  generated_draft_id uuid null references public.income_document_drafts(id) on delete set null,
  generated_document_id uuid null references public.income_documents(id) on delete set null,
  status text not null check (
    status in ('pending', 'draft_created', 'issued', 'cancelled', 'failed')
  ),
  failure_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint income_recurring_document_cycles_org_profile_date_unique
    unique (organization_id, recurring_profile_id, scheduled_document_date)
);

create index if not exists idx_income_recurring_cycles_org_profile
  on public.income_recurring_document_cycles (organization_id, recurring_profile_id, cycle_number desc);

create index if not exists idx_income_recurring_cycles_org_draft
  on public.income_recurring_document_cycles (organization_id, generated_draft_id)
  where generated_draft_id is not null;

create index if not exists idx_income_recurring_cycles_org_document
  on public.income_recurring_document_cycles (organization_id, generated_document_id)
  where generated_document_id is not null;

drop trigger if exists income_recurring_document_cycles_updated_at
  on public.income_recurring_document_cycles;
create trigger income_recurring_document_cycles_updated_at
  before update on public.income_recurring_document_cycles
  for each row execute function public.set_updated_at();

alter table public.income_recurring_document_cycles enable row level security;

drop policy if exists "income_recurring_cycles_select_org_member"
  on public.income_recurring_document_cycles;
create policy "income_recurring_cycles_select_org_member"
  on public.income_recurring_document_cycles for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "income_recurring_cycles_insert_org_member"
  on public.income_recurring_document_cycles;
create policy "income_recurring_cycles_insert_org_member"
  on public.income_recurring_document_cycles for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "income_recurring_cycles_update_org_member"
  on public.income_recurring_document_cycles;
create policy "income_recurring_cycles_update_org_member"
  on public.income_recurring_document_cycles for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));
