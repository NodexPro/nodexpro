-- NodexPro — GRANT USAGE ON TYPE to existing role nodexpro_backup only.
-- Purpose: pg_dump COPY / function signatures on auth, storage, realtime enums
-- and composites owned by supabase_*_admin.
--
-- This script:
--   * grants exclusively USAGE ON TYPE to nodexpro_backup;
--   * only enum, domain, and standalone composite types (pg_class.relkind = 'c');
--   * does not grant table/view row types;
--   * does not GRANT to PUBLIC or any other role;
--   * does not GRANT EXECUTE, INSERT, UPDATE, DELETE, TRUNCATE, or postgres;
--   * does not ALTER ROLE, RLS, RBAC, policies, functions, or table ACLs;
--   * does not Reset postgres and does not set a password.
--
-- Atomic: one DO block = one transaction. Any RAISE rolls back every GRANT
-- issued in this run. PostgreSQL has no GRANT ... ON ALL TYPES IN SCHEMA.
-- Paste as ONE run.

do $backup_types$
declare
  schema_name text;
  type_ns text;
  type_name text;
  leftover int := 0;
  leftover_names text := '';
begin
  set local lock_timeout = '5s';
  set local statement_timeout = '30s';
  perform pg_advisory_xact_lock(872314406);

  if not exists (select 1 from pg_roles where rolname = 'nodexpro_backup') then
    raise exception 'nodexpro_backup does not exist.';
  end if;

  foreach schema_name in array array['auth', 'storage', 'realtime'] loop
    if not exists (select 1 from pg_namespace where nspname = schema_name) then
      continue;
    end if;

    for type_ns, type_name in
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
        execute format('grant usage on type %I.%I to nodexpro_backup', type_ns, type_name);
      exception
        when insufficient_privilege then
          null;
      end;
    end loop;
  end loop;

  select
    count(*),
    coalesce(string_agg(format('%I.%I', n.nspname, t.typname), ', ' order by n.nspname, t.typname), '')
  into leftover, leftover_names
  from pg_type t
  join pg_namespace n on n.oid = t.typnamespace
  where n.nspname in ('auth', 'storage', 'realtime')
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
    and not has_type_privilege('nodexpro_backup', t.oid, 'USAGE');

  if leftover > 0 then
    raise exception
      'nodexpro_backup still lacks USAGE on % type(s): %. Transaction rolls back. Do not grant the postgres role. Type USAGE is not EXECUTE.',
      leftover,
      leftover_names;
  end if;
end
$backup_types$;
