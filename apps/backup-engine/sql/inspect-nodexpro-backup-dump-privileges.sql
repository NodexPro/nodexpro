-- Read-only dump-privilege diagnostic for nodexpro_backup.
-- Paste as ONE run in SQL Editor. No GRANT, no SET ROLE, no writes.
-- Hosted postgres is not a member of nodexpro_backup, so this uses
-- has_*_privilege('nodexpro_backup', ...) rather than SET ROLE.
-- Catalog only: schemas, tables/views/matviews/foreign/partitions,
-- sequences, enum/domain/standalone composite types. No row counts.
-- MATERIALIZED CTEs keep has_sequence_privilege off indexes
-- (otherwise PostgreSQL can raise: "users_pkey" is not a sequence).

with
dump_ns as materialized (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname in (
    'public', 'auth', 'storage', 'vault', 'extensions',
    'realtime', 'graphql_public', 'net', 'cron'
  )
),
tables as materialized (
  select c.oid, n.nspoid, n.nspname, c.relname
  from pg_class c
  join dump_ns n on n.nspoid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and c.relpersistence <> 't'
),
sequences as materialized (
  select c.oid, n.nspoid, n.nspname, c.relname
  from pg_class c
  join dump_ns n on n.nspoid = c.relnamespace
  where c.relkind = 'S'
),
types as materialized (
  select t.oid, n.nspoid, n.nspname, t.typname
  from pg_type t
  join dump_ns n on n.nspoid = t.typnamespace
  where t.typisdefined
    and (
      t.typtype in ('e', 'd')
      or (
        t.typtype = 'c'
        and exists (
          select 1
          from pg_class cls
          where cls.oid = t.typrelid
            and cls.relkind = 'c'
        )
      )
    )
),
missing as materialized (
  select
    'schema'::text as kind,
    n.nspname as schema_name,
    ''::text as object_name,
    'USAGE'::text as privilege
  from dump_ns n
  where not has_schema_privilege('nodexpro_backup', n.nspoid, 'USAGE')

  union all

  select
    'table',
    t.nspname,
    t.relname,
    'SELECT'
  from tables t
  where not has_table_privilege('nodexpro_backup', t.oid, 'SELECT')

  union all

  select
    'sequence',
    s.nspname,
    s.relname,
    'SELECT'
  from sequences s
  where not has_sequence_privilege('nodexpro_backup', s.oid, 'SELECT')

  union all

  select
    'type',
    y.nspname,
    y.typname,
    'USAGE'
  from types y
  where not has_type_privilege('nodexpro_backup', y.oid, 'USAGE')
)
select jsonb_pretty(
  jsonb_build_object(
    'session_identity', jsonb_build_object(
      'current_user', current_user,
      'session_user', session_user,
      'current_role', current_role,
      'setting_role', current_setting('role', true),
      'transaction_read_only', current_setting('transaction_read_only', true),
      'default_transaction_read_only', current_setting('default_transaction_read_only', true),
      'database', current_database()
    ),
    'backup_role', (
      select jsonb_build_object(
        'exists', true,
        'rolcanlogin', r.rolcanlogin,
        'rolbypassrls', r.rolbypassrls,
        'rolconnlimit', r.rolconnlimit,
        'member_of_postgres', pg_has_role('nodexpro_backup', 'postgres', 'member'),
        'member_of_pg_read_all_data', pg_has_role('nodexpro_backup', 'pg_read_all_data', 'member'),
        'member_of_pg_write_all_data', pg_has_role('nodexpro_backup', 'pg_write_all_data', 'member'),
        'member_of_authenticated', exists (
          select 1 from pg_roles x where x.rolname = 'authenticated'
        ) and pg_has_role('nodexpro_backup', 'authenticated', 'member')
      )
      from pg_roles r
      where r.rolname = 'nodexpro_backup'
    ),
    'hosted_auth_usage', jsonb_build_object(
      'backup_has_auth_schema_usage', has_schema_privilege('nodexpro_backup', 'auth', 'USAGE'),
      'postgres_has_auth_schema_usage', has_schema_privilege('postgres', 'auth', 'USAGE'),
      'postgres_auth_usage_is_grantable', exists (
        select 1
        from pg_namespace n
        cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
        join pg_roles g on g.oid = a.grantee
        where n.nspname = 'auth'
          and g.rolname = 'postgres'
          and a.privilege_type = 'USAGE'
          and a.is_grantable
      ),
      'note', 'Hosted postgres holds auth schema USAGE with grantable=false. Postgres logs WARNING: no privileges were granted for "auth". has_schema_privilege stays false. Official dump path is pg_read_all_data, not schema USAGE.'
    ),
    'missing_privileges', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'kind', m.kind,
          'schema', m.schema_name,
          'object', m.object_name,
          'privilege', m.privilege
        )
        order by m.kind, m.schema_name, m.object_name
      )
      from missing m
    ), '[]'::jsonb)
  )
);
