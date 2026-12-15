-- Release A follow-up: income custom fields in existing accounting/case aggregates
-- plus one atomic batch apply for field values. Does not rewrite 275.
-- service_role only. No anon/authenticated execute. No nested 240-family calls in 245.

create or replace function public.client_operations_accounting_workspace_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'parent', (
        select to_jsonb(s)
        from public.client_accounting_settings s
        where s.organization_id = p_organization_id
          and s.client_id = p_client_id
      ),
      'expenses', coalesce((
        select jsonb_agg(to_jsonb(e) order by e.sort_order)
        from public.client_accounting_expense_items e
        where e.organization_id = p_organization_id
          and e.client_id = p_client_id
      ), '[]'::jsonb),
      'income_sources', coalesce((
        select jsonb_agg(to_jsonb(i) order by i.sort_order)
        from public.client_accounting_income_sources i
        where i.organization_id = p_organization_id
          and i.client_id = p_client_id
      ), '[]'::jsonb),
      'vehicles', coalesce((
        select jsonb_agg(
          to_jsonb(v) || jsonb_build_object(
            'license_file_name', lic.file_name,
            'comprehensive_insurance_file_name', comp.file_name,
            'compulsory_insurance_file_name', mand.file_name
          )
          order by v.sort_order
        )
        from public.client_accounting_vehicle_fleet v
        left join public.file_assets lic
          on lic.id = v.license_file_asset_id
         and lic.organization_id = p_organization_id
        left join public.file_assets comp
          on comp.id = v.comprehensive_insurance_file_asset_id
         and comp.organization_id = p_organization_id
        left join public.file_assets mand
          on mand.id = v.compulsory_insurance_file_asset_id
         and mand.organization_id = p_organization_id
        where v.organization_id = p_organization_id
          and v.client_id = p_client_id
      ), '[]'::jsonb),
      'em_custom_fields', coalesce((
        select jsonb_agg(to_jsonb(f) order by f.sort_order)
        from public.client_accounting_expense_mgmt_custom_fields f
        where f.organization_id = p_organization_id
          and f.client_id = p_client_id
      ), '[]'::jsonb),
      'income_custom_fields', coalesce((
        select jsonb_agg(to_jsonb(inc) order by inc.sort_order)
        from public.client_accounting_income_custom_fields inc
        where inc.organization_id = p_organization_id
          and inc.client_id = p_client_id
      ), '[]'::jsonb),
      'main_business_type', (
        select p.business_type
        from public.client_operational_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_accounting_workspace_facts(uuid, uuid) is
  'Read-only tenant-scoped accounting workspace facts including income custom fields. No secrets decrypted. No business rules.';

revoke all on function public.client_operations_accounting_workspace_facts(uuid, uuid) from public;
revoke all on function public.client_operations_accounting_workspace_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_accounting_workspace_facts(uuid, uuid) to service_role;

create or replace function public.apply_client_accounting_income_custom_field_values(
  p_organization_id uuid,
  p_client_id uuid,
  p_updated_by uuid,
  p_values jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_org uuid;
  rec record;
  v_raw jsonb;
  v_ft text;
  v_opts text[];
  v_text text;
  v_enum text;
  v_bool boolean;
  v_selected jsonb;
  v_arr jsonb;
  v_item text;
  v_patches jsonb := '[]'::jsonb;
  v_updated int := 0;
begin
  if p_organization_id is null or p_client_id is null then
    raise exception 'client_accounting_income_custom_fields: organization_id and client_id are required'
      using errcode = '23514';
  end if;

  select c.organization_id
    into v_client_org
    from public.clients c
   where c.id = p_client_id;

  if v_client_org is null then
    raise exception 'client_accounting_income_custom_fields: client not found'
      using errcode = '23503';
  end if;

  if v_client_org is distinct from p_organization_id then
    raise exception 'client_accounting_income_custom_fields: organization_id must match clients.organization_id'
      using errcode = '23514';
  end if;

  perform 1
    from public.client_accounting_settings s
   where s.organization_id = p_organization_id
     and s.client_id = p_client_id
   for update;

  if not found then
    raise exception 'client_accounting_income_custom_fields: parent client_accounting_settings row required'
      using errcode = '23503';
  end if;

  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    return jsonb_build_object('updated', 0);
  end if;

  perform 1
    from public.client_accounting_income_custom_fields f
   where f.organization_id = p_organization_id
     and f.client_id = p_client_id
     and f.field_key like 'inc_cf_%'
     and p_values ? f.field_key
   for update;

  for rec in
    select f.id, f.field_key, f.label_he, f.field_type, f.options_json,
           f.value_text, f.value_enum, f.value_bool, f.value_selected_json
      from public.client_accounting_income_custom_fields f
     where f.organization_id = p_organization_id
       and f.client_id = p_client_id
       and f.field_key like 'inc_cf_%'
       and p_values ? f.field_key
  loop
    v_raw := p_values -> rec.field_key;
    v_ft := lower(btrim(coalesce(rec.field_type, 'text')));
    if v_ft not in ('text', 'enum_single', 'boolean', 'enum_multi') then
      v_ft := 'text';
    end if;

    v_opts := array[]::text[];
    if rec.options_json is not null then
      if jsonb_typeof(rec.options_json) = 'array' then
        select coalesce(array_agg(btrim(x)), array[]::text[])
          into v_opts
          from jsonb_array_elements_text(rec.options_json) as x
         where btrim(x) <> '';
      end if;
    end if;

    v_text := null;
    v_enum := null;
    v_bool := null;
    v_selected := null;

    if v_ft = 'text' then
      if v_raw is null or v_raw = 'null'::jsonb then
        v_text := null;
      else
        v_text := nullif(btrim(v_raw #>> '{}'), '');
        if v_text is not null and char_length(v_text) > 2000 then
          raise exception 'ערך ארוך מדי לשדה %', rec.label_he using errcode = '22023';
        end if;
      end if;
    elsif v_ft = 'enum_single' then
      if v_raw is null or v_raw = 'null'::jsonb then
        v_enum := null;
      else
        v_enum := nullif(btrim(v_raw #>> '{}'), '');
        if v_enum is not null and not (v_enum = any (v_opts)) then
          raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
        end if;
      end if;
    elsif v_ft = 'enum_multi' then
      if v_raw is null or v_raw = 'null'::jsonb or v_raw = '""'::jsonb then
        v_selected := null;
      elsif jsonb_typeof(v_raw) = 'array' then
        v_arr := v_raw;
        for v_item in select btrim(x) from jsonb_array_elements_text(v_arr) as x
        loop
          if v_item <> '' and not (v_item = any (v_opts)) then
            raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
          end if;
        end loop;
        select coalesce(jsonb_agg(to_jsonb(btrim(x))), '[]'::jsonb)
          into v_selected
          from jsonb_array_elements_text(v_arr) as x
         where btrim(x) <> '';
        if v_selected = '[]'::jsonb then
          v_selected := null;
        end if;
      elsif jsonb_typeof(v_raw) = 'string' then
        begin
          v_arr := (v_raw #>> '{}')::jsonb;
        exception when others then
          raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
        end;
        if jsonb_typeof(v_arr) <> 'array' then
          raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
        end if;
        for v_item in select btrim(x) from jsonb_array_elements_text(v_arr) as x
        loop
          if v_item <> '' and not (v_item = any (v_opts)) then
            raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
          end if;
        end loop;
        select coalesce(jsonb_agg(to_jsonb(btrim(x))), '[]'::jsonb)
          into v_selected
          from jsonb_array_elements_text(v_arr) as x
         where btrim(x) <> '';
        if v_selected = '[]'::jsonb then
          v_selected := null;
        end if;
      else
        raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
      end if;
    else
      if v_raw is null or v_raw = 'null'::jsonb or v_raw = '""'::jsonb then
        v_bool := null;
      elsif jsonb_typeof(v_raw) = 'boolean' then
        v_bool := (v_raw = 'true'::jsonb);
      elsif v_raw #>> '{}' in ('true', 'false') then
        v_bool := (v_raw #>> '{}') = 'true';
      else
        raise exception 'ערך לא חוקי לשדה %', rec.label_he using errcode = '22023';
      end if;
    end if;

    if rec.value_text is not distinct from v_text
       and rec.value_enum is not distinct from v_enum
       and rec.value_bool is not distinct from v_bool
       and rec.value_selected_json is not distinct from v_selected then
      continue;
    end if;

    v_patches := v_patches || jsonb_build_array(jsonb_build_object(
      'id', rec.id,
      'value_text', v_text,
      'value_enum', v_enum,
      'value_bool', v_bool,
      'value_selected_json', v_selected
    ));
  end loop;

  if jsonb_array_length(v_patches) = 0 then
    return jsonb_build_object('updated', 0);
  end if;

  update public.client_accounting_income_custom_fields f
     set value_text = p.value_text,
         value_enum = p.value_enum,
         value_bool = p.value_bool,
         value_selected_json = p.value_selected_json,
         updated_by = p_updated_by
    from jsonb_to_recordset(v_patches) as p(
      id uuid,
      value_text text,
      value_enum text,
      value_bool boolean,
      value_selected_json jsonb
    )
   where f.id = p.id
     and f.organization_id = p_organization_id
     and f.client_id = p_client_id
     and f.field_key like 'inc_cf_%';

  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated', v_updated);
end;
$$;

comment on function public.apply_client_accounting_income_custom_field_values(uuid, uuid, uuid, jsonb) is
  'Atomic tenant-scoped batch apply of income custom field values. Locks parent then fields. Skips unchanged rows. service_role only.';

revoke all on function public.apply_client_accounting_income_custom_field_values(uuid, uuid, uuid, jsonb) from public;
revoke all on function public.apply_client_accounting_income_custom_field_values(uuid, uuid, uuid, jsonb) from anon, authenticated;
grant execute on function public.apply_client_accounting_income_custom_field_values(uuid, uuid, uuid, jsonb) to service_role;

create or replace function public.client_operations_case_workspace_inline_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with
    identity_client as materialized (
      select
        c.id,
        c.display_name,
        c.tax_id,
        c.status,
        c.email,
        c.phone,
        c.address,
        c.city,
        c.notes,
        c.treatment_started_on,
        c.business_opened_on,
        c.ended_at,
        c.created_at,
        c.postal_code
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ),
    identity_profile as materialized (
      select
        p.client_id,
        p.business_type,
        p.payroll_flag,
        p.material_brought_flag,
        p.vat_status,
        p.income_tax_advance_status,
        p.national_insurance_status,
        p.national_insurance_deductions_status,
        p.income_tax_deductions_status,
        p.assigned_handler_user_id,
        p.notes_summary,
        p.salary_data_received_flag,
        p.income_data_received_flag
      from public.client_operational_profiles p
      where p.organization_id = p_organization_id
        and p.client_id = p_client_id
    ),
    identity_tax as materialized (
      select t.*
      from public.client_tax_settings t
      where t.organization_id = p_organization_id
        and t.client_id = p_client_id
    ),
    identity_accounting as materialized (
      select a.*
      from public.client_accounting_settings a
      where a.organization_id = p_organization_id
        and a.client_id = p_client_id
    )
  select case
    when not exists (select 1 from identity_client) then null
    else jsonb_build_object(
      'client', (
        select jsonb_build_object(
          'id', c.id,
          'display_name', c.display_name,
          'tax_id', c.tax_id,
          'status', c.status,
          'email', c.email,
          'phone', c.phone,
          'address', c.address,
          'city', c.city,
          'notes', c.notes,
          'treatment_started_on', c.treatment_started_on,
          'business_opened_on', c.business_opened_on,
          'ended_at', c.ended_at
        )
        from identity_client c
      ),
      'primary_contact', (
        select jsonb_build_object(
          'full_name', x.full_name,
          'email', x.email,
          'phone', x.phone,
          'title', x.title
        )
        from public.client_contacts x
        where x.organization_id = p_organization_id
          and x.client_id = p_client_id
          and x.is_primary = true
        limit 1
      ),
      'profile', (
        select jsonb_build_object(
          'client_id', p.client_id,
          'business_type', p.business_type,
          'payroll_flag', p.payroll_flag,
          'material_brought_flag', p.material_brought_flag,
          'vat_status', p.vat_status,
          'income_tax_advance_status', p.income_tax_advance_status,
          'national_insurance_status', p.national_insurance_status,
          'national_insurance_deductions_status', p.national_insurance_deductions_status,
          'income_tax_deductions_status', p.income_tax_deductions_status,
          'assigned_handler_user_id', p.assigned_handler_user_id,
          'notes_summary', p.notes_summary,
          'salary_data_received_flag', p.salary_data_received_flag,
          'income_data_received_flag', p.income_data_received_flag
        )
        from identity_profile p
      ),
      'tax', jsonb_build_object(
        'profile', (
          select jsonb_build_object(
            'business_type', p.business_type,
            'income_tax_advance_status', p.income_tax_advance_status,
            'income_tax_deductions_status', p.income_tax_deductions_status
          )
          from identity_profile p
        ),
        'tax', (
          select to_jsonb(t)
          from identity_tax t
        ),
        'client', (
          select jsonb_build_object(
            'tax_id', c.tax_id,
            'display_name', c.display_name
          )
          from identity_client c
        )
      ),
      'accounting', jsonb_build_object(
        'parent', (
          select to_jsonb(s)
          from identity_accounting s
        ),
        'expenses', coalesce((
          select jsonb_agg(to_jsonb(e) order by e.sort_order)
          from public.client_accounting_expense_items e
          where e.organization_id = p_organization_id
            and e.client_id = p_client_id
        ), '[]'::jsonb),
        'income_sources', coalesce((
          select jsonb_agg(to_jsonb(i) order by i.sort_order)
          from public.client_accounting_income_sources i
          where i.organization_id = p_organization_id
            and i.client_id = p_client_id
        ), '[]'::jsonb),
        'vehicles', coalesce((
          select jsonb_agg(
            to_jsonb(v) || jsonb_build_object(
              'license_file_name', lic.file_name,
              'comprehensive_insurance_file_name', comp.file_name,
              'compulsory_insurance_file_name', mand.file_name
            )
            order by v.sort_order
          )
          from public.client_accounting_vehicle_fleet v
          left join public.file_assets lic
            on lic.id = v.license_file_asset_id
           and lic.organization_id = p_organization_id
          left join public.file_assets comp
            on comp.id = v.comprehensive_insurance_file_asset_id
           and comp.organization_id = p_organization_id
          left join public.file_assets mand
            on mand.id = v.compulsory_insurance_file_asset_id
           and mand.organization_id = p_organization_id
          where v.organization_id = p_organization_id
            and v.client_id = p_client_id
        ), '[]'::jsonb),
        'em_custom_fields', coalesce((
          select jsonb_agg(to_jsonb(f) order by f.sort_order)
          from public.client_accounting_expense_mgmt_custom_fields f
          where f.organization_id = p_organization_id
            and f.client_id = p_client_id
        ), '[]'::jsonb),
        'income_custom_fields', coalesce((
          select jsonb_agg(to_jsonb(inc) order by inc.sort_order)
          from public.client_accounting_income_custom_fields inc
          where inc.organization_id = p_organization_id
            and inc.client_id = p_client_id
        ), '[]'::jsonb),
        'main_business_type', (
          select p.business_type
          from identity_profile p
        )
      ),
      'payroll', jsonb_build_object(
        'client', (
          select jsonb_build_object(
            'display_name', c.display_name,
            'created_at', c.created_at,
            'city', c.city,
            'address', c.address,
            'postal_code', c.postal_code,
            'phone', c.phone,
            'email', c.email
          )
          from identity_client c
        ),
        'tax', (
          select jsonb_build_object(
            'income_tax_deductions_file_number', t.income_tax_deductions_file_number
          )
          from identity_tax t
        ),
        'accounting', (
          select jsonb_build_object(
            'occupation_field', a.occupation_field
          )
          from identity_accounting a
        ),
        'payroll', (
          select to_jsonb(p)
          from public.client_payroll_profiles p
          where p.organization_id = p_organization_id
            and p.client_id = p_client_id
        )
      ),
      'fees', jsonb_build_object(
        'agreement', (
          select to_jsonb(a)
          from public.client_fee_agreements a
          where a.organization_id = p_organization_id
            and a.client_id = p_client_id
        ),
        'history', coalesce((
          select jsonb_agg(to_jsonb(h) order by h.changed_at desc)
          from (
            select *
            from public.client_fee_price_history h
            where h.organization_id = p_organization_id
              and h.client_id = p_client_id
            order by h.changed_at desc
            limit 400
          ) h
        ), '[]'::jsonb),
        'lines', coalesce((
          select jsonb_agg(to_jsonb(l) order by l.sort_order)
          from public.client_fee_service_lines l
          join public.client_fee_agreements a
            on a.id = l.agreement_id
           and a.organization_id = p_organization_id
           and a.client_id = p_client_id
          where l.organization_id = p_organization_id
        ), '[]'::jsonb)
      ),
      'annual_capital', jsonb_build_object(
        'profiles', coalesce((
          select jsonb_agg(to_jsonb(p))
          from public.client_annual_report_profiles p
          where p.organization_id = p_organization_id
            and p.client_id = p_client_id
        ), '[]'::jsonb),
        'documents', coalesce((
          select jsonb_agg(to_jsonb(d) order by d.sort_order, d.id)
          from public.client_annual_document_rows d
          where d.organization_id = p_organization_id
            and d.client_id = p_client_id
        ), '[]'::jsonb),
        'submissions', coalesce((
          select jsonb_agg(to_jsonb(s) order by s.sort_order, s.tax_year desc)
          from public.client_annual_submission_rows s
          where s.organization_id = p_organization_id
            and s.client_id = p_client_id
        ), '[]'::jsonb),
        'file_assets', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', a.id,
            'file_name', a.file_name,
            'mime_type', a.mime_type,
            'created_at', a.created_at
          ))
          from public.file_assets a
          where a.organization_id = p_organization_id
            and a.id in (
              select d.file_asset_id
              from public.client_annual_document_rows d
              where d.organization_id = p_organization_id
                and d.client_id = p_client_id
                and d.file_asset_id is not null
              union
              select s.file_asset_id
              from public.client_annual_submission_rows s
              where s.organization_id = p_organization_id
                and s.client_id = p_client_id
                and s.file_asset_id is not null
            )
        ), '[]'::jsonb)
      ),
      'documents', jsonb_build_object(
        'profile', (
          select jsonb_build_object(
            'read_model_version', p.read_model_version,
            'open_folder_id', p.open_folder_id
          )
          from public.client_document_profiles p
          where p.organization_id = p_organization_id
            and p.client_id = p_client_id
        ),
        'folders', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', f.id,
            'system_key', f.system_key,
            'name_he', f.name_he,
            'sort_order', f.sort_order,
            'updated_at', f.updated_at,
            'archived_at', f.archived_at
          ) order by f.sort_order, f.id)
          from public.client_document_folders f
          where f.organization_id = p_organization_id
            and f.client_id = p_client_id
            and f.archived_at is null
        ), '[]'::jsonb),
        'documents', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', d.id,
            'folder_id', d.folder_id,
            'file_asset_id', d.file_asset_id,
            'display_label_he', d.display_label_he,
            'created_at', d.created_at,
            'updated_at', d.updated_at,
            'evidence_kind', d.evidence_kind,
            'reporting_period_key', d.reporting_period_key,
            'file_name', a.file_name
          ) order by d.created_at desc)
          from public.client_documents d
          left join public.file_assets a
            on a.id = d.file_asset_id
           and a.organization_id = p_organization_id
          where d.organization_id = p_organization_id
            and d.client_id = p_client_id
            and d.deleted_at is null
        ), '[]'::jsonb)
      ),
      'business_profile', jsonb_build_object(
        'accounting', (
          select jsonb_build_object(
            'business_domain', a.business_domain,
            'business_activity_description', a.business_activity_description,
            'business_address', a.business_address,
            'private_address', a.private_address,
            'business_operation_mode', a.business_operation_mode,
            'primary_customer_type', a.primary_customer_type,
            'is_seasonal_business', a.is_seasonal_business,
            'peak_months', a.peak_months,
            'business_close_date', a.business_close_date,
            'has_business_vehicles', a.has_business_vehicles,
            'version', a.version
          )
          from identity_accounting a
        ),
        'client', (
          select jsonb_build_object(
            'business_opened_on', c.business_opened_on,
            'ended_at', c.ended_at
          )
          from identity_client c
        )
      ),
      'obligations', jsonb_build_object(
        'obligations', coalesce((
          select jsonb_agg(to_jsonb(o) order by o.due_date)
          from public.client_obligations o
          where o.organization_id = p_organization_id
            and o.client_id = p_client_id
            and o.is_active = true
        ), '[]'::jsonb),
        'tax', (
          select jsonb_build_object(
            'national_insurance_type', t.national_insurance_type,
            'national_insurance_monthly_amount', t.national_insurance_monthly_amount,
            'national_insurance_deductions_file_number', t.national_insurance_deductions_file_number,
            'income_tax_deductions_enabled', t.income_tax_deductions_enabled,
            'income_tax_deductions_file_number', t.income_tax_deductions_file_number,
            'income_tax_deductions_frequency', t.income_tax_deductions_frequency,
            'income_tax_deductions_handling', t.income_tax_deductions_handling,
            'vat_frequency', t.vat_frequency,
            'income_tax_advance_enabled', t.income_tax_advance_enabled,
            'national_insurance_standing_order_until', t.national_insurance_standing_order_until
          )
          from identity_tax t
        ),
        'profile', (
          select jsonb_build_object(
            'material_brought_flag', p.material_brought_flag,
            'salary_data_received_flag', p.salary_data_received_flag,
            'income_data_received_flag', p.income_data_received_flag
          )
          from identity_profile p
        ),
        'payroll_period_state', coalesce((
          select jsonb_agg(to_jsonb(w))
          from public.client_payroll_period_state w
          where w.organization_id = p_organization_id
            and w.client_id = p_client_id
        ), '[]'::jsonb),
        'ni_deductions_period', coalesce((
          select jsonb_agg(to_jsonb(n))
          from public.client_ni_deductions_period n
          where n.organization_id = p_organization_id
            and n.client_id = p_client_id
        ), '[]'::jsonb)
      ),
      'tasks', jsonb_build_object(
        'tasks', coalesce((
          select jsonb_agg(to_jsonb(t) order by t.priority_score desc, t.due_at)
          from public.client_tasks t
          where t.organization_id = p_organization_id
            and t.client_id = p_client_id
        ), '[]'::jsonb),
        'client', (
          select jsonb_build_object('display_name', c.display_name)
          from identity_client c
        )
      )
    )
  end;
$$;

comment on function public.client_operations_case_workspace_inline_facts(uuid, uuid) is
  'Read-only tenant-scoped case workspace raw bags, inlined in one SQL statement. No nested 240-family calls, no business rules, no payment-card decrypt, no Country Pack, no Work Engine, no DocFlow.';

revoke all on function public.client_operations_case_workspace_inline_facts(uuid, uuid) from public;
revoke all on function public.client_operations_case_workspace_inline_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_case_workspace_inline_facts(uuid, uuid) to service_role;
