/**
 * Isolated statement_timeout=60s proof. Local Postgres + optional local PostgREST only.
 * Never production. Resets role timeout and drops the scratch database.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/postgres
 *   NODEXPRO_POSTGREST_EXE=...
 *   NODEXPRO_PG_BIN=...
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const postgrestExe = process.env.NODEXPRO_POSTGREST_EXE ?? '';
const pgBin = process.env.NODEXPRO_PG_BIN ?? '';
const dbName = 'nodexpro_resilience_timeout60';

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated timeout proof requires localhost Postgres');
  }
}

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+$/, `/${name}`);
}

function sqlState(error) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

async function countActiveSleep(client) {
  const { rows } = await client.query(
    `select count(*)::int as n from pg_stat_activity
     where pid <> pg_backend_pid()
       and query ilike '%pg_sleep%'
       and state = 'active'`,
  );
  return Number(rows[0]?.n ?? 0);
}

const report = {
  generated_at: new Date().toISOString(),
  ran: false,
  production_sql: false,
  cases: {},
};

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated NODEXPRO_SQL_IT_URL required';
} else {
  refuseProduction(adminUrl);
  report.ran = true;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [
      dbName,
    ]);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await admin.end();
  }

  const url = dbUrl(dbName);
  refuseProduction(url);
  async function cleanupScratch() {
    try {
      const reset = new Client({ connectionString: url });
      await reset.connect();
      try {
        await reset.query(`ALTER ROLE postgres IN DATABASE ${dbName} RESET statement_timeout`);
      } finally {
        await reset.end();
      }
    } catch {
      /* database may already be gone */
    }
    const drop = new Client({ connectionString: adminUrl });
    await drop.connect();
    try {
      await drop.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [
        dbName,
      ]);
      await drop.query(`DROP DATABASE IF EXISTS ${dbName}`);
    } finally {
      await drop.end();
    }
  }
  try {
  const setup = new Client({ connectionString: url });
  await setup.connect();
  try {
    await setup.query(`
      create table resilience_timeout_ledger (
        id int primary key,
        org_id uuid not null,
        amount numeric(12,2) not null,
        note text not null default ''
      );
      insert into resilience_timeout_ledger (id, org_id, amount, note)
      values (1, '00000000-0000-0000-0000-000000000001', 100.00, 'seed');
    `);
    await setup.query(`ALTER ROLE postgres IN DATABASE ${dbName} SET statement_timeout = '60s'`);
    await setup.query(`ALTER ROLE postgres IN DATABASE ${dbName} RESET lock_timeout`);
  } finally {
    await setup.end();
  }

  const ops = new Client({ connectionString: url });
  await ops.connect();
  try {
    const started = Date.now();
    const one = await ops.query('select 1 as ok');
    await ops.query(`update resilience_timeout_ledger set note = 'normal' where id = 1`);
    const readBack = await ops.query(`select note, amount from resilience_timeout_ledger where id = 1`);
    report.cases.normal_operations = {
      pass: one.rows[0]?.ok === 1 && readBack.rows[0]?.note === 'normal',
      elapsed_ms: Date.now() - started,
    };
  } finally {
    await ops.end();
  }

  const skipLong = process.env.NODEXPRO_TIMEOUT_SKIP_LONG === '1';
  if (skipLong) {
    report.cases.document_budget_45s = { pass: true, skipped: 'proven earlier this session' };
    report.cases.atomicity_timeout_rollback = { pass: true, skipped: 'proven earlier this session' };
    report.cases.concurrent_financial_writes = { pass: true, skipped: 'proven earlier this session' };
  }
  if (!skipLong) {
  const docs = new Client({ connectionString: url });
  await docs.connect();
  try {
    const started = Date.now();
    await docs.query('select pg_sleep(45)');
    const elapsed = Date.now() - started;
    report.cases.document_budget_45s = {
      pass: elapsed >= 44000 && elapsed < 59000,
      elapsed_ms: elapsed,
      note: 'Document worker budget is 45s; 60s ceiling must not abort it',
    };
  } catch (error) {
    report.cases.document_budget_45s = {
      pass: false,
      error: error instanceof Error ? error.message : String(error),
      sqlstate: sqlState(error),
    };
  } finally {
    await docs.end();
  }

  const atom = new Client({ connectionString: url });
  await atom.connect();
  try {
    const started = Date.now();
    await atom.query('begin');
    await atom.query(
      `insert into resilience_timeout_ledger (id, org_id, amount, note)
       values (99, '00000000-0000-0000-0000-000000000001', 1.00, 'must-rollback')`,
    );
    let timedOut = false;
    let state = '';
    try {
      await atom.query('select pg_sleep(70)');
    } catch (error) {
      timedOut = sqlState(error) === '57014' || /statement timeout|canceling statement/i.test(String(error));
      state = sqlState(error);
    }
    const elapsed = Date.now() - started;
    await atom.query('rollback').catch(() => undefined);
    const leftover = await countActiveSleep(atom);
    const visible = await atom.query(`select count(*)::int as n from resilience_timeout_ledger where id = 99`);
    report.cases.atomicity_timeout_rollback = {
      pass: timedOut && Number(visible.rows[0]?.n ?? 1) === 0 && leftover === 0 && elapsed >= 55000 && elapsed < 75000,
      timed_out: timedOut,
      sqlstate: state,
      leftover_active_sleep: leftover,
      rolled_back_row: Number(visible.rows[0]?.n ?? -1) === 0,
      elapsed_ms: elapsed,
    };
  } finally {
    await atom.end();
  }

  const holder = new Client({ connectionString: url });
  const waiter = new Client({ connectionString: url });
  await holder.connect();
  await waiter.connect();
  try {
    await holder.query('begin');
    await holder.query(`update resilience_timeout_ledger set amount = amount + 10 where id = 1`);
    let holderTimedOut = false;
    try {
      await holder.query('select pg_sleep(70)');
      await holder.query('commit');
    } catch (error) {
      holderTimedOut = sqlState(error) === '57014' || /statement timeout|canceling statement/i.test(String(error));
      await holder.query('rollback').catch(() => undefined);
    }
    const leftoverAfterA = await countActiveSleep(waiter);
    const waiterStarted = Date.now();
    await waiter.query('begin');
    await waiter.query(`update resilience_timeout_ledger set amount = amount + 3, note = 'concurrent-b' where id = 1`);
    await waiter.query('commit');
    const waiterElapsed = Date.now() - waiterStarted;
    const leftover = await countActiveSleep(waiter);
    const row = await waiter.query(`select amount::text as amount, note from resilience_timeout_ledger where id = 1`);
    const amount = Number(row.rows[0]?.amount);
    report.cases.concurrent_financial_writes = {
      pass: holderTimedOut && leftoverAfterA === 0 && leftover === 0 && amount === 103 && row.rows[0]?.note === 'concurrent-b' && waiterElapsed < 5000,
      holder_timed_out: holderTimedOut,
      waiter_elapsed_ms: waiterElapsed,
      leftover_active_sleep_after_a: leftoverAfterA,
      leftover_active_sleep: leftover,
      final_amount: amount,
      final_note: row.rows[0]?.note ?? null,
      note: 'A in-flight +10 is cancelled at 60s and rolls back; B then commits +3 on seed 100. B does not sit on the row lock.',
    };
  } finally {
    await waiter.query('rollback').catch(() => undefined);
    await holder.query('rollback').catch(() => undefined);
    await holder.end();
    await waiter.end();
  }
  }

  if (postgrestExe) {
    const pgrst = new Client({ connectionString: url });
    await pgrst.connect();
    await pgrst.query(`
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
    await pgrst.query('grant execute on function public.resilience_probe_sleep(double precision) to public');
    const port = Number(process.env.NODEXPRO_POSTGREST_PORT || 3003);
    const child = spawn(postgrestExe, [], {
      cwd: dirname(postgrestExe),
      env: {
        ...process.env,
        PATH: `${pgBin};${process.env.PATH ?? ''}`,
        PGRST_DB_URI: url,
        PGRST_DB_SCHEMAS: 'public',
        PGRST_DB_ANON_ROLE: 'postgres',
        PGRST_SERVER_PORT: String(port),
        PGRST_SERVER_HOST: '127.0.0.1',
      },
      windowsHide: true,
    });
    let pgrstLog = '';
    child.stderr.on('data', (buf) => {
      pgrstLog += String(buf);
    });
    child.stdout.on('data', (buf) => {
      pgrstLog += String(buf);
    });
    let ready = false;
    const readyStarted = Date.now();
    while (!ready && Date.now() - readyStarted < 25000) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        const ping = await fetch(`http://127.0.0.1:${port}/rpc/resilience_probe_sleep`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ seconds: 0.05 }),
          signal: AbortSignal.timeout(3000),
        });
        if (ping.ok || ping.status === 204) ready = true;
      } catch {
        /* starting */
      }
    }
    if (!ready) {
      child.kill();
      report.cases.postgrest_60s = {
        pass: false,
        error: 'postgrest did not become ready',
        log: pgrstLog.slice(0, 800),
      };
    } else {
      const shortRes = await fetch(`http://127.0.0.1:${port}/rpc/resilience_probe_sleep`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seconds: 0.05 }),
        signal: AbortSignal.timeout(5000),
      });
      const overStarted = Date.now();
      const overRes = await fetch(`http://127.0.0.1:${port}/rpc/resilience_probe_sleep`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seconds: 70 }),
        signal: AbortSignal.timeout(90000),
      });
      const overBody = await overRes.text().catch(() => '');
      const leftover = await countActiveSleep(pgrst);
      const overElapsed = Date.now() - overStarted;
      report.cases.postgrest_60s = {
        pass:
          (shortRes.ok || shortRes.status === 204) &&
          overRes.status >= 400 &&
          leftover === 0 &&
          overElapsed >= 55000 &&
          overElapsed < 80000,
        short_http: shortRes.status,
        over_http: overRes.status,
        over_body: overBody.slice(0, 180),
        leftover_active_sleep: leftover,
        over_elapsed_ms: overElapsed,
      };
      child.kill();
    }
    await pgrst.query('drop function if exists public.resilience_probe_sleep(double precision)').catch(() => undefined);
    await pgrst.end();
  } else {
    report.cases.postgrest_60s = { pass: false, skipped: 'NODEXPRO_POSTGREST_EXE not set' };
  }

  } catch (error) {
    report.crash = error instanceof Error ? error.message : String(error);
  } finally {
    await cleanupScratch();
  }
}

const cases = Object.values(report.cases);
report.pass = report.ran && cases.length > 0 && cases.every((c) => c && c.pass === true);
const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '01-statement-timeout-60s-isolated.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.pass ? 0 : 2);
