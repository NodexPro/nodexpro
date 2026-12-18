-- READ ONLY. Run in Supabase SQL Editor as a single statement.
-- Does not ALTER ROLE, does not NOTIFY, does not apply 281.
-- 281 was REJECTED 2026-12-18 after this catalog diagnosis. Do not apply.
-- This query CALCULATES effective statement_timeout from pg_roles /
-- pg_db_role_setting / pg_settings and the PostgREST impersonation model.
-- It is NOT SHOW statement_timeout of the SQL Editor session, and it is NOT
-- a REST measurement of current_setting('statement_timeout') under a
-- service_role JWT. Isolated SET ROLE proof is also modelled, not production REST.

WITH
want(rolname) AS (
  VALUES
    ('authenticator'::name),
    ('service_role'::name),
    ('anon'::name),
    ('authenticated'::name)
),
cluster_guc AS (
  SELECT
    s.setting AS raw,
    s.setting::bigint AS timeout_ms,
    s.source,
    s.boot_val,
    s.reset_val,
    s.pending_restart
  FROM pg_settings s
  WHERE s.name = 'statement_timeout'
),
db_set AS (
  SELECT
    d.datname AS database_name,
    split_part(c, '=', 2) AS raw
  FROM pg_db_role_setting s
  JOIN pg_database d ON d.oid = s.setdatabase
  CROSS JOIN LATERAL unnest(COALESCE(s.setconfig, ARRAY[]::text[])) AS c
  WHERE s.setrole = 0
    AND c LIKE 'statement_timeout=%'
),
role_set AS (
  SELECT
    r.rolname,
    split_part(c, '=', 2) AS raw
  FROM pg_roles r
  JOIN want w ON w.rolname = r.rolname
  CROSS JOIN LATERAL unnest(COALESCE(r.rolconfig, ARRAY[]::text[])) AS c
  WHERE c LIKE 'statement_timeout=%'
),
role_all_db_set AS (
  SELECT
    r.rolname,
    split_part(c, '=', 2) AS raw
  FROM pg_db_role_setting s
  JOIN pg_roles r ON r.oid = s.setrole
  JOIN want w ON w.rolname = r.rolname
  CROSS JOIN LATERAL unnest(COALESCE(s.setconfig, ARRAY[]::text[])) AS c
  WHERE s.setdatabase = 0
    AND c LIKE 'statement_timeout=%'
),
role_in_db AS (
  SELECT
    r.rolname,
    d.datname AS database_name,
    split_part(c, '=', 2) AS raw
  FROM pg_db_role_setting s
  JOIN pg_roles r ON r.oid = s.setrole
  JOIN pg_database d ON d.oid = s.setdatabase
  JOIN want w ON w.rolname = r.rolname
  CROSS JOIN LATERAL unnest(COALESCE(s.setconfig, ARRAY[]::text[])) AS c
  WHERE c LIKE 'statement_timeout=%'
),
parse(raw, timeout_ms) AS (
  SELECT raw,
    CASE
      WHEN raw IS NULL THEN NULL
      WHEN btrim(raw) IN ('', '0') THEN 0::bigint
      WHEN raw ~ '^[0-9]+$' THEN raw::bigint
      WHEN raw ~ '^[0-9]+(\.[0-9]+)?ms$' THEN trunc(substring(raw FROM '^[0-9.]+')::numeric)::bigint
      WHEN raw ~ '^[0-9]+(\.[0-9]+)?s$' THEN trunc(substring(raw FROM '^[0-9.]+')::numeric * 1000)::bigint
      WHEN raw ~ '^[0-9]+(\.[0-9]+)?min$' THEN trunc(substring(raw FROM '^[0-9.]+')::numeric * 60000)::bigint
      WHEN raw ~ '^[0-9]+(\.[0-9]+)?h$' THEN trunc(substring(raw FROM '^[0-9.]+')::numeric * 3600000)::bigint
      ELSE NULL
    END
  FROM (
    SELECT raw FROM cluster_guc
    UNION ALL SELECT raw FROM db_set
    UNION ALL SELECT raw FROM role_set
    UNION ALL SELECT raw FROM role_all_db_set
    UNION ALL SELECT raw FROM role_in_db
    UNION ALL SELECT current_setting('statement_timeout')
  ) u
),
ms AS (
  SELECT DISTINCT raw, timeout_ms FROM parse
),
auth_login AS (
  SELECT
    COALESCE(
      (SELECT m.timeout_ms FROM role_in_db d JOIN ms m ON m.raw = d.raw
        WHERE d.rolname = 'authenticator' AND d.database_name = current_database() LIMIT 1),
      (SELECT m.timeout_ms FROM role_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = 'authenticator' LIMIT 1),
      (SELECT m.timeout_ms FROM role_all_db_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = 'authenticator' LIMIT 1),
      (SELECT m.timeout_ms FROM db_set d JOIN ms m ON m.raw = d.raw
        WHERE d.database_name = current_database() LIMIT 1),
      (SELECT timeout_ms FROM cluster_guc)
    ) AS timeout_ms,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM role_in_db
        WHERE rolname = 'authenticator' AND database_name = current_database()
      ) THEN 'authenticator IN DATABASE ' || current_database()
      WHEN EXISTS (SELECT 1 FROM role_set WHERE rolname = 'authenticator')
        OR EXISTS (SELECT 1 FROM role_all_db_set WHERE rolname = 'authenticator')
        THEN 'authenticator ALTER ROLE'
      WHEN EXISTS (SELECT 1 FROM db_set WHERE database_name = current_database())
        THEN 'ALTER DATABASE ' || current_database()
      ELSE 'cluster pg_settings (' || (SELECT source FROM cluster_guc) || ')'
    END AS inherits_from
),
impersonated AS (
  SELECT
    w.rolname,
    COALESCE(
      (SELECT m.timeout_ms FROM role_in_db d JOIN ms m ON m.raw = d.raw
        WHERE d.rolname = w.rolname AND d.database_name = current_database() LIMIT 1),
      (SELECT m.timeout_ms FROM role_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = w.rolname LIMIT 1),
      (SELECT m.timeout_ms FROM role_all_db_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = w.rolname LIMIT 1)
    ) AS own_timeout_ms,
    EXISTS (
      SELECT 1 FROM role_in_db d
      WHERE d.rolname = w.rolname AND d.database_name = current_database()
      UNION ALL
      SELECT 1 FROM role_set r WHERE r.rolname = w.rolname
      UNION ALL
      SELECT 1 FROM role_all_db_set r WHERE r.rolname = w.rolname
    ) AS has_own_setting
  FROM want w
),
effective AS (
  SELECT
    i.rolname,
    CASE
      WHEN i.has_own_setting THEN i.own_timeout_ms
      ELSE (SELECT timeout_ms FROM auth_login)
    END AS effective_ms,
    CASE
      WHEN i.has_own_setting AND EXISTS (
        SELECT 1 FROM role_in_db d
        WHERE d.rolname = i.rolname AND d.database_name = current_database()
      ) THEN i.rolname::text || ' IN DATABASE ' || current_database()
      WHEN i.has_own_setting THEN i.rolname::text || ' ALTER ROLE'
      ELSE (SELECT inherits_from FROM auth_login)
    END AS inherits_from
  FROM impersonated i
),
role_own_for_281 AS (
  SELECT
    w.rolname,
    COALESCE(
      (SELECT m.timeout_ms FROM role_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = w.rolname LIMIT 1),
      (SELECT m.timeout_ms FROM role_all_db_set r JOIN ms m ON m.raw = r.raw
        WHERE r.rolname = w.rolname LIMIT 1)
    ) AS role_ms,
    EXISTS (
      SELECT 1 FROM role_set r WHERE r.rolname = w.rolname
      UNION ALL
      SELECT 1 FROM role_all_db_set r WHERE r.rolname = w.rolname
    ) AS has_role_setting
  FROM want w
  WHERE w.rolname IN ('authenticator', 'service_role')
),
simulated_281 AS (
  SELECT
    r.rolname,
    CASE
      WHEN COALESCE(r.role_ms, 0) = 0 OR COALESCE(r.role_ms, 0) > 60000 THEN 60000
      ELSE r.role_ms
    END AS after_role_ms,
    CASE
      WHEN COALESCE(r.role_ms, 0) = 0 OR COALESCE(r.role_ms, 0) > 60000 THEN 'would SET 60s'
      ELSE 'would KEEP existing role setting'
    END AS action_281
  FROM role_own_for_281 r
),
sim_impersonated AS (
  SELECT
    w.rolname,
    COALESCE(
      (SELECT m.timeout_ms FROM role_in_db d JOIN ms m ON m.raw = d.raw
        WHERE d.rolname = w.rolname AND d.database_name = current_database() LIMIT 1),
      CASE
        WHEN w.rolname IN ('authenticator', 'service_role') THEN
          (SELECT after_role_ms FROM simulated_281 s WHERE s.rolname = w.rolname)
        ELSE i.own_timeout_ms
      END
    ) AS own_after_ms,
    (
      EXISTS (
        SELECT 1 FROM role_in_db d
        WHERE d.rolname = w.rolname AND d.database_name = current_database()
      )
      OR w.rolname IN ('authenticator', 'service_role')
      OR i.has_own_setting
    ) AS has_own_after
  FROM want w
  JOIN impersonated i ON i.rolname = w.rolname
),
sim_auth_login AS (
  SELECT
    COALESCE(
      (SELECT own_after_ms FROM sim_impersonated WHERE rolname = 'authenticator'),
      (SELECT m.timeout_ms FROM db_set d JOIN ms m ON m.raw = d.raw
        WHERE d.database_name = current_database() LIMIT 1),
      (SELECT timeout_ms FROM cluster_guc)
    ) AS timeout_ms
),
sim_effective AS (
  SELECT
    s.rolname,
    CASE
      WHEN s.has_own_after THEN s.own_after_ms
      ELSE (SELECT timeout_ms FROM sim_auth_login)
    END AS after_effective_ms
  FROM sim_impersonated s
)
SELECT
  1 AS sort_order,
  'this_sql_editor_session'::text AS layer,
  current_user AS role_name,
  current_database() AS database_name,
  current_setting('statement_timeout') AS raw_value,
  (SELECT timeout_ms FROM ms WHERE raw = current_setting('statement_timeout') LIMIT 1) AS timeout_ms,
  NULL::text AS inherits_from,
  NULL::bigint AS effective_postgrest_ms,
  NULL::bigint AS simulated_281_effective_ms,
  NULL::boolean AS would_281_increase_effective,
  'Dashboard/SQL Editor uses the postgres role, not PostgREST'::text AS notes
