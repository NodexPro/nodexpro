-- Read-only. Does not create a role. Does not change privileges.
-- PUBLIC is not a PostgreSQL role: detect it only via ACL grantee = 0
-- (aclexplode + acldefault). Do not use has_*_privilege('public', ...).
-- Also: column ACLs, transitive membership / SET ROLE, system and extension routines.

with recursive dump_schemas as (
  select unnest(array[
    'public', 'auth', 'storage', 'vault', 'extensions',
    'realtime', 'graphql_public', 'net', 'cron'
  ]::text[]) as nspname
),
named_executors as (
  select unnest(array[
    'authenticated', 'anon', 'service_role', 'authenticator'
  ]::text[]) as rolname
),
backup_flag as (
  select exists (select 1 from pg_roles where rolname = 'nodexpro_backup') as exists
),
ext_schemas as (
  select e.extnamespace as nspoid, n.nspname, e.extname
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
),
-- Real extension membership only. Schema coincidence is not membership.
extension_procs as (
  select
    d.objid as proc_oid,
    e.extname
  from pg_depend d
  join pg_extension e on e.oid = d.refobjid
  where d.classid = 'pg_proc'::regclass
    and d.refclassid = 'pg_extension'::regclass
    and d.deptype = 'e'
),
target_schemas as (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname not in ('information_schema', 'pg_toast')
    and n.nspname not like 'pg_temp%'
    and n.nspname not like 'pg_toast_temp%'
    and n.nspname <> 'pg_catalog'
    and (
      n.nspname in (select d.nspname from dump_schemas d)
      or exists (
        select 1
        from aclexplode(coalesce(n.nspacl, acldefault('n'::"char", n.nspowner))) a
        where a.grantee = 0
          and a.privilege_type = 'USAGE'
      )
      or n.oid in (select s.nspoid from ext_schemas s)
    )
),
routine_schemas as (
  select nspoid, nspname from target_schemas
  union
  select nspoid, nspname from ext_schemas
  union
  select oid, nspname from pg_namespace where nspname = 'pg_catalog'
),
backup_role_tree as (
  select
    r.oid as role_id,
    r.rolname as role_name,
    0 as depth,
    array[r.oid] as path,
    true as inherit_chain
  from pg_roles r
  where r.rolname = 'nodexpro_backup'
  union all
  select
    g.oid,
    g.rolname,
    t.depth + 1,
    t.path || g.oid,
    t.inherit_chain and mbr.rolinherit
  from backup_role_tree t
  join pg_auth_members m on m.member = t.role_id
  join pg_roles g on g.oid = m.roleid
  join pg_roles mbr on mbr.oid = t.role_id
  where t.depth < 32
    and not (g.oid = any (t.path))
),
table_findings as (
  select
    'table_write'::text as section,
    n.nspname as schema_name,
    c.relname as object_name,
    case c.relkind
      when 'r' then 'table'
      when 'p' then 'partitioned_table'
      when 'v' then 'view'
      when 'm' then 'materialized_view'
      when 'f' then 'foreign_table'
      else c.relkind::text
    end as kind,
    null::text as volatility,
    false as security_definer,
    exists (
      select 1
      from aclexplode(coalesce(c.relacl, acldefault('r'::"char", c.relowner))) a
      where a.grantee = 0
        and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    ) as public_effective,
    exists (
      select 1
      from aclexplode(c.relacl) a
      join pg_roles r on r.oid = a.grantee
      join named_executors e on e.rolname = r.rolname
      where a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    ) as named_postgrest,
    case
      when (select exists from backup_flag)
        then has_table_privilege('nodexpro_backup', c.oid, 'INSERT')
          or has_table_privilege('nodexpro_backup', c.oid, 'UPDATE')
          or has_table_privilege('nodexpro_backup', c.oid, 'DELETE')
          or has_table_privilege('nodexpro_backup', c.oid, 'TRUNCATE')
      else null::boolean
    end as backup_effective,
    true as looks_mutating,
    (
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from aclexplode(coalesce(c.relacl, acldefault('r'::"char", c.relowner))) a
      where a.grantee = 0
        and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    ) as note,
    'public_table_write'::text as risk
  from pg_class c
  join target_schemas n on n.nspoid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and (
      exists (
        select 1
        from aclexplode(coalesce(c.relacl, acldefault('r'::"char", c.relowner))) a
        where a.grantee = 0
          and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      )
      or (
        (select exists from backup_flag)
        and (
          has_table_privilege('nodexpro_backup', c.oid, 'INSERT')
          or has_table_privilege('nodexpro_backup', c.oid, 'UPDATE')
          or has_table_privilege('nodexpro_backup', c.oid, 'DELETE')
          or has_table_privilege('nodexpro_backup', c.oid, 'TRUNCATE')
        )
      )
    )
),
column_findings as (
  select
    'column_write'::text as section,
    n.nspname as schema_name,
    concat(c.relname, '.', att.attname) as object_name,
    'column'::text as kind,
    null::text as volatility,
    false as security_definer,
    exists (
      select 1
      from aclexplode(att.attacl) a
      where a.grantee = 0
        and a.privilege_type in ('INSERT', 'UPDATE')
    ) as public_effective,
    exists (
      select 1
      from aclexplode(att.attacl) a
      join pg_roles r on r.oid = a.grantee
      join named_executors e on e.rolname = r.rolname
      where a.privilege_type in ('INSERT', 'UPDATE')
    ) as named_postgrest,
    case
      when (select exists from backup_flag) then
        has_column_privilege('nodexpro_backup', c.oid, att.attname, 'INSERT')
        or has_column_privilege('nodexpro_backup', c.oid, att.attname, 'UPDATE')
      else null::boolean
    end as backup_effective,
    true as looks_mutating,
    (
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from aclexplode(att.attacl) a
      where a.grantee = 0
        and a.privilege_type in ('INSERT', 'UPDATE')
    ) as note,
    'public_column_write'::text as risk
  from pg_attribute att
  join pg_class c on c.oid = att.attrelid
  join target_schemas n on n.nspoid = c.relnamespace
  where att.attnum > 0
    and not att.attisdropped
    and att.attacl is not null
    and exists (
      select 1
      from aclexplode(att.attacl) a
      where a.grantee = 0
        and a.privilege_type in ('INSERT', 'UPDATE')
    )
),
sequence_findings as (
  select
    'sequence_write'::text as section,
    n.nspname as schema_name,
    c.relname as object_name,
    'sequence'::text as kind,
    null::text as volatility,
    false as security_definer,
    exists (
      select 1
      from aclexplode(coalesce(c.relacl, acldefault('s'::"char", c.relowner))) a
      where a.grantee = 0
        and a.privilege_type in ('USAGE', 'UPDATE')
    ) as public_effective,
    false as named_postgrest,
    case
      when (select exists from backup_flag) then
        has_sequence_privilege('nodexpro_backup', c.oid, 'USAGE')
        or has_sequence_privilege('nodexpro_backup', c.oid, 'UPDATE')
      else null::boolean
    end as backup_effective,
    true as looks_mutating,
    (
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from aclexplode(coalesce(c.relacl, acldefault('s'::"char", c.relowner))) a
      where a.grantee = 0
        and a.privilege_type in ('USAGE', 'UPDATE', 'SELECT')
    ) as note,
    'public_sequence_write'::text as risk
  from pg_class c
  join target_schemas n on n.nspoid = c.relnamespace
  where c.relkind = 'S'
    and (
      exists (
        select 1
        from aclexplode(coalesce(c.relacl, acldefault('s'::"char", c.relowner))) a
        where a.grantee = 0
          and a.privilege_type in ('USAGE', 'UPDATE')
      )
      or (
        (select exists from backup_flag)
        and (
          has_sequence_privilege('nodexpro_backup', c.oid, 'USAGE')
          or has_sequence_privilege('nodexpro_backup', c.oid, 'UPDATE')
        )
      )
    )
),
routine_findings as (
  select
    'routine_execute'::text as section,
    n.nspname as schema_name,
    concat(p.proname, '(', pg_get_function_identity_arguments(p.oid), ')') as object_name,
    case p.prokind
      when 'p' then 'procedure'
      when 'f' then 'function'
      else p.prokind::text
    end as kind,
    case p.provolatile
      when 'v' then 'volatile'
      when 's' then 'stable'
      when 'i' then 'immutable'
      else p.provolatile::text
    end as volatility,
    p.prosecdef as security_definer,
    exists (
      select 1
      from aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
      where a.grantee = 0
        and a.privilege_type = 'EXECUTE'
    ) as public_effective,
    exists (
      select 1
      from aclexplode(p.proacl) a
      join pg_roles r on r.oid = a.grantee
      join named_executors e on e.rolname = r.rolname
      where a.privilege_type = 'EXECUTE'
    ) as named_postgrest,
    case
      when (select exists from backup_flag)
        then has_function_privilege('nodexpro_backup', p.oid, 'EXECUTE')
      else null::boolean
    end as backup_effective,
    (
      coalesce(p.prosrc, '') ~* '(insert|update|delete|truncate|nextval|setval|\mcopy\M|dblink|http_|net\.http|cron\.|vault\.)'
      or p.prokind = 'p'
    ) as looks_mutating,
    concat_ws(
      ',',
      case when p.prosecdef then 'security_definer' else 'invoker' end,
      case when p.proacl is null then 'default_acl_public' else 'explicit_acl' end,
      l.lanname,
      case when n.nspname = 'pg_catalog' then 'pg_catalog' end,
      (
        select string_agg(distinct ep.extname, ',' order by ep.extname)
        from extension_procs ep
        where ep.proc_oid = p.oid
      ),
      (
        select string_agg(r.rolname, ',' order by r.rolname)
        from aclexplode(p.proacl) a
        join pg_roles r on r.oid = a.grantee
        where a.privilege_type = 'EXECUTE'
      )
    ) as note,
    case
      when n.nspname = 'pg_catalog' then 'system_routine'
      when exists (select 1 from extension_procs ep where ep.proc_oid = p.oid) then 'extension_routine'
      when p.prosecdef
        and exists (
          select 1
          from aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
        and exists (
          select 1
          from aclexplode(p.proacl) a
          join pg_roles r on r.oid = a.grantee
          join named_executors e on e.rolname = r.rolname
          where a.privilege_type = 'EXECUTE'
        )
        then 'close_public_keep_named'
      when p.prosecdef
        and exists (
          select 1
          from aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
        then 'public_only_definer'
      else 'public_invoker'
    end as risk
  from pg_proc p
  join routine_schemas n on n.nspoid = p.pronamespace
  join pg_language l on l.oid = p.prolang
  where p.prokind in ('f', 'p')
    and exists (
      select 1
      from aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
      where a.grantee = 0
        and a.privilege_type = 'EXECUTE'
    )
    and (
      p.prosecdef
      or p.prokind = 'p'
      or coalesce(p.prosrc, '') ~* '(insert|update|delete|truncate|nextval|setval|\mcopy\M|dblink|http_|net\.http|cron\.|vault\.)'
    )
),
schema_findings as (
  select
    'schema_create'::text as section,
    n.nspname as schema_name,
    n.nspname as object_name,
    'schema'::text as kind,
    null::text as volatility,
    false as security_definer,
    exists (
      select 1
      from aclexplode(coalesce(ns.nspacl, acldefault('n'::"char", ns.nspowner))) a
      where a.grantee = 0
        and a.privilege_type = 'CREATE'
    ) as public_effective,
    false as named_postgrest,
    case
      when (select exists from backup_flag)
        then has_schema_privilege('nodexpro_backup', n.nspoid, 'CREATE')
      else null::boolean
    end as backup_effective,
    true as looks_mutating,
    (
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from aclexplode(coalesce(ns.nspacl, acldefault('n'::"char", ns.nspowner))) a
      where a.grantee = 0
        and a.privilege_type in ('USAGE', 'CREATE')
    ) as note,
    'public_schema_create'::text as risk
  from target_schemas n
  join pg_namespace ns on ns.oid = n.nspoid
  where exists (
      select 1
      from aclexplode(coalesce(ns.nspacl, acldefault('n'::"char", ns.nspowner))) a
      where a.grantee = 0
        and a.privilege_type = 'CREATE'
    )
    or (
      (select exists from backup_flag)
      and has_schema_privilege('nodexpro_backup', n.nspoid, 'CREATE')
    )
),
database_findings as (
  select
    'database_create'::text as section,
    db.datname::text as schema_name,
    db.datname::text as object_name,
    'database'::text as kind,
    null::text as volatility,
    false as security_definer,
    exists (
      select 1
      from aclexplode(coalesce(db.datacl, acldefault('d'::"char", db.datdba))) a
      where a.grantee = 0
        and a.privilege_type = 'CREATE'
    ) as public_effective,
    false as named_postgrest,
    case
      when (select exists from backup_flag)
        then has_database_privilege('nodexpro_backup', db.datname, 'CREATE')
      else null::boolean
    end as backup_effective,
    true as looks_mutating,
    (
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from aclexplode(coalesce(db.datacl, acldefault('d'::"char", db.datdba))) a
      where a.grantee = 0
    ) as note,
    'public_database_create'::text as risk
  from pg_database db
  where db.datname = current_database()
    and (
      exists (
        select 1
        from aclexplode(coalesce(db.datacl, acldefault('d'::"char", db.datdba))) a
        where a.grantee = 0
          and a.privilege_type = 'CREATE'
      )
      or (
        (select exists from backup_flag)
        and has_database_privilege('nodexpro_backup', db.datname, 'CREATE')
      )
    )
),
default_acl_findings as (
  select
    'default_acl'::text as section,
    coalesce(n.nspname, current_database()::text) as schema_name,
    concat('default:', d.defaclobjtype::text) as object_name,
    'default_acl'::text as kind,
    null::text as volatility,
    false as security_definer,
    a.grantee = 0 as public_effective,
    exists (
      select 1
      from pg_roles r
      join named_executors e on e.rolname = r.rolname
      where r.oid = a.grantee
    ) as named_postgrest,
    case
      when (select exists from backup_flag)
        then a.grantee = (select oid from pg_roles where rolname = 'nodexpro_backup')
      else null::boolean
    end as backup_effective,
    a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'USAGE', 'EXECUTE') as looks_mutating,
    concat_ws(',', a.privilege_type, case when a.grantee = 0 then 'grantee=0' else coalesce((select rolname from pg_roles r where r.oid = a.grantee), a.grantee::text) end) as note,
    'default_acl_write_or_execute'::text as risk
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  cross join lateral aclexplode(d.defaclacl) a
  where a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'USAGE', 'EXECUTE')
    and (
      a.grantee = 0
      or (
        (select exists from backup_flag)
        and a.grantee = (select oid from pg_roles where rolname = 'nodexpro_backup')
      )
    )
),
membership_findings as (
  select
    'set_role'::text as section,
    'cluster'::text as schema_name,
    concat('nodexpro_backup => ', t.role_name) as object_name,
    'membership'::text as kind,
    null::text as volatility,
    false as security_definer,
    false as public_effective,
    false as named_postgrest,
    true as backup_effective,
    t.role_name in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role') as looks_mutating,
    concat_ws(
      ',',
      'set_role',
      case when t.inherit_chain then 'inherit_privileges' else 'set_role_only' end,
      'depth=' || t.depth::text
    ) as note,
    case
      when t.role_name = 'postgres' then 'inherits_postgres'
      else 'set_role_target'
    end as risk
  from backup_role_tree t
  where t.depth > 0
),
public_inherit_note as (
  select
    'role_membership'::text as section,
    'cluster'::text as schema_name,
    'every_login -> ACL grantee=0'::text as object_name,
    'membership'::text as kind,
    null::text as volatility,
    false as security_definer,
    true as public_effective,
    false as named_postgrest,
    (select exists from backup_flag) as backup_effective,
    false as looks_mutating,
    'PUBLIC is not a role; privileges with grantee=0 apply to every role'::text as note,
    'inherits_public'::text as risk
)
select *
from (
  select * from table_findings
  union all
  select * from column_findings
  union all
  select * from sequence_findings
  union all
  select * from routine_findings
  union all
  select * from schema_findings
  union all
  select * from database_findings
  union all
  select * from default_acl_findings
  union all
  select * from membership_findings
  union all
  select * from public_inherit_note
) as inspect_rows
order by
  case inspect_rows.section
    when 'table_write' then 1
    when 'column_write' then 2
    when 'sequence_write' then 3
    when 'schema_create' then 4
    when 'database_create' then 5
    when 'default_acl' then 6
    when 'set_role' then 7
    when 'role_membership' then 8
    else 9
  end,
  case inspect_rows.risk
    when 'public_table_write' then 1
    when 'public_column_write' then 2
    when 'public_sequence_write' then 3
    when 'inherits_postgres' then 4
    when 'set_role_target' then 5
    when 'public_only_definer' then 6
    when 'close_public_keep_named' then 7
    when 'extension_routine' then 8
    when 'system_routine' then 9
    when 'public_invoker' then 10
    else 11
  end,
  inspect_rows.security_definer desc nulls last,
  inspect_rows.looks_mutating desc,
  inspect_rows.schema_name,
  inspect_rows.object_name;
