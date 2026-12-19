-- PERF-05: one transaction for self-employed NI month handling (ביטוח לאומי עצמאים).
-- Persistence + required audit only. Inheritance / standing-order meaning stay in TypeScript.
-- Country Pack legal dates are not computed here. Accounting Base is not written.
-- SECURITY DEFINER, service_role only, search_path=public.
-- Additive. Does not alter 209 table shape. Do not apply until owner review.

create or replace function public.apply_self_employed_ni_month_atomic(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_period_key text,
  p_handling_method text,
  p_confirm_resolution boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
  v_method text;
  v_ni_type text;
  v_standing text;
  v_existing text;
  v_changed boolean := false;
  v_ob_id uuid;
  v_ob_status text;
  v_ob_due date;
  v_ob_reported timestamptz;
  v_ob_docflow timestamptz;
  v_obligation_updated boolean := false;
  v_storage date;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  v_period := nullif(btrim(coalesce(p_period_key, '')), '');
  if v_period is null or v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'operational_period_key must be YYYY-MM' using errcode = '22023';
  end if;

  v_method := nullif(btrim(coalesce(p_handling_method, '')), '');
  if v_method is null or v_method not in ('standing_order', 'client_pays', 'manual_monthly') then
    raise exception 'handling_method is required' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from public.organization_memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_actor_user_id
       and m.status = 'active'
  ) then
    raise exception 'user is not an active member of organization' using errcode = '42501';
  end if;

  if not exists (
    select 1
      from public.clients c
     where c.id = p_client_id
       and c.organization_id = p_organization_id
       and coalesce(c.is_archived, false) = false
     for update
  ) then
    raise exception 'client not found' using errcode = '42501';
  end if;

  select t.national_insurance_type, t.national_insurance_standing_order_until
    into v_ni_type, v_standing
    from public.client_tax_settings t
   where t.organization_id = p_organization_id
     and t.client_id = p_client_id;

  if lower(btrim(coalesce(v_ni_type, ''))) <> 'yes' then
    raise exception 'self-employed national insurance is not applicable' using errcode = '22023';
  end if;

  select s.handling_method
    into v_existing
    from public.client_operations_self_employed_ni_month_settings s
   where s.organization_id = p_organization_id
     and s.client_id = p_client_id
     and s.period_key = v_period;

  if v_existing is not distinct from v_method then
    v_changed := false;
  else
    insert into public.client_operations_self_employed_ni_month_settings (
      organization_id, client_id, period_key, handling_method, updated_by, updated_at
    ) values (
      p_organization_id, p_client_id, v_period, v_method, p_actor_user_id, clock_timestamp()
    )
    on conflict (organization_id, client_id, period_key) do update
      set handling_method = excluded.handling_method,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at;
    v_changed := true;

    insert into public.audit_log (
      organization_id,
      actor_user_id,
      module_code,
      entity_type,
      entity_id,
      action,
      payload_json
    ) values (
      p_organization_id,
      p_actor_user_id,
      'client-operations',
      'client_operations_self_employed_ni_month_setting',
      p_client_id::text,
      'client_operations.ni_handling_method.set',
      jsonb_build_object(
        'client_id', p_client_id,
        'operational_period_key', v_period,
        'previous_handling_method', v_existing,
        'handling_method', v_method,
        'handling_method_source', 'explicit',
        'provenance', 'office_recorded',
        'bank_verified', false,
        'authority_verified', false,
        'statutory_deadline', false
      )
    );
  end if;

  if coalesce(p_confirm_resolution, false)
     and v_method = 'manual_monthly' then
    select o.id, o.status, o.due_date, o.last_reported_at, o.docflow_message_sent_at
      into v_ob_id, v_ob_status, v_ob_due, v_ob_reported, v_ob_docflow
      from public.client_obligations o
     where o.organization_id = p_organization_id
       and o.client_id = p_client_id
       and o.obligation_type = 'national_insurance_self_employed_payment'
       and o.period_key = v_period
     for update;

    if v_ob_status is null or v_ob_status not in ('paid_on_time', 'paid_late', 'reported_and_paid', 'not_relevant') then
      v_storage := (date_trunc('month', (v_period || '-01')::date) + interval '1 month - 1 day')::date;
      insert into public.client_obligations (
        organization_id,
        client_id,
        obligation_type,
        period_key,
        due_date,
        status,
        blocking_reason,
        docflow_message_sent_at,
        last_reported_at,
        related_module,
        is_active,
        closed_at,
        updated_at
      ) values (
        p_organization_id,
        p_client_id,
        'national_insurance_self_employed_payment',
        v_period,
        coalesce(v_ob_due, v_storage),
        'paid_on_time',
        null,
        v_ob_docflow,
        v_ob_reported,
        'tax',
        true,
        null,
        clock_timestamp()
      )
      on conflict (organization_id, client_id, obligation_type, period_key) do update
        set status = 'paid_on_time',
            blocking_reason = null,
            is_active = true,
            closed_at = null,
            due_date = coalesce(public.client_obligations.due_date, excluded.due_date),
            updated_at = excluded.updated_at;
      v_obligation_updated := true;

      insert into public.audit_log (
        organization_id,
        actor_user_id,
        module_code,
        entity_type,
        entity_id,
        action,
        payload_json
      ) values (
        p_organization_id,
        p_actor_user_id,
        'client-operations',
        'client_obligations',
        p_client_id::text,
        'client_operations.ni_manual_resolution.set',
        jsonb_build_object(
          'client_id', p_client_id,
          'operational_period_key', v_period,
          'status', 'paid_on_time',
          'provenance', 'office_recorded_manual_resolution',
          'bank_verified', false,
          'authority_verified', false,
          'statutory_deadline', false
        )
      );
    end if;
  end if;

  return jsonb_build_object(
    'changed', v_changed,
    'previous_handling_method', v_existing,
    'standing_order_until', v_standing,
    'national_insurance_type', v_ni_type,
    'obligation_updated', v_obligation_updated
  );
end;
$$;

revoke all on function public.apply_self_employed_ni_month_atomic(uuid, uuid, uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.apply_self_employed_ni_month_atomic(uuid, uuid, uuid, text, text, boolean)
  to service_role;
