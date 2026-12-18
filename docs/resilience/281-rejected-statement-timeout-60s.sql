-- 281 REJECTED — 2026-12-18
-- NOT in supabase/migrations. NOT in the 271 replay chain. DO NOT APPLY.
-- Production catalog diagnosis (owner SQL Editor, 2026-12-18):
--   calculated from pg_roles / pg_db_role_setting / pg_settings
--   NOT a REST measurement of current_setting('statement_timeout')
--   under a service_role JWT via PostgREST.
--   anon            statement_timeout = 3s
--   authenticated   statement_timeout = 8s
--   authenticator   statement_timeout = 8s
--   lock_timeout    8s
--   service_role    no own statement_timeout -> inherits authenticator 8s
-- 281 keep-if-stricter would KEEP authenticator 8s and SET service_role 60s
-- (unset/0). PostgREST impersonated SET LOCAL would then raise the effective
-- supabaseAdmin timeout from 8s to 60s and weaken hung-SQL protection.
-- Production GUCs were not changed.
-- Historical SQL below is retained for audit only.

-- 281 — PostgREST session statement_timeout ceiling 60s
-- DO NOT APPLY until owner approval. Not production-applied with this package.
-- Not 280 (financial receipts stay out of git). No lock_timeout.
--
-- Scope: roles PostgREST actually uses for API traffic:
--   authenticator  — LOGIN role of the PostgREST pool
--   service_role   — impersonated JWT role used by supabaseAdmin (financial/command writes)
-- Does NOT ALTER: postgres, anon, authenticated, supabase_admin, owner SQL sessions.
-- authenticated stays at the platform default (typically 8s) so user-JWT REST is unchanged.
--
-- Effective timeout after PostgREST role switch (PostgREST 11.1+ / hosted Supabase):
--   1. Connection LOGIN as authenticator applies authenticator ALTER ROLE SET (PostgreSQL).
--   2. SET ROLE authenticated | anon | service_role does NOT apply the new role's GUCs
--      (PostgreSQL: SET ROLE does not process ALTER ROLE SET).
--   3. PostgREST then applies the impersonated role's ALTER ROLE SET as transaction-scoped
--      SET LOCAL for that request (Impersonated Role Settings).
--   Therefore supabaseAdmin (service_role JWT) uses service_role.statement_timeout when set;
--   if service_role has no setting, the authenticator login value remains.
--
-- Compatibility:
--   - Snapshot each role's exact previous statement_timeout (role-level and IN DATABASE)
--     before any ALTER, into schema resilience_ops (not exposed by PostgREST).
--   - If the role already has statement_timeout > 0 and <= 60s, keep the stricter value.
--   - If unset / 0 / > 60s, set 60s.
--   - Function-level SET statement_timeout = '8s' on 268 owner observability RPC is unchanged
--     (PostgreSQL applies function SET at function entry, after role/session GUC).
--   - DOCUMENT_DEADLINE_MS is 45s; 60s is the hang ceiling above that budget.
--
-- After ALTER ROLE: NOTIFY pgrst, 'reload config' so PostgREST refreshes impersonated-role
-- settings without restarting the API or the database. Existing LOGIN-session GUCs on
-- already-open authenticator backends are overridden per request by SET LOCAL from the
-- impersonated role cache. Do not pg_terminate_backend as part of this migration.
--
-- Rollback: docs/resilience/281-statement-timeout-60s.rollback.sql
-- Restores the snapshotted value of each role (SET exact previous, or RESET if unset).
-- Do not run rollback with this file.

CREATE SCHEMA IF NOT EXISTS resilience_ops;

DO $$
DECLARE
  revoke_role text;
BEGIN
  REVOKE ALL ON SCHEMA resilience_ops FROM PUBLIC;
  FOREACH revoke_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = revoke_role) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA resilience_ops FROM %I', revoke_role);
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS resilience_ops.statement_timeout_281_backup (
  role_name name NOT NULL,
  scope text NOT NULL,
  database_name name,
  had_setting boolean NOT NULL,
  previous_raw text,
  previous_ms bigint,
  applied_change boolean NOT NULL DEFAULT false,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_name, scope)
);

