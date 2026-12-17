/**
 * Isolated PostgreSQL proof that statement_timeout cancels SQL.
 * HTTP AbortSignal is not this test — see abort-signal-does-not-cancel-sql.sql-it.spec.ts.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg') as {
  Client: new (cfg: { connectionString: string }) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  };
};

const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase'), false, 'refusing supabase hosts');
  assert.match(value, /127\.0\.0\.1|localhost/);
}

test('SET statement_timeout cancels pg_sleep on isolated Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("SET statement_timeout = '400ms'");
    const started = Date.now();
    await assert.rejects(
      () => client.query('SELECT pg_sleep(5)'),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /statement timeout|canceling statement/i);
        return true;
      },
    );
    assert.equal(Date.now() - started < 2000, true, 'timeout must fire well before 5s sleep');
  } finally {
    await client.query('RESET statement_timeout').catch(() => undefined);
    await client.end();
  }
});

test('SET lock_timeout fails fast instead of waiting on a held lock', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const holder = new Client({ connectionString: url });
  const waiter = new Client({ connectionString: url });
  await holder.connect();
  await waiter.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('LOCK TABLE pg_class IN ACCESS EXCLUSIVE MODE');
    await waiter.query('BEGIN');
    await waiter.query("SET LOCAL lock_timeout = '300ms'");
    const started = Date.now();
    await assert.rejects(
      () => waiter.query('LOCK TABLE pg_class IN ACCESS EXCLUSIVE MODE'),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /lock timeout|canceling statement/i);
        return true;
      },
    );
    assert.equal(Date.now() - started < 2000, true);
  } finally {
    await waiter.query('ROLLBACK').catch(() => undefined);
    await holder.query('ROLLBACK').catch(() => undefined);
    await holder.end();
    await waiter.end();
  }
});