UNION ALL
SELECT
  2,
  'cluster_pg_settings',
  NULL,
  NULL,
  g.raw,
  g.timeout_ms,
  'source=' || g.source || ' boot=' || COALESCE(g.boot_val, '') || ' reset=' || COALESCE(g.reset_val, ''),
  NULL,
  NULL,
  NULL,
  CASE WHEN g.timeout_ms = 0 THEN 'unlimited at cluster layer' ELSE 'cluster default ' || g.timeout_ms::text || 'ms' END
FROM cluster_guc g
UNION ALL
SELECT
  3,
  'database_alter_database',
  NULL,
  d.database_name,
  d.raw,
  m.timeout_ms,
  'ALTER DATABASE ' || d.database_name,
  NULL,
  NULL,
  NULL,
  CASE WHEN m.timeout_ms = 0 THEN 'explicit 0 = unlimited at database layer' ELSE NULL END
FROM db_set d
JOIN ms m ON m.raw = d.raw
UNION ALL
SELECT
  4,
  'role_rolconfig_dump',
  r.rolname,
  NULL,
  array_to_string(r.rolconfig, ', '),
  NULL,
  CASE WHEN r.rolcanlogin THEN 'LOGIN' ELSE 'NOLOGIN' END,
  NULL,
  NULL,
  NULL,
  'full rolconfig; statement_timeout may be absent (inherit)'
