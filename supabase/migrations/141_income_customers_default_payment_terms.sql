-- Default payment terms for income end-customers (used for tax invoice due date only).

alter table public.income_customers
  add column if not exists default_payment_terms text not null default 'eom_plus_30';

alter table public.income_customers
  drop constraint if exists income_customers_default_payment_terms_check;

alter table public.income_customers
  add constraint income_customers_default_payment_terms_check
  check (
    default_payment_terms in ('immediate', 'eom_plus_30', 'eom_plus_60', 'eom_plus_90')
  );
