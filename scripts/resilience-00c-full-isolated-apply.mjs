/**
 * Isolated 00C replay against localhost Postgres only.
 * Requires real uuid-ossp C library (not the SQL shim).
 * Excludes 229/230/231/257/278/280.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/postgres
 */
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const dbName = 'nodexpro_resilience_00c_full';
const exclude = new Set([
  '229_user_access_token_revocations.sql',
  '230_postgrest_and_storage_lockdown.sql',
  '231_client_import_idempotency.sql',
  '257_smart_archive_content_search.sql',
  '278_secure_login_assistant_grants.sql',
  '280_financial_command_receipts.sql',
  '168_income_ord_test3_customer_relationship_repair.sql',
  '281_resilience_postgrest_statement_timeout_60s.sql',
]);

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated 00C requires localhost Postgres');
  }
}

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+$/, `/${name}`);
}

const bootstrap = readFileSync(join(root, 'scripts/resilience-00c-supabase-bootstrap.sql'), 'utf8');
const report = { generated_at: new Date().toISOString(), ran: false, production_sql: false };

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated URL required';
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
  const client = new Client({ connectionString: url });
  await client.connect();
  const applied = [];
  const failed = [];
  try {
    await client.query(bootstrap);
    const ext = await client.query(`
      select e.extname, e.extversion, l.lanname
      from pg_extension e
      join pg_proc p on p.proname = 'uuid_generate_v4'
      join pg_language l on l.oid = p.prolang
      where e.extname = 'uuid-ossp'
    `);
    const lang = String(ext.rows[0]?.lanname ?? '');
    const comment = await client.query(`
      select obj_description(oid) as comment from pg_extension where extname = 'uuid-ossp'
    `);
    report.uuid_ossp = {
      installed: ext.rows.length > 0,
      language: lang,
      comment: comment.rows[0]?.comment ?? null,
      real_c_library: lang === 'c',
    };
    if (lang !== 'c') {
      failed.push({
        name: 'uuid-ossp',
        message: `uuid-ossp language=${lang || 'missing'} (shim or absent). Real contrib C library required.`,
      });
    } else {
      const migDir = join(root, 'supabase', 'migrations');
      const files = readdirSync(migDir)
        .filter((name) => name.endsWith('.sql') && !exclude.has(name))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      report.file_count = files.length;
      report.excluded = [...exclude];
      for (const name of files) {
        const sql = readFileSync(join(migDir, name), 'utf8').replace(/^\uFEFF/, '');
        try {
          await client.query(sql);
          applied.push(name);
        } catch (error) {
          failed.push({ name, message: error instanceof Error ? error.message : String(error) });
          break;
        }
      }
      const roles = await client.query(`
        select rolname from pg_roles
        where rolname in ('anon','authenticated','service_role','authenticator','supabase_auth_admin','supabase_storage_admin')
        order by 1
      `);
      const rls = await client.query(`
        select count(*)::int as n from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      `);
      const authCols = await client.query(`
        select column_name from information_schema.columns
        where table_schema = 'auth' and table_name = 'users' order by 1
      `);
      const storage = await client.query(`
        select table_name from information_schema.tables
        where table_schema = 'storage' order by 1
      `);
      report.roles = roles.rows.map((r) => r.rolname);
      report.public_rls_tables = Number(rls.rows[0]?.n ?? 0);
      report.auth_users_columns = authCols.rows.map((r) => r.column_name);
      report.storage_tables = storage.rows.map((r) => r.table_name);
    }
  } catch (error) {
    failed.push({ name: 'bootstrap', message: error instanceof Error ? error.message : String(error) });
  } finally {
    await client.end();
  }
  report.applied_count = applied.length;
  report.first_failure = failed[0] ?? null;
  report.reproducible = failed.length === 0 && report.uuid_ossp?.real_c_library === true;
}

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-full-isolated-apply.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.reproducible ? 0 : 2);
