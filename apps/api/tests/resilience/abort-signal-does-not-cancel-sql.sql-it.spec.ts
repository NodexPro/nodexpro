/**
 * Proves AbortSignal / client disconnect is not PostgreSQL cancel.
 * A backend started with pg_sleep continues until statement_timeout even after
 * the Node client is ended. Isolated Postgres only.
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
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false);
  assert.equal(lower.includes('supabase'), false);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

test('closing the client does not cancel an in-flight pg_sleep', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const sleeper = new Client({ connectionString: url });
  const observer = new Client({ connectionString: url });
  await sleeper.connect();
  await observer.connect();
  try {
    await sleeper.query("SET statement_timeout = '8s'");
    const sleepStarted = observer.query(
      `select pid from pg_stat_activity where query like '%pg_sleep(4)%' and pid <> pg_backend_pid()`,
    );
    void sleeper.query('SELECT pg_sleep(4)').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await sleeper.end();
    const stillRunning = await observer.query(
      `select count(*)::int as n from pg_stat_activity where state = 'active' and query like '%pg_sleep(4)%' and pid <> pg_backend_pid()`,
    );
    const n = Number(stillRunning.rows[0]?.n ?? 0);
    assert.equal(
      n >= 1,
      true,
      'backend must still be running after client disconnect — AbortSignal is not SQL cancel',
    );
    void sleepStarted;
  } finally {
    await observer.query(
      `select pg_terminate_backend(pid) from pg_stat_activity where query like '%pg_sleep(4)%' and pid <> pg_backend_pid()`,
    ).catch(() => undefined);
    await observer.end();
  }
});