DO $$
DECLARE
  role_name text;
  cfg text;
  current_ms bigint;
  had_role_setting boolean;
  had_db_setting boolean;
  db_cfg text;
  db_ms bigint;
  db_name name := current_database();
  applied boolean;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['authenticator', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      RAISE NOTICE '281 skip missing role %', role_name;
      CONTINUE;
    END IF;

    cfg := NULL;
    SELECT split_part(c, '=', 2) INTO cfg
    FROM unnest(COALESCE((SELECT rolconfig FROM pg_roles WHERE rolname = role_name), ARRAY[]::text[])) AS c
    WHERE c LIKE 'statement_timeout=%'
    LIMIT 1;
    had_role_setting := cfg IS NOT NULL;

    current_ms := CASE
      WHEN cfg IS NULL OR btrim(cfg) IN ('', '0') THEN 0
      WHEN cfg ~ '^[0-9]+$' THEN cfg::bigint
      WHEN cfg ~ '^[0-9]+ms$' THEN substring(cfg FROM '^[0-9]+')::bigint
      WHEN cfg ~ '^[0-9]+s$' THEN substring(cfg FROM '^[0-9]+')::bigint * 1000
      WHEN cfg ~ '^[0-9]+min$' THEN substring(cfg FROM '^[0-9]+')::bigint * 60000
      ELSE 0
    END;

    db_cfg := NULL;
    SELECT split_part(c, '=', 2) INTO db_cfg
    FROM pg_db_role_setting s
    JOIN pg_roles r ON r.oid = s.setrole
    JOIN pg_database d ON d.oid = s.setdatabase
    CROSS JOIN LATERAL unnest(COALESCE(s.setconfig, ARRAY[]::text[])) AS c
    WHERE r.rolname = role_name
      AND d.datname = db_name
      AND c LIKE 'statement_timeout=%'
    LIMIT 1;
    had_db_setting := db_cfg IS NOT NULL;

    db_ms := CASE
      WHEN db_cfg IS NULL OR btrim(db_cfg) IN ('', '0') THEN 0
      WHEN db_cfg ~ '^[0-9]+$' THEN db_cfg::bigint
      WHEN db_cfg ~ '^[0-9]+ms$' THEN substring(db_cfg FROM '^[0-9]+')::bigint
      WHEN db_cfg ~ '^[0-9]+s$' THEN substring(db_cfg FROM '^[0-9]+')::bigint * 1000
      WHEN db_cfg ~ '^[0-9]+min$' THEN substring(db_cfg FROM '^[0-9]+')::bigint * 60000
      ELSE 0
    END;

    INSERT INTO resilience_ops.statement_timeout_281_backup (
      role_name, scope, database_name, had_setting, previous_raw, previous_ms, applied_change
    )
    VALUES
      (role_name, 'role', NULL, had_role_setting, cfg, current_ms, false),
      (role_name, 'role_in_database', db_name, had_db_setting, db_cfg, db_ms, false)
    ON CONFLICT (role_name, scope) DO NOTHING;

    applied := false;
    IF current_ms = 0 OR current_ms > 60000 THEN
      EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', role_name, '60s');
      applied := true;
      RAISE NOTICE '281 set %.statement_timeout=60s (was role setting % / % ms)', role_name, cfg, current_ms;
    ELSE
      RAISE NOTICE '281 keep %.statement_timeout (already % ms)', role_name, current_ms;
    END IF;

    UPDATE resilience_ops.statement_timeout_281_backup
    SET applied_change = applied
    WHERE resilience_ops.statement_timeout_281_backup.role_name = role_name
      AND scope = 'role';
  END LOOP;
END $$;

NOTIFY pgrst, 'reload config';
