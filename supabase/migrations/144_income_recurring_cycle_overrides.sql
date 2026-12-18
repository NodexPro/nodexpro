-- Retainer future cycle overrides — projection-only edits (not drafts / not Accounting Base).

create table if not exists public.income_recurring_cycle_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  recurring_profile_id uuid not null references public.income_recurring_document_profiles(id) on delete cascade,
  cycle_date date not null,
  override_scope text not null check (override_scope in ('single_cycle', 'this_and_future')),
  override_payload jsonb not null,
  created_by_user_id uuid null references public.users(id) on delete set null,
  updated_by_user_id uuid null references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint income_recurring_cycle_overrides_org_profile_date_unique
    unique (organization_id, recurring_profile_id, cycle_date)
);

create index if not exists idx_income_recurring_cycle_overrides_org_profile
  on public.income_recurring_cycle_overrides (organization_id, recurring_profile_id, cycle_date);

drop trigger if exists income_recurring_cycle_overrides_updated_at
  on public.income_recurring_cycle_overrides;
create trigger income_recurring_cycle_overrides_updated_at
  before update on public.income_recurring_cycle_overrides
  for each row execute function public.set_updated_at();

alter table public.income_recurring_cycle_overrides enable row level security;

drop policy if exists "income_recurring_cycle_overrides_select_org_member"
  on public.income_recurring_cycle_overrides;
create policy "income_recurring_cycle_overrides_select_org_member"
  on public.income_recurring_cycle_overrides for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "income_recurring_cycle_overrides_insert_org_member"
  on public.income_recurring_cycle_overrides;
create policy "income_recurring_cycle_overrides_insert_org_member"
  on public.income_recurring_cycle_overrides for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "income_recurring_cycle_overrides_update_org_member"
  on public.income_recurring_cycle_overrides;
create policy "income_recurring_cycle_overrides_update_org_member"
  on public.income_recurring_cycle_overrides for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists "income_recurring_cycle_overrides_delete_org_member"
  on public.income_recurring_cycle_overrides;
create policy "income_recurring_cycle_overrides_delete_org_member"
  on public.income_recurring_cycle_overrides for delete to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));
