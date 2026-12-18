-- 03.1 — monotonic financial_version for invoice payment state (Accounting Base).
-- allocated_amount is not a version (same total after reverse+repay).
--
-- Release order (no production API break, no skipped remaining/unique/lock):
-- 1) Apply this migration: keep 13-arg allocate / 4-arg reverse; add 15-arg / 5-arg.
--    Current production API keeps calling 13-arg / 4-arg. Those signatures still
--    serialize on the document, bump financial_version, and source issuer/currency/
--    client/original from the locked document. They do not take client expected_version
--    (the live API has no such field).
-- 2) Deploy API that calls 15-arg / 5-arg (expected_financial_version + additional
--    payment confirm on allocate).
-- 3) Later, after that API is live everywhere, DROP 13-arg / 4-arg in a follow-up
--    migration. Not in this file — dropping them here would break SHA b7408a80.
--
-- 13-arg is not a bypass of 148 protection. 15-arg adds stale-form / confirm checks.

create table if not exists public.accounting_invoice_payment_state (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  income_document_id uuid not null references public.income_documents (id) on delete cascade,
  financial_version integer not null default 1 check (financial_version >= 1),
  updated_at timestamptz not null default now(),
  primary key (organization_id, income_document_id)
);

comment on table public.accounting_invoice_payment_state is
  'Accounting Base invoice payment concurrency token. financial_version increments on allocate and reverse. Not a second ledger.';

-- PK (organization_id, income_document_id) already supports org lookups.
-- Do not add a redundant (organization_id) index.

create unique index if not exists uq_income_documents_id_organization
  on public.income_documents (id, organization_id);

alter table public.accounting_invoice_payment_state
  drop constraint if exists accounting_invoice_payment_state_document_org_fk;
alter table public.accounting_invoice_payment_state
  add constraint accounting_invoice_payment_state_document_org_fk
  foreign key (income_document_id, organization_id)
  references public.income_documents (id, organization_id)
  on delete cascade;

alter table public.accounting_invoice_payment_state enable row level security;
alter table public.accounting_invoice_payment_state force row level security;

revoke all on table public.accounting_invoice_payment_state from anon, authenticated, public;
grant select, insert, update on table public.accounting_invoice_payment_state to service_role;

-- Existing invoices start at financial_version = 1. This is a concurrency token,
-- not a count of historical payments. Later allocate/reverse bumps it in the RPC.
insert into public.accounting_invoice_payment_state (
  organization_id,
  income_document_id,
  financial_version
)
select d.organization_id, d.id, 1
from public.income_documents d
where d.document_status = 'issued'
  and d.document_type = 'tax_invoice'
on conflict (organization_id, income_document_id) do nothing;

drop policy if exists accounting_invoice_payment_state_select_org_member
  on public.accounting_invoice_payment_state;
create policy accounting_invoice_payment_state_select_org_member
  on public.accounting_invoice_payment_state
  for select
  to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

create or replace function public.accounting_base_lock_invoice_payment_state(
  p_organization_id uuid,
  p_income_document_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc uuid;
  v_version integer;
begin
  select d.id
    into v_doc
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = p_income_document_id;

  if v_doc is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  insert into public.accounting_invoice_payment_state (
    organization_id,
    income_document_id,
    financial_version
  ) values (
    p_organization_id,
    p_income_document_id,
    1
  )
  on conflict (organization_id, income_document_id) do nothing;

  select s.financial_version
    into v_version
  from public.accounting_invoice_payment_state s
  where s.organization_id = p_organization_id
    and s.income_document_id = p_income_document_id
  for update;

  if v_version is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  return v_version;
end;
$$;

revoke all on function public.accounting_base_lock_invoice_payment_state(uuid, uuid) from public;
grant execute on function public.accounting_base_lock_invoice_payment_state(uuid, uuid) to service_role;

-- Experimental 14-arg from an unapplied draft only. Do not drop 13-arg.
drop function if exists public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric, integer
);

