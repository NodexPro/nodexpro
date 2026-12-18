-- INV-3E — Full reversal of a posted income payment allocation (Accounting Base).
-- Additive: one-reversal-per-original unique index + SECURITY DEFINER RPC.
-- Schema contract (migration 148):
--   reversal_of_allocation_id on the REVERSAL row points to the ORIGINAL allocation.
--   Effective paid sum = status='posted' AND reversal_of_allocation_id IS NULL.
-- V1: mark original status='reversed'; insert reversal fact row; do NOT delete history.
-- Payment row remains posted (money-received fact); unapplied credit ledger is out of scope.

create unique index if not exists uq_accounting_payment_allocations_one_reversal
  on public.accounting_payment_allocations (organization_id, reversal_of_allocation_id)
  where reversal_of_allocation_id is not null;

comment on index public.uq_accounting_payment_allocations_one_reversal is
  'INV-3E: at most one reversal allocation fact per original allocation.';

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
  v_reversal_id uuid;
  v_allocated_total numeric(14, 2);
  v_doc_id uuid;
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

  -- Cannot reverse a reversal fact row.
  if v_orig.reversal_of_allocation_id is not null then
    raise exception 'Cannot reverse a reversal allocation' using errcode = '22023';
  end if;

  -- Idempotent replay: original already reversed → return existing reversal fact.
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
      'currency', v_orig.currency
    );
  end if;

  if v_orig.status is distinct from 'posted' then
    raise exception 'Only posted allocations can be reversed' using errcode = '22023';
  end if;

  -- Serialize against concurrent payments on the same invoice.
  select d.id
    into v_doc_id
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = v_orig.source_entity_id
  for update;

  if v_doc_id is null then
    raise exception 'Income document not found' using errcode = 'P0002';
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
    'currency', v_orig.currency
  );
end;
$$;

revoke all on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text)
  from public;
grant execute on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text)
  to service_role;

comment on function public.accounting_base_reverse_income_payment_allocation(uuid, uuid, uuid, text) is
  'INV-3E: full reverse of one posted income allocation; reversal row points to original; payment remains posted.';
