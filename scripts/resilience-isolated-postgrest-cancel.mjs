/**
 * Isolated PostgREST SQL-cancel proof. Local Postgres + local postgrest.exe only.
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const postgrestExe = process.env.NODEXPRO_POSTGREST_EXE ?? '';
const pgBin = process.env.NODEXPRO_PG_BIN ?? '';
if (process.env.NODEXPRO_SQL_IT !== '1') throw new Error('NODEXPRO_SQL_IT=1 required');
if (!url || /supabase|ttysmceteiknzputejvc|render\.com/i.test(url) || !/127\.0\.0\.1|localhost/.test(url)) {
  throw new Error('isolated SQL URL required');
}
if (!postgrestExe) throw new Error('NODEXPRO_POSTGREST_EXE required');

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Client } = require('pg');
const admin = new Client({ connectionString: url });
await admin.connect();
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
await admin.query('grant execute on function public.resilience_probe_sleep(double precision) to public');

const port = Number(process.env.NODEXPRO_POSTGREST_PORT || 3002);
const env = {
  ...process.env,
  PATH: `${pgBin};${process.env.PATH ?? ''}`,
  PGRST_DB_URI: url,
  PGRST_DB_SCHEMAS: 'public',
  PGRST_DB_ANON_ROLE: 'postgres',
  PGRST_SERVER_PORT: String(port),
  PGRST_SERVER_HOST: '127.0.0.1',
};
const child = spawn(postgrestExe, [], { env, windowsHide: true });
let ready = false;
child.stderr.on('data', (buf) => process.stderr.write(buf));
child.stdout.on('data', (buf) => process.stdout.write(buf));
const startedAt = Date.now();
while (!ready && Date.now() - startedAt < 25000) {
  await new Promise((r) => setTimeout(r, 400));
  try {
    const ping = await fetch(`http://127.0.0.1:${port}/rpc/resilience_probe_sleep`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', prefer: 'params=single-object' },
      body: JSON.stringify({ seconds: 0.01 }),
      signal: AbortSignal.timeout(3000),
    });
    if (ping.ok || ping.status === 204) ready = true;
  } catch {
    /* still starting or schema cache not ready */
  }
}
if (!ready) {
  child.kill();
  await admin.end();
  throw new Error('postgrest did not become ready (HTTP 200)');
}

const abort = new AbortController();
const pending = fetch(`http://127.0.0.1:${port}/rpc/resilience_probe_sleep`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', prefer: 'params=single-object' },
  body: JSON.stringify({ seconds: 8 }),
  signal: abort.signal,
}).then(
  async (res) => ({ ok: res.ok, status: res.status, body: await res.text() }),
  (error) => ({ ok: false, status: 0, body: String(error) }),
);
await new Promise((r) => setTimeout(r, 800));
const during = await admin.query(
  `select count(*)::int as n from pg_stat_activity
   where pid <> pg_backend_pid() and query ilike '%pg_sleep%'`,
);
abort.abort();
const httpResult = await pending;
await new Promise((r) => setTimeout(r, 500));
const still = await admin.query(
  `select count(*)::int as n from pg_stat_activity
   where pid <> pg_backend_pid()
     and query ilike '%pg_sleep%'
     and state = 'active'`,
);
const n = Number(still.rows[0]?.n ?? 0);
const duringN = Number(during.rows[0]?.n ?? 0);
child.kill();
await admin.query('drop function if exists public.resilience_probe_sleep(double precision)').catch(() => undefined);
await admin.end();
const started = duringN > 0;
const cancelled = started && n === 0;
const verdict = !started
  ? `INVALID: RPC did not start pg_sleep (http=${httpResult.status} ${String(httpResult.body).slice(0, 120)})`
  : cancelled
    ? 'PASS: PostgREST cancelled SQL after HTTP abort'
    : 'FAIL: HTTP abort left pg_sleep running (disconnect is not SQL cancel)';
console.log(
  JSON.stringify(
    {
      postgrest_http_abort: {
        http: httpResult,
        active_pg_sleep_during_request: duringN,
        active_pg_sleep_after_abort: n,
        sql_cancelled: cancelled,
        verdict,
      },
    },
    null,
    2,
  ),
);
if (!started) process.exit(3);
if (!cancelled) process.exit(2);
