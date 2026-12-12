-- NodexPro — one dump-read GRANT pass for existing role nodexpro_backup.
-- Covers schema USAGE, table/view/sequence SELECT, and type USAGE on dump schemas.
-- Purpose: pg_dump LOCK TABLE IN ACCESS SHARE MODE + COPY.
--
-- Why create-role GRANTs were not enough:
--   GRANT SELECT ON ALL TABLES / GRANT USAGE ON SCHEMA is a snapshot.
--   Tables created later (storage.migrations, realtime.schema_migrations)
--   do not inherit it. ALTER DEFAULT PRIVILEGES was only IN SCHEMA public
--   FOR ROLE postgres, not FOR supabase_*_admin.
--
-- Hosted auth schema (Supabase KB 9e32e7): GRANT USAGE ON SCHEMA auth as
-- postgres completes but grants nothing (no GRANT OPTION). Leftover will
-- still list schema:auth USAGE. Do not use this script to fix auth.
-- Official dump path: grant-nodexpro-backup-pg-read-all-data.sql.
--
-- This script:
--   * grants USAGE ON SCHEMA and SELECT on tables/sequences to nodexpro_backup;
--   * grants USAGE ON TYPE for enum, domain, and standalone composites;
--   * does not GRANT postgres, EXECUTE, INSERT, UPDATE, DELETE, TRUNCATE;
--   * does not GRANT to PUBLIC;
--   * does not ALTER ROLE, RLS, RBAC, policies, or function bodies;
--   * does not Reset postgres and does not set a password.
--
-- Atomic: one DO block. RAISE leftover rolls back every GRANT in this run.
-- If leftover remains, postgres lacks GRANT OPTION on those objects
-- (typical for later supabase_*_admin tables). Do not GRANT postgres.
-- Paste as ONE run.

do $backup_dump_read$
declare
  dump_schemas text[] := array[
    'public', 'auth', 'storage', 'vault', 'extensions',
    'realtime', 'graphql_public', 'net', 'cron'
  ];
  schema_name text;
  rec record;
  leftover int := 0;
  leftover_names text := '';
begin
  set local lock_timeout = '5s';
  set local statement_timeout = '30s';
  perform pg_advisory_xact_lock(872314407);

  if not exists (select 1 from pg_roles where rolname = 'nodexpro_backup') then
    raise exception 'nodexpro_backup does not exist.';
  end if;

  foreach schema_name in array dump_schemas loop
    if not exists (select 1 from pg_namespace where nspname = schema_name) then
      continue;
    end if;

    begin
      execute format('grant usage on schema %I to nodexpro_backup', schema_name);
    exception
      when insufficient_privilege then
        null;
    end;

    for rec in
      select c.relname, c.relkind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = schema_name
        and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
        and c.relpersistence <> 't'
    loop
      begin
        if rec.relkind = 'S' then
          execute format('grant select on sequence %I.%I to nodexpro_backup', schema_name, rec.relname);
        else
          execute format('grant select on table %I.%I to nodexpro_backup', schema_name, rec.relname);
        end if;
      exception
        when insufficient_privilege then
          null;
      end;
    end loop;

    for rec in
      select n.nspname, t.typname
      from pg_type t
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = schema_name
        and t.typisdefined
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
    loop
      begin
        execute format('grant usage on type %I.%I to nodexpro_backup', rec.nspname, rec.typname);
      exception
        when insufficient_privilege then
          null;
      end;
    end loop;
  end loop;

  with
  dump_ns as materialized (
    select n.oid as nspoid, n.nspname
    from pg_namespace n
    where n.nspname = any(dump_schemas)
  ),
  tables as materialized (
    select c.oid, n.nspname, c.relname
    from pg_class c
    join dump_ns n on n.nspoid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm', 'f')
      and c.relpersistence <> 't'
  ),
  sequences as materialized (
    select c.oid, n.nspname, c.relname
    from pg_class c
    join dump_ns n on n.nspoid = c.relnamespace
    where c.relkind = 'S'
  ),
  types as materialized (
    select t.oid, n.nspname, t.typname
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
  )
  select
    count(*),
    coalesce(string_agg(
      format('%s:%s%s %s', m.kind, m.schema_name, case when m.object_name = '' then '' else '.' || m.object_name end, m.privilege),
      ', ' order by m.kind, m.schema_name, m.object_name
    ), '')
  into leftover, leftover_names
  from (
    select 'schema'::text as kind, n.nspname as schema_name, ''::text as object_name, 'USAGE'::text as privilege
    from dump_ns n
    where not has_schema_privilege('nodexpro_backup', n.nspoid, 'USAGE')
    union all
    select 'table', t.nspname, t.relname, 'SELECT'
    from tables t
    where not has_table_privilege('nodexpro_backup', t.oid, 'SELECT')
    union all
    select 'sequence', s.nspname, s.relname, 'SELECT'
    from sequences s
    where not has_sequence_privilege('nodexpro_backup', s.oid, 'SELECT')
    union all
    select 'type', y.nspname, y.typname, 'USAGE'
    from types y
    where not has_type_privilege('nodexpro_backup', y.oid, 'USAGE')
  ) m;

  if leftover > 0 then
    raise exception
      'nodexpro_backup still missing dump-read privileges (%). postgres could not GRANT these objects (likely supabase_*_admin GRANT OPTION). Do not GRANT postgres. leftover=%',
      leftover,
      leftover_names;
  end if;
end
$backup_dump_read$;
