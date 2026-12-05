-- Client Operations registry chrome: one-RTT org/user/workspace raw facts.
-- Does not change migrations 244, 245, 246, or 247.
-- Does not compute KPI, due dates, statuses, obligations, or sheet kind.
-- TypeScript still owns work-year chrome, column visibility, handler eligibility,
-- copy-source menu, sheet-layout sanitization, and Country Pack legal resolution.
-- p_office_scope is set only by TypeScript for Owner/Admin. When false:
--   no org membership directory, no handler-role matrix, no office-sheet
--   manual values. Member-sheet bags require subject = viewer.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.

create or replace function public.client_operations_registry_chrome_facts(
  p_organization_id uuid,
  p_user_id uuid,
  p_period_key text,
  p_workspace_kind text,
  p_subject_user_id uuid,
  p_office_scope boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'note_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', t.code,
        'label_he', t.label_he,
        'sort_order', t.sort_order,
        'allows_reminder', t.allows_reminder
      ) order by t.sort_order)
      from public.client_operational_note_types t
    ), '[]'::jsonb),
    'custom_columns', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'organization_id', c.organization_id,
        'key', c.key,
        'label', c.label,
        'data_type', c.data_type,
        'position', c.position,
        'visible', c.visible,
        'width_px', c.width_px,
        'auto_extend_to_future', c.auto_extend_to_future,
        'auto_extend_from_period_key', c.auto_extend_from_period_key,
        'legacy_baseline_period_key', c.legacy_baseline_period_key,
        'legacy_baseline_completed_at', c.legacy_baseline_completed_at
      ) order by c.position, c.created_at)
      from public.client_operations_registry_custom_columns c
      where c.organization_id = p_organization_id
        and c.archived_at is null
    ), '[]'::jsonb),
    'known_period_keys', coalesce((
      select jsonb_agg(k.operational_period_key order by k.operational_period_key)
      from public.list_client_operations_known_period_keys(p_organization_id) k
    ), '[]'::jsonb),
    'protected_working_period_keys', coalesce((
      select jsonb_agg(k.operational_period_key order by k.operational_period_key)
      from public.list_client_operations_protected_working_period_keys(p_organization_id) k
    ), '[]'::jsonb),
    'work_start_period_key', (
      select o.client_operations_work_start_period_key
      from public.organizations o
      where o.id = p_organization_id
    ),
    'clients_added_generation', (
      select o.clients_added_generation
      from public.organizations o
      where o.id = p_organization_id
    ),
    'copy_custom_period_keys', coalesce((
      select jsonb_agg(distinct x.operational_period_key)
      from public.client_operations_registry_custom_column_period_values x
      where x.organization_id = p_organization_id
        and (
          coalesce(btrim(x.value_text), '') <> ''
          or x.value_number is not null
          or coalesce(btrim(x.value_date::text), '') <> ''
          or x.value_bool is not null
        )
    ), '[]'::jsonb),
    'copy_manual_period_keys', coalesce((
      select jsonb_agg(distinct m.operational_period_key)
      from public.client_operations_manual_row_cell_values m
      where m.organization_id = p_organization_id
        and m.workspace_kind = p_workspace_kind
        and m.subject_user_id = p_subject_user_id
        and (
          p_office_scope
          or (
            p_workspace_kind = 'member'
            and p_subject_user_id = p_user_id
          )
        )
        and m.column_key <> 'folder'
        and coalesce(btrim(m.value_text), '') <> ''
        and coalesce(btrim(m.value_text), '') not in ('—', '–', '-', '־', chr(160), chr(8203))
    ), '[]'::jsonb),
    'active_memberships', case
      when p_office_scope then coalesce((
        select jsonb_agg(jsonb_build_object(
          'user_id', m.user_id,
          'role_code', m.role_code,
          'email', u.email,
          'full_name', u.full_name
        ) order by m.user_id)
        from public.organization_memberships m
        join public.users u on u.id = m.user_id
        where m.organization_id = p_organization_id
          and m.status = 'active'
      ), '[]'::jsonb)
      else '[]'::jsonb
    end,
    'handler_role_permissions', case
      when p_office_scope then coalesce((
        select jsonb_agg(jsonb_build_object(
          'role_code', p.role_code,
          'permission_code', p.permission_code
        ))
        from public.rbac_role_permissions p
        where p.permission_code in ('client_operations.edit', 'edit_clients')
      ), '[]'::jsonb)
      else '[]'::jsonb
    end,
    'manual_rows_setup_complete', (
      (
        p_office_scope
        or (
          p_workspace_kind = 'member'
          and p_subject_user_id = p_user_id
        )
      )
      and exists (
        select 1
        from public.client_operations_manual_rows_period_setup s
        where s.organization_id = p_organization_id
          and s.operational_period_key = p_period_key
          and s.workspace_kind = p_workspace_kind
          and s.subject_user_id = p_subject_user_id
      )
    ),
    'manual_row_values', coalesce((
      select jsonb_agg(jsonb_build_object(
        'manual_row_slot', v.manual_row_slot,
        'column_key', v.column_key,
        'value_text', v.value_text
      ))
      from public.client_operations_manual_row_cell_values v
      where v.organization_id = p_organization_id
        and v.operational_period_key = p_period_key
        and v.workspace_kind = p_workspace_kind
        and v.subject_user_id = p_subject_user_id
        and (
          p_office_scope
          or (
            p_workspace_kind = 'member'
            and p_subject_user_id = p_user_id
          )
        )
    ), '[]'::jsonb),
    'user_column_facts', jsonb_build_object(
      'visibility_column_ids', coalesce((
        select jsonb_agg(v.column_id)
        from public.client_operations_registry_custom_column_period_visibility v
        where v.organization_id = p_organization_id
          and v.operational_period_key = p_period_key
      ), '[]'::jsonb),
      'visibility_rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'column_id', v.column_id,
          'operational_period_key', v.operational_period_key
        ))
        from public.client_operations_registry_custom_column_period_visibility v
        where v.organization_id = p_organization_id
      ), '[]'::jsonb),
      'setup_complete', exists (
        select 1
        from public.client_operations_user_columns_period_setup s
        where s.organization_id = p_organization_id
          and s.operational_period_key = p_period_key
      ),
      'unbaselined_legacy_meaningful', coalesce((
        select jsonb_agg(distinct x.column_id)
        from public.client_operations_registry_custom_column_values x
        join public.client_operations_registry_custom_columns c
          on c.id = x.column_id
         and c.organization_id = p_organization_id
         and c.archived_at is null
        where x.organization_id = p_organization_id
          and c.legacy_baseline_completed_at is null
          and (
            coalesce(btrim(x.value_text), '') <> ''
            or x.value_number is not null
            or coalesce(btrim(x.value_date::text), '') <> ''
            or x.value_bool is not null
          )
      ), '[]'::jsonb),
      'period_meaningful', coalesce((
        select jsonb_agg(distinct x.column_id)
        from public.client_operations_registry_custom_column_period_values x
        join public.client_operations_registry_custom_columns c
          on c.id = x.column_id
         and c.organization_id = p_organization_id
         and c.archived_at is null
        where x.organization_id = p_organization_id
          and (
            coalesce(btrim(x.value_text), '') <> ''
            or x.value_number is not null
            or coalesce(btrim(x.value_date::text), '') <> ''
            or x.value_bool is not null
          )
      ), '[]'::jsonb),
      'legacy_meaningful', coalesce((
        select jsonb_agg(distinct x.column_id)
        from public.client_operations_registry_custom_column_values x
        join public.client_operations_registry_custom_columns c
          on c.id = x.column_id
         and c.organization_id = p_organization_id
         and c.archived_at is null
        where x.organization_id = p_organization_id
          and c.legacy_baseline_completed_at is not null
          and (
            coalesce(btrim(x.value_text), '') <> ''
            or x.value_number is not null
            or coalesce(btrim(x.value_date::text), '') <> ''
            or x.value_bool is not null
          )
      ), '[]'::jsonb)
    ),
    'cell_presentations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'row_kind', p.row_kind,
        'row_id', p.row_id,
        'column_key', p.column_key,
        'presentation', p.presentation
      ))
      from public.client_operations_cell_presentations p
      where p.organization_id = p_organization_id
        and p.user_id = p_user_id
        and p.operational_period_key = p_period_key
    ), '[]'::jsonb),
    'sheet_preferences', (
      select jsonb_build_object(
        'hidden_column_keys', s.hidden_column_keys,
        'system_column_widths', s.system_column_widths,
        'setup_warning_dismissed_clients_added_token', s.setup_warning_dismissed_clients_added_token
      )
      from public.client_operations_user_sheet_preferences s
      where s.organization_id = p_organization_id
        and s.user_id = p_user_id
      limit 1
    )
  );
$$;

comment on function public.client_operations_registry_chrome_facts(uuid, uuid, text, text, uuid, boolean) is
  'Live org+user+workspace chrome rows for the registry aggregate. Raw facts only. Office directory and office-sheet bags require p_office_scope.';

revoke all on function public.client_operations_registry_chrome_facts(uuid, uuid, text, text, uuid, boolean) from public;
revoke all on function public.client_operations_registry_chrome_facts(uuid, uuid, text, text, uuid, boolean) from anon, authenticated;
grant execute on function public.client_operations_registry_chrome_facts(uuid, uuid, text, text, uuid, boolean) to service_role;
