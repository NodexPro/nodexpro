-- 03+04 — one-transaction fees writes.
-- Line: insert/update/delete + history + version CAS.
-- Agreement: field update + required totals history + version CAS.
-- service_role execute only. Do not drop existing fees tables or the read RPC.

create or replace function public.apply_client_fee_service_line_write(
  p_organization_id uuid,
  p_client_id uuid,
  p_expected_version integer,
  p_updated_by uuid,
  p_op text,
  p_line jsonb,
  p_line_id uuid,
  p_history jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agreement public.client_fee_agreements%rowtype;
  v_line_id uuid;
  v_history jsonb;
begin
  if p_organization_id is null or p_client_id is null then
    raise exception 'organization_id and client_id required' using errcode = '22023';
  end if;
  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'expected_version required' using errcode = '22023';
  end if;
  if p_updated_by is null then
    raise exception 'updated_by required' using errcode = '22023';
  end if;
  if p_op is null or p_op not in ('insert', 'update', 'delete') then
    raise exception 'op must be insert, update, or delete' using errcode = '22023';
  end if;

  select *
    into v_agreement
  from public.client_fee_agreements a
  where a.organization_id = p_organization_id
    and a.client_id = p_client_id
  for update;

  if v_agreement.id is null then
    raise exception 'Fee agreement not found' using errcode = 'P0002';
  end if;

  if v_agreement.read_model_version is distinct from p_expected_version then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  if p_op = 'insert' then
    if p_line is null or jsonb_typeof(p_line) <> 'object' then
      raise exception 'line required for insert' using errcode = '22023';
    end if;
    insert into public.client_fee_service_lines (
      organization_id,
      client_id,
      agreement_id,
      line_kind,
      catalog_code,
      display_name_he,
      charging_type,
      price_ils,
      payslip_count,
      unit_price_ils,
      line_total_ils,
      is_active,
      vat_mode,
      quantity,
      currency_code,
      exchange_rate_to_ils,
      line_note,
      sort_order
    ) values (
      p_organization_id,
      p_client_id,
      v_agreement.id,
      coalesce(p_line->>'line_kind', 'built_in'),
      nullif(p_line->>'catalog_code', ''),
      coalesce(p_line->>'display_name_he', ''),
      coalesce(p_line->>'charging_type', 'monthly'),
      coalesce((p_line->>'price_ils')::numeric, 0),
      case when p_line ? 'payslip_count' then nullif(p_line->>'payslip_count', '')::int else null end,
      case when p_line ? 'unit_price_ils' then nullif(p_line->>'unit_price_ils', '')::numeric else null end,
      case when p_line ? 'line_total_ils' then nullif(p_line->>'line_total_ils', '')::numeric else null end,
      coalesce((p_line->>'is_active')::boolean, true),
      coalesce(p_line->>'vat_mode', 'before_vat'),
      coalesce((p_line->>'quantity')::numeric, 1),
      coalesce(p_line->>'currency_code', 'ILS'),
      case when p_line ? 'exchange_rate_to_ils' then nullif(p_line->>'exchange_rate_to_ils', '')::numeric else null end,
      case when p_line ? 'line_note' then nullif(p_line->>'line_note', '') else null end,
      coalesce((p_line->>'sort_order')::int, 0)
    )
    returning id into v_line_id;
  elsif p_op = 'update' then
    if p_line_id is null then
      raise exception 'line_id required for update' using errcode = '22023';
    end if;
    if p_line is null or jsonb_typeof(p_line) <> 'object' then
      raise exception 'line required for update' using errcode = '22023';
    end if;
    update public.client_fee_service_lines
       set catalog_code = case when p_line ? 'catalog_code' then nullif(p_line->>'catalog_code', '') else catalog_code end,
           display_name_he = case when p_line ? 'display_name_he' then coalesce(p_line->>'display_name_he', display_name_he) else display_name_he end,
           charging_type = case when p_line ? 'charging_type' then coalesce(p_line->>'charging_type', charging_type) else charging_type end,
           price_ils = case when p_line ? 'price_ils' then coalesce((p_line->>'price_ils')::numeric, price_ils) else price_ils end,
           payslip_count = case when p_line ? 'payslip_count' then nullif(p_line->>'payslip_count', '')::int else payslip_count end,
           unit_price_ils = case when p_line ? 'unit_price_ils' then nullif(p_line->>'unit_price_ils', '')::numeric else unit_price_ils end,
           line_total_ils = case when p_line ? 'line_total_ils' then nullif(p_line->>'line_total_ils', '')::numeric else line_total_ils end,
           is_active = case when p_line ? 'is_active' then coalesce((p_line->>'is_active')::boolean, is_active) else is_active end,
           vat_mode = case when p_line ? 'vat_mode' then coalesce(p_line->>'vat_mode', vat_mode) else vat_mode end,
           quantity = case when p_line ? 'quantity' then coalesce((p_line->>'quantity')::numeric, quantity) else quantity end,
           currency_code = case when p_line ? 'currency_code' then coalesce(p_line->>'currency_code', currency_code) else currency_code end,
           exchange_rate_to_ils = case when p_line ? 'exchange_rate_to_ils' then nullif(p_line->>'exchange_rate_to_ils', '')::numeric else exchange_rate_to_ils end,
           line_note = case when p_line ? 'line_note' then nullif(p_line->>'line_note', '') else line_note end,
           sort_order = case when p_line ? 'sort_order' then coalesce((p_line->>'sort_order')::int, sort_order) else sort_order end
     where organization_id = p_organization_id
       and client_id = p_client_id
       and agreement_id = v_agreement.id
       and id = p_line_id;
    if not found then
      raise exception 'Fee service line not found' using errcode = 'P0002';
    end if;
    v_line_id := p_line_id;
  else
    if p_line_id is null then
      raise exception 'line_id required for delete' using errcode = '22023';
    end if;
    v_line_id := p_line_id;
  end if;

  v_history := coalesce(p_history, '[]'::jsonb);
  if p_op in ('insert', 'delete')
     and (jsonb_typeof(v_history) is distinct from 'array' or jsonb_array_length(v_history) < 1) then
    raise exception 'history required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_history) = 'array' and jsonb_array_length(v_history) > 0 then
    if exists (
      select 1
        from jsonb_array_elements(v_history) as h
       where coalesce(h->>'change_reason', '') is distinct from 'totals_change'
         and nullif(h->>'service_line_id', '') is not null
         and (h->>'service_line_id')::uuid is distinct from v_line_id
    ) then
      raise exception 'Fee history service_line_id does not match the written line' using errcode = '22023';
    end if;
    insert into public.client_fee_price_history (
      organization_id,
      client_id,
      agreement_id,
      service_line_id,
      service_display_name,
      old_price_ils,
      new_price_ils,
      effective_from,
      effective_to,
      change_reason,
      changed_by,
      notes
    )
    select
      p_organization_id,
      p_client_id,
      v_agreement.id,
      case
        when coalesce(h->>'change_reason', '') = 'totals_change' then null
        when p_op = 'insert' then v_line_id
        when p_op = 'delete' then null
        else v_line_id
      end,
      coalesce(h->>'service_display_name', ''),
      nullif(h->>'old_price_ils', '')::numeric,
      nullif(h->>'new_price_ils', '')::numeric,
      nullif(h->>'effective_from', '')::date,
      nullif(h->>'effective_to', '')::date,
      coalesce(h->>'change_reason', 'manual'),
      p_updated_by,
      nullif(h->>'notes', '')
    from jsonb_array_elements(v_history) as h;
  end if;

  if p_op = 'delete' then
    delete from public.client_fee_service_lines
     where organization_id = p_organization_id
       and client_id = p_client_id
       and agreement_id = v_agreement.id
       and id = p_line_id;
    if not found then
      raise exception 'Fee service line not found' using errcode = 'P0002';
    end if;
  end if;

  update public.client_fee_agreements
     set read_model_version = p_expected_version + 1,
         updated_by = p_updated_by
   where organization_id = p_organization_id
     and client_id = p_client_id
     and id = v_agreement.id
     and read_model_version = p_expected_version;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'read_model_version', p_expected_version + 1,
    'line_id', v_line_id,
    'agreement_id', v_agreement.id
  );
