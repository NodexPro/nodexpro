-- Release 07A — Admin is grant-based, not OFFICE.
-- DO NOT treat prior automatic OFFICE access as an explicit owner grant.
-- DO NOT grant all clients or all modules to existing admins.
-- DO NOT delete existing client/module grants or memberships.
-- Owner memberships are never given a policy row and cannot be locked out.
--
-- Owner impact after apply:
--   Existing admins lose automatic all-client / all-document / all-module access.
--   Admins without a policy row receive access_mode=selected with zero grants (fail closed).
--   Admins who already have a policy/grants keep those rows unchanged.
--   Owners must open Users & Roles and explicitly grant clients and modules
--   (all clients, or selected clients) to each administrator.
--   Promoting staff → admin does not add grants. Demoting admin → staff keeps grants
--   and inserts selected/empty only when a policy row is missing.
-- This migration is not applied by the release pipeline.

comment on table public.organization_member_client_access is
  'Member client visibility policy for admin/staff/viewer. all = current and future office clients. selected = explicit grants only. Owner has OFFICE without a row. Prior automatic admin OFFICE is not an explicit grant.';

create or replace function public.set_organization_member_client_access(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_membership_id uuid,
  p_access_mode text,
  p_selected_client_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_role text;
  v_actor_status text;
  v_target_org uuid;
  v_target_user uuid;
  v_target_role text;
  v_target_status text;
  v_mode text;
  v_ids uuid[];
  v_old_mode text;
  v_old_ids uuid[];
  v_new_ids uuid[];
begin
  select role_code, status
    into v_actor_role, v_actor_status
  from public.organization_memberships
  where organization_id = p_organization_id
    and user_id = p_actor_user_id;

  if v_actor_status is distinct from 'active'
     or v_actor_role not in ('owner', 'admin') then
    raise exception 'MEMBER_CLIENT_ACCESS_FORBIDDEN';
  end if;

  select organization_id, user_id, role_code, status
    into v_target_org, v_target_user, v_target_role, v_target_status
  from public.organization_memberships
  where id = p_membership_id
  for update;

  if v_target_org is null or v_target_org is distinct from p_organization_id then
    raise exception 'MEMBER_CLIENT_ACCESS_CROSS_ORG_MEMBER';
  end if;
  if v_target_status is distinct from 'active' then
    raise exception 'MEMBER_CLIENT_ACCESS_TARGET_INACTIVE';
  end if;
  if v_target_role not in ('staff', 'viewer', 'admin') then
    raise exception 'MEMBER_CLIENT_ACCESS_TARGET_ROLE';
  end if;
  if v_target_user = p_actor_user_id then
    raise exception 'MEMBER_CLIENT_ACCESS_FORBIDDEN';
  end if;
  if v_target_role = 'admin' and v_actor_role is distinct from 'owner' then
    raise exception 'MEMBER_CLIENT_ACCESS_FORBIDDEN';
  end if;

  v_mode := lower(btrim(coalesce(p_access_mode, '')));
  if v_mode not in ('all', 'selected') then
    raise exception 'MEMBER_CLIENT_ACCESS_MODE';
  end if;

  if v_mode = 'selected' then
    select coalesce(array_agg(distinct cid), '{}'::uuid[])
      into v_ids
    from unnest(coalesce(p_selected_client_ids, '{}'::uuid[])) as cid
    where cid is not null;

    if exists (
      select 1
      from unnest(v_ids) as cid
      join public.clients c on c.id = cid
      where c.organization_id is distinct from p_organization_id
    ) then
      raise exception 'MEMBER_CLIENT_ACCESS_CROSS_ORG_CLIENT';
    end if;

    if exists (
      select 1
      from unnest(v_ids) as cid
      join public.clients c on c.id = cid and c.organization_id = p_organization_id
      where c.is_archived = true
    ) then
      raise exception 'MEMBER_CLIENT_ACCESS_ARCHIVED_CLIENT';
    end if;

    if exists (
      select 1
      from unnest(v_ids) as cid
      where not exists (
        select 1
        from public.clients c
        where c.id = cid
          and c.organization_id = p_organization_id
          and c.is_archived = false
      )
    ) then
      raise exception 'MEMBER_CLIENT_ACCESS_UNKNOWN_CLIENT';
    end if;
  else
    v_ids := '{}'::uuid[];
  end if;

  select a.access_mode
    into v_old_mode
  from public.organization_member_client_access a
  where a.organization_id = p_organization_id
    and a.membership_id = p_membership_id;

  select coalesce(array_agg(g.client_id order by g.client_id), '{}'::uuid[])
    into v_old_ids
  from public.organization_member_client_grants g
  where g.organization_id = p_organization_id
    and g.membership_id = p_membership_id;

  insert into public.organization_member_client_access (
    organization_id,
    membership_id,
    user_id,
    access_mode,
    created_by_user_id,
    updated_by_user_id
  )
  values (
    p_organization_id,
    p_membership_id,
    v_target_user,
    v_mode,
    p_actor_user_id,
    p_actor_user_id
  )
  on conflict (organization_id, membership_id) do update
    set access_mode = excluded.access_mode,
        user_id = excluded.user_id,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at = now();

  delete from public.organization_member_client_grants
  where organization_id = p_organization_id
    and membership_id = p_membership_id
    and (
      v_mode = 'all'
      or client_id <> all (v_ids)
    );

  if v_mode = 'selected' then
    insert into public.organization_member_client_grants (
      organization_id,
      membership_id,
      user_id,
      client_id,
      created_by_user_id
    )
    select
      p_organization_id,
      p_membership_id,
      v_target_user,
      cid,
      p_actor_user_id
    from unnest(v_ids) as cid
    on conflict (organization_id, membership_id, client_id) do nothing;
  end if;

  select coalesce(array_agg(g.client_id order by g.client_id), '{}'::uuid[])
    into v_new_ids
  from public.organization_member_client_grants g
  where g.organization_id = p_organization_id
    and g.membership_id = p_membership_id;

  insert into public.audit_log (
    organization_id,
    actor_user_id,
    entity_type,
    entity_id,
    action,
    payload_json
  )
  values (
    p_organization_id,
    p_actor_user_id,
    'organization_membership',
    p_membership_id::text,
    'member_client_access.set',
    jsonb_build_object(
      'target_user_id', v_target_user,
      'target_membership_id', p_membership_id,
      'old_access_mode', v_old_mode,
      'new_access_mode', v_mode,
      'old_selected_count', coalesce(array_length(v_old_ids, 1), 0),
      'new_selected_count', coalesce(array_length(v_new_ids, 1), 0),
      'old_selected_client_ids', to_jsonb(v_old_ids),
      'new_selected_client_ids', to_jsonb(v_new_ids)
    )
  );

  insert into public.system_audit_log (
    actor_user_id,
    organization_id,
    target_user_id,
    event_type,
    payload_json
  )
  values (
    p_actor_user_id,
    p_organization_id,
    v_target_user,
    'member_client_access.set',
    jsonb_build_object(
      'target_membership_id', p_membership_id,
      'old_access_mode', v_old_mode,
      'new_access_mode', v_mode,
      'old_selected_count', coalesce(array_length(v_old_ids, 1), 0),
      'new_selected_count', coalesce(array_length(v_new_ids, 1), 0),
      'old_selected_client_ids', to_jsonb(v_old_ids),
      'new_selected_client_ids', to_jsonb(v_new_ids)
    )
  );

  return jsonb_build_object(
    'aggregate_key', 'member_client_access',
    'organization_id', p_organization_id,
    'membership_id', p_membership_id,
    'user_id', v_target_user,
    'role_code', v_target_role,
    'status', v_target_status,
    'access_mode', v_mode,
    'selected_client_ids', to_jsonb(v_new_ids),
    'selected_client_count', coalesce(array_length(v_new_ids, 1), 0)
  );
end;
$$;

revoke all on function public.set_organization_member_client_access(uuid, uuid, uuid, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.set_organization_member_client_access(uuid, uuid, uuid, text, uuid[])
  to service_role;

create or replace function public.set_organization_member_module_access(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_membership_id uuid,
  p_module_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_role text;
  v_target_user uuid;
  v_target_role text;
  v_target_status text;
  v_old uuid[];
  v_new uuid[];
  v_module uuid;
  v_enabled_modules jsonb;
begin
  if p_organization_id is null or p_actor_user_id is null or p_membership_id is null then
    raise exception 'MEMBER_MODULE_ACCESS_REQUIRED' using errcode = '22023';
  end if;

  select m.role_code into v_actor_role
  from public.organization_memberships m
  where m.organization_id = p_organization_id
    and m.user_id = p_actor_user_id
    and m.status = 'active';
  if v_actor_role is null or v_actor_role not in ('owner', 'admin') then
    raise exception 'MEMBER_MODULE_ACCESS_FORBIDDEN' using errcode = '42501';
  end if;

  select m.user_id, m.role_code, m.status
    into v_target_user, v_target_role, v_target_status
  from public.organization_memberships m
  where m.id = p_membership_id
    and m.organization_id = p_organization_id;
  if v_target_user is null then
    raise exception 'MEMBER_MODULE_ACCESS_CROSS_ORG_MEMBER' using errcode = '42501';
  end if;
  if v_target_status is distinct from 'active' then
    raise exception 'MEMBER_MODULE_ACCESS_TARGET_INACTIVE' using errcode = '22023';
  end if;
  if v_target_role not in ('staff', 'viewer', 'admin') then
    raise exception 'MEMBER_MODULE_ACCESS_TARGET_ROLE' using errcode = '42501';
  end if;
  if v_target_user = p_actor_user_id then
    raise exception 'MEMBER_MODULE_ACCESS_FORBIDDEN' using errcode = '42501';
  end if;
  if v_target_role = 'admin' and v_actor_role is distinct from 'owner' then
    raise exception 'MEMBER_MODULE_ACCESS_FORBIDDEN' using errcode = '42501';
  end if;

  if p_module_ids is null then
    p_module_ids := '{}'::uuid[];
  end if;
  if cardinality(p_module_ids) > 100 then
    raise exception 'MEMBER_MODULE_ACCESS_TOO_MANY' using errcode = '22023';
  end if;

  foreach v_module in array p_module_ids loop
    if not exists (select 1 from public.modules mod where mod.id = v_module) then
      raise exception 'MEMBER_MODULE_ACCESS_UNKNOWN_MODULE' using errcode = '22023';
    end if;
    if not public.organization_module_is_effectively_entitled(p_organization_id, v_module) then
      raise exception 'MEMBER_MODULE_ACCESS_UNENTITLED' using errcode = '42501';
    end if;
  end loop;

  select coalesce(array_agg(a.module_id order by a.module_id), '{}'::uuid[])
    into v_old
  from public.organization_member_module_access a
  where a.organization_id = p_organization_id
    and a.membership_id = p_membership_id
    and a.enabled = true;

  update public.organization_member_module_access
  set enabled = module_id = any (p_module_ids),
      updated_at = now(),
      updated_by_user_id = p_actor_user_id
  where organization_id = p_organization_id
    and membership_id = p_membership_id;

  insert into public.organization_member_module_access (
    organization_id,
    membership_id,
    user_id,
    module_id,
    enabled,
    updated_by_user_id
  )
  select
    p_organization_id,
    p_membership_id,
    v_target_user,
    mid,
    true,
    p_actor_user_id
  from unnest(p_module_ids) as mid
  on conflict (organization_id, membership_id, module_id) do update
    set enabled = true,
        updated_at = now(),
        updated_by_user_id = excluded.updated_by_user_id;

  select coalesce(array_agg(a.module_id order by a.module_id), '{}'::uuid[])
    into v_new
  from public.organization_member_module_access a
  where a.organization_id = p_organization_id
    and a.membership_id = p_membership_id
    and a.enabled = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('module_id', a.module_id, 'code', mod.code)
      order by mod.code
    ),
    '[]'::jsonb
  )
    into v_enabled_modules
  from public.organization_member_module_access a
  join public.modules mod on mod.id = a.module_id
  where a.organization_id = p_organization_id
    and a.membership_id = p_membership_id
    and a.enabled = true;

  insert into public.audit_log (
    organization_id,
    actor_user_id,
    entity_type,
    entity_id,
    action,
    payload_json
  )
  values (
    p_organization_id,
    p_actor_user_id,
    'organization_membership',
    p_membership_id::text,
    'member_module_access.set',
    jsonb_build_object(
      'target_user_id', v_target_user,
      'target_membership_id', p_membership_id,
      'old_enabled_module_ids', to_jsonb(v_old),
      'new_enabled_module_ids', to_jsonb(v_new)
    )
  );

  insert into public.system_audit_log (
    actor_user_id,
    organization_id,
    target_user_id,
    event_type,
    payload_json
  )
  values (
    p_actor_user_id,
    p_organization_id,
    v_target_user,
    'member_module_access.set',
    jsonb_build_object(
      'target_membership_id', p_membership_id,
      'old_enabled_module_ids', to_jsonb(v_old),
      'new_enabled_module_ids', to_jsonb(v_new)
    )
  );

  return jsonb_build_object(
    'aggregate_key', 'member_module_access',
    'organization_id', p_organization_id,
    'membership_id', p_membership_id,
    'user_id', v_target_user,
    'role_code', v_target_role,
    'status', v_target_status,
    'enabled_module_ids', to_jsonb(v_new),
    'enabled_modules', v_enabled_modules
  );
end;
$$;

revoke all on function public.set_organization_member_module_access(uuid, uuid, uuid, uuid[]) from public;
revoke all on function public.set_organization_member_module_access(uuid, uuid, uuid, uuid[]) from anon, authenticated;
grant execute on function public.set_organization_member_module_access(uuid, uuid, uuid, uuid[]) to service_role;

-- Existing admins: fail closed to selected/empty. Not ALL. No module grants.
-- Existing explicit grants and policy rows are left untouched.
insert into public.organization_member_client_access (
  organization_id,
  membership_id,
  user_id,
  access_mode,
  created_by_user_id,
  updated_by_user_id
)
select
  m.organization_id,
  m.id,
  m.user_id,
  'selected',
  own.user_id,
  own.user_id
from public.organization_memberships m
join lateral (
  select o.user_id
  from public.organization_memberships o
  where o.organization_id = m.organization_id
    and o.role_code = 'owner'
    and o.status = 'active'
  order by o.joined_at nulls last, o.id
  limit 1
) own on true
where m.status = 'active'
  and m.role_code = 'admin'
  and not exists (
    select 1
    from public.organization_member_client_access a
    where a.organization_id = m.organization_id
      and a.membership_id = m.id
  )
on conflict (organization_id, membership_id) do nothing;

insert into public.audit_log (
  organization_id,
  actor_user_id,
  entity_type,
  entity_id,
  action,
  payload_json
)
select
  a.organization_id,
  a.created_by_user_id,
  'organization_membership',
  a.membership_id::text,
  'member_client_access.set',
  jsonb_build_object(
    'target_user_id', a.user_id,
    'target_membership_id', a.membership_id,
    'old_access_mode', null,
    'new_access_mode', 'selected',
    'old_selected_count', 0,
    'new_selected_count', 0,
    'transition', 'admin_office_to_grant_policy',
    'prior_automatic_office_not_explicit_grant', true
  )
from public.organization_member_client_access a
join public.organization_memberships m
  on m.id = a.membership_id
 and m.organization_id = a.organization_id
where m.role_code = 'admin'
  and m.status = 'active'
  and a.access_mode = 'selected'
  and not exists (
    select 1
    from public.organization_member_client_grants g
    where g.organization_id = a.organization_id
      and g.membership_id = a.membership_id
  )
  and not exists (
    select 1
    from public.audit_log al
    where al.organization_id = a.organization_id
      and al.entity_type = 'organization_membership'
      and al.entity_id = a.membership_id::text
      and al.action = 'member_client_access.set'
      and al.payload_json->>'transition' = 'admin_office_to_grant_policy'
  );
