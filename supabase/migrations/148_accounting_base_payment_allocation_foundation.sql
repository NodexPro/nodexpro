-- INV-5A — Accounting Base payment + allocation foundation.
-- Financial truth for invoice payments lives here (not on income_documents).

-- 1) Permissions
insert into public.permissions (code, name, domain) values
  ('accounting_base.payment.write', 'Record and allocate income payments', 'core')
on conflict (code) do nothing;

insert into public.rbac_role_permissions (role_code, permission_code) values
  ('owner', 'accounting_base.payment.write'),
  ('admin', 'accounting_base.payment.write'),
  ('staff', 'accounting_base.payment.write')
on conflict (role_code, permission_code) do nothing;

-- 2) Payments
create table if not exists public.accounting_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  issuer_business_id uuid not null,
  represented_client_id uuid null references public.clients(id) on delete set null,
  payer_reference text null,
  payment_date date not null,
  payment_method_key text not null,
  amount numeric(14, 2) not null check (amount >= 0),
  currency char(3) not null,
  reference_number text null,
  note text null,
  status text not null default 'posted'
    check (status in ('pending', 'posted', 'failed', 'reversed')),
  idempotency_key text not null,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounting_payments_org_idempotency_key_unique
    unique (organization_id, idempotency_key),
  constraint accounting_payments_id_org_unique
    unique (id, organization_id)
);

create index if not exists idx_accounting_payments_org_created
  on public.accounting_payments (organization_id, created_at desc);

create index if not exists idx_accounting_payments_org_client
  on public.accounting_payments (organization_id, represented_client_id);

create index if not exists idx_accounting_payments_org_issuer
  on public.accounting_payments (organization_id, issuer_business_id);

drop trigger if exists accounting_payments_updated_at on public.accounting_payments;
create trigger accounting_payments_updated_at
  before update on public.accounting_payments
  for each row execute function public.set_updated_at();

drop trigger if exists accounting_payments_org_immutable on public.accounting_payments;
create trigger accounting_payments_org_immutable
  before update on public.accounting_payments
  for each row execute function public.accounting_base_guard_org_immutable();

alter table public.accounting_payments enable row level security;

drop policy if exists accounting_payments_select_org_member on public.accounting_payments;
create policy accounting_payments_select_org_member
  on public.accounting_payments for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists accounting_payments_insert_org_member on public.accounting_payments;
create policy accounting_payments_insert_org_member
  on public.accounting_payments for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists accounting_payments_update_org_member on public.accounting_payments;
create policy accounting_payments_update_org_member
  on public.accounting_payments for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));

-- 3) Allocations (reversal-ready)
create table if not exists public.accounting_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  payment_id uuid not null,
  source_module text not null check (source_module = 'income'),
  source_entity_id uuid not null,
  allocated_amount numeric(14, 2) not null check (allocated_amount >= 0),
  currency char(3) not null,
  status text not null default 'posted'
    check (status in ('posted', 'reversed')),
  reversal_of_allocation_id uuid null,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounting_payment_allocations_id_org_unique
    unique (id, organization_id),
  constraint accounting_payment_allocations_payment_fk
    foreign key (payment_id, organization_id)
    references public.accounting_payments (id, organization_id)
    on delete cascade
);

alter table public.accounting_payment_allocations
  add constraint accounting_payment_allocations_reversal_fk
  foreign key (reversal_of_allocation_id, organization_id)
  references public.accounting_payment_allocations (id, organization_id)
  on delete restrict;

create index if not exists idx_accounting_payment_allocations_org_source
  on public.accounting_payment_allocations (
    organization_id,
    source_module,
    source_entity_id,
    status
  );

create index if not exists idx_accounting_payment_allocations_org_payment
  on public.accounting_payment_allocations (organization_id, payment_id);

create unique index if not exists uq_accounting_payment_allocations_active_pair
  on public.accounting_payment_allocations (organization_id, payment_id, source_module, source_entity_id)
  where status = 'posted' and reversal_of_allocation_id is null;

drop trigger if exists accounting_payment_allocations_updated_at on public.accounting_payment_allocations;
create trigger accounting_payment_allocations_updated_at
  before update on public.accounting_payment_allocations
  for each row execute function public.set_updated_at();

drop trigger if exists accounting_payment_allocations_org_immutable on public.accounting_payment_allocations;
create trigger accounting_payment_allocations_org_immutable
  before update on public.accounting_payment_allocations
  for each row execute function public.accounting_base_guard_org_immutable();

alter table public.accounting_payment_allocations enable row level security;

