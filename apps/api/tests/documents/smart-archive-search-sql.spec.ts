import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../..');
const migration256 = join(root, 'supabase/migrations/256_smart_archive_search_cte_scope.sql');
const migration253 = join(root, 'supabase/migrations/253_smart_archive.sql');
const migration257 = join(root, 'supabase/migrations/257_smart_archive_content_search.sql');
const harness = join(here, 'fixtures/smart-archive-search-256.harness.sql');
const cases = join(here, 'fixtures/smart-archive-search-256.cases.sql');
const cases257 = join(here, 'fixtures/smart-archive-search-257.cases.sql');

function pgBin(): string {
  const local = join(
    process.env.LOCALAPPDATA ?? '',
    'NodexPro/tools/pg17/postgresql-17.12.0-x86_64-pc-windows-msvc/bin',
  );
  return local;
}

test('migration 256 keeps 252-255 intact and wraps live/filtered in one WITH', () => {
  const sql256 = readFileSync(migration256, 'utf8');
  const sql253 = readFileSync(migration253, 'utf8');
  const sql255 = readFileSync(join(root, 'supabase/migrations/255_smart_archive_index_batch.sql'), 'utf8');
  assert.match(sql253, /select count\(\*\) into v_total from filtered;/);
  assert.doesNotMatch(sql255, /create or replace function public\.smart_archive_search\(/);
  assert.match(sql256, /42P01|CTE scope/i);
  assert.match(sql256, /return \(\s*with live as/s);
  assert.match(sql256, /select jsonb_build_object\(\s*'total', \(select count\(\*\)::integer from filtered\)/s);
  assert.match(sql256, /from live/);
  assert.match(sql256, /from filtered/);
  assert.match(sql256, /p_allowed_client_ids/);
  assert.match(sql256, /d\.organization_id = p_organization_id/);
  assert.match(sql256, /cd\.organization_id = p_organization_id/);
  assert.doesNotMatch(sql256, /select count\(\*\) into v_total from filtered;/);
  assert.doesNotMatch(sql256, /elasticsearch|opensearch/i);
  assert.match(sql256, /grant execute on function public\.smart_archive_search/);
  assert.match(sql256, /revoke all on function public\.smart_archive_search/);
  assert.match(sql256, /to service_role/);
  const api = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive.service.ts'), 'utf8');
  assert.match(api, /rpc\('smart_archive_search'/);
  assert.match(api, /p_allowed_client_ids: scope\.authorized_client_ids/);
  assert.doesNotMatch(api, /localStorage|sessionStorage|indexedDB/i);
});

test('migration 257 keeps 252-256 intact and adds compact content matching', () => {
  const sql257 = readFileSync(migration257, 'utf8');
  const sql256 = readFileSync(migration256, 'utf8');
  const sql255 = readFileSync(join(root, 'supabase/migrations/255_smart_archive_index_batch.sql'), 'utf8');
  assert.match(sql257, /smart_archive_compact/);
  assert.match(sql257, /Open AI/);
  assert.match(sql257, /skipped_unscanned/);
  assert.match(sql257, /p\.content_status in \('extracted', 'pending_ocr', 'failed'\)/);
  assert.doesNotMatch(sql257, /j\.status in \('queued', 'claimed', 'done', 'skipped'\)/);
  assert.doesNotMatch(sql256, /smart_archive_compact/);
  assert.match(sql255, /skipped_unscanned/);
  assert.doesNotMatch(sql257, /elasticsearch|openai\.com|tesseract cloud/i);
});

test('smart_archive_search SQL function executes: search fields, tenant isolation, allow-list', () => {
  const bin = pgBin();
  const initdb = join(bin, 'initdb.exe');
  const pgCtl = join(bin, 'pg_ctl.exe');
  const psql = join(bin, 'psql.exe');
  const pgIsReady = join(bin, 'pg_isready.exe');
  assert.equal(existsSync(initdb), true, 'portable PostgreSQL initdb is required to execute the SQL function');

  const work = mkdtempSync(join(tmpdir(), 'nx-sa256-'));
  const dataDir = join(work, 'pgdata');
  const logFile = join(work, 'postgres.log');
  const port = '55441';
  const env = {
    ...process.env,
    PGSSLMODE: 'disable',
    PGCLIENTENCODING: 'UTF8',
    PGPASSWORD: '',
  };

  const run = (file: string, args: string[]) => {
    const result = spawnSync(file, args, { env, encoding: 'utf8', timeout: 60_000 });
    return result;
  };

  let started = false;
  try {
    let result = run(initdb, ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--auth-local=trust', '-E', 'UTF8', '--no-locale']);
    assert.equal(result.status, 0, result.stderr || result.stdout || 'initdb failed');

    writeFileSync(
      join(dataDir, 'postgresql.conf'),
      `${readFileSync(join(dataDir, 'postgresql.conf'), 'utf8')}
listen_addresses = '127.0.0.1'
port = ${port}
ssl = off
logging_collector = off
max_connections = 20
shared_buffers = 32MB
`,
    );

    result = run(pgCtl, ['start', '-w', '-t', '30', '-D', dataDir, '-l', logFile, '-o', `-p ${port} -h 127.0.0.1`]);
    assert.equal(result.status, 0, result.stderr || result.stdout || 'pg_ctl start failed');
    started = true;

    let ready = false;
    for (let i = 0; i < 20; i += 1) {
      const ping = run(pgIsReady, ['-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', 'postgres']);
      if (ping.status === 0) {
        ready = true;
        break;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
    assert.equal(ready, true, 'local PostgreSQL did not become ready');

    const psqlArgs = ['--no-password', '-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
    const sql = (text: string) => {
      const out = spawnSync(psql, [...psqlArgs, '-c', text], { env, encoding: 'utf8', timeout: 30_000 });
      assert.equal(out.status, 0, out.stderr || out.stdout || text);
    };
    const sqlFile = (path: string) => {
      const out = spawnSync(psql, [...psqlArgs, '-f', path], { env, encoding: 'utf8', timeout: 30_000 });
      assert.equal(out.status, 0, `${path}\n${out.stderr || ''}\n${out.stdout || ''}`);
    };

    sql("do $$ begin perform 1 from pg_roles where rolname = 'anon'; if not found then create role anon nologin; end if; perform 1 from pg_roles where rolname = 'authenticated'; if not found then create role authenticated nologin; end if; perform 1 from pg_roles where rolname = 'service_role'; if not found then create role service_role nologin; end if; end $$;");
    sqlFile(harness);
    sqlFile(migration256);
    sqlFile(cases);
    sqlFile(migration257);
    sqlFile(cases257);
  } finally {
    if (started) {
      run(pgCtl, ['stop', '-D', dataDir, '-m', 'fast']);
    }
    rmSync(work, { recursive: true, force: true });
  }
});
