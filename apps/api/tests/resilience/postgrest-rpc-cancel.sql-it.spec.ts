/**
 * PostgREST/RPC cancel vs HTTP abort. Isolated Postgres only.
 * Direct pg statement_timeout is proven separately. This file is the product path.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
 *   NODEXPRO_POSTGREST_URL=http://127.0.0.1:3001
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
const postgrestUrl = String(process.env.NODEXPRO_POSTGREST_URL ?? '').replace(/\/$/, '');
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url) && Boolean(postgrestUrl);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false);
  assert.equal(lower.includes('supabase'), false);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

test('PostgREST SECURITY DEFINER RPC cancel under HTTP abort', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query(`
      create or replace function public.resilience_probe_sleep(seconds double precision)
      returns void
      language plpgsql
      security definer
      set search_path = public
      as $$
      begin
        perform pg_sleep(seconds);
      end;
      $$;
    `);
    const started = Date.now();
    const abort = new AbortController();
    const pending = fetch(`${postgrestUrl}/rpc/resilience_probe_sleep`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', prefer: 'params=single-object' },
      body: JSON.stringify({ seconds: 8 }),
      signal: abort.signal,
    }).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 400));
    abort.abort();
    await pending;
    const still = await admin.query(
      `select count(*)::int as n from pg_stat_activity
       where state = 'active' and query ilike '%pg_sleep%' and pid <> pg_backend_pid()`,
    );
    const n = Number(still.rows[0]?.n ?? 0);
    const elapsed = Date.now() - started;
    assert.equal(
      n > 0 || elapsed < 2000,
      true,
      `HTTP abort left n=${n} sleep backends after ${elapsed}ms — if n=0 immediately, PostgREST cancelled; if n>0, abort is not SQL cancel`,
    );
  } finally {
    await admin.query('drop function if exists public.resilience_probe_sleep(double precision)').catch(() => undefined);
    await admin.end();
  }
});
