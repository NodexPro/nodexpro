-- Read-only verification after create-nodexpro-backup-role.sql.
-- Role must still be NOLOGIN. SET ROLE works for the SQL Editor role.
-- Do not ALTER LOGIN or password until every result below is clean.
-- Accessible schemas = has_schema_privilege(nodexpro_backup, USAGE), excluding catalogs.

select
  rolname,
  rolcanlogin,
  rolsuper,
  rolcreatedb,
  rolcreaterole,
  rolreplication,
  rolbypassrls,
  rolconnlimit
from pg_roles
where rolname = 'nodexpro_backup';

select pg_has_role('nodexpro_backup', 'postgres', 'member') as backup_is_member_of_postgres;

-- rolcanlogin must be false here.

with accessible as (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
    and n.nspname not like 'pg_temp%'
    and n.nspname not like 'pg_toast_temp%'
    and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
)
select
  a.nspname as schema_name,
  c.relname as table_name,
  has_table_privilege('nodexpro_backup', c.oid, 'insert') as can_insert,
  has_table_privilege('nodexpro_backup', c.oid, 'update') as can_update,
  has_table_privilege('nodexpro_backup', c.oid, 'delete') as can_delete,
  has_table_privilege('nodexpro_backup', c.oid, 'truncate') as can_truncate
from pg_class c
join accessible a on a.nspoid = c.relnamespace
where c.relkind in ('r', 'p')
  and (
    has_table_privilege('nodexpro_backup', c.oid, 'insert')
    or has_table_privilege('nodexpro_backup', c.oid, 'update')
    or has_table_privilege('nodexpro_backup', c.oid, 'delete')
    or has_table_privilege('nodexpro_backup', c.oid, 'truncate')
  )
order by 1, 2;

with accessible as (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
    and n.nspname not like 'pg_temp%'
    and n.nspname not like 'pg_toast_temp%'
    and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
)
select
  a.nspname as schema_name,
  p.proname as routine_name,
  p.prokind,
  p.provolatile,
  pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join accessible a on a.nspoid = p.pronamespace
where p.prosecdef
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
      from aclexplode(p.proacl) x
      where x.grantee = 0
        and x.privilege_type = 'EXECUTE'
    )
  )
order by 1, 2;

with accessible as (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
    and n.nspname not like 'pg_temp%'
    and n.nspname not like 'pg_toast_temp%'
    and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
)
select
  a.nspname,
  c.relname,
  has_sequence_privilege('nodexpro_backup', c.oid, 'usage') as can_usage,
  has_sequence_privilege('nodexpro_backup', c.oid, 'update') as can_update,
  has_sequence_privilege('nodexpro_backup', c.oid, 'select') as can_select
from pg_class c
join accessible a on a.nspoid = c.relnamespace
where c.relkind = 'S'
  and (
    has_sequence_privilege('nodexpro_backup', c.oid, 'usage')
    or has_sequence_privilege('nodexpro_backup', c.oid, 'update')
  )
order by 1, 2;

with accessible as (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
    and n.nspname not like 'pg_temp%'
    and n.nspname not like 'pg_toast_temp%'
    and has_schema_privilege('nodexpro_backup', n.oid, 'USAGE')
)
select
  a.nspname as schema_name,
  c.relname as table_name,
  att.attname as column_name,
  has_column_privilege('nodexpro_backup', c.oid, att.attname, 'insert') as can_insert,
  has_column_privilege('nodexpro_backup', c.oid, att.attname, 'update') as can_update
from pg_attribute att
join pg_class c on c.oid = att.attrelid
join accessible a on a.nspoid = c.relnamespace
where att.attnum > 0
  and not att.attisdropped
  and att.attacl is not null
  and exists (
    select 1
    from aclexplode(att.attacl) x
    where x.grantee = 0
      and x.privilege_type in ('INSERT', 'UPDATE')
  )
order by 1, 2, 3;

select
  has_schema_privilege('nodexpro_backup', 'public', 'create') as public_can_create,
  has_database_privilege('nodexpro_backup', current_database(), 'create') as db_can_create;

set role nodexpro_backup;
select current_user as now_user;
select has_schema_privilege('vault', 'create') as vault_can_create;
reset role;
