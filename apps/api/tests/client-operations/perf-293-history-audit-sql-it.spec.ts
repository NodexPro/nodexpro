/**
 * Isolated PostgreSQL IT for history audit lookup indexes (migration 293).
 * Connects only to nodexpro_perf_release_b on 127.0.0.1. Never production.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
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
const migration293 = readFileSync(
  join(repoRoot, 'supabase/migrations/293_client_history_audit_lookup_indexes.sql'),
  'utf8',
);
const history = readFileSync(
  join(dir, '../../src/domains/client-operations/client-history-tab.service.ts'),
  'utf8',
);
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

test('293 splits history audit lookup onto indexable predicates', () => {
  assert.match(migration293, /idx_audit_log_org_module_entity_created/);
  assert.match(migration293, /idx_audit_log_org_module_payload_client_created/);
  assert.match(migration293, /payload_json->>'client_id'/);
  assert.doesNotMatch(migration293, /drop table/i);
  assert.doesNotMatch(migration293, /disable row level security/i);
  assert.match(history, /scoped\(\)\.eq\('entity_id', clientId\)/);
  assert.match(history, /scoped\(\)\.eq\('payload_json->>client_id', clientId\)/);
  assert.doesNotMatch(history, /orFilter/);
  const zentax = join(
    homedir(),
    'OneDrive',
    'שולחן העבודה',
    'Zentax',
    'supabase',
    'migrations',
    '293_client_history_audit_lookup_indexes.sql',
  );
  if (existsSync(join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations'))) {
    assert.equal(existsSync(zentax), true, 'canonical 293 must live in the Zentax migrations folder');
    assert.equal(readFileSync(zentax, 'utf8'), migration293);
  }
});

test('293 live SQL on isolated local Postgres', { skip: !enabled }, async () => {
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
    await client.query(migration293);
    const idx = await client.query(
      `select indexname from pg_indexes
        where schemaname = 'public'
          and indexname in (
            'idx_audit_log_org_module_entity_created',
            'idx_audit_log_org_module_payload_client_created'
          )
        order by indexname`,
    );
    assert.equal(idx.rows.length, 2);
  } finally {
    await client.end();
  }
});
