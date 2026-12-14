-- PERF-07: small companion bags for Client Case GET, parallel with 245.
-- Does not replace case_workspace_inline_facts. No history audit, no payment OTP.
-- No module-permission truth: DocFlow visibility stays orgHasActiveModule in TypeScript.
-- assigned_handler name/email only when the user is a member of this organization.
-- service_role only.

create or replace function public.client_operations_case_aux_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'deduction_file_closure', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', d.client_id,
        'file_kind', d.file_kind,
        'from_period_key', d.from_period_key,
        'to_period_key', d.to_period_key
      ))
      from public.client_operations_deduction_file_closure_periods d
      where d.organization_id = p_organization_id
        and d.client_id = p_client_id
    ), '[]'::jsonb),
    'assigned_handler', (
      select jsonb_build_object(
        'user_id', p.assigned_handler_user_id,
        'full_name', case when member.user_id is not null then u.full_name else null end,
        'email', case when member.user_id is not null then u.email else null end
      )
      from public.client_operational_profiles p
      left join public.users u
        on u.id = p.assigned_handler_user_id
      left join lateral (
        select m.user_id
        from public.organization_memberships m
        where m.organization_id = p.organization_id
          and m.user_id = p.assigned_handler_user_id
          and m.status = 'active'
        union
        select ou.user_id
        from public.organization_users ou
        where ou.organization_id = p.organization_id
          and ou.user_id = p.assigned_handler_user_id
          and ou.membership_status = 'active'
          and not exists (
            select 1
            from public.organization_memberships c
            where c.organization_id = p.organization_id
              and c.user_id = p.assigned_handler_user_id
          )
      ) member on true
      where p.organization_id = p_organization_id
        and p.client_id = p_client_id
      limit 1
    )
  );
$$;

comment on function public.client_operations_case_aux_facts(uuid, uuid) is
  'Small tenant-scoped case auxiliary bags. Handler PII only for this-org members. No module permissions, no history, no payments.';

revoke all on function public.client_operations_case_aux_facts(uuid, uuid) from public;
revoke all on function public.client_operations_case_aux_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_case_aux_facts(uuid, uuid) to service_role;
