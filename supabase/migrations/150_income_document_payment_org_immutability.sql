-- INV-5B hardening — org immutability for payment orchestration tables (migration 149).
-- Reuses existing public.accounting_base_guard_org_immutable() from migration 083.
-- Does not modify migration 149 or any existing rows.

drop trigger if exists income_document_links_org_immutable on public.income_document_links;
create trigger income_document_links_org_immutable
  before update on public.income_document_links
  for each row execute function public.accounting_base_guard_org_immutable();

drop trigger if exists income_document_payment_operations_org_immutable
  on public.income_document_payment_operations;
create trigger income_document_payment_operations_org_immutable
  before update on public.income_document_payment_operations
  for each row execute function public.accounting_base_guard_org_immutable();
