-- Core client identity dates. Independent of created_at (registration in NodexPro).
-- treatment_started_on = תאריך תחילת טיפול (office service start).
-- business_opened_on = תאריך פתיחת עסק (actual business opening).
-- Not accounting entries. Not a driver of Client Operations period membership,
-- working tabs, historical obligations, or reporting.

alter table public.clients
  add column if not exists treatment_started_on date,
  add column if not exists business_opened_on date;

comment on column public.clients.treatment_started_on is
  'Office treatment start date (תאריך תחילת טיפול). Independent of created_at.';
comment on column public.clients.business_opened_on is
  'Actual business opening date (תאריך פתיחת עסק). Null until confirmed. Never copied from created_at.';

-- Preserve the date previously shown as תאריך תחילת טיפול (created_at calendar day).
-- Do not copy created_at into business_opened_on.
update public.clients
set treatment_started_on = (created_at at time zone 'Asia/Jerusalem')::date
where treatment_started_on is null;
