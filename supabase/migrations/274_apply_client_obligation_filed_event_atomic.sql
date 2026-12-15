-- PERF-08: one plpgsql transaction for filing a client obligation and
-- persisting the durable Work Engine pending-mapping event.
-- Mapping / work_item creation stays scheduler-owned.
--
-- Additive. No backfill. Does NOT modify 214, 215, or 264.
-- Do not apply until owner review.
--
-- Tenant isolation / RLS / RBAC:
--   Writes: named command via security-definer RPC, EXECUTE service_role only,
--   after client-operations edit + assertCanAccessClientFromContext.
--   Wrapper RPCs require active organization membership and clients.organization_id
--   match. work_events.client_id is constrained to the same org.
--
-- Atomicity:
--   Existing 214 / 215 run in this transaction, then work_events insert
--   (accepted / accepted_pending_mapping). Any exception rolls the filing back.
--   Persist failure cannot leave a filed obligation without an event.

create or replace function public.persist_pending_work_event_from_envelope(
  p_organization_id uuid,
  p_client_id uuid,
  p_work_event jsonb,
  p_payload_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_we jsonb := p_work_event;
  v_event_id uuid;
  v_event_type text;
  v_period_key text;
  v_source_entity_id text;
  v_source_entity_type text;
  v_source_module text;
  v_schema_version integer;
  v_emitted_by_type text;
  v_payload jsonb;
  v_dedup text;
  v_work_event_id uuid;
  v_already boolean := false;
  v_inserted boolean := false;
begin
  if v_we is null or jsonb_typeof(v_we) <> 'object' then
    raise exception 'work_event envelope required' using errcode = '22023';
  end if;

  v_event_id := nullif(v_we->>'event_id', '')::uuid;
  v_event_type := nullif(trim(both from coalesce(v_we->>'event_type', '')), '');
  v_period_key := nullif(trim(both from coalesce(v_we->>'period_key', '')), '');
  v_source_entity_id := nullif(trim(both from coalesce(v_we->>'source_entity_id', '')), '');
  v_source_entity_type := coalesce(
    nullif(trim(both from coalesce(v_we->>'source_entity_type', '')), ''),
    'client_obligation'
  );
  v_source_module := coalesce(
    nullif(trim(both from coalesce(v_we->>'source_module', '')), ''),
    'client_obligations'
  );
  v_schema_version := coalesce((v_we->>'schema_version')::int, 1);
  v_emitted_by_type := coalesce(nullif(trim(both from coalesce(v_we->>'emitted_by_type', '')), ''), 'system');
  v_payload := coalesce(v_we->'payload', '{}'::jsonb);
  if p_payload_patch is not null and jsonb_typeof(p_payload_patch) = 'object' then
    v_payload := v_payload || p_payload_patch;
  end if;
  v_dedup := nullif(trim(both from coalesce(v_we->>'idempotency_key', '')), '');

  if v_event_id is null
     or v_event_type is distinct from 'client_operations.obligation_filed'
     or v_period_key is null
     or v_source_entity_id is null
     or v_dedup is null
     or v_source_module is distinct from 'client_obligations'
     or v_source_entity_type is distinct from 'client_obligation'
     or v_emitted_by_type not in ('system', 'rule')
     or v_schema_version < 1
  then
    raise exception 'work_event envelope invalid' using errcode = '22023';
  end if;

  select e.id
    into v_work_event_id
  from public.work_events e
  where e.org_id = p_organization_id
    and (
      e.event_id = v_event_id
      or (e.source_module = v_source_module and e.idempotency_key = v_dedup)
    )
  limit 1;

  if v_work_event_id is not null then
    v_already := true;
  else
    begin
      insert into public.work_events (
        event_id,
        org_id,
        direction,
        source_module,
        source_entity_type,
        source_entity_id,
        event_type,
        client_id,
        period_key,
        work_item_id,
        occurred_at,
        emitted_by_type,
        emitted_by_id,
        schema_version,
        idempotency_key,
        payload,
        processing_status,
        processing_outcome,
        processing_error
      ) values (
        v_event_id,
        p_organization_id,
        'inbound',
        v_source_module,
        v_source_entity_type,
        v_source_entity_id,
        v_event_type,
        p_client_id,
        v_period_key,
        null,
        now(),
        v_emitted_by_type,
        null,
        v_schema_version,
        v_dedup,
        case when jsonb_typeof(v_payload) = 'object' then v_payload else '{}'::jsonb end,
        'accepted',
        'accepted_pending_mapping',
        null
      )
      returning id into v_work_event_id;
      v_inserted := true;
    exception
      when unique_violation then
        select e.id
          into v_work_event_id
        from public.work_events e
        where e.org_id = p_organization_id
          and (
            e.event_id = v_event_id
            or (e.source_module = v_source_module and e.idempotency_key = v_dedup)
          )
        limit 1;
        if v_work_event_id is null then
          raise;
        end if;
        v_already := true;
    end;
  end if;

  return jsonb_build_object(
    'work_event_id', v_work_event_id,
    'work_event_already_existed', v_already,
    'work_event_inserted', v_inserted
  );
end;
$$;

comment on function public.persist_pending_work_event_from_envelope(uuid, uuid, jsonb, jsonb) is
  'PERF-08 internal: persist accepted_pending_mapping work_events row. Not an API command.';

revoke all on function public.persist_pending_work_event_from_envelope(uuid, uuid, jsonb, jsonb) from public;
revoke all on function public.persist_pending_work_event_from_envelope(uuid, uuid, jsonb, jsonb) from anon, authenticated, service_role;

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
  'PERF-08. Atomic VAT file (214) + pending Work Engine persist. service_role named-command only. Do not apply until owner review.';

revoke all on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from public;
revoke all on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from anon, authenticated;
grant execute on function public.file_client_operations_period_vat_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) to service_role;

