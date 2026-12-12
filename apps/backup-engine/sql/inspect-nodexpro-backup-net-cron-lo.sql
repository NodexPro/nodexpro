-- Read-only. Paste as ONE run in SQL Editor.
-- Can nodexpro_backup be isolated from net / cron / lo_create
-- without changing PUBLIC grants? Catalog only. No writes.

with
acl as (
  select
    n.nspname as schema_name,
    c.relname as object_name,
    'table'::text as kind,
    r.rolname as owner,
    a.grantee,
    a.privilege_type,
    a.is_grantable
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_roles r on r.oid = c.relowner
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  where n.nspname = 'net'
    and c.relname in ('http_request_queue', '_http_response')

  union all

  select
    n.nspname,
    n.nspname,
    'schema',
    r.rolname,
    a.grantee,
    a.privilege_type,
    a.is_grantable
  from pg_namespace n
  join pg_roles r on r.oid = n.nspowner
  cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  where n.nspname in ('net', 'cron')
)
select jsonb_pretty(
  jsonb_build_object(
    'session_identity', jsonb_build_object(
      'current_user', current_user,
      'session_user', session_user,
      'database', current_database()
    ),
    'limitation', 'PostgreSQL has no DENY. Rights held by PUBLIC stay with every role, including nodexpro_backup. Dropping a named ACL on nodexpro_backup does not subtract PUBLIC. pg_read_all_data adds implicit schema USAGE that a named schema drop cannot remove. Changing PUBLIC would affect every role and Supabase services.',
    'net', jsonb_build_object(
      'schema_exists', exists (select 1 from pg_namespace where nspname = 'net'),
      'backup_schema_usage', exists (select 1 from pg_namespace where nspname = 'net')
        and has_schema_privilege('nodexpro_backup', 'net', 'USAGE'),
      'queue_insert', to_regclass('net.http_request_queue') is not null
        and has_table_privilege('nodexpro_backup', 'net.http_request_queue', 'INSERT'),
      'response_insert', to_regclass('net._http_response') is not null
        and has_table_privilege('nodexpro_backup', 'net._http_response', 'INSERT'),
      'public_acl', coalesce((
        select jsonb_agg(jsonb_build_object(
          'object', schema_name || '.' || object_name,
          'privilege', privilege_type,
          'owner', owner
        ) order by schema_name, object_name, privilege_type)
        from acl
        where grantee = 0
          and schema_name = 'net'
      ), '[]'::jsonb),
      'named_acl_for_backup', coalesce((
        select jsonb_agg(jsonb_build_object(
          'object', schema_name || '.' || object_name,
          'privilege', privilege_type
        ) order by schema_name, object_name, privilege_type)
        from acl
        join pg_roles g on g.oid = acl.grantee
        where g.rolname = 'nodexpro_backup'
          and schema_name = 'net'
      ), '[]'::jsonb)
    ),
    'cron', jsonb_build_object(
      'schema_exists', exists (select 1 from pg_namespace where nspname = 'cron'),
      'public_schema_usage', exists (
        select 1
        from pg_namespace n
        cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
        where n.nspname = 'cron'
          and a.grantee = 0
          and a.privilege_type = 'USAGE'
      ),
      'backup_schema_usage', exists (select 1 from pg_namespace where nspname = 'cron')
        and has_schema_privilege('nodexpro_backup', 'cron', 'USAGE'),
      'member_of_pg_read_all_data', pg_has_role('nodexpro_backup', 'pg_read_all_data', 'member'),
      'schedule_execute', coalesce((
        select jsonb_agg(jsonb_build_object(
          'signature', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)),
          'backup_execute', has_function_privilege(
            'nodexpro_backup',
            p.oid,
            'EXECUTE'
          ),
          'public_execute', exists (
            select 1
            from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
            where x.grantee = 0
              and x.privilege_type = 'EXECUTE'
          ),
          'owner', pg_get_userbyid(p.proowner)
        ) order by n.nspname, p.proname)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'cron'
          and p.proname in ('schedule', 'unschedule', 'alter_job')
      ), '[]'::jsonb)
    ),
    'large_objects', jsonb_build_object(
      'lo_create_execute', has_function_privilege('nodexpro_backup', 'lo_create(oid)', 'EXECUTE'),
      'lo_unlink_execute', has_function_privilege('nodexpro_backup', 'lo_unlink(oid)', 'EXECUTE'),
      'public_lo_create', exists (
        select 1
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
        where n.nspname = 'pg_catalog'
          and p.proname = 'lo_create'
          and pg_get_function_identity_arguments(p.oid) = 'oid'
          and x.grantee = 0
          and x.privilege_type = 'EXECUTE'
      )
    ),
    'named_revoke_isolates_backup', false
  )
);