create or replace function public.accounting_base_record_and_allocate_income_payment(
  p_organization_id uuid,
  p_income_document_id uuid,
  p_issuer_business_id uuid,
  p_represented_client_id uuid,
  p_payment_date date,
  p_payment_method_key text,
  p_amount numeric,
  p_currency char(3),
  p_reference_number text,
  p_note text,
  p_idempotency_key text,
  p_created_by uuid,
  p_original_amount numeric,
  p_expected_financial_version integer,
  p_additional_payment_confirmed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.accounting_payments%rowtype;
  v_existing_allocation_id uuid;
  v_payment_id uuid;
  v_allocation_id uuid;
  v_allocated_before numeric(14, 2);
  v_allocated_after numeric(14, 2);
  v_remaining numeric(14, 2);
  v_doc public.income_documents%rowtype;
  v_issuer uuid;
  v_client uuid;
  v_currency char(3);
  v_doc_original numeric(14, 2);
  v_credited numeric(14, 2);
  v_original numeric(14, 2);
  v_version integer;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;
  if p_income_document_id is null then
    raise exception 'income_document_id required' using errcode = '22023';
  end if;
  if p_idempotency_key is null or btrim(p_idempotency_key) = '' then
    raise exception 'idempotency_key required' using errcode = '22023';
  end if;
  if p_expected_financial_version is null or p_expected_financial_version < 1 then
    raise exception 'expected_financial_version required' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be a positive number' using errcode = '22023';
  end if;

  select d.*
    into v_doc
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = p_income_document_id
  for update;

  if v_doc.id is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  v_issuer := v_doc.issuer_business_id;
  v_client := v_doc.represented_client_id;
  v_currency := upper(v_doc.currency);
  if p_issuer_business_id is distinct from v_issuer then
    raise exception 'issuer_business_id must match the income document' using errcode = '22023';
  end if;
  if p_represented_client_id is distinct from v_client then
    raise exception 'represented_client_id must match the income document' using errcode = '22023';
  end if;
  if p_currency is distinct from v_currency then
    raise exception 'currency must match the income document currency' using errcode = '22023';
  end if;

  v_doc_original := public.accounting_base_income_invoice_original_amount(v_doc.totals_snapshot_json);
  select coalesce(sum(l.credited_amount_reference), 0)
    into v_credited
  from public.income_document_credit_links l
  where l.organization_id = p_organization_id
    and l.source_invoice_id = p_income_document_id
    and l.status = 'issued';
  v_original := greatest(0, round(v_doc_original::numeric, 2) - round(v_credited::numeric, 2));

  v_version := public.accounting_base_lock_invoice_payment_state(
    p_organization_id,
    p_income_document_id
  );

  select p.*
    into v_existing
  from public.accounting_payments p
  where p.organization_id = p_organization_id
    and p.idempotency_key = p_idempotency_key
  limit 1;

  if v_existing.id is not null then
    if round(v_existing.amount::numeric, 2) is distinct from round(p_amount::numeric, 2)
      or v_existing.payment_date is distinct from p_payment_date
      or v_existing.payment_method_key is distinct from p_payment_method_key
      or v_existing.currency is distinct from v_currency
      or v_existing.issuer_business_id is distinct from v_issuer
      or v_existing.represented_client_id is distinct from v_client
      or v_existing.reference_number is distinct from p_reference_number
      or v_existing.note is distinct from p_note
    then
      raise exception 'Idempotency key already used for a different payment allocation'
        using errcode = '23505';
    end if;

    select a.id
      into v_existing_allocation_id
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.payment_id = v_existing.id
      and a.source_module = 'income'
      and a.source_entity_id = p_income_document_id
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null
    limit 1;

    if v_existing_allocation_id is not null then
      select coalesce(sum(a.allocated_amount), 0)
        into v_allocated_after
      from public.accounting_payment_allocations a
      where a.organization_id = p_organization_id
        and a.source_module = 'income'
        and a.source_entity_id = p_income_document_id
        and a.status = 'posted'
        and a.reversal_of_allocation_id is null;

      v_remaining := greatest(0, round(v_original::numeric, 2) - round(v_allocated_after::numeric, 2));

      return jsonb_build_object(
        'replay', true,
        'payment_id', v_existing.id,
        'allocation_id', v_existing_allocation_id,
        'allocated_total', round(v_allocated_after::numeric, 2),
        'remaining_balance', v_remaining,
        'financial_version', v_version
      );
    end if;

    if exists (
      select 1
      from public.accounting_payment_allocations a
      where a.organization_id = p_organization_id
        and a.payment_id = v_existing.id
        and a.source_module = 'income'
        and a.source_entity_id = p_income_document_id
        and a.reversal_of_allocation_id is null
        and a.status = 'reversed'
    ) then
      raise exception 'PAYMENT_ALLOCATION_REVERSED' using errcode = 'P0001';
    end if;

    raise exception 'Idempotency key already used for a different payment allocation'
      using errcode = '23505';
  end if;

  -- New payments only. Same-key replay of a posted allocation already returned
  -- above, including after a later full credit zeroed collectible.
  if v_original <= 0 then
    raise exception 'original_amount must be a positive number' using errcode = '22023';
  end if;

  if v_version is distinct from p_expected_financial_version then
    raise exception 'PAYMENT_FINANCIAL_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  select coalesce(sum(a.allocated_amount), 0)
    into v_allocated_before
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.source_module = 'income'
    and a.source_entity_id = p_income_document_id
    and a.status = 'posted'
    and a.reversal_of_allocation_id is null;

  v_remaining := round(v_original::numeric, 2) - round(v_allocated_before::numeric, 2);

  if v_remaining <= 0 then
    raise exception 'Income document is already fully paid' using errcode = 'P0001';
  end if;
  if round(p_amount::numeric, 2) > v_remaining then
    raise exception 'amount exceeds remaining balance' using errcode = '22023';
  end if;
  if round(v_allocated_before::numeric, 2) > 0 and p_additional_payment_confirmed is not true then
    raise exception 'ADDITIONAL_PAYMENT_CONFIRMATION_REQUIRED' using errcode = 'P0001';
  end if;

  insert into public.accounting_payments (
    organization_id,
    issuer_business_id,
    represented_client_id,
    payer_reference,
    payment_date,
    payment_method_key,
    amount,
    currency,
    reference_number,
    note,
    status,
    idempotency_key,
    created_by
  ) values (
    p_organization_id,
    v_issuer,
    v_client,
    null,
    p_payment_date,
    p_payment_method_key,
    round(p_amount::numeric, 2),
    v_currency,
    p_reference_number,
    p_note,
    'posted',
    p_idempotency_key,
    p_created_by
  )
  returning id into v_payment_id;

  insert into public.accounting_payment_allocations (
    organization_id,
    payment_id,
    source_module,
    source_entity_id,
    allocated_amount,
    currency,
    status,
    reversal_of_allocation_id,
    created_by
  ) values (
    p_organization_id,
    v_payment_id,
    'income',
    p_income_document_id,
    round(p_amount::numeric, 2),
    v_currency,
    'posted',
    null,
    p_created_by
  )
  returning id into v_allocation_id;

  select coalesce(sum(a.allocated_amount), 0)
    into v_allocated_after
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.source_module = 'income'
    and a.source_entity_id = p_income_document_id
    and a.status = 'posted'
    and a.reversal_of_allocation_id is null;

  if round(v_allocated_after::numeric, 2) > round(v_original::numeric, 2) then
    raise exception 'Concurrent payment exceeded remaining balance' using errcode = 'P0001';
  end if;

  update public.accounting_invoice_payment_state
    set financial_version = v_version + 1,
        updated_at = now()
  where organization_id = p_organization_id
    and income_document_id = p_income_document_id
    and financial_version = v_version;

  if not found then
    raise exception 'PAYMENT_FINANCIAL_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  v_remaining := greatest(0, round(v_original::numeric, 2) - round(v_allocated_after::numeric, 2));

  return jsonb_build_object(
    'replay', false,
    'payment_id', v_payment_id,
    'allocation_id', v_allocation_id,
    'allocated_total', round(v_allocated_after::numeric, 2),
    'remaining_balance', v_remaining,
    'financial_version', v_version + 1
  );
end;
$$;

revoke all on function public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric, integer, boolean
) from public;
grant execute on function public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric, integer, boolean
) to service_role;