drop policy if exists accounting_payment_allocations_select_org_member on public.accounting_payment_allocations;
create policy accounting_payment_allocations_select_org_member
  on public.accounting_payment_allocations for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists accounting_payment_allocations_insert_org_member on public.accounting_payment_allocations;
create policy accounting_payment_allocations_insert_org_member
  on public.accounting_payment_allocations for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

drop policy if exists accounting_payment_allocations_update_org_member on public.accounting_payment_allocations;
create policy accounting_payment_allocations_update_org_member
  on public.accounting_payment_allocations for update to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()))
  with check (organization_id in (select public.organizations_for_current_auth_user()));

-- 4) Atomic payment + allocation write (single DB transaction via SECURITY DEFINER RPC).
-- Convention: multi-row financial writes go through plpgsql RPC (same pattern as
-- allocate_income_document_number). Function body = one transaction; any RAISE
-- aborts payment insert + allocation insert together (no app-layer compensation).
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
  v_existing_payment_id uuid;
  v_existing_allocation_id uuid;
  v_payment_id uuid;
  v_allocation_id uuid;
  v_allocated_before numeric(14, 2);
  v_allocated_after numeric(14, 2);
  v_remaining numeric(14, 2);
  v_doc_id uuid;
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
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be a positive number' using errcode = '22023';
  end if;
  if p_original_amount is null or p_original_amount <= 0 then
    raise exception 'original_amount must be a positive number' using errcode = '22023';
  end if;

  -- Serialize allocations for this invoice within the transaction.
  select d.id
    into v_doc_id
  from public.income_documents d
  where d.organization_id = p_organization_id
    and d.id = p_income_document_id
  for update;

  if v_doc_id is null then
    raise exception 'Income document not found' using errcode = 'P0002';
  end if;

  -- Idempotent replay (same org + key).
  select p.id
    into v_existing_payment_id
  from public.accounting_payments p
  where p.organization_id = p_organization_id
    and p.idempotency_key = p_idempotency_key
  limit 1;

  if v_existing_payment_id is not null then
    select a.id
      into v_existing_allocation_id
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.payment_id = v_existing_payment_id
      and a.source_module = 'income'
      and a.source_entity_id = p_income_document_id
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null
    limit 1;

    if v_existing_allocation_id is null then
      raise exception 'Idempotency key already used for a different payment allocation'
        using errcode = '23505';
    end if;

    select coalesce(sum(a.allocated_amount), 0)
      into v_allocated_after
    from public.accounting_payment_allocations a
    where a.organization_id = p_organization_id
      and a.source_module = 'income'
      and a.source_entity_id = p_income_document_id
      and a.status = 'posted'
      and a.reversal_of_allocation_id is null;

    v_remaining := greatest(0, round(p_original_amount::numeric, 2) - round(v_allocated_after::numeric, 2));

    return jsonb_build_object(
      'replay', true,
      'payment_id', v_existing_payment_id,
      'allocation_id', v_existing_allocation_id,
      'allocated_total', round(v_allocated_after::numeric, 2),
      'remaining_balance', v_remaining
    );
  end if;

  select coalesce(sum(a.allocated_amount), 0)
    into v_allocated_before
  from public.accounting_payment_allocations a
  where a.organization_id = p_organization_id
    and a.source_module = 'income'
    and a.source_entity_id = p_income_document_id
    and a.status = 'posted'
    and a.reversal_of_allocation_id is null;

  v_remaining := round(p_original_amount::numeric, 2) - round(v_allocated_before::numeric, 2);

  if v_remaining <= 0 then
    raise exception 'Income document is already fully paid' using errcode = 'P0001';
  end if;
  if round(p_amount::numeric, 2) > v_remaining then
    raise exception 'amount exceeds remaining balance' using errcode = '22023';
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
    p_issuer_business_id,
    p_represented_client_id,
    null,
    p_payment_date,
    p_payment_method_key,
    round(p_amount::numeric, 2),
    p_currency,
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
    p_currency,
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

  if round(v_allocated_after::numeric, 2) > round(p_original_amount::numeric, 2) then
    -- RAISE aborts the whole function transaction (payment + allocation).
    raise exception 'Concurrent payment exceeded remaining balance' using errcode = 'P0001';
  end if;

  v_remaining := greatest(0, round(p_original_amount::numeric, 2) - round(v_allocated_after::numeric, 2));

  return jsonb_build_object(
    'replay', false,
    'payment_id', v_payment_id,
    'allocation_id', v_allocation_id,
    'allocated_total', round(v_allocated_after::numeric, 2),
    'remaining_balance', v_remaining
  );
end;
$$;

grant execute on function public.accounting_base_record_and_allocate_income_payment(
  uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric
) to service_role;
