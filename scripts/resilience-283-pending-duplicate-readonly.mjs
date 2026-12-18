/**
 * Read-only check of duplicate pending delivery_attempts.
 * Never production. Never UPDATE/DELETE.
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
const report = {
  generated_at: new Date().toISOString(),
  production_sql: false,
  writes: false,
  databases: [],
};

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('read-only 283 check requires localhost Postgres');
  }
}

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated NODEXPRO_SQL_IT_URL required';
  writeReport(report);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

refuseProduction(adminUrl);
const admin = new Client({ connectionString: adminUrl });
await admin.connect();
try {
  const dbs = await admin.query(`
    select datname
    from pg_database
    where datname in ('nodexpro_resilience_00c_full', 'nodexpro_resilience_00c', 'nodexpro_resilience_282_283')
    order by datname
  `);
  for (const row of dbs.rows) {
    const url = adminUrl.replace(/\/[^/]+(\?.*)?$/, `/${row.datname}$1`);
    refuseProduction(url);
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      const exists = await db.query(`
        select to_regclass('public.delivery_attempts') as rel
      `);
      if (!exists.rows[0]?.rel) {
        report.databases.push({ datname: row.datname, delivery_attempts: false });
        continue;
      }
      const dupes = await db.query(`
        select
          organization_id,
          source_module,
          source_entity_type,
          source_entity_id,
          channel,
          count(*)::int as pending_count,
          array_agg(id order by created_at, id) as ids,
          array_agg(idempotency_key order by created_at, id) as keys,
          count(*) filter (where provider_message_id is not null)::int as with_provider_id
        from public.delivery_attempts
        where result = 'pending'
        group by organization_id, source_module, source_entity_type, source_entity_id, channel
        having count(*) > 1
        order by pending_count desc
      `);
      const pending = await db.query(`
        select count(*)::int as n
        from public.delivery_attempts
        where result = 'pending'
      `);
      report.databases.push({
        datname: row.datname,
        delivery_attempts: true,
        pending_rows: pending.rows[0].n,
        duplicate_groups: dupes.rows.length,
        duplicates: dupes.rows,
      });
    } finally {
      await db.end();
    }
  }
} finally {
  await admin.end();
}

writeReport(report);
console.log(JSON.stringify(report, null, 2));

function writeReport(value) {
  const outDir = join(root, 'docs', 'resilience');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, '283-pending-duplicates-readonly.json'), JSON.stringify(value, null, 2));
}
