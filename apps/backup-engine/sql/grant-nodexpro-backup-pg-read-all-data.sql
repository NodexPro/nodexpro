-- NodexPro — GRANT pg_read_all_data to existing role nodexpro_backup.
-- Official hosted dump path. Paste as ONE run.
--
-- Adds implicit SELECT on tables/views/sequences and USAGE on all schemas
-- (needed for auth). Does not add INSERT/UPDATE/DELETE, EXECUTE,
-- pg_write_all_data, postgres, or schema CREATE.
--
-- Residual of current Supabase PUBLIC (not leftover of this GRANT, not
-- changed here): lo_create(oid) and lo_unlink(oid) EXECUTE. PostgreSQL
-- has no DENY; a named drop cannot subtract PUBLIC. Do not change PUBLIC.
--
-- After GRANT, leftover rolls back the membership:
--   * every SECURITY DEFINER function/procedure nodexpro_backup can
--     EXECUTE in every usable schema, including pg_catalog and
--     information_schema (effective EXECUTE, not PUBLIC ACL / prosrc)
--   * table INSERT/UPDATE/DELETE/TRUNCATE
--   * column INSERT/UPDATE (has_column_privilege)
--   * sequence USAGE/UPDATE (SELECT is expected)
--   * schema CREATE
--   * reachable cron.schedule if schema cron exists
-- Does not create a role, ALTER LOGIN, change RLS/RBAC, or GRANT postgres.

do $backup_read_all$
declare
  unexpected int := 0;
  unexpected_names text := '';
begin
  set local lock_timeout = '5s';
  set local statement_timeout = '30s';
  perform pg_advisory_xact_lock(872314408);

  if not exists (select 1 from pg_roles where rolname = 'nodexpro_backup') then
    raise exception 'nodexpro_backup does not exist.';
  end if;

  if pg_has_role('nodexpro_backup', 'postgres', 'member') then
    raise exception 'nodexpro_backup is a member of postgres. Stop. Do not GRANT postgres.';
  end if;

  if pg_has_role('nodexpro_backup', 'pg_write_all_data', 'member') then
    raise exception 'nodexpro_backup is a member of pg_write_all_data. Stop.';
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated')
     and pg_has_role('nodexpro_backup', 'authenticated', 'member') then
    raise exception 'nodexpro_backup is a member of authenticated. Stop.';
  end if;

  if not exists (
    select 1 from pg_roles where rolname = 'nodexpro_backup' and rolbypassrls
  ) then
    raise exception 'nodexpro_backup must keep BYPASSRLS. This script does not ALTER it.';
  end if;

  grant pg_read_all_data to nodexpro_backup with inherit true, set false, admin false;

  if not pg_has_role('nodexpro_backup', 'pg_read_all_data', 'member') then
    raise exception 'GRANT pg_read_all_data did not take effect.';
  end if;

  if not has_schema_privilege('nodexpro_backup', 'auth', 'USAGE') then
    raise exception 'nodexpro_backup still lacks USAGE on schema auth after pg_read_all_data.';
  end if;

  if to_regclass('auth.users') is not null
     and not has_table_privilege('nodexpro_backup', 'auth.users', 'SELECT') then
    raise exception 'nodexpro_backup still lacks SELECT on auth.users.';
  end if;

  if to_regclass('auth.users') is not null
     and (
       has_table_privilege('nodexpro_backup', 'auth.users', 'INSERT')
       or has_table_privilege('nodexpro_backup', 'auth.users', 'UPDATE')
       or has_table_privilege('nodexpro_backup', 'auth.users', 'DELETE')
       or has_table_privilege('nodexpro_backup', 'auth.users', 'TRUNCATE')
     ) then
    raise exception 'nodexpro_backup gained writes on auth.users. Rolling back.';
  end if;

  if to_regclass('storage.objects') is not null
     and not has_table_privilege('nodexpro_backup', 'storage.objects', 'SELECT') then
    raise exception 'nodexpro_backup still lacks SELECT on storage.objects.';
  end if;

  if to_regclass('vault.secrets') is not null
     and not has_table_privilege('nodexpro_backup', 'vault.secrets', 'SELECT') then
    raise exception 'nodexpro_backup still lacks SELECT on vault.secrets.';
  end if;

  if pg_has_role('nodexpro_backup', 'postgres', 'member')
     or pg_has_role('nodexpro_backup', 'pg_write_all_data', 'member') then
    raise exception 'Unexpected privileged membership after GRANT. Rolling back.';
  end if;

  with
  dump_ns as materialized (
    select n.oid as nspoid, n.nspname
    from pg_namespace n
    where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
  ),
  definer_ns as materialized (
    select n.oid as nspoid, n.nspname
    from pg_namespace n
    where n.nspname <> 'pg_toast'
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
  ),
  tables as materialized (
    select c.oid, n.nspoid, n.nspname, c.relname, c.relkind
    from pg_class c
    join dump_ns n on n.nspoid = c.relnamespace
    where c.relkind in ('r', 'p')
      and c.relpersistence <> 't'
  ),
  sequences as materialized (
    select c.oid, n.nspoid, n.nspname, c.relname
    from pg_class c
    join dump_ns n on n.nspoid = c.relnamespace
    where c.relkind = 'S'
  )
  select
    count(*),
    coalesce(string_agg(m.item, ', ' order by m.item), '')
  into unexpected, unexpected_names
  from (
    select format('definer:%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as item
    from pg_proc p
    join definer_ns n on n.nspoid = p.pronamespace
    where p.prosecdef
      and p.prokind in ('f', 'p')
      and p.prorettype <> 'trigger'::regtype
      and p.prorettype <> 'event_trigger'::regtype
      and has_function_privilege('nodexpro_backup', p.oid, 'EXECUTE')
      and not (
        n.nspname = 'pg_catalog'
        and p.proname in ('lo_create', 'lo_unlink')
      )

    union all

    select format('table:%I.%I', t.nspname, t.relname)
    from tables t
    where has_table_privilege('nodexpro_backup', t.oid, 'INSERT')
      or has_table_privilege('nodexpro_backup', t.oid, 'UPDATE')
      or has_table_privilege('nodexpro_backup', t.oid, 'DELETE')
      or has_table_privilege('nodexpro_backup', t.oid, 'TRUNCATE')

    union all

    select format('sequence:%I.%I', s.nspname, s.relname)
    from sequences s
    where has_sequence_privilege('nodexpro_backup', s.oid, 'USAGE')
      or has_sequence_privilege('nodexpro_backup', s.oid, 'UPDATE')

    union all

    select format('column:%I.%I.%I', t.nspname, t.relname, att.attname)
    from pg_attribute att
    join tables t on t.oid = att.attrelid
    where att.attnum > 0
      and not att.attisdropped
      and (
        has_column_privilege('nodexpro_backup', t.oid, att.attname, 'INSERT')
        or has_column_privilege('nodexpro_backup', t.oid, att.attname, 'UPDATE')
      )

    union all

    select format('schema_create:%I', n.nspname)
    from dump_ns n
    where has_schema_privilege('nodexpro_backup', n.nspoid, 'CREATE')

    union all

    select format('function:%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'cron'
      and p.proname in ('schedule', 'unschedule', 'alter_job')
      and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and has_function_privilege('nodexpro_backup', p.oid, 'EXECUTE')
  ) m;

  if unexpected > 0 then
    raise exception
      'Refusing pg_read_all_data: leftover capabilities for nodexpro_backup (%). Do not change PUBLIC ACLs. Do not GRANT postgres. leftover=%',
      unexpected,
      unexpected_names;
  end if;
end
$backup_read_all$;
