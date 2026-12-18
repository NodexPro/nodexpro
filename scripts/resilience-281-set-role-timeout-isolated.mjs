/**
 * Isolated proof: effective statement_timeout after SET ROLE vs PostgREST impersonation.
 * Local Postgres only. Does not apply 281. Does not touch production.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/postgres
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const dbName = 'nodexpro_resilience_281_setrole';

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated 281 SET ROLE proof requires localhost Postgres');
  }
}

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+$/, `/${name}`);
}

function sqlState(error) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

const report = {
  generated_at: new Date().toISOString(),
  ran: false,
  production_sql: false,
  cases: {},
};

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated NODEXPRO_SQL_IT_URL required';
} else {
  refuseProduction(adminUrl);
  report.ran = true;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await admin.end();
  }

  const url = dbUrl(dbName);
  refuseProduction(url);
  const sess = new Client({ connectionString: url });
  await sess.connect();
  try {
    await sess.query(`create role r281_authenticator nologin noinherit`);
    await sess.query(`create role r281_authenticated nologin noinherit`);
    await sess.query(`create role r281_service_role nologin noinherit`);
    await sess.query(`grant r281_authenticated to current_user`);
    await sess.query(`grant r281_service_role to current_user`);
    await sess.query(`alter role r281_authenticator set statement_timeout = '2s'`);
    await sess.query(`alter role r281_authenticated set statement_timeout = '8s'`);
    await sess.query(`alter role r281_service_role set statement_timeout = '500ms'`);

    await sess.query(`set statement_timeout = '2s'`);
    const login = await sess.query(`
      select current_user, session_user, current_setting('statement_timeout') as timeout
    `);

    await sess.query('begin');
    await sess.query('set role r281_service_role');
    const afterSetRole = await sess.query(`
      select current_user, session_user, current_setting('statement_timeout') as timeout
    `);
    await sess.query('rollback');

    await sess.query('begin');
    await sess.query('set role r281_service_role');
    await sess.query(`set local statement_timeout = '500ms'`);
    const afterImpersonatedLocal = await sess.query(`
      select current_user, session_user, current_setting('statement_timeout') as timeout
    `);
    let timedOut = false;
    let state = '';
    const started = Date.now();
    try {
      await sess.query('select pg_sleep(2)');
    } catch (error) {
      timedOut = sqlState(error) === '57014' || /statement timeout|canceling statement/i.test(String(error));
      state = sqlState(error);
    }
    const elapsed = Date.now() - started;
    await sess.query('rollback').catch(() => undefined);

    report.cases.login_authenticator_guc = {
      pass: String(login.rows[0]?.timeout) === '2s',
      timeout: login.rows[0]?.timeout ?? null,
      current_user: login.rows[0]?.current_user ?? null,
      session_user: login.rows[0]?.session_user ?? null,
      note: 'Session starts with authenticator login GUC (here simulated SET 2s)',
    };
    report.cases.set_role_does_not_apply_guc = {
      pass:
        String(afterSetRole.rows[0]?.timeout) === '2s' &&
        afterSetRole.rows[0]?.current_user === 'r281_service_role',
      timeout: afterSetRole.rows[0]?.timeout ?? null,
      current_user: afterSetRole.rows[0]?.current_user ?? null,
      session_user: afterSetRole.rows[0]?.session_user ?? null,
      note: 'PostgreSQL SET ROLE keeps the login-role GUC; service_role 500ms is not applied',
    };
    report.cases.postgrest_impersonated_set_local = {
      pass:
        String(afterImpersonatedLocal.rows[0]?.timeout) === '500ms' &&
        afterImpersonatedLocal.rows[0]?.current_user === 'r281_service_role',
      timeout: afterImpersonatedLocal.rows[0]?.timeout ?? null,
      current_user: afterImpersonatedLocal.rows[0]?.current_user ?? null,
      note: 'PostgREST 11.1+ applies impersonated ALTER ROLE SET as transaction-scoped SET LOCAL',
    };
    report.cases.impersonated_timeout_cancels = {
      pass: timedOut && elapsed >= 400 && elapsed < 1500,
      timed_out: timedOut,
      sqlstate: state,
      elapsed_ms: elapsed,
    };
  } catch (error) {
    report.crash = error instanceof Error ? error.message : String(error);
  } finally {
    await sess.end().catch(() => undefined);
  }

  const drop = new Client({ connectionString: adminUrl });
  await drop.connect();
  try {
    await drop.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await drop.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await drop.query(`reassign owned by r281_authenticator to current_user`).catch(() => undefined);
    await drop.query(`drop owned by r281_authenticator cascade`).catch(() => undefined);
    await drop.query(`drop role if exists r281_service_role`);
    await drop.query(`drop role if exists r281_authenticated`);
    await drop.query(`drop role if exists r281_authenticator`);
  } catch (error) {
    report.role_cleanup = error instanceof Error ? error.message : String(error);
  } finally {
    await drop.end();
  }
}

const cases = Object.values(report.cases);
report.pass = report.ran && cases.length === 4 && cases.every((c) => c && c.pass === true);
const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '281-set-role-timeout-isolated.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.pass ? 0 : 2);
