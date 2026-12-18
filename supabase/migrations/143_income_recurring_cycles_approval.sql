-- Retainer cycle approval timestamp for send-follow-up lifecycle.

alter table public.income_recurring_document_cycles
  add column if not exists approved_at timestamptz null,
  add column if not exists approved_by_user_id uuid null references public.users(id) on delete set null;

create index if not exists idx_income_recurring_cycles_org_approved_send_scan
  on public.income_recurring_document_cycles (organization_id, approved_at)
  where approved_at is not null;
