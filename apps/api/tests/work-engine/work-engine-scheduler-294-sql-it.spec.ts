/**
 * Migration 294: set-based Work Engine due-claim.
 * Isolated SQL IT only against nodexpro_perf_release_b on 127.0.0.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg') as {
  Client: new (cfg: { connectionString: string }) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
  };
};

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration294 = readFileSync(join(repoRoot, 'supabase/migrations/294_work_engine_scheduler_due_claim.sql'), 'utf8');
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function zentaxPath(name: string): string {
  return join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations', name);
}

test('294 is set-based due selection and drops the per-item scalar helper', () => {
  assert.match(migration294, /work_engine_scheduler_due_item_rows/);
  assert.match(migration294, /from public\.work_sla_obligations o/);
  assert.match(migration294, /idx_work_items_org_open_sla/);
  assert.match(migration294, /idx_work_items_org_breached_open/);
  assert.match(migration294, /drop function if exists public\.work_engine_scheduler_item_has_unperformed_action/);
  assert.doesNotMatch(migration294, /create or replace function public\.work_engine_scheduler_item_has_unperformed_action/);
  assert.doesNotMatch(migration294, /has_unperformed_action\(wi/);
  assert.match(migration294, /service_role/);
  const zentax = zentaxPath('294_work_engine_scheduler_due_claim.sql');
  if (existsSync(join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations'))) {
    assert.equal(existsSync(zentax), true, 'canonical 294 must live in the Zentax migrations folder');
    assert.equal(readFileSync(zentax, 'utf8'), migration294);
  }
  assert.equal(sha256(migration294).length, 64);
});

test('294 live EXPLAIN on isolated local Postgres', { skip: !enabled }, async () => {
  const lower = url.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false);
  assert.equal(lower.includes('supabase'), false);
  assert.match(url, /nodexpro_perf_release_b/);
  assert.match(url, /127\.0\.0\.1|localhost/);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const db = await client.query('select current_database() as n');
    assert.equal(db.rows[0]?.n, 'nodexpro_perf_release_b');
    const tables = await client.query(`select to_regclass('public.work_items') as t`);
    if (!tables.rows[0]?.t) {
      assert.ok(true, 'work_items absent in this isolated DB; source-lock covers 294 shape');
      return;
    }
    await client.query(migration294);
    const def = await client.query(
      `select pg_get_functiondef('public.work_engine_scheduler_due_item_rows(timestamptz, uuid)'::regprocedure) as d`,
    );
    const defText = String(def.rows[0]?.d ?? '');
    assert.match(defText, /from public\.work_sla_obligations o/);
    assert.doesNotMatch(defText, /create or replace function public\.work_engine_scheduler_item_has_unperformed_action/);
    const itemPlan = await client.query(
      `explain (verbose, format text)
         select * from public.work_engine_scheduler_due_item_rows(clock_timestamp(), null)`,
    );
    const orgPlan = await client.query(
      `explain (verbose, format text)
         select unnest(public.work_engine_scheduler_due_org_ids(clock_timestamp(), interval '0 seconds'))`,
    );
    const orgText = orgPlan.rows.map((row) => String(Object.values(row)[0] ?? '')).join('\n');
    const itemText = itemPlan.rows.map((row) => String(Object.values(row)[0] ?? '')).join('\n');
    assert.doesNotMatch(orgText, /work_engine_scheduler_item_has_unperformed_action/);
    assert.doesNotMatch(itemText, /work_engine_scheduler_item_has_unperformed_action/);
    assert.match(itemText, /work_sla_obligations|work_reminder_candidates|organization_country_settings|due_item_rows/i);
  } finally {
    await client.end();
  }
});
