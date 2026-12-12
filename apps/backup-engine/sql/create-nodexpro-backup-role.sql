-- NodexPro backup role. Paste this entire file as ONE run (single DO block).
-- Atomic: any error, including BYPASSRLS denied, rolls back. The role will not exist.
-- Created NOLOGIN. Do not LOGIN and do not set a password here.
-- After this block succeeds, run verify-nodexpro-backup-role.sql, then
-- enable-nodexpro-backup-login.sql (LOGIN + password) only if verify is clean.
-- NOT superuser. NOT GRANT postgres. Do not Reset postgres.
-- Do not REVOKE FROM PUBLIC globally.
-- Targeted PUBLIC EXECUTE revoke only on SECURITY DEFINER routines that already
-- have a named GRANT (authenticated / anon / service_role / authenticator).
-- Do not change PUBLIC grants on tables, columns, or sequences. Leftover write
-- paths abort this block and roll back. Extension membership is not an exemption.
-- Do not change function bodies.
-- The new role has no named GRANTs. Do not REVOKE ALL ON ALL FUNCTIONS/PROCEDURES
-- FROM nodexpro_backup: hosted postgres does not own Storage routines such as
-- storage.protect_active_lifecycle_states, and that REVOKE is redundant. Do not
-- ALTER Storage functions. PUBLIC EXECUTE is enforced by leftover + targeted
-- DEFINER revoke.
-- GRANT USAGE ON TYPE (per enum/composite/domain) is required so pg_dump COPY
-- can read columns owned by supabase_auth_admin / supabase_storage_admin /
-- supabase_realtime_admin. PostgreSQL has no GRANT ... ON ALL TYPES IN SCHEMA.
-- This is not EXECUTE and not a table write.
-- GRANT SELECT ON ALL TABLES / GRANT USAGE ON SCHEMA is a snapshot. Tables
-- created later (storage.migrations, realtime.schema_migrations) need
-- grant-nodexpro-backup-dump-read.sql. ALTER DEFAULT PRIVILEGES here is only
-- IN SCHEMA public FOR ROLE postgres.

do $backup_role$
declare
  dump_schemas text[] := array[
    'public', 'auth', 'storage', 'vault', 'extensions',
    'realtime', 'graphql_public', 'net', 'cron'
  ];
  named_executors text[] := array[
    'authenticated', 'anon', 'service_role', 'authenticator'
  ];
  schema_name text;
  proc_ns text;
  proc_name text;
  proc_args text;
  proc_kind char;
  leftover int := 0;
  leftover_names text := '';
  type_ns text;
  type_name text;
