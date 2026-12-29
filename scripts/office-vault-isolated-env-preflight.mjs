/**
 * Office Vault V2-02C isolated-environment preflight.
 * Does not connect to production. Does not apply migrations. Does not buy infrastructure.
 *
 * Exit 0 = local isolated Postgres is reachable on a refused-production URL.
 * Exit 2 = environment missing (named blockers).
 * Exit 3 = production / cloud host refused.
 */
import net from 'node:net';
import { spawnSync } from 'node:child_process';

const PRODUCTION_REF = 'ttysmceteiknzputejvc';

function refuse(value, label) {
  const lower = String(value ?? '').toLowerCase();
  if (lower.includes(PRODUCTION_REF)) {
    throw Object.assign(new Error(`${label} refused: production project ref`), { code: 3 });
  }
  if (lower.includes('supabase.co') || lower.includes('onrender.com') || lower.includes('nodexpro.com')) {
    throw Object.assign(new Error(`${label} refused: cloud/production host`), { code: 3 });
  }
}

function which(name) {
  const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
}

function tcpOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });
    socket.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

const report = {
  status: 'BLOCKED',
  production_touched: false,
  docker: which('docker'),
  psql: which('psql'),
  supabase_cli: which('supabase'),
  wsl: which('wsl'),
  postgres_55434: false,
  postgres_5432: false,
  sql_it_url: process.env.NODEXPRO_SQL_IT_URL ?? null,
  api_it_url: process.env.NODEXPRO_API_IT_URL ?? null,
  supabase_url_env_set: Boolean(process.env.SUPABASE_URL),
  blockers: [],
  stack_required_for_api: [
    'GoTrue / Supabase Auth (auth.getUser on every request)',
    'PostgREST via supabase-js service_role (RLS bypassed at API; org scoping in commands)',
    'Core tables: organizations, users, modules, clients, file_assets, client_documents',
    'Migrations 308–309 only after that base schema; 304–306 forbidden',
  ],
  stack_required_for_sql_it_only: [
    'localhost PostgreSQL 14+',
    'synthetic stub Core/CO tables (see office-vault-sql-it.spec.ts BOOTSTRAP_SQL)',
    'NODEXPRO_SQL_IT=1 and localhost URL',
  ],
};

try {
  refuse(process.env.NODEXPRO_SQL_IT_URL, 'NODEXPRO_SQL_IT_URL');
  refuse(process.env.NODEXPRO_API_IT_URL, 'NODEXPRO_API_IT_URL');
  refuse(process.env.SUPABASE_URL, 'SUPABASE_URL');
} catch (err) {
  report.blockers.push(err.message);
  console.log(JSON.stringify(report, null, 2));
  process.exit(err.code ?? 3);
}

report.postgres_55434 = await tcpOpen('127.0.0.1', 55434);
report.postgres_5432 = await tcpOpen('127.0.0.1', 5432);

if (!report.docker) report.blockers.push('docker executable is not on PATH');
if (!report.postgres_55434 && !report.postgres_5432) {
  report.blockers.push('no localhost PostgreSQL listening on 5432 or 55434');
}
if (!report.supabase_cli) {
  report.blockers.push('supabase CLI is absent; GoTrue+PostgREST stack is not available locally');
}
if (report.blockers.length) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

report.status = 'READY_SQL_IT';
console.log(JSON.stringify(report, null, 2));
process.exit(0);
