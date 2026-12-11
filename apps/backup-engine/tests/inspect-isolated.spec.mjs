import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { runCommand } from '../src/core/process.mjs';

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

const dir = dirname(fileURLToPath(import.meta.url));
const inspectSqlPath = join(dir, '../sql/inspect-public-execute.sql');
const PORT = String(55443);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

async function psql(dataDir, sql) {
  return runCommand(bin('psql'), [
    '--no-password',
    '-h', '127.0.0.1',
    '-p', PORT,
    '-U', 'postgres',
    '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-tA',
    '-c', sql,
  ], { env: { ...process.env, PGDATA: dataDir, PGCONNECT_TIMEOUT: '8' } });
}

async function psqlFile(dataDir, file, extra = []) {
  return runCommand(bin('psql'), [
    '--no-password',
    '-h', '127.0.0.1',
    '-p', PORT,
    '-U', 'postgres',
    '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-A',
    '-F', '|',
    '-P', 'pager=off',
    ...extra,
    '-f', file,
  ], { env: { ...process.env, PGDATA: dataDir, PGCONNECT_TIMEOUT: '8' } });
}

const FIXTURE = `
create role authenticated nologin;
create role anon nologin;
create role service_role nologin;
create role chain_a nologin inherit;
create role chain_b nologin inherit;
grant chain_b to chain_a;

create schema if not exists auth;
create schema if not exists storage;
create schema if not exists vault;
create schema if not exists extensions;

create table public.items (id int primary key, n int, secret text);
insert into public.items values (1, 10, 'fixture-secret');
grant insert on table public.items to public;
grant update (secret) on table public.items to public;

create sequence public.items_seq;
grant usage on sequence public.items_seq to public;

create function public.biz_write(p int) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items values (p, p, 'x')
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on function public.biz_write(int) to public;
grant execute on function public.biz_write(int) to authenticated;

create procedure public.biz_proc(p int)
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items values (p, p, 'x')
  on conflict (id) do update set n = excluded.n;
end $$;

create extension if not exists pgcrypto with schema extensions;

create function extensions.custom_schema_write(p int) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items values (p, p, 'x')
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on function extensions.custom_schema_write(int) to public;
grant execute on function extensions.custom_schema_write(int) to authenticated;

create function vault.ext_owned_write(p text) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items values (800, 1, p)
  on conflict (id) do update set secret = excluded.secret;
end $$;
alter extension pgcrypto add function vault.ext_owned_write(text);
grant execute on function vault.ext_owned_write(text) to public;
`;

test('inspect SQL is valid PostgreSQL 17 and reports PUBLIC via ACL grantee=0', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-inspect-'));
  const logFile = join(dataDir, 'pg.log');
  let started = false;

  t.after(async () => {
    if (started) {
      await runSilent(bin('pg_ctl'), ['-D', dataDir, 'stop', '-m', 'fast', '-w']);
    }
    await rm(dataDir, { recursive: true, force: true });
  });

  const init = await runSilent(bin('initdb'), [
    '-D', dataDir,
    '-U', 'postgres',
    '--auth-local=trust',
    '--auth-host=trust',
    '--encoding=UTF8',
    '--no-locale',
    '--no-sync',
  ]);
  assert.equal(init.code, 0, 'initdb failed');

  const start = await runSilent(bin('pg_ctl'), [
    '-D', dataDir,
    '-l', logFile,
    '-w',
    'start',
    '-o', `-p ${PORT} -h 127.0.0.1`,
  ]);
  assert.equal(start.code, 0, 'pg_ctl start failed');
  started = true;

  const version = await psql(dataDir, 'show server_version');
  assert.match(version.stdout, /^17\./);

  const fixtureFile = join(dataDir, 'fixture.sql');
  await writeFile(fixtureFile, FIXTURE);
  const fixture = await psqlFile(dataDir, fixtureFile);
  assert.equal(fixture.code, 0, fixture.stderr || fixture.stdout);

  const inspect1 = await psqlFile(dataDir, inspectSqlPath);
  assert.equal(inspect1.code, 0, inspect1.stderr || inspect1.stdout);
  const out1 = `${inspect1.stdout}\n${inspect1.stderr}`;
  assert.match(out1, /public_table_write/);
  assert.match(out1, /public_column_write/);
  assert.match(out1, /items\.secret/);
  assert.match(out1, /public_sequence_write/);
  assert.match(out1, /close_public_keep_named|public_only_definer/);
  assert.match(out1, /biz_write/);
  assert.match(out1, /biz_proc/);
  assert.match(out1, /inherits_public/);
  assert.match(out1, /custom_schema_write/);
  assert.match(out1, /ext_owned_write/);
  const customRow = out1.split(/\r?\n/).find((line) => line.includes('custom_schema_write')) || '';
  const ownedRow = out1.split(/\r?\n/).find((line) => line.includes('ext_owned_write')) || '';
  assert.match(customRow, /close_public_keep_named/);
  assert.doesNotMatch(customRow, /extension_routine/);
  assert.match(ownedRow, /extension_routine/);
  assert.doesNotMatch(out1, /ERROR:/);

  const resultFile = join(dataDir, 'inspect-result.txt');
  await writeFile(resultFile, inspect1.stdout);

  const createBackup = await psql(
    dataDir,
    `create role nodexpro_backup login nosuperuser inherit;
     grant chain_a to nodexpro_backup;`,
  );
  assert.equal(createBackup.code, 0, createBackup.stderr);

  const inspect2 = await psqlFile(dataDir, inspectSqlPath);
  assert.equal(inspect2.code, 0, inspect2.stderr || inspect2.stdout);
  assert.match(inspect2.stdout, /set_role_target/);
  assert.match(inspect2.stdout, /nodexpro_backup => chain_a/);
  assert.match(inspect2.stdout, /nodexpro_backup => chain_b/);
  assert.doesNotMatch(inspect2.stdout, /inherits_postgres/);
});