-- Production signature (148). Same document lock order as 15-arg, then current version
-- + additional_payment_confirmed=true so live API additional payments keep working.
create or replace function public.accounting_base_record_and_allocate_income_payment(
  p_organization_id uuid,
  p_income_document_id uuid,
  p_issuer_business_id uuid,
  p_represented_client_id uuid,
  p_payment_date date,
  p_payment_method_key text,
  p_amount numeric,
  p_currency char(3),
  p_reference_number text,
  p_note text,
  p_idempotency_key text,
  p_created_by uuid,
  p_original_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc uuid;
  v_version integer;
begin
  select d.id
    into v_doc
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = p_income_document_id
  for update;

  if v_doc is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  v_version := public.accounting_base_lock_invoice_payment_state(
    p_organization_id,
    p_income_document_id
  );

  return public.accounting_base_record_and_allocate_income_payment(
    p_organization_id,
    p_income_document_id,
    p_issuer_business_id,
    p_represented_client_id,
    p_payment_date,
    p_payment_method_key,
    p_amount,
    p_currency,
    p_reference_number,
    p_note,
    p_idempotency_key,
    p_created_by,
    p_original_amount,
    v_version,
    true
  );
end;
$$;

revoke all on function public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric
) from public;
grant execute on function public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric
) to service_role;

