-- BUG-014: one plpgsql transaction for annual/capital document write + OCC bump + Work Engine persist.
-- Persistence only. Command validation, RBAC, and missing-docs meaning stay in the API.
-- Mapping / work_item creation stays on the existing scheduler (reprocessPendingWorkEventsForOrg).
-- Additive. No backfill. Do not apply until owner review.
--
-- Tenant isolation / RLS / RBAC:
--   Writes: named commands via security-definer RPC, EXECUTE service_role only,
--   after client-operations edit + assertCanAccessClientFromContext.
--   RPC requires active organization membership and clients.organization_id match.
--   work_events.org_id / client_id are taken from RPC arguments, never from client JSON.
--   File attach verifies file_assets.organization_id.
--
-- Atomicity:
--   SELECT FOR UPDATE on the profile, then expected_version, then the document mutation,
--   then work_events (accepted_pending_mapping) if still missing documents, then version bump.
--   Any exception rolls the whole command back. No retract. No partial document row.

create or replace function public.apply_annual_document_command_atomic(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_tab_scope text,
  p_expected_version integer,
  p_mutation jsonb,
  p_work_event jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope text;
  v_kind text;
  v_set jsonb;
  v_row jsonb;
  v_row_id uuid;
  v_n int;
  v_applied boolean := false;
  v_version int;
  v_next_version int;
  v_missing boolean;
  v_we jsonb;
  v_event_id uuid;
  v_event_type text;
  v_period_key text;
  v_source_entity_id text;
  v_source_entity_type text;
  v_source_module text;
  v_schema_version int;
  v_emitted_by_type text;
  v_payload jsonb;
  v_dedup text;
  v_work_event_id uuid;
  v_already boolean := false;
  v_inserted boolean := false;
  v_file uuid;
  v_require_custom boolean;
  v_require_file boolean;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  v_scope := nullif(trim(both from coalesce(p_tab_scope, '')), '');
  if v_scope is null or v_scope not in ('annual_report', 'capital_declaration') then
    raise exception 'invalid tab_scope' using errcode = '22023';
  end if;

  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'expected_version required' using errcode = '22023';
  end if;

  if p_mutation is null or jsonb_typeof(p_mutation) <> 'object' then
    raise exception 'mutation required' using errcode = '22023';
  end if;

  v_kind := nullif(trim(both from coalesce(p_mutation->>'kind', '')), '');
  if v_kind is null or v_kind not in (
    'insert_document_row',
    'update_document_row',
    'delete_document_row',
    'insert_submission_row',
    'update_submission_row',
    'delete_submission_row',
    'update_profile',
    'bump_only'
  ) then
    raise exception 'invalid mutation kind' using errcode = '22023';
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
    raise exception 'ANNUAL_DOCUMENT_TENANT_MISMATCH' using errcode = 'P0001';
  end if;

  select p.read_model_version
    into v_version
  from public.client_annual_report_profiles p
  where p.organization_id = p_organization_id
    and p.client_id = p_client_id
    and p.tab_scope = v_scope
  for update;

  if v_version is null then
    raise exception 'annual profile not found' using errcode = '22023';
  end if;

  if v_version is distinct from p_expected_version then
    raise exception 'ANNUAL_DOCUMENT_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  if v_kind = 'insert_document_row' then
    v_row := coalesce(p_mutation->'row', '{}'::jsonb);
    if nullif(v_row->>'file_asset_id', '') is not null then
      v_file := (v_row->>'file_asset_id')::uuid;
      if not exists (
        select 1
        from public.file_assets f
        where f.id = v_file
          and f.organization_id = p_organization_id
      ) then
        raise exception 'file_asset not in organization' using errcode = '42501';
      end if;
    end if;
    insert into public.client_annual_document_rows (
      organization_id,
      client_id,
      tab_scope,
      source_type,
      system_key,
      document_name_he,
      description_he,
      required,
      include_in_client_list,
      sort_order,
      received,
      row_note,
      file_asset_id,
      tax_year
    ) values (
      p_organization_id,
      p_client_id,
      v_scope,
      coalesce(nullif(trim(both from coalesce(v_row->>'source_type', '')), ''), 'custom'),
      nullif(v_row->>'system_key', ''),
      nullif(trim(both from coalesce(v_row->>'document_name_he', '')), ''),
      nullif(v_row->>'description_he', ''),
      coalesce((v_row->>'required')::boolean, false),
      coalesce((v_row->>'include_in_client_list')::boolean, false),
      coalesce((v_row->>'sort_order')::int, 9990),
      coalesce((v_row->>'received')::boolean, false),
      nullif(v_row->>'row_note', ''),
      nullif(v_row->>'file_asset_id', '')::uuid,
      (v_row->>'tax_year')::int
    );
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'insert document row failed' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'update_document_row' then
    v_row_id := nullif(p_mutation->>'row_id', '')::uuid;
    v_set := coalesce(p_mutation->'set', '{}'::jsonb);
    v_require_custom := coalesce((p_mutation->>'require_custom')::boolean, false);
    v_require_file := coalesce((p_mutation->>'require_existing_file')::boolean, false);
    if v_row_id is null or jsonb_typeof(v_set) <> 'object' or v_set = '{}'::jsonb then
      raise exception 'document row update requires row_id and set' using errcode = '22023';
    end if;
    if v_set ? 'file_asset_id' and nullif(v_set->>'file_asset_id', '') is not null then
      v_file := (v_set->>'file_asset_id')::uuid;
      if not exists (
        select 1
        from public.file_assets f
        where f.id = v_file
          and f.organization_id = p_organization_id
      ) then
        raise exception 'file_asset not in organization' using errcode = '42501';
      end if;
    end if;
    update public.client_annual_document_rows r
    set
      document_name_he = case
        when v_set ? 'document_name_he' then nullif(trim(both from coalesce(v_set->>'document_name_he', '')), '')
        else r.document_name_he
      end,
      description_he = case
        when v_set ? 'description_he' then nullif(v_set->>'description_he', '')
        else r.description_he
      end,
      row_note = case
        when v_set ? 'row_note' then nullif(v_set->>'row_note', '')
        else r.row_note
      end,
      sort_order = case
        when v_set ? 'sort_order' then (v_set->>'sort_order')::int
        else r.sort_order
      end,
      include_in_client_list = case
        when v_set ? 'include_in_client_list' then (v_set->>'include_in_client_list')::boolean
        else r.include_in_client_list
      end,
      received = case
        when v_set ? 'received' then (v_set->>'received')::boolean
        else r.received
      end,
      file_asset_id = case
        when v_set ? 'file_asset_id' then nullif(v_set->>'file_asset_id', '')::uuid
        else r.file_asset_id
      end
    where r.id = v_row_id
      and r.organization_id = p_organization_id
      and r.client_id = p_client_id
      and r.tab_scope = v_scope
      and (not v_require_custom or r.source_type = 'custom')
      and (not v_require_file or r.file_asset_id is not null);
    get diagnostics v_n = row_count;
    if v_n = 0 and v_require_file then
      v_applied := false;
    elsif v_n <> 1 then
      raise exception 'document row not found' using errcode = '22023';
    else
      v_applied := true;
    end if;

  elsif v_kind = 'delete_document_row' then
    v_row_id := nullif(p_mutation->>'row_id', '')::uuid;
    if v_row_id is null then
      raise exception 'row_id required' using errcode = '22023';
    end if;
    delete from public.client_annual_document_rows r
    where r.id = v_row_id
      and r.organization_id = p_organization_id
      and r.client_id = p_client_id
      and r.tab_scope = v_scope
      and r.source_type = 'custom';
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'document row not found' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'insert_submission_row' then
    v_row := coalesce(p_mutation->'row', '{}'::jsonb);
    if nullif(v_row->>'file_asset_id', '') is not null then
      v_file := (v_row->>'file_asset_id')::uuid;
      if not exists (
        select 1
        from public.file_assets f
        where f.id = v_file
          and f.organization_id = p_organization_id
      ) then
        raise exception 'file_asset not in organization' using errcode = '42501';
      end if;
    end if;
    insert into public.client_annual_submission_rows (
      organization_id,
      client_id,
      tab_scope,
      tax_year,
      submitted_on,
      status,
      note,
      sort_order,
      file_asset_id
    ) values (
      p_organization_id,
      p_client_id,
      v_scope,
      (v_row->>'tax_year')::int,
      (v_row->>'submitted_on')::date,
      coalesce(nullif(trim(both from coalesce(v_row->>'status', '')), ''), 'submitted'),
      nullif(v_row->>'note', ''),
      coalesce((v_row->>'sort_order')::int, 0),
      nullif(v_row->>'file_asset_id', '')::uuid
    );
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'insert submission row failed' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'update_submission_row' then
    v_row_id := nullif(p_mutation->>'row_id', '')::uuid;
    v_set := coalesce(p_mutation->'set', '{}'::jsonb);
    if v_row_id is null or jsonb_typeof(v_set) <> 'object' or v_set = '{}'::jsonb then
      raise exception 'submission update requires row_id and set' using errcode = '22023';
    end if;
    if v_set ? 'file_asset_id' and nullif(v_set->>'file_asset_id', '') is not null then
      v_file := (v_set->>'file_asset_id')::uuid;
      if not exists (
        select 1
        from public.file_assets f
        where f.id = v_file
          and f.organization_id = p_organization_id
      ) then
        raise exception 'file_asset not in organization' using errcode = '42501';
      end if;
    end if;
    update public.client_annual_submission_rows r
    set
      tax_year = case when v_set ? 'tax_year' then (v_set->>'tax_year')::int else r.tax_year end,
      submitted_on = case when v_set ? 'submitted_on' then (v_set->>'submitted_on')::date else r.submitted_on end,
      status = case
        when v_set ? 'status' then coalesce(nullif(trim(both from coalesce(v_set->>'status', '')), ''), r.status)
        else r.status
      end,
      note = case when v_set ? 'note' then nullif(v_set->>'note', '') else r.note end,
      file_asset_id = case
        when v_set ? 'file_asset_id' then nullif(v_set->>'file_asset_id', '')::uuid
        else r.file_asset_id
      end
    where r.id = v_row_id
      and r.organization_id = p_organization_id
      and r.client_id = p_client_id
      and r.tab_scope = v_scope;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'submission row not found' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'delete_submission_row' then
    v_row_id := nullif(p_mutation->>'row_id', '')::uuid;
    if v_row_id is null then
      raise exception 'row_id required' using errcode = '22023';
    end if;
    delete from public.client_annual_submission_rows r
    where r.id = v_row_id
      and r.organization_id = p_organization_id
      and r.client_id = p_client_id
      and r.tab_scope = v_scope;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'submission row not found' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'update_profile' then
    v_set := coalesce(p_mutation->'set', '{}'::jsonb);
    if jsonb_typeof(v_set) <> 'object' or v_set = '{}'::jsonb then
      raise exception 'profile update requires set' using errcode = '22023';
    end if;
    update public.client_annual_report_profiles p
    set
      notes = case when v_set ? 'notes' then nullif(v_set->>'notes', '') else p.notes end,
      working_tax_year = case
        when v_set ? 'working_tax_year' then (v_set->>'working_tax_year')::int
        else p.working_tax_year
      end
    where p.organization_id = p_organization_id
      and p.client_id = p_client_id
      and p.tab_scope = v_scope;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'annual profile not found' using errcode = '22023';
    end if;
    v_applied := true;

  elsif v_kind = 'bump_only' then
    v_applied := true;
  end if;

  if not v_applied then
    return jsonb_build_object(
      'applied', false,
      'read_model_version', v_version,
      'work_event_id', null,
      'work_event_already_existed', false,
      'work_event_inserted', false
    );
  end if;

  v_we := p_work_event;
  if v_we is not null and jsonb_typeof(v_we) = 'object' then
    v_missing := not exists (
      select 1
      from public.client_annual_document_rows r
      where r.organization_id = p_organization_id
        and r.client_id = p_client_id
        and r.tab_scope = v_scope
    ) or exists (
      select 1
      from public.client_annual_document_rows r
      where r.organization_id = p_organization_id
        and r.client_id = p_client_id
        and r.tab_scope = v_scope
        and (r.received is not true or r.file_asset_id is null)
    );

    if v_missing then
      v_event_id := nullif(v_we->>'event_id', '')::uuid;
      v_event_type := nullif(trim(both from coalesce(v_we->>'event_type', '')), '');
      v_period_key := nullif(trim(both from coalesce(v_we->>'period_key', '')), '');
      v_source_entity_id := nullif(trim(both from coalesce(v_we->>'source_entity_id', '')), '');
      v_source_entity_type := coalesce(
        nullif(trim(both from coalesce(v_we->>'source_entity_type', '')), ''),
        'client_operations_material'
      );
      v_source_module := coalesce(
        nullif(trim(both from coalesce(v_we->>'source_module', '')), ''),
        'client_operations'
      );
      v_schema_version := coalesce((v_we->>'schema_version')::int, 1);
      v_emitted_by_type := coalesce(nullif(trim(both from coalesce(v_we->>'emitted_by_type', '')), ''), 'system');
      v_payload := coalesce(v_we->'payload', '{}'::jsonb);
      v_dedup := nullif(trim(both from coalesce(v_we->>'idempotency_key', '')), '');

      if v_event_id is null
         or v_event_type is null
         or v_period_key is null
         or v_source_entity_id is null
         or v_dedup is null
         or v_source_module <> 'client_operations'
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
      end if;
    end if;
  end if;

  v_next_version := p_expected_version + 1;
  update public.client_annual_report_profiles p
  set
    read_model_version = v_next_version,
    updated_at = now(),
    updated_by = p_actor_user_id
  where p.organization_id = p_organization_id
    and p.client_id = p_client_id
    and p.tab_scope = v_scope
    and p.read_model_version = p_expected_version;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'ANNUAL_DOCUMENT_VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'applied', true,
    'read_model_version', v_next_version,
    'work_event_id', v_work_event_id,
    'work_event_already_existed', v_already,
    'work_event_inserted', v_inserted
  );
end;
$$;

comment on function public.apply_annual_document_command_atomic(uuid, uuid, uuid, text, integer, jsonb, jsonb) is
  'BUG-014: atomically apply one annual/capital document mutation, OCC bump, and pending Work Engine persist. Persistence only. Do not apply until owner review.';

revoke all on function public.apply_annual_document_command_atomic(uuid, uuid, uuid, text, integer, jsonb, jsonb) from public;
revoke all on function public.apply_annual_document_command_atomic(uuid, uuid, uuid, text, integer, jsonb, jsonb) from anon, authenticated;
grant execute on function public.apply_annual_document_command_atomic(uuid, uuid, uuid, text, integer, jsonb, jsonb) to service_role;
