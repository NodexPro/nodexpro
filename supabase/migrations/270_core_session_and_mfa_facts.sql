-- PERF-05: request-scoped session shell + MFA account facts.
-- Live every request. Not a cache of rights. GoTrue getUser / listFactors stay in TypeScript.
-- Raw rows only. TypeScript still expands RBAC, entitlements, and MFA policy.
-- Fail-closed tenant authorization: requested org must be an allowed org of an active user.
-- Canonical active membership, or legacy organization_users only when no canonical row exists.
-- Platform Owner has no tenant memberships: requested org is null, no office bags.
-- service_role only. Do not grant to anon/authenticated/public.

create or replace function public.core_session_shell_facts(
  p_auth_user_id uuid,
  p_organization_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with app_user as (
    select
      u.id,
      u.auth_user_id,
      u.email,
      u.full_name,
      u.status,
      u.ui_language,
      u.timezone,
      u.date_format,
      u.display_currency_code,
      u.active_organization_id
    from public.users u
    where u.auth_user_id = p_auth_user_id
    limit 1
  ),
  app_user_active as (
    select *
    from app_user
    where status = 'active'
  ),
  canonical_all as (
    select m.organization_id, m.role_code, m.status, m.id as membership_id
    from public.organization_memberships m
    join app_user_active u on u.id = m.user_id
  ),
  canonical as (
    select *
    from canonical_all
    where status = 'active'
  ),
  legacy as (
    select ou.organization_id
    from public.organization_users ou
    join app_user_active u on u.id = ou.user_id
    where ou.membership_status = 'active'
      and not exists (
        select 1
        from canonical_all c
        where c.organization_id = ou.organization_id
      )
  ),
  allowed_orgs as (
    select organization_id from canonical
    union
    select organization_id from legacy
  ),
  requested as (
    select case
      when candidate.organization_id is not null
       and exists (
         select 1 from allowed_orgs a where a.organization_id = candidate.organization_id
       )
      then candidate.organization_id
      else null
    end as organization_id
    from (
      select coalesce(
        p_organization_id,
        (select active_organization_id from app_user_active)
      ) as organization_id
    ) candidate
  )
  select jsonb_build_object(
    'user_prefs', (select to_jsonb(app_user_active) from app_user_active),
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'name', o.name,
        'country_code', o.country_code,
        'timezone', o.timezone
      ) order by o.name)
      from public.organizations o
      where o.id in (select organization_id from allowed_orgs)
    ), '[]'::jsonb),
    'country_settings', (
      select to_jsonb(s)
      from public.organization_country_settings s
      join requested r on r.organization_id = s.organization_id
      where r.organization_id is not null
      limit 1
    ),
    'login_emails', coalesce((
      select jsonb_agg(jsonb_build_object(
        'email', e.email,
        'status', e.status
      ))
      from public.user_login_emails e
      join app_user_active u on u.id = e.user_id
      where e.status <> 'revoked'
    ), '[]'::jsonb),
    'organization_modules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'module_id', om.module_id,
        'code', md.code,
        'nav_path', md.nav_path,
        'nav_label', md.nav_label,
        'nav_order', md.nav_order,
        'is_system', md.is_system,
        'is_active', md.is_active
      ))
      from public.organization_modules om
      join public.modules md on md.id = om.module_id
      join requested r on r.organization_id = om.organization_id
      where r.organization_id is not null
        and om.status = 'active'
    ), '[]'::jsonb),
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'module_id', s.module_id,
        'status', s.status,
        'ends_at', s.ends_at,
        'trial_ends_at', s.trial_ends_at
      ))
      from public.organization_module_subscriptions s
      join requested r on r.organization_id = s.organization_id
      where r.organization_id is not null
    ), '[]'::jsonb),
    'trial_valid', exists (
      select 1
      from public.organization_trials t
      join requested r on r.organization_id = t.organization_id
      where r.organization_id is not null
        and t.trial_scope = 'full_platform'
        and t.status = 'trialing'
        and t.ends_at > now()
    ),
    'member_module_ids', coalesce((
      select jsonb_agg(a.module_id)
      from public.organization_member_module_access a
      join public.organization_memberships m
        on m.id = a.membership_id
       and m.organization_id = a.organization_id
       and m.status = 'active'
      join app_user_active u on u.id = m.user_id
      join requested r on r.organization_id = a.organization_id
      where r.organization_id is not null
        and a.enabled = true
    ), '[]'::jsonb),
    'countries', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'status', c.status) order by c.code)
      from public.countries c
      where c.status = 'active'
        and exists (select 1 from app_user_active)
    ), '[]'::jsonb)
  );
$$;

comment on function public.core_session_shell_facts(uuid, uuid) is
  'Live session-shell raw bags. Fail-closed tenant authorization. Not a cache. TypeScript still evaluates entitlement and RBAC.';

revoke all on function public.core_session_shell_facts(uuid, uuid) from public;
revoke all on function public.core_session_shell_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.core_session_shell_facts(uuid, uuid) to service_role;

create or replace function public.core_mfa_account_facts(
  p_user_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'prompt_rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'payload_json', a.payload_json,
        'created_at', a.created_at
      ) order by a.created_at desc)
      from (
        select payload_json, created_at
        from public.audit_log
        where actor_user_id = p_user_id
          and action = 'security.mfa_prompt_acknowledged'
          and exists (
            select 1 from public.users u
            where u.id = p_user_id
              and u.status = 'active'
          )
        order by created_at desc
        limit 20
      ) a
    ), '[]'::jsonb),
    'trusted_devices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'expires_at', d.expires_at,
        'revoked_at', d.revoked_at
      ) order by d.created_at desc)
      from (
        select id, expires_at, revoked_at, created_at
        from public.mfa_trusted_devices
        where user_id = p_user_id
          and exists (
            select 1 from public.users u
            where u.id = p_user_id
              and u.status = 'active'
          )
        order by created_at desc
        limit 20
      ) d
    ), '[]'::jsonb)
  );
$$;

comment on function public.core_mfa_account_facts(uuid) is
  'Live MFA prompt audit + trusted devices for one active user. Caller must pass verified ctx.user.id. Uses idx_audit_log_actor_action_created. Limit 20 matches listTrustedDevices.';

revoke all on function public.core_mfa_account_facts(uuid) from public;
revoke all on function public.core_mfa_account_facts(uuid) from anon, authenticated;
grant execute on function public.core_mfa_account_facts(uuid) to service_role;
