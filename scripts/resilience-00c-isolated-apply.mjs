/**
 * Apply git supabase/migrations to an isolated Postgres. Never production.
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
 */
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const repoDir = join(root, 'supabase', 'migrations');
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated apply requires localhost Postgres');
  }
}

if (!enabled) {
  const report = {
    generated_at: new Date().toISOString(),
    ran: false,
    reason: 'NODEXPRO_SQL_IT=1 and NODEXPRO_SQL_IT_URL required',
  };
  const outDir = join(root, 'docs', 'resilience');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, '00c-isolated-apply.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

refuseProduction(url);

const files = readdirSync(repoDir)
  .filter((name) => name.endsWith('.sql'))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

const client = new Client({ connectionString: url });
await client.connect();
const applied = [];
const failed = [];
try {
  await client.query('create schema if not exists public');
  for (const name of files) {
    const sql = readFileSync(join(repoDir, name), 'utf8');
    try {
      await client.query(sql);
      applied.push(name);
    } catch (error) {
      failed.push({ name, message: error instanceof Error ? error.message : String(error) });
      break;
    }
  }
} finally {
  await client.end();
}

const report = {
  generated_at: new Date().toISOString(),
  ran: true,
  url_host: 'localhost',
  repo_dir: repoDir,
  file_count: files.length,
  applied_count: applied.length,
  first_failure: failed[0] ?? null,
  reproducible: failed.length === 0,
  note: 'Git chain only. Zentax-only 140-160 are not applied. Do not apply this chain to production.',
};

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-isolated-apply.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(failed.length ? 2 : 0);