begin
  perform pg_advisory_xact_lock(872314405);
  set local lock_timeout = '5s';
  set local statement_timeout = '60s';

  if exists (select 1 from pg_roles where rolname = 'nodexpro_backup') then
    raise exception 'nodexpro_backup already exists. Stop. Inspect it, then DROP ROLE nodexpro_backup only if unused. This script will not mutate a partial role.';
  end if;

  create role nodexpro_backup
    nologin
    nosuperuser
    nocreatedb
    nocreaterole
    noreplication
    inherit
    connection limit 2;

  execute format('grant connect on database %I to nodexpro_backup', current_database());
  execute format('revoke create on database %I from nodexpro_backup', current_database());
  execute format('revoke all on schema public from nodexpro_backup');

  foreach schema_name in array dump_schemas loop
    if not exists (select 1 from pg_namespace where nspname = schema_name) then
      continue;
    end if;

    execute format('grant usage on schema %I to nodexpro_backup', schema_name);
    execute format('revoke create on schema %I from nodexpro_backup', schema_name);
    execute format('grant select on all tables in schema %I to nodexpro_backup', schema_name);
    execute format('grant select on all sequences in schema %I to nodexpro_backup', schema_name);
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

  -- Other non-system schemas this role can actually use (PUBLIC USAGE).
  for schema_name in
    select n.nspname
    from pg_namespace n
    where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and n.nspname <> all (dump_schemas)
      and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
  loop
    execute format('revoke create on schema %I from nodexpro_backup', schema_name);
    execute format('grant select on all tables in schema %I to nodexpro_backup', schema_name);
    execute format('grant select on all sequences in schema %I to nodexpro_backup', schema_name);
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

  if exists (select 1 from pg_namespace where nspname = 'public') then
    execute 'alter default privileges in schema public grant select on tables to nodexpro_backup';
    execute 'alter default privileges in schema public grant select on sequences to nodexpro_backup';
  end if;

  -- Targeted PUBLIC EXECUTE close. Named PostgREST GRANTs stay.
  for proc_ns, proc_name, proc_args, proc_kind in
    select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), p.prokind
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and p.prosecdef
      and p.prokind in ('f', 'p')
      and p.prorettype <> 'trigger'::regtype
      and p.prorettype <> 'event_trigger'::regtype
      and p.proacl is not null
      and exists (
        select 1
        from aclexplode(p.proacl) pub
        where pub.grantee = 0
          and pub.privilege_type = 'EXECUTE'
      )
      and exists (
        select 1
        from aclexplode(p.proacl) named
        join pg_roles r on r.oid = named.grantee
        where named.privilege_type = 'EXECUTE'
          and r.rolname = any (named_executors)
      )
  loop
    if proc_kind = 'p' then
      execute format(
        'revoke execute on procedure %I.%I(%s) from public',
        proc_ns, proc_name, proc_args
      );
    else
      execute format(
        'revoke execute on function %I.%I(%s) from public',
        proc_ns, proc_name, proc_args
      );
    end if;
  end loop;

  begin
    execute 'alter role nodexpro_backup bypassrls';
  exception
    when insufficient_privilege then
      raise exception 'BYPASSRLS was denied. Transaction rolls back; nodexpro_backup will not exist. Do not GRANT postgres.';
  end;

  execute 'alter role nodexpro_backup set default_transaction_read_only = on';

  select
    count(*),
    coalesce(string_agg(item, ', ' order by item), '')
  into leftover, leftover_names
  from (
    select format('definer:%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as item
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and p.prosecdef
      and p.prokind in ('f', 'p')
      and p.prorettype <> 'trigger'::regtype
      and p.prorettype <> 'event_trigger'::regtype
      and (
        p.prokind = 'p'
        or p.provolatile = 'v'
        or coalesce(p.prosrc, '') ~* '(insert|update|delete|truncate|nextval|setval|\mcopy\M|dblink|http_|net\.http|cron\.|vault\.)'
      )
      and (
        p.proacl is null
        or exists (
          select 1
          from aclexplode(p.proacl) a
          where a.grantee = 0
            and a.privilege_type = 'EXECUTE'
        )
      )
    union all
    select format('table:%I.%I', n.nspname, c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and c.relkind in ('r', 'p')
      and (
        has_table_privilege('nodexpro_backup', c.oid, 'INSERT')
        or has_table_privilege('nodexpro_backup', c.oid, 'UPDATE')
        or has_table_privilege('nodexpro_backup', c.oid, 'DELETE')
        or has_table_privilege('nodexpro_backup', c.oid, 'TRUNCATE')
      )
    union all
    select format('sequence:%I.%I', n.nspname, c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and c.relkind = 'S'
      and (
        has_sequence_privilege('nodexpro_backup', c.oid, 'USAGE')
        or has_sequence_privilege('nodexpro_backup', c.oid, 'UPDATE')
      )
    union all
    select format('column:%I.%I.%I', n.nspname, c.relname, att.attname)
    from pg_attribute att
    join pg_class c on c.oid = att.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
      and att.attnum > 0
      and not att.attisdropped
      and att.attacl is not null
      and exists (
        select 1
        from aclexplode(att.attacl) a
        where a.grantee = 0
          and a.privilege_type in ('INSERT', 'UPDATE')
      )
    union all
    select format('type:%I.%I', n.nspname, t.typname)
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
      and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
      and n.nspname not like 'pg_temp%'
      and n.nspname not like 'pg_toast_temp%'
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
      and not has_type_privilege('nodexpro_backup', t.oid, 'USAGE')
  ) leftovers;

  if leftover > 0 then
    raise exception
      'Refusing nodexpro_backup: % leftover write path(s) remain in schemas the role can use (%). Effective rights include sequence USAGE/UPDATE and column writes. Extension membership is not an exemption. This script does not change PUBLIC table, column, or sequence grants. Named GRANT plus targeted PUBLIC EXECUTE revoke is required for SECURITY DEFINER, or do not create this role. Role stays NOLOGIN and this transaction rolls back. Do not GRANT postgres. Do not REVOKE FROM PUBLIC globally.',
      leftover,
      leftover_names;
  end if;
end
$backup_role$;

-- Do not ALTER LOGIN or password here. Run verify-nodexpro-backup-role.sql next.
