-- PERF-06: additive VAT file + work event + required audit in one transaction.
-- Does NOT replace 274. Production API keeps calling
-- file_client_operations_period_vat_obligation_with_filed_event (no SQL audit).
-- New API calls file_client_operations_period_vat_obligation_filed_audit.
-- Restores the 274 wrapper if an earlier 291 draft replaced it.
-- Does not edit 214. service_role only.

create or replace function public.file_client_operations_period_vat_obligation_with_filed_event(
  p_organization_id uuid,
  p_client_id uuid,
  p_actor_user_id uuid,
  p_period_key text,
  p_operational_period_key text,
  p_due_date date,
  p_obligation_id uuid,
  p_report_date date,
  p_now timestamptz,
  p_pay boolean,
  p_canonical_id text,
  p_payment_classification text,
  p_work_event jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_we jsonb;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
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

  v_result := public.file_client_operations_period_vat_obligation(
    p_organization_id,
    p_client_id,
    p_actor_user_id,
    p_period_key,
    p_operational_period_key,
    p_due_date,
    p_obligation_id,
    p_report_date,
    p_now,
    p_pay,
    p_canonical_id,
    p_payment_classification
  );

  if coalesce((v_result->>'filed')::boolean, false) then
    v_we := public.persist_pending_work_event_from_envelope(
      p_organization_id,
      p_client_id,
      p_work_event,
      jsonb_build_object('obligation_id', v_result->>'obligation_id')
    );
    return coalesce(v_result, '{}'::jsonb) || coalesce(v_we, '{}'::jsonb);
  end if;

  return coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
    'work_event_id', null,
    'work_event_already_existed', false,
    'work_event_inserted', false
  );
end;
$$;

comment on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) is
  'PERF-08. Atomic VAT file (214) + pending Work Engine persist. No audit_log. Production API writeAudit stays in TypeScript.';

revoke all on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from public;
revoke all on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from anon, authenticated;
grant execute on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) to service_role;

create or replace function public.file_client_operations_period_vat_obligation_filed_audit(
  p_organization_id uuid,
  p_client_id uuid,
  p_actor_user_id uuid,
  p_period_key text,
  p_operational_period_key text,
  p_due_date date,
  p_obligation_id uuid,
  p_report_date date,
  p_now timestamptz,
  p_pay boolean,
  p_canonical_id text,
  p_payment_classification text,
  p_work_event jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_audit_rows integer := 0;
begin
  v_result := public.file_client_operations_period_vat_obligation_with_filed_event(
    p_organization_id,
    p_client_id,
    p_actor_user_id,
    p_period_key,
    p_operational_period_key,
    p_due_date,
    p_obligation_id,
    p_report_date,
    p_now,
    p_pay,
    p_canonical_id,
    p_payment_classification,
    p_work_event
  );

  -- Audit follows 214 OCC: insert only when this call actually filed.
  -- Do not lifetime-dedupe by entity_id+action: unfile then re-file is a new state change.
  -- Retry of an already-filed obligation returns filed=false and writes no audit.
  if coalesce((v_result->>'filed')::boolean, false) then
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
      v_result->>'obligation_id',
      'client_operations.period_vat_obligation.filed',
      jsonb_build_object(
        'client_id', p_client_id,
        'operational_period_key', p_operational_period_key,
        'period_key', coalesce(v_result->>'period_key', p_period_key),
        'created', coalesce((v_result->>'created')::boolean, false),
        'paid', coalesce((v_result->>'paid')::boolean, false),
        'previous_status', v_result->'previous_status',
        'previous_is_active', v_result->'previous_is_active'
      )
    );
    get diagnostics v_audit_rows = row_count;
    return coalesce(v_result, '{}'::jsonb) || jsonb_build_object('audited', v_audit_rows > 0);
  end if;

  return coalesce(v_result, '{}'::jsonb) || jsonb_build_object('audited', false);
end;
$$;

comment on function public.file_client_operations_period_vat_obligation_filed_audit(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) is
  'PERF-06. Additive. 274 file+work_event plus required audit_log in one transaction. audited=true only if this call inserted audit_log. New API only. service_role named-command only.';

revoke all on function public.file_client_operations_period_vat_obligation_filed_audit(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from public;
revoke all on function public.file_client_operations_period_vat_obligation_filed_audit(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from anon, authenticated;
grant execute on function public.file_client_operations_period_vat_obligation_filed_audit(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) to service_role;
