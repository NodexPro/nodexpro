import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawn } from 'node:child_process';
import { runCommand } from '../src/core/process.mjs';
import { inspectPgReadAllDataGrantSql } from '../src/core/role-sql.mjs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

function runSilent(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'ignore',
      windowsHide: true,
      env: process.env,
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout: '', stderr: '' }));
  });
}

const PORT = String(55453);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

const dir = dirname(fileURLToPath(import.meta.url));

const FIXTURE = `
create role schema_owner nologin nosuperuser;
create role hosted_postgres login nosuperuser inherit;
create role dump_role login nosuperuser inherit bypassrls;
alter role dump_role set default_transaction_read_only = on;

create schema auth authorization schema_owner;
revoke all on schema auth from public;

set role schema_owner;
create table auth.users (id int primary key, email text);
insert into auth.users values (1, 'owner@example.com');
alter table auth.users enable row level security;
create policy deny_all on auth.users for all using (false);
reset role;

grant usage on schema auth to hosted_postgres;
`;

test('pg_read_all_data SQL inspector rejects postgres and writes', async () => {
  const sql = await readFile(join(dir, '../sql/grant-nodexpro-backup-pg-read-all-data.sql'), 'utf8');
  const facts = inspectPgReadAllDataGrantSql(sql);
  assert.equal(facts.grants_postgres, false);
  assert.equal(facts.grants_pg_write_all_data, false);
  assert.equal(facts.grants_authenticated, false);
  assert.equal(facts.grant_execute, false);
});

test('GRANT USAGE ON SCHEMA auth from a role without GRANT OPTION is a no-op; pg_read_all_data dumps Auth under RLS', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-read-all-'));
  const workRoot = await mkdtemp(join(tmpdir(), 'nx-read-all-work-'));
  const logFile = join(dataDir, 'pg.log');
  let started = false;

  t.after(async () => {
    if (started) {
      await runSilent(bin('pg_ctl'), ['-D', dataDir, 'stop', '-m', 'fast', '-w']);
    }
    await rm(dataDir, { recursive: true, force: true });
    await rm(workRoot, { recursive: true, force: true });
  });

  const init = await runSilent(bin('initdb'), [
    '-D', dataDir, '-U', 'postgres', '--auth-local=trust', '--auth-host=trust',
    '--encoding=UTF8', '--no-locale', '--no-sync',
  ]);
  assert.equal(init.code, 0, 'initdb failed');
  const start = await runSilent(bin('pg_ctl'), [
    '-D', dataDir, '-l', logFile, '-w', 'start', '-o', `-p ${PORT} -h 127.0.0.1`,
  ]);
  assert.equal(start.code, 0, 'pg_ctl start failed');
  started = true;

  const fixtureFile = join(dataDir, 'fixture.sql');
  await writeFile(fixtureFile, FIXTURE);
  const fixture = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-f', fixtureFile,
  ]);
  assert.equal(fixture.code, 0, fixture.stderr || fixture.stdout);

  const noop = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'hosted_postgres', '-d', 'postgres',
    '-c', 'grant usage on schema auth to dump_role;',
  ]);
  assert.equal(noop.code, 0, noop.stderr);
  assert.match(`${noop.stderr} ${noop.stdout}`, /no privileges were granted/i);

  const before = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-tA', '-v', 'ON_ERROR_STOP=1',
    '-c',
    `select json_build_object(
       'auth_usage', has_schema_privilege('dump_role', 'auth', 'USAGE'),
       'users_select', has_table_privilege('dump_role', 'auth.users', 'SELECT'),
       'users_insert', has_table_privilege('dump_role', 'auth.users', 'INSERT'),
       'read_all', pg_has_role('dump_role', 'pg_read_all_data', 'member')
     )::text;`,
  ]);
  assert.equal(before.code, 0, before.stderr);
  const beforeJson = JSON.parse(before.stdout.trim());
  assert.equal(beforeJson.auth_usage, false);
  assert.equal(beforeJson.users_select, false);
  assert.equal(beforeJson.users_insert, false);
  assert.equal(beforeJson.read_all, false);

  const pgEnv = {
    PGHOST: '127.0.0.1',
    PGPORT: PORT,
    PGUSER: 'dump_role',
    PGPASSWORD: '',
    PGDATABASE: 'postgres',
    PATH: `${PG_BIN}${delimiter}${process.env.PATH || ''}`,
  };
  const denied = await runCommand(bin('pg_dump'), [
    '--no-password', '-Fc', '-n', 'auth', '-f', join(workRoot, 'auth-denied.dump'),
  ], { env: { ...process.env, ...pgEnv } });
  assert.notEqual(denied.code, 0);
  assert.match(`${denied.stderr} ${denied.stdout}`, /permission denied for schema auth/i);

  const grant = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-c', 'grant pg_read_all_data to dump_role with inherit true, set false, admin false;',
  ]);
  assert.equal(grant.code, 0, grant.stderr);

  const after = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-tA', '-v', 'ON_ERROR_STOP=1',
    '-c',
    `select json_build_object(
       'auth_usage', has_schema_privilege('dump_role', 'auth', 'USAGE'),
       'users_select', has_table_privilege('dump_role', 'auth.users', 'SELECT'),
       'users_insert', has_table_privilege('dump_role', 'auth.users', 'INSERT'),
       'users_update', has_table_privilege('dump_role', 'auth.users', 'UPDATE'),
       'users_delete', has_table_privilege('dump_role', 'auth.users', 'DELETE'),
       'read_all', pg_has_role('dump_role', 'pg_read_all_data', 'member'),
       'write_all', pg_has_role('dump_role', 'pg_write_all_data', 'member'),
       'postgres', pg_has_role('dump_role', 'postgres', 'member')
     )::text;`,
  ]);
  assert.equal(after.code, 0, after.stderr);
  const afterJson = JSON.parse(after.stdout.trim());
  assert.equal(afterJson.auth_usage, true);
  assert.equal(afterJson.users_select, true);
  assert.equal(afterJson.users_insert, false);
  assert.equal(afterJson.users_update, false);
  assert.equal(afterJson.users_delete, false);
  assert.equal(afterJson.read_all, true);
  assert.equal(afterJson.write_all, false);
  assert.equal(afterJson.postgres, false);

  const ok = await runCommand(bin('pg_dump'), [
    '--no-password', '-Fc', '-n', 'auth', '-f', join(workRoot, 'auth-ok.dump'),
  ], { env: { ...process.env, ...pgEnv } });
  assert.equal(ok.code, 0, ok.stderr);
});
