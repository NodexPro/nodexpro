-- Rollback for rejected 281 (docs/resilience/281-rejected-statement-timeout-60s.sql).
-- 281 was never applied. DO NOT RUN this rollback on production.
-- DO NOT APPLY unless 281 was applied and must be undone.
-- Restores the exact pre-281 statement_timeout of each role from
-- resilience_ops.statement_timeout_281_backup.
-- Does not RESET blindly: unset stays unset; an explicit previous value is SET back.
-- After restore: NOTIFY pgrst, 'reload config' (no API/database stop).

DO $$
DECLARE
  rec record;
BEGIN
  IF to_regclass('resilience_ops.statement_timeout_281_backup') IS NULL THEN
    RAISE EXCEPTION '281 rollback aborted: snapshot table resilience_ops.statement_timeout_281_backup is missing. Refusing blind RESET.';
  END IF;

  FOR rec IN
    SELECT role_name, scope, database_name, had_setting, previous_raw
    FROM resilience_ops.statement_timeout_281_backup
    WHERE scope = 'role'
    ORDER BY role_name
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rec.role_name) THEN
      RAISE NOTICE '281 rollback skip missing role %', rec.role_name;
      CONTINUE;
    END IF;

    IF rec.had_setting AND rec.previous_raw IS NOT NULL AND btrim(rec.previous_raw) <> '' THEN
      EXECUTE format(
        'ALTER ROLE %I SET statement_timeout = %L',
        rec.role_name,
        rec.previous_raw
      );
      RAISE NOTICE '281 rollback SET %.statement_timeout=%', rec.role_name, rec.previous_raw;
    ELSE
      EXECUTE format('ALTER ROLE %I RESET statement_timeout', rec.role_name);
      RAISE NOTICE '281 rollback RESET %.statement_timeout (was unset)', rec.role_name;
    END IF;
  END LOOP;

  FOR rec IN
    SELECT role_name, scope, database_name, had_setting, previous_raw
    FROM resilience_ops.statement_timeout_281_backup
    WHERE scope = 'role_in_database'
    ORDER BY role_name
  LOOP
    IF rec.database_name IS NULL OR rec.database_name = '' THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rec.role_name) THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = rec.database_name) THEN
      CONTINUE;
    END IF;

    IF rec.had_setting AND rec.previous_raw IS NOT NULL AND btrim(rec.previous_raw) <> '' THEN
      EXECUTE format(
        'ALTER ROLE %I IN DATABASE %I SET statement_timeout = %L',
        rec.role_name,
        rec.database_name,
        rec.previous_raw
      );
      RAISE NOTICE '281 rollback SET %.statement_timeout=% IN DATABASE %', rec.role_name, rec.previous_raw, rec.database_name;
    ELSE
      EXECUTE format(
        'ALTER ROLE %I IN DATABASE %I RESET statement_timeout',
        rec.role_name,
        rec.database_name
      );
      RAISE NOTICE '281 rollback RESET %.statement_timeout IN DATABASE % (was unset)', rec.role_name, rec.database_name;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload config';

DROP TABLE IF EXISTS resilience_ops.statement_timeout_281_backup;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_namespace n
    WHERE n.nspname = 'resilience_ops'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_class c
        WHERE c.relnamespace = n.oid
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        WHERE p.pronamespace = n.oid
      )
  ) THEN
    DROP SCHEMA resilience_ops;
  END IF;
END $$;