end;
$$;

revoke all on function public.apply_client_fee_service_line_write(
  uuid, uuid, integer, uuid, text, jsonb, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.apply_client_fee_service_line_write(
  uuid, uuid, integer, uuid, text, jsonb, uuid, jsonb
) to service_role;

create or replace function public.apply_client_fee_agreement_write(
  p_organization_id uuid,
  p_client_id uuid,
  p_expected_version integer,
  p_updated_by uuid,
  p_agreement jsonb,
  p_history jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agreement public.client_fee_agreements%rowtype;
  v_history jsonb;
begin
  if p_organization_id is null or p_client_id is null then
    raise exception 'organization_id and client_id required' using errcode = '22023';
  end if;
  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'expected_version required' using errcode = '22023';
  end if;
  if p_updated_by is null then
    raise exception 'updated_by required' using errcode = '22023';
  end if;
  if p_agreement is null or jsonb_typeof(p_agreement) <> 'object' then
    raise exception 'agreement required' using errcode = '22023';
  end if;

  select *
    into v_agreement
  from public.client_fee_agreements a
  where a.organization_id = p_organization_id
    and a.client_id = p_client_id
  for update;

  if v_agreement.id is null then
    raise exception 'Fee agreement not found' using errcode = 'P0002';
  end if;

  if v_agreement.read_model_version is distinct from p_expected_version then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  update public.client_fee_agreements
     set has_agreement = case when p_agreement ? 'has_agreement' then coalesce((p_agreement->>'has_agreement')::boolean, has_agreement) else has_agreement end,
         agreement_start_date = case when p_agreement ? 'agreement_start_date' then nullif(p_agreement->>'agreement_start_date', '')::date else agreement_start_date end,
         agreement_end_date = case when p_agreement ? 'agreement_end_date' then nullif(p_agreement->>'agreement_end_date', '')::date else agreement_end_date end,
         auto_renewal = case when p_agreement ? 'auto_renewal' then coalesce((p_agreement->>'auto_renewal')::boolean, auto_renewal) else auto_renewal end,
         billing_day_range = case when p_agreement ? 'billing_day_range' then nullif(p_agreement->>'billing_day_range', '') else billing_day_range end,
         agreement_status = case when p_agreement ? 'agreement_status' then nullif(p_agreement->>'agreement_status', '') else agreement_status end,
         pricing_basis = case when p_agreement ? 'pricing_basis' then nullif(p_agreement->>'pricing_basis', '') else pricing_basis end,
         pricing_basis_other = case when p_agreement ? 'pricing_basis_other' then nullif(p_agreement->>'pricing_basis_other', '') else pricing_basis_other end,
         price_set_by = case when p_agreement ? 'price_set_by' then nullif(p_agreement->>'price_set_by', '') else price_set_by end,
         not_included_in_price = case when p_agreement ? 'not_included_in_price' then nullif(p_agreement->>'not_included_in_price', '') else not_included_in_price end,
         last_price_update_date = case when p_agreement ? 'last_price_update_date' then nullif(p_agreement->>'last_price_update_date', '')::date else last_price_update_date end,
         agreement_notes = case when p_agreement ? 'agreement_notes' then nullif(p_agreement->>'agreement_notes', '') else agreement_notes end,
         discount_has = case when p_agreement ? 'discount_has' then coalesce((p_agreement->>'discount_has')::boolean, discount_has) else discount_has end,
         discount_type = case when p_agreement ? 'discount_type' then nullif(p_agreement->>'discount_type', '') else discount_type end,
         discount_percent = case when p_agreement ? 'discount_percent' then nullif(p_agreement->>'discount_percent', '')::numeric else discount_percent end,
         discount_amount_ils = case when p_agreement ? 'discount_amount_ils' then nullif(p_agreement->>'discount_amount_ils', '')::numeric else discount_amount_ils end,
         reminder_days_before = case when p_agreement ? 'reminder_days_before' then nullif(p_agreement->>'reminder_days_before', '')::int else reminder_days_before end,
         default_end_action = case when p_agreement ? 'default_end_action' then nullif(p_agreement->>'default_end_action', '') else default_end_action end,
         end_action_increase_percent = case when p_agreement ? 'end_action_increase_percent' then nullif(p_agreement->>'end_action_increase_percent', '')::numeric else end_action_increase_percent end,
         end_action_increase_amount_ils = case when p_agreement ? 'end_action_increase_amount_ils' then nullif(p_agreement->>'end_action_increase_amount_ils', '')::numeric else end_action_increase_amount_ils end,
         read_model_version = p_expected_version + 1,
         updated_by = p_updated_by
   where organization_id = p_organization_id
     and client_id = p_client_id
     and id = v_agreement.id
     and read_model_version = p_expected_version;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  v_history := coalesce(p_history, '[]'::jsonb);
  if jsonb_typeof(v_history) = 'array' and jsonb_array_length(v_history) > 0 then
    insert into public.client_fee_price_history (
      organization_id,
      client_id,
      agreement_id,
      service_line_id,
      service_display_name,
      old_price_ils,
      new_price_ils,
      effective_from,
      effective_to,
      change_reason,
      changed_by,
      notes
    )
    select
      p_organization_id,
      p_client_id,
      v_agreement.id,
      null,
      coalesce(h->>'service_display_name', ''),
      nullif(h->>'old_price_ils', '')::numeric,
      nullif(h->>'new_price_ils', '')::numeric,
      nullif(h->>'effective_from', '')::date,
      nullif(h->>'effective_to', '')::date,
      coalesce(h->>'change_reason', 'totals_change'),
      p_updated_by,
      nullif(h->>'notes', '')
    from jsonb_array_elements(v_history) as h;
  end if;

  return jsonb_build_object(
    'read_model_version', p_expected_version + 1,
    'agreement_id', v_agreement.id
  );
end;
$$;

revoke all on function public.apply_client_fee_agreement_write(
  uuid, uuid, integer, uuid, jsonb, jsonb
) from public, anon, authenticated;
grant execute on function public.apply_client_fee_agreement_write(
  uuid, uuid, integer, uuid, jsonb, jsonb
) to service_role;
