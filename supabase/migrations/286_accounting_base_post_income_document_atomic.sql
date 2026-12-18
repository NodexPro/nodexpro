-- 03+04 — one-transaction income document → Accounting Base posting.
-- Proven gap: entry INSERT, finalize UPDATE, source link INSERT, and income_documents
-- accounting columns were sequential PostgREST commits.
-- No global unique on (org, target) for source/module_entity: Accounting Base
-- handleLinkEntryToEntity may attach several journal entries to the same module entity.
-- Duplicate income posting is prevented by FOR UPDATE on the income document plus
-- recovery of an existing income_document:% source link.
-- Do not add uq_accounting_entry_links_income_source — it would orphan entries on
-- old sequential API and block legitimate AB source links.
-- Existing 282/283/284 payment RPCs are unchanged.
-- Canonical AB posting amount is net (subtotal / positive line amount_reference)
-- for tax_invoice, receipt, tax_invoice_receipt, AND credit_tax_invoice.
-- AR / remaining creditable stay on grand_total_reference outside this RPC.
-- service_role execute only.

create or replace function public.accounting_base_post_income_document(
  p_organization_id uuid,
  p_income_document_id uuid,
  p_created_by uuid,
  p_entry_type text,
  p_direction text,
  p_description text,
  p_amount numeric,
  p_currency char(3),
  p_source_type text,
  p_client_id uuid,
  p_issue_date date,
  p_period_label text,
  p_period_start date,
  p_period_end date,
  p_signature text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc public.income_documents%rowtype;
  v_entry public.accounting_entries%rowtype;
  v_period_id uuid;
  v_category_id uuid;
  v_entry_id uuid;
  v_link_id uuid;
  v_posted_at timestamptz := now();
  v_amount numeric;
  v_currency char(3);
  v_client_id uuid;
  v_source_type text;
  v_doc_amount numeric;
  v_income_link_count integer;
begin
  if p_organization_id is null or p_income_document_id is null then
    raise exception 'organization_id and income_document_id required' using errcode = '22023';
  end if;
  if p_created_by is null then
    raise exception 'created_by required' using errcode = '22023';
  end if;
  v_amount := round(p_amount::numeric, 2);
  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be a positive number' using errcode = '22023';
  end if;
  if p_entry_type is null or p_entry_type not in ('income', 'refund') then
    raise exception 'entry_type must be income or refund' using errcode = '22023';
  end if;
  if p_direction is null or p_direction not in ('debit', 'credit') then
    raise exception 'direction must be debit or credit' using errcode = '22023';
  end if;
  if p_entry_type = 'refund' and p_direction is distinct from 'debit' then
    raise exception 'refund direction must be debit (outflow)' using errcode = '22023';
  end if;
  if p_entry_type = 'income' and p_direction is distinct from 'credit' then
    raise exception 'income direction must be credit' using errcode = '22023';
  end if;
  if p_source_type is null or p_source_type not like 'income_document:%' then
    raise exception 'source_type must be an income_document posting source' using errcode = '22023';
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

  if v_doc.document_status is distinct from 'issued' then
    raise exception 'Income document must be issued to post' using errcode = '22023';
  end if;

  if v_doc.document_type not in ('tax_invoice', 'receipt', 'tax_invoice_receipt', 'credit_tax_invoice') then
    raise exception 'Income document type does not require Accounting Base posting' using errcode = '22023';
  end if;

  if p_issue_date is distinct from v_doc.issue_date then
    raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
  end if;

  if p_source_type is distinct from ('income_document:' || v_doc.document_type) then
    raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
  end if;

  if v_doc.document_type = 'credit_tax_invoice' then
    if p_entry_type is distinct from 'refund' or p_direction is distinct from 'debit' then
      raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
    end if;
  else
    if p_entry_type is distinct from 'income' or p_direction is distinct from 'credit' then
      raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
    end if;
  end if;

  -- Net amount only. Do not use grand_total_reference here (that is AR / creditable).
  v_doc_amount := coalesce((v_doc.totals_snapshot_json->>'subtotal_reference')::numeric, 0);
  if v_doc_amount is null or v_doc_amount <= 0 then
    select coalesce(sum((elem->>'amount_reference')::numeric), 0)
      into v_doc_amount
    from jsonb_array_elements(coalesce(v_doc.lines_snapshot_json, '[]'::jsonb)) as elem
    where jsonb_typeof(elem) = 'object'
      and (elem->>'amount_reference')::numeric > 0;
  end if;
  v_doc_amount := round(v_doc_amount, 2);

  if v_amount is distinct from v_doc_amount then
    raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
  end if;

  v_currency := upper(coalesce(nullif(btrim(p_currency), ''), v_doc.currency));
  if v_doc.currency is not null and upper(v_doc.currency) is distinct from v_currency then
    raise exception 'currency must match the income document' using errcode = '22023';
  end if;

  v_client_id := coalesce(p_client_id, v_doc.represented_client_id);
  if v_doc.represented_client_id is distinct from v_client_id then
    raise exception 'client_id must match the income document' using errcode = '22023';
  end if;

  v_source_type := p_source_type;

  select count(*)::int
    into v_income_link_count
  from public.accounting_entry_links l
  join public.accounting_entries e
    on e.id = l.accounting_entry_id
   and e.organization_id = l.organization_id
  where l.organization_id = p_organization_id
    and l.target_entity_type = 'module_entity'
    and l.target_entity_id = p_income_document_id
    and l.relation_type = 'source'
    and e.source_type like 'income_document:%'
    and e.posting_state = 'finalized'
    and e.status = 'active';

  if v_income_link_count > 1 then
    raise exception 'INCOME_ACCOUNTING_POSTING_CONFLICT' using errcode = 'P0001';
  end if;

  -- Replay an already posted document only if the linked entry still belongs
  -- to this tenant, is finalized, and matches the document.
  if v_doc.accounting_posting_status = 'posted' and v_doc.accounting_entry_id is not null then
    select e.*
      into v_entry
    from public.accounting_entries e
    where e.organization_id = p_organization_id
      and e.id = v_doc.accounting_entry_id;
    if v_entry.id is null
       or v_entry.posting_state is distinct from 'finalized'
       or v_entry.status is distinct from 'active'
       or v_entry.source_type not like 'income_document:%'
       or v_entry.amount is distinct from v_amount
       or upper(v_entry.currency) is distinct from v_currency
       or v_entry.client_id is distinct from v_client_id
       or v_entry.entry_type is distinct from p_entry_type
       or v_entry.direction is distinct from p_direction
       or v_entry.entry_date is distinct from v_doc.issue_date
       or v_entry.source_type is distinct from ('income_document:' || v_doc.document_type)
       or not exists (
            select 1
              from public.accounting_periods p
             where p.id = v_entry.period_id
               and p.organization_id = p_organization_id
               and p.period_start <= v_doc.issue_date
               and p.period_end >= v_doc.issue_date
          )
    then
      raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
    end if;
    select l.id
      into v_link_id
    from public.accounting_entry_links l
    where l.organization_id = p_organization_id
      and l.accounting_entry_id = v_entry.id
      and l.target_entity_type = 'module_entity'
      and l.target_entity_id = p_income_document_id
      and l.relation_type = 'source';
    if v_link_id is null then
      raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.audit_log a
       where a.organization_id = p_organization_id
         and a.entity_type = 'accounting_entry'
         and a.entity_id = v_entry.id::text
         and a.action = 'accounting_base.entry_created'
       limit 1
    ) then
      insert into public.audit_log (
        organization_id, actor_user_id, module_code, entity_type, entity_id, action, payload_json
      ) values (
        p_organization_id, p_created_by, 'accounting_base', 'accounting_entry', v_entry.id::text,
        'accounting_base.entry_created',
        jsonb_build_object('income_document_id', p_income_document_id, 'replay', true)
      );
    end if;
    return jsonb_build_object(
      'replay', true,
      'accounting_posting_status', 'posted',
      'accounting_entry_id', v_entry.id,
      'accounting_entry_link_id', v_link_id,
      'accounting_posting_signature', coalesce(v_doc.accounting_posting_signature, p_signature),
      'accounting_period_id', v_entry.period_id,
      'accounting_entry_ids', jsonb_build_array(v_entry.id)
    );
  end if;

  -- Recover a committed income-document source link whose document columns
  -- were not updated (lost HTTP on the old sequential path).
  -- Duplicate income posting links already raised CONFLICT above.
  select l.id, l.accounting_entry_id
    into v_link_id, v_entry_id
  from public.accounting_entry_links l
  join public.accounting_entries e
    on e.id = l.accounting_entry_id
   and e.organization_id = l.organization_id
  where l.organization_id = p_organization_id
    and l.target_entity_type = 'module_entity'
    and l.target_entity_id = p_income_document_id
    and l.relation_type = 'source'
    and e.source_type like 'income_document:%'
    and e.posting_state = 'finalized'
    and e.status = 'active';

  if v_link_id is not null and v_entry_id is not null then
    select e.* into v_entry
    from public.accounting_entries e
    where e.organization_id = p_organization_id
      and e.id = v_entry_id;
    if v_entry.amount is distinct from v_amount
       or upper(v_entry.currency) is distinct from v_currency
       or v_entry.client_id is distinct from v_client_id
       or v_entry.entry_type is distinct from p_entry_type
       or v_entry.direction is distinct from p_direction
       or v_entry.entry_date is distinct from v_doc.issue_date
       or v_entry.source_type is distinct from ('income_document:' || v_doc.document_type)
       or not exists (
            select 1
              from public.accounting_periods p
             where p.id = v_entry.period_id
               and p.organization_id = p_organization_id
               and p.period_start <= v_doc.issue_date
               and p.period_end >= v_doc.issue_date
          )
    then
      raise exception 'INCOME_ACCOUNTING_POSTING_MISMATCH' using errcode = 'P0001';
    end if;
    update public.income_documents
       set accounting_posting_status = 'posted',
           accounting_entry_id = v_entry.id,
           accounting_entry_link_id = v_link_id,
           accounting_posted_at = coalesce(accounting_posted_at, v_posted_at),
           accounting_posting_error = null,
           accounting_posting_signature = coalesce(accounting_posting_signature, p_signature)
     where organization_id = p_organization_id
       and id = p_income_document_id
       and accounting_posting_status is distinct from 'posted';
    if not exists (
      select 1 from public.audit_log a
       where a.organization_id = p_organization_id
         and a.entity_type = 'accounting_entry'
         and a.entity_id = v_entry.id::text
         and a.action = 'accounting_base.entry_created'
       limit 1
    ) then
      insert into public.audit_log (
        organization_id, actor_user_id, module_code, entity_type, entity_id, action, payload_json
      ) values (
        p_organization_id, p_created_by, 'accounting_base', 'accounting_entry', v_entry.id::text,
        'accounting_base.entry_created',
        jsonb_build_object('income_document_id', p_income_document_id, 'recovery', true)
      );
    end if;
    return jsonb_build_object(
      'replay', true,
      'accounting_posting_status', 'posted',
      'accounting_entry_id', v_entry.id,
      'accounting_entry_link_id', v_link_id,
      'accounting_posting_signature', coalesce(v_doc.accounting_posting_signature, p_signature),
      'accounting_period_id', v_entry.period_id,
      'accounting_entry_ids', jsonb_build_array(v_entry.id)
    );
  end if;

  select p.id
    into v_period_id
  from public.accounting_periods p
  where p.organization_id = p_organization_id
    and p.period_start <= coalesce(p_issue_date, v_doc.issue_date)
    and p.period_end >= coalesce(p_issue_date, v_doc.issue_date)
    and p.status in ('open', 'locked')
  order by p.period_start desc
  limit 1;

  if v_period_id is null then
    insert into public.accounting_periods (
      organization_id, period_start, period_end, period_label, base_currency, status
    ) values (
      p_organization_id,
      coalesce(p_period_start, make_date(extract(year from coalesce(p_issue_date, v_doc.issue_date))::int, 1, 1)),
      coalesce(p_period_end, make_date(extract(year from coalesce(p_issue_date, v_doc.issue_date))::int, 12, 31)),
      coalesce(nullif(btrim(p_period_label), ''), extract(year from coalesce(p_issue_date, v_doc.issue_date))::text),
      v_currency,
      'open'
    )
    on conflict (organization_id, period_label) do nothing
    returning id into v_period_id;
    if v_period_id is null then
      select p.id into v_period_id
      from public.accounting_periods p
      where p.organization_id = p_organization_id
        and p.period_label = coalesce(nullif(btrim(p_period_label), ''), extract(year from coalesce(p_issue_date, v_doc.issue_date))::text);
    end if;
  end if;

  if v_period_id is null then
    raise exception 'Accounting period not found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.accounting_periods p
     where p.id = v_period_id
       and p.organization_id = p_organization_id
       and p.period_start <= coalesce(p_issue_date, v_doc.issue_date)
       and p.period_end >= coalesce(p_issue_date, v_doc.issue_date)
       and p.status in ('open', 'locked')
  ) then
    raise exception 'Accounting period does not cover the issue date' using errcode = '22023';
  end if;

  select c.id
    into v_category_id
  from public.accounting_categories c
  where c.organization_id = p_organization_id
    and c.code = 'income_module_revenue'
    and c.status = 'active'
  limit 1;

  if v_category_id is null then
    insert into public.accounting_categories (
      organization_id, code, name, category_type, status, is_system
    ) values (
      p_organization_id, 'income_module_revenue', 'Income module revenue', 'income', 'active', false
    )
    on conflict (organization_id, code) where is_system = false do nothing
    returning id into v_category_id;
    if v_category_id is null then
      select c.id into v_category_id
      from public.accounting_categories c
      where c.organization_id = p_organization_id
        and c.code = 'income_module_revenue';
    end if;
  end if;

  if v_category_id is null then
    raise exception 'Accounting category not found' using errcode = 'P0002';
  end if;

  insert into public.accounting_entries (
    organization_id,
    period_id,
    category_id,
    client_id,
    entry_type,
    status,
    posting_state,
    description,
    entry_date,
    amount,
    currency,
    direction,
    source_type,
    created_by,
    finalized_at,
    finalized_by,
    is_archived
  ) values (
    p_organization_id,
    v_period_id,
    v_category_id,
    v_client_id,
    p_entry_type,
    'active',
    'finalized',
    p_description,
    coalesce(p_issue_date, v_doc.issue_date),
    v_amount,
    v_currency,
    p_direction,
    v_source_type,
    p_created_by,
    v_posted_at,
    p_created_by,
    false
  )
  returning id into v_entry_id;

  insert into public.accounting_entry_links (
    organization_id,
    accounting_entry_id,
    target_entity_type,
    target_entity_id,
    relation_type,
    created_by
  ) values (
    p_organization_id,
    v_entry_id,
    'module_entity',
    p_income_document_id,
    'source',
    p_created_by
  )
  returning id into v_link_id;

  update public.income_documents
     set accounting_posting_status = 'posted',
         accounting_entry_id = v_entry_id,
         accounting_entry_link_id = v_link_id,
         accounting_posted_at = v_posted_at,
         accounting_posting_error = null,
         accounting_posting_signature = p_signature
   where organization_id = p_organization_id
     and id = p_income_document_id
     and accounting_posting_status is distinct from 'posted';

  if not found then
    raise exception 'INCOME_ACCOUNTING_POSTING_CONFLICT' using errcode = 'P0001';
  end if;

  insert into public.audit_log (
    organization_id, actor_user_id, module_code, entity_type, entity_id, action, payload_json
  ) values (
    p_organization_id, p_created_by, 'accounting_base', 'accounting_entry', v_entry_id::text,
    'accounting_base.entry_created',
    jsonb_build_object(
      'income_document_id', p_income_document_id,
      'document_type', v_doc.document_type,
      'amount', v_amount,
      'currency', v_currency
    )
  );

  return jsonb_build_object(
    'replay', false,
    'accounting_posting_status', 'posted',
    'accounting_entry_id', v_entry_id,
    'accounting_entry_link_id', v_link_id,
    'accounting_posting_signature', p_signature,
    'accounting_period_id', v_period_id,
    'accounting_entry_ids', jsonb_build_array(v_entry_id)
  );
end;
$$;

revoke all on function public.accounting_base_post_income_document(
  uuid, uuid, uuid, text, text, text, numeric, char, text, uuid, date, text, date, date, text
) from public, anon, authenticated;
grant execute on function public.accounting_base_post_income_document(
  uuid, uuid, uuid, text, text, text, numeric, char, text, uuid, date, text, date, date, text
) to service_role;