create or replace function public.accounting_base_reverse_income_payment_allocation(
  p_organization_id uuid,
  p_allocation_id uuid,
  p_created_by uuid,
  p_reason text,
  p_expected_financial_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_orig public.accounting_payment_allocations%rowtype;
  v_reversal_id uuid;
  v_allocated_total numeric(14, 2);
  v_doc_id uuid;
  v_version integer;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;
  if p_allocation_id is null then
    raise exception 'allocation_id required' using errcode = '22023';
  end if;
  if p_created_by is null then
    raise exception 'created_by required' using errcode = '22023';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'reason required' using errcode = '22023';
  end if;
  if p_expected_financial_version is null or p_expected_financial_version < 1 then
    raise exception 'expected_financial_version required' using errcode = '22023';
  end if;

  select *
    into v_orig
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.id = p_allocation_id
  for update;

  if v_orig.id is null then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;

  if v_orig.source_module is distinct from 'income' then
    raise exception 'Only income allocations can be reversed' using errcode = '22023';
  end if;

  if v_orig.reversal_of_allocation_id is not null then
    raise exception 'Cannot reverse a reversal allocation' using errcode = '22023';
  end if;

  select d.id
    into v_doc_id
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = v_orig.source_entity_id
  for update;

  if v_doc_id is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  v_version := public.accounting_base_lock_invoice_payment_state(
    p_organization_id,
    v_orig.source_entity_id
  );

  if v_orig.status = 'reversed' then
    select a.id
      into v_reversal_id
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.reversal_of_allocation_id = v_orig.id
    limit 1;

    if v_reversal_id is null then
      raise exception 'Allocation is reversed but reversal fact is missing' using errcode = 'P0001';
    end if;

    select coalesce(sum(a.allocated_amount), 0)
      into v_allocated_total
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.source_module = 'income'
      and a.source_entity_id = v_orig.source_entity_id
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null;

    return jsonb_build_object(
      'replay', true,
      'original_allocation_id', v_orig.id,
      'reversal_allocation_id', v_reversal_id,
      'payment_id', v_orig.payment_id,
      'income_document_id', v_orig.source_entity_id,
      'allocated_total', round(v_allocated_total::numeric, 2),
      'reversed_amount', round(v_orig.allocated_amount::numeric, 2),
      'currency', v_orig.currency,
      'financial_version', v_version
    );
  end if;

  if v_orig.status is distinct from 'posted' then
    raise exception 'Only posted allocations can be reversed' using errcode = '22023';
  end if;

  if v_version is distinct from p_expected_financial_version then
    raise exception 'PAYMENT_FINANCIAL_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  insert into public.accounting_payment_allocations (
    organization_id,
    payment_id,
    source_module,
    source_entity_id,
    allocated_amount,
    currency,
    status,
    reversal_of_allocation_id,
    created_by
  ) values (
    p_organization_id,
    v_orig.payment_id,
    'income',
    v_orig.source_entity_id,
    round(v_orig.allocated_amount::numeric, 2),
    v_orig.currency,
    'posted',
    v_orig.id,
    p_created_by
  )
  returning id into v_reversal_id;

  update public.accounting_payment_allocations
  set status = 'reversed',
      updated_at = now()
  where organization_id = p_organization_id
    and id = v_orig.id
    and status = 'posted'
    and reversal_of_allocation_id is null;

  if not found then
    raise exception 'Concurrent reversal conflict' using errcode = '40001';
  end if;

  update public.accounting_invoice_payment_state
    set financial_version = v_version + 1,
        updated_at = now()
  where organization_id = p_organization_id
    and income_document_id = v_orig.source_entity_id
    and financial_version = v_version;

  if not found then
    raise exception 'PAYMENT_FINANCIAL_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  select coalesce(sum(a.allocated_amount), 0)
    into v_allocated_total
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.source_module = 'income'
    and a.source_entity_id = v_orig.source_entity_id
    and a.status = 'posted'
    and a.reversal_of_allocation_id is null;

  return jsonb_build_object(
    'replay', false,
    'original_allocation_id', v_orig.id,
    'reversal_allocation_id', v_reversal_id,
    'payment_id', v_orig.payment_id,
    'income_document_id', v_orig.source_entity_id,
    'allocated_total', round(v_allocated_total::numeric, 2),
    'reversed_amount', round(v_orig.allocated_amount::numeric, 2),
    'currency', v_orig.currency,
    'financial_version', v_version + 1
  );