FROM pg_roles r
JOIN want w ON w.rolname = r.rolname
UNION ALL
SELECT
  5,
  'role_alter_role',
  r.rolname,
  NULL,
  r.raw,
  m.timeout_ms,
  'ALTER ROLE ' || r.rolname::text,
  NULL,
  NULL,
  NULL,
  CASE WHEN m.timeout_ms = 0 THEN 'explicit 0 = unlimited at role layer' ELSE NULL END
FROM role_set r
JOIN ms m ON m.raw = r.raw
UNION ALL
SELECT
  6,
  'role_alter_role_setdatabase_0',
  r.rolname,
  NULL,
  r.raw,
  m.timeout_ms,
  'pg_db_role_setting setdatabase=0 for ' || r.rolname::text,
  NULL,
  NULL,
  NULL,
  NULL
FROM role_all_db_set r
JOIN ms m ON m.raw = r.raw
UNION ALL
SELECT
  7,
  'role_in_database',
  d.rolname,
  d.database_name,
  d.raw,
  m.timeout_ms,
  'ALTER ROLE ' || d.rolname::text || ' IN DATABASE ' || d.database_name,
  NULL,
  NULL,
  NULL,
  CASE WHEN m.timeout_ms = 0 THEN 'explicit 0 = unlimited IN DATABASE' ELSE NULL END