create or replace function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event(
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

  v_result := public.file_client_operations_period_income_tax_advance_obligation(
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

comment on function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) is
  'PERF-08. Atomic income-tax advance file (215) + pending Work Engine persist. service_role named-command only. Do not apply until owner review.';

revoke all on function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from public;
revoke all on function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) from anon, authenticated;
grant execute on function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event(
  uuid, uuid, uuid, text, text, date, uuid, date, timestamptz, boolean, text, text, jsonb
) to service_role;

create or replace function public.mark_client_obligation_reported_with_filed_event(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_obligation_id uuid,
  p_expected_status text,
  p_next_status text,
  p_now timestamptz,
  p_work_event jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_next text := btrim(coalesce(p_next_status, ''));
  v_expected text := btrim(coalesce(p_expected_status, ''));
  v_row public.client_obligations%rowtype;
  v_n int;
  v_we jsonb;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null or p_obligation_id is null then
    raise exception 'organization_id, actor_user_id, client_id and obligation_id required' using errcode = '22023';
  end if;

  if v_next not in ('reported', 'reported_late') then
    raise exception 'next_status invalid' using errcode = '22023';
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
    raise exception 'OBLIGATION_FILING_TENANT_MISMATCH' using errcode = 'P0001';
  end if;

  select *
    into v_row
  from public.client_obligations
  where id = p_obligation_id
    and organization_id = p_organization_id
    and client_id = p_client_id
  for update;

  if not found then
    raise exception 'obligation not found' using errcode = 'P0001';
  end if;

  if v_row.is_active is false then
    raise exception 'obligation is not ready to report' using errcode = 'P0001';
  end if;

  if v_expected <> '' and coalesce(v_row.status, '') is distinct from v_expected then
    raise exception 'OBLIGATION_FILING_NOT_RECORDED' using errcode = 'P0001';
  end if;

  update public.client_obligations
     set status = v_next,
         last_reported_at = v_now,
         updated_at = v_now
   where id = p_obligation_id
     and organization_id = p_organization_id
     and client_id = p_client_id
     and status is not distinct from v_row.status;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'OBLIGATION_FILING_NOT_RECORDED' using errcode = 'P0001';
  end if;

  v_we := public.persist_pending_work_event_from_envelope(
    p_organization_id,
    p_client_id,
    p_work_event,
    jsonb_build_object('obligation_id', p_obligation_id::text)
  );

  return jsonb_build_object(
    'obligation_id', p_obligation_id,
    'filed', true,
    'previous_status', v_row.status,
    'status', v_next
  ) || coalesce(v_we, '{}'::jsonb);
end;
$$;

comment on function public.mark_client_obligation_reported_with_filed_event(
  uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb
) is
  'PERF-08. Atomic mark-reported + pending Work Engine persist. service_role named-command only. Do not apply until owner review.';

revoke all on function public.mark_client_obligation_reported_with_filed_event(
  uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb
) from public;
revoke all on function public.mark_client_obligation_reported_with_filed_event(
  uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb
) from anon, authenticated;
grant execute on function public.mark_client_obligation_reported_with_filed_event(
  uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb
) to service_role;

create or replace function public.file_client_operations_period_exempt_declaration_with_filed_event(
  p_organization_id uuid,
  p_client_id uuid,
  p_actor_user_id uuid,
  p_period_key text,
  p_operational_period_key text,
  p_obligation_id uuid,
  p_alias_period_keys text[],
  p_report_date date,
  p_now timestamptz,
  p_work_event jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_report_date date := coalesce(p_report_date, (timezone('Asia/Jerusalem', v_now))::date);
  v_period_key text := btrim(coalesce(p_period_key, ''));
  v_keys text[] := coalesce(p_alias_period_keys, array[]::text[]);
  v_row public.client_obligations%rowtype;
  v_has boolean := false;
  v_created boolean := false;
  v_filed boolean := false;
  v_n int;
  v_canonical text;
  v_source text;
  v_we jsonb;
  v_env jsonb := p_work_event;
  v_prev_status text;
  v_prev_active boolean;
  v_prev_reported date;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null or v_period_key = '' then
    raise exception 'organization_id, actor_user_id, client_id and period_key required' using errcode = '22023';
  end if;

  if array_length(v_keys, 1) is null then
    v_keys := array[v_period_key];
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
    raise exception 'OBLIGATION_FILING_TENANT_MISMATCH' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_organization_id::text || ':' || p_client_id::text || ':exempt_filed:' || v_period_key, 0)
  );

  if p_obligation_id is not null then
    select *
      into v_row
    from public.client_obligations
    where id = p_obligation_id
      and organization_id = p_organization_id
      and client_id = p_client_id
    for update;
    if not found then
      raise exception 'obligation not found' using errcode = 'P0001';
    end if;
    if not (
      v_row.obligation_type in ('exempt_declaration', 'osek_patur_declaration')
      or (v_row.obligation_type = 'vat_report' and v_row.period_key = any(v_keys))
    ) then
      raise exception 'VAT_PERIOD_NOT_FILEABLE' using errcode = 'P0001';
    end if;
    v_has := true;
  else
    select *
      into v_row
    from public.client_obligations
    where organization_id = p_organization_id
      and client_id = p_client_id
      and obligation_type in ('exempt_declaration', 'osek_patur_declaration', 'vat_report')
      and period_key = any(v_keys)
    order by
      case when coalesce(status, '') in ('reported', 'reported_late', 'reported_and_paid', 'paid_on_time', 'paid_late')
        then 0 else 1 end,
      case obligation_type
        when 'exempt_declaration' then 0
        when 'osek_patur_declaration' then 1
        else 2
      end
    limit 1
    for update;
    v_has := found;
  end if;

  if v_has then
    if coalesce(v_row.status, '') in ('reported', 'reported_late', 'reported_and_paid', 'paid_on_time', 'paid_late') then
      return jsonb_build_object(
        'obligation_id', v_row.id,
        'period_key', v_row.period_key,
        'obligation_type', v_row.obligation_type,
        'created', false,
        'filed', false,
        'paid', false,
        'previous_status', v_row.status,
        'previous_is_active', v_row.is_active,
        'previous_last_reported_at', v_row.last_reported_at,
        'work_event_id', null,
        'work_event_already_existed', false,
        'work_event_inserted', false
      );
    end if;

    if p_obligation_id is null
       and v_row.obligation_type is distinct from 'exempt_declaration'
       and v_row.obligation_type is distinct from 'osek_patur_declaration'
    then
      v_has := false;
    end if;
  end if;

  if v_has then
    v_prev_status := v_row.status;
    v_prev_active := v_row.is_active;
    v_prev_reported := v_row.last_reported_at;
    update public.client_obligations
       set status = 'reported',
           last_reported_at = v_report_date,
           blocking_reason = null,
           is_active = true,
           closed_at = null,
           updated_at = v_now
     where id = v_row.id
       and organization_id = p_organization_id
       and client_id = p_client_id
       and status is not distinct from v_row.status;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'OBLIGATION_FILING_NOT_RECORDED' using errcode = 'P0001';
    end if;
    v_filed := true;
  else
    begin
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
        'exempt_declaration',
        v_period_key,
        null,
        'reported',
        null,
        null,
        v_report_date,
        'vat',
        true,
        null,
        v_now
      )
      returning * into v_row;
      v_created := true;
      v_filed := true;
    exception
      when unique_violation then
        select *
          into v_row
        from public.client_obligations
        where organization_id = p_organization_id
          and client_id = p_client_id
          and obligation_type = 'exempt_declaration'
          and period_key = v_period_key
        for update;
        if not found then
          raise;
        end if;
        if coalesce(v_row.status, '') in ('reported', 'reported_late', 'reported_and_paid', 'paid_on_time', 'paid_late') then
          v_filed := false;
        else
          v_prev_status := v_row.status;
          v_prev_active := v_row.is_active;
          v_prev_reported := v_row.last_reported_at;
          update public.client_obligations
             set status = 'reported',
                 last_reported_at = v_report_date,
                 blocking_reason = null,
                 is_active = true,
                 closed_at = null,
                 updated_at = v_now
           where id = v_row.id
             and organization_id = p_organization_id
             and client_id = p_client_id;
          get diagnostics v_n = row_count;
          if v_n <> 1 then
            raise exception 'OBLIGATION_FILING_NOT_RECORDED' using errcode = 'P0001';
          end if;
          v_filed := true;
        end if;
    end;
  end if;

  if v_filed then
    v_canonical := v_row.obligation_type || '::' || v_row.period_key;
    v_source := p_client_id::text || '::' || v_canonical || '::filed';
    v_env := coalesce(v_env, '{}'::jsonb) || jsonb_build_object(
      'source_entity_id', v_source,
      'period_key', v_row.period_key,
      'idempotency_key', v_source || '|client_operations.obligation_filed|' || v_row.period_key
    );
    v_we := public.persist_pending_work_event_from_envelope(
      p_organization_id,
      p_client_id,
      v_env,
      jsonb_build_object(
        'obligation_id', v_row.id::text,
        'obligation_type', v_row.obligation_type,
        'canonical_id', v_canonical
      )
    );
    return jsonb_build_object(
      'obligation_id', v_row.id,
      'period_key', v_row.period_key,
      'obligation_type', v_row.obligation_type,
      'created', v_created,
      'filed', true,
      'paid', false,
      'previous_status', v_prev_status,
      'previous_is_active', v_prev_active,
      'previous_last_reported_at', v_prev_reported
    ) || coalesce(v_we, '{}'::jsonb);
  end if;

  return jsonb_build_object(
    'obligation_id', v_row.id,
    'period_key', v_row.period_key,
    'obligation_type', v_row.obligation_type,
    'created', false,
    'filed', false,
    'paid', false,
    'previous_status', v_row.status,
    'previous_is_active', v_row.is_active,
    'previous_last_reported_at', v_row.last_reported_at,
    'work_event_id', null,
    'work_event_already_existed', false,
    'work_event_inserted', false
  );
end;
$$;

comment on function public.file_client_operations_period_exempt_declaration_with_filed_event(
  uuid, uuid, uuid, text, text, uuid, text[], date, timestamptz, jsonb
) is
  'PERF-08. Atomic פטור declaration file + pending Work Engine persist. service_role named-command only. Do not apply until owner review.';

revoke all on function public.file_client_operations_period_exempt_declaration_with_filed_event(
  uuid, uuid, uuid, text, text, uuid, text[], date, timestamptz, jsonb
) from public;
revoke all on function public.file_client_operations_period_exempt_declaration_with_filed_event(
  uuid, uuid, uuid, text, text, uuid, text[], date, timestamptz, jsonb
) from anon, authenticated;
grant execute on function public.file_client_operations_period_exempt_declaration_with_filed_event(
  uuid, uuid, uuid, text, text, uuid, text[], date, timestamptz, jsonb
) to service_role;
