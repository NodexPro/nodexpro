-- Mandatory close of the 03.1 payment-version release.
-- Apply ONLY after the API that calls the 15-arg allocate and 5-arg reverse is live.
-- Do not apply before that deploy: production SHA b7408a80 still uses 13-arg / 4-arg.
--
-- Release order:
--   1) 282 (keep legacy + add versioned signatures)
--   2) 283 (pending unique index; no pending→failed rewrite)
--   3) Deploy API (15-arg / 5-arg)
--   4) THIS file — drop legacy signatures so service_role cannot skip
--      expected_financial_version / additional_payment_confirmed.

drop function if exists public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric
);

drop function if exists public.accounting_base_reverse_income_payment_allocation(
  uuid, uuid, uuid, text
);