FROM role_in_db d
JOIN ms m ON m.raw = d.raw
UNION ALL
SELECT
  8,
  'role_missing_own_setting',
  w.rolname,
  current_database(),
  NULL,
  NULL,
  'no ALTER ROLE / IN DATABASE statement_timeout — inherits authenticator login GUC after SET ROLE',
  NULL,
  NULL,
  NULL,
  NULL
FROM want w
WHERE NOT EXISTS (
  SELECT 1 FROM role_set r WHERE r.rolname = w.rolname
  UNION ALL
  SELECT 1 FROM role_all_db_set r WHERE r.rolname = w.rolname
  UNION ALL
  SELECT 1 FROM role_in_db d WHERE d.rolname = w.rolname AND d.database_name = current_database()
)
UNION ALL
SELECT
  9,
  'effective_postgrest_after_set_role',
  e.rolname,
  current_database(),
  NULL,
  e.effective_ms,
  e.inherits_from,
  e.effective_ms,
  se.after_effective_ms,
  CASE
    WHEN e.rolname NOT IN ('authenticator', 'service_role') THEN false
    WHEN e.effective_ms IS NULL THEN NULL
    WHEN e.effective_ms = 0 AND se.after_effective_ms > 0 THEN false
    WHEN se.after_effective_ms > COALESCE(NULLIF(e.effective_ms, 0), 0)
      AND e.effective_ms > 0 THEN true
    ELSE false
  END,
  CASE
    WHEN e.effective_ms = 0 THEN 'current effective is unlimited'
    WHEN e.rolname NOT IN ('authenticator', 'service_role') THEN '281 does not ALTER this role'
    WHEN se.after_effective_ms > e.effective_ms AND e.effective_ms > 0
      THEN '281 would WEAKEN protection (effective timeout would grow)'
    WHEN se.after_effective_ms = e.effective_ms
      THEN '281 would not change effective timeout — migration not needed for this role'
    WHEN e.effective_ms = 0 AND se.after_effective_ms = 60000
      THEN '281 would add a 60s ceiling on unlimited — tighter, not weaker'
    WHEN se.after_effective_ms < e.effective_ms
      THEN '281 would tighten an existing longer timeout'
    ELSE (SELECT action_281 FROM simulated_281 s WHERE s.rolname = e.rolname)
  END
FROM effective e
JOIN sim_effective se ON se.rolname = e.rolname
ORDER BY sort_order, role_name NULLS FIRST, database_name NULLS FIRST;
