/**
 * Isolated PostgreSQL integration for production migration 279 (מזהה עסק).
 * Independent of extension grants. Connects only to nodexpro_perf_release_b.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);
const migration279 = readFileSync(
  join(repoRoot, 'supabase/migrations/279_software_business_identifier.sql'),
  'utf8',
);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase'), false, 'refusing supabase hosts');
  assert.equal(lower.includes('nodexpro_restore_drill'), false, 'refusing restore-drill database');
  assert.match(value, /nodexpro_perf_release_b/);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

async function scalar(
  client: InstanceType<typeof Client>,
  sql: string,
  params: unknown[] = [],
): Promise<unknown> {
  const res = await client.query(sql, params);
  const row = res.rows[0] ?? {};
  return Object.values(row)[0];
}

test('migration 279 columns and income RPC grants on isolated Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    assert.equal(await scalar(client, 'select current_database()'), 'nodexpro_perf_release_b');
    await client.query(migration279);
    const incomeCol = await scalar(
      client,
      `select data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'client_accounting_settings'
          and column_name = 'income_software_business_identifier'`,
    );
    const expenseCol = await scalar(
      client,
      `select data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'client_accounting_settings'
          and column_name = 'expense_software_business_identifier'`,
    );
    assert.equal(incomeCol, 'text');
    assert.equal(expenseCol, 'text');
    const authExec = await scalar(
      client,
      `select has_function_privilege('authenticated', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    const anonExec = await scalar(
      client,
      `select has_function_privilege('anon', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    const serviceExec = await scalar(
      client,
      `select has_function_privilege('service_role', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    assert.equal(authExec, false);
    assert.equal(anonExec, false);
    assert.equal(serviceExec, true);
    const fnSrc = String(
      await scalar(
        client,
        `select pg_get_functiondef('public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)'::regprocedure)`,
      ) ?? '',
    );
    assert.match(fnSrc, /v_settings \? 'income_software_business_identifier'/);
    assert.match(fnSrc, /else s\.income_software_business_identifier/);
  } finally {
    await client.end();
  }
});