end;
$$;

revoke all on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text, integer)
  from public;
grant execute on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text, integer)
  to service_role;

create or replace function public.accounting_base_reverse_income_payment_allocation(
  p_organization_id uuid,
  p_allocation_id uuid,
  p_created_by uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_orig public.accounting_payment_allocations%rowtype;
  v_doc uuid;
  v_version integer;
begin
  select *
    into v_orig
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.id = p_allocation_id
  for update;

  if v_orig.id is null then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;

  select d.id
    into v_doc
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = v_orig.source_entity_id
  for update;

  if v_doc is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  v_version := public.accounting_base_lock_invoice_payment_state(
    p_organization_id,
    v_orig.source_entity_id
  );

  return public.accounting_base_reverse_income_payment_allocation(
    p_organization_id,
    p_allocation_id,
    p_created_by,
    p_reason,
    v_version
  );
end;
$$;

revoke all on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text)
  from public;
grant execute on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text)
  to service_role;

-- Credit issue/reverse changes collectible. Stale payment forms must VERSION_CONFLICT.
create or replace function public.accounting_base_bump_invoice_payment_version(
  p_organization_id uuid,
  p_income_document_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc uuid;
  v_version integer;
begin
  select d.id
    into v_doc
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = p_income_document_id
  for update;

  if v_doc is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  v_version := public.accounting_base_lock_invoice_payment_state(
    p_organization_id,
    p_income_document_id
  );

  update public.accounting_invoice_payment_state
    set financial_version = v_version + 1,
        updated_at = now()
  where organization_id = p_organization_id
    and income_document_id = p_income_document_id
    and financial_version = v_version;

  if not found then
    raise exception 'PAYMENT_FINANCIAL_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  return v_version + 1;
end;
$$;

revoke all on function public.accounting_base_bump_invoice_payment_version(uuid, uuid) from public;
grant execute on function public.accounting_base_bump_invoice_payment_version(uuid, uuid) to service_role;

create or replace function public.accounting_invoice_payment_version_on_credit_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP = 'UPDATE' then
    if OLD.status is not distinct from NEW.status
      and OLD.credited_amount_reference is not distinct from NEW.credited_amount_reference then
      return NEW;
    end if;
    perform public.accounting_base_bump_invoice_payment_version(
      NEW.organization_id,
      NEW.source_invoice_id
    );
  end if;
  return NEW;
end;
$$;

drop trigger if exists accounting_invoice_payment_version_on_credit_link
  on public.income_document_credit_links;
create trigger accounting_invoice_payment_version_on_credit_link
  after update on public.income_document_credit_links
  for each row
  execute function public.accounting_invoice_payment_version_on_credit_link();
