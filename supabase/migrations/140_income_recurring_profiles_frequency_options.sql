-- Retainer profiles — extended frequency options (day-based + biennial).

alter table public.income_recurring_document_profiles
  drop constraint if exists income_recurring_document_profiles_frequency_check;

alter table public.income_recurring_document_profiles
  add constraint income_recurring_document_profiles_frequency_check
  check (
    frequency in (
      'days_45',
      'days_60',
      'days_90',
      'monthly',
      'semi_annual',
      'yearly',
      'biennial'
    )
  );
