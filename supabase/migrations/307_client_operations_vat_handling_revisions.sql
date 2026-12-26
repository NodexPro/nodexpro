-- BUG-022 — VAT טיפול חיצוני handling revisions (ADDITIVE).
-- TypeScript owns W2 / A2 / validation. This RPC only applies a precomputed patch
-- in one transaction. Do not apply until owner review.
-- SECURITY DEFINER, service_role only. Does not alter Country Pack frequencies.

create table if not exists public.client_vat_handling_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  effective_from_period_key text not null
    check (effective_from_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  handling text not null check (handling in ('office', 'external')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, client_id, effective_from_period_key)
);

comment on table public.client_vat_handling_revisions is
  'Client Operations VAT טיפול חיצוני revisions. Effective from selected operational tab forward until the next revision.';

create index if not exists idx_client_vat_handling_revisions_org_client
  on public.client_vat_handling_revisions (organization_id, client_id, effective_from_period_key);

create trigger client_vat_handling_revisions_updated_at
  before update on public.client_vat_handling_revisions
  for each row execute function public.set_updated_at();

alter table public.client_vat_handling_revisions enable row level security;
alter table public.client_vat_handling_revisions force row level security;

drop policy if exists "client_vat_handling_revisions_select_org_member"
  on public.client_vat_handling_revisions;
create policy "client_vat_handling_revisions_select_org_member"
  on public.client_vat_handling_revisions for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_vat_handling_revisions from public;
revoke all on table public.client_vat_handling_revisions from anon;
grant select on table public.client_vat_handling_revisions to authenticated;
grant all on table public.client_vat_handling_revisions to service_role;

create table if not exists public.client_vat_handling_office_exclusions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  obligation_id uuid not null references public.client_obligations(id) on delete cascade,
  excluded_from_period_key text not null
    check (excluded_from_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz not null default now(),
  primary key (organization_id, obligation_id)
);

comment on table public.client_vat_handling_office_exclusions is
  'VAT obligations excluded from office work by טיפול חיצוני. Restore may reactivate only these rows.';

create index if not exists idx_client_vat_handling_exclusions_client
  on public.client_vat_handling_office_exclusions (organization_id, client_id);

alter table public.client_vat_handling_office_exclusions enable row level security;
alter table public.client_vat_handling_office_exclusions force row level security;

drop policy if exists "client_vat_handling_office_exclusions_select_org_member"
  on public.client_vat_handling_office_exclusions;
create policy "client_vat_handling_office_exclusions_select_org_member"
  on public.client_vat_handling_office_exclusions for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_vat_handling_office_exclusions from public;
revoke all on table public.client_vat_handling_office_exclusions from anon;
grant select on table public.client_vat_handling_office_exclusions to authenticated;
grant all on table public.client_vat_handling_office_exclusions to service_role;

create or replace function public.apply_client_tax_vat_handling_patch(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_effective_from_period_key text,
  p_handling text,
  p_expected_updated_at timestamptz,
  p_settings jsonb,
  p_deactivate_ids uuid[],
  p_reactivate_ids uuid[],
  p_task_inserts jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
  v_handling text;
  v_tax public.client_tax_settings%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  v_period := nullif(btrim(coalesce(p_effective_from_period_key, '')), '');
  if v_period is null or v_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'operational_period_key must be YYYY-MM' using errcode = '22023';
  end if;

  v_handling := nullif(btrim(coalesce(p_handling, '')), '');
  if v_handling is null or v_handling not in ('office', 'external') then
    raise exception 'handling must be office or external' using errcode = '22023';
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

  select *
    into v_tax
    from public.client_tax_settings t
   where t.organization_id = p_organization_id
     and t.client_id = p_client_id
   for update;

  if v_tax.id is null then
    raise exception 'client_tax_settings not found' using errcode = 'P0002';
  end if;

  if p_expected_updated_at is not null
     and v_tax.updated_at is distinct from p_expected_updated_at then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  if p_settings is not null and jsonb_typeof(p_settings) = 'object' then
    update public.client_tax_settings t
       set vat_type = case
             when p_settings ? 'vat_type' then nullif(p_settings->>'vat_type', '')
             else t.vat_type
           end,
           vat_frequency = case
             when p_settings ? 'vat_frequency' then nullif(p_settings->>'vat_frequency', '')
             else t.vat_frequency
           end,
           vat_due_type = case
             when p_settings ? 'vat_due_type' then nullif(p_settings->>'vat_due_type', '')
             else t.vat_due_type
           end,
           updated_at = v_now
     where t.organization_id = p_organization_id
       and t.client_id = p_client_id;
  else
    update public.client_tax_settings t
       set updated_at = v_now
     where t.organization_id = p_organization_id
       and t.client_id = p_client_id;
  end if;

  insert into public.client_vat_handling_revisions (
    organization_id, client_id, effective_from_period_key, handling, updated_at
  ) values (
    p_organization_id, p_client_id, v_period, v_handling, v_now
  )
  on conflict (organization_id, client_id, effective_from_period_key) do update
    set handling = excluded.handling,
        updated_at = excluded.updated_at;

  if p_deactivate_ids is not null and cardinality(p_deactivate_ids) > 0 then
    with deactivated as (
      update public.client_obligations o
         set is_active = false,
             updated_at = v_now
       where o.id = any(p_deactivate_ids)
         and o.organization_id = p_organization_id
         and o.client_id = p_client_id
         and o.obligation_type = 'vat_report'
         and coalesce(o.is_active, true) = true
         and coalesce(o.status, '') not in (
           'reported', 'reported_late', 'reported_and_paid',
           'paid_on_time', 'paid_late', 'not_relevant'
         )
      returning o.id
    )
    insert into public.client_vat_handling_office_exclusions (
      organization_id, client_id, obligation_id, excluded_from_period_key
    )
    select p_organization_id, p_client_id, deactivated.id, v_period
      from deactivated
    on conflict (organization_id, obligation_id) do update
      set excluded_from_period_key = excluded.excluded_from_period_key;

    update public.client_tasks t
       set status = 'resolved',
           resolved_at = v_now,
           updated_at = v_now
     where t.organization_id = p_organization_id
       and t.client_id = p_client_id
       and t.source_type = 'obligation'
       and t.source_id = any(p_deactivate_ids)
       and t.status in ('open', 'snoozed');
  end if;

  if p_reactivate_ids is not null and cardinality(p_reactivate_ids) > 0 then
    update public.client_obligations o
       set is_active = true,
           updated_at = v_now
     where o.id = any(p_reactivate_ids)
       and o.organization_id = p_organization_id
       and o.client_id = p_client_id
       and o.obligation_type = 'vat_report'
       and exists (
         select 1
           from public.client_vat_handling_office_exclusions x
          where x.organization_id = p_organization_id
            and x.client_id = p_client_id
            and x.obligation_id = o.id
       )
       and coalesce(o.status, '') not in (
         'reported', 'reported_late', 'reported_and_paid',
         'paid_on_time', 'paid_late', 'not_relevant'
       );

    delete from public.client_vat_handling_office_exclusions x
     where x.organization_id = p_organization_id
       and x.client_id = p_client_id
       and x.obligation_id = any(p_reactivate_ids);
  end if;

  if p_task_inserts is not null and jsonb_typeof(p_task_inserts) = 'array' then
    insert into public.client_tasks (
      organization_id,
      assignee_user_id,
      client_id,
      source_type,
      source_id,
      task_type,
      title_he,
      description_he,
      priority_score,
      priority_level,
      due_at,
      status,
      resolved_at,
      updated_at
    )
    select
      p_organization_id,
      nullif(elem->>'assignee_user_id', '')::uuid,
      p_client_id,
      'obligation',
      nullif(elem->>'source_id', '')::uuid,
      elem->>'task_type',
      coalesce(elem->>'title_he', ''),
      elem->>'description_he',
      coalesce((elem->>'priority_score')::int, 0),
      coalesce(elem->>'priority_level', 'medium'),
      nullif(elem->>'due_at', '')::timestamptz,
      'open',
      null,
      v_now
    from jsonb_array_elements(p_task_inserts) as elem
    where nullif(elem->>'source_id', '') is not null
      and not exists (
        select 1
          from public.client_tasks t
         where t.organization_id = p_organization_id
           and t.client_id = p_client_id
           and t.source_type = 'obligation'
           and t.source_id = nullif(elem->>'source_id', '')::uuid
           and t.task_type = elem->>'task_type'
           and t.status in ('open', 'snoozed')
      );
  end if;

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
    'client_tax_settings',
    p_client_id::text,
    'client_tax_settings.vat_handling_revision',
    jsonb_build_object(
      'client_id', p_client_id,
      'operational_period_key', v_period,
      'handling', v_handling,
      'settings', coalesce(p_settings, '{}'::jsonb)
    )
  );

  select updated_at into v_now
    from public.client_tax_settings
   where organization_id = p_organization_id
     and client_id = p_client_id;

  return jsonb_build_object(
    'ok', true,
    'operational_period_key', v_period,
    'handling', v_handling,
    'updated_at', v_now
  );
end;
$$;

revoke all on function public.apply_client_tax_vat_handling_patch(
  uuid, uuid, uuid, text, text, timestamptz, jsonb, uuid[], uuid[], jsonb
) from public;
revoke all on function public.apply_client_tax_vat_handling_patch(
  uuid, uuid, uuid, text, text, timestamptz, jsonb, uuid[], uuid[], jsonb
) from anon, authenticated;
grant execute on function public.apply_client_tax_vat_handling_patch(
  uuid, uuid, uuid, text, text, timestamptz, jsonb, uuid[], uuid[], jsonb
) to service_role;
