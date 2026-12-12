import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  dumpLockProbe,
  dumpMissingPrivileges,
  dumpPostgresSchemas,
  dumpReadinessPreflight,
} from '../src/adapters/database/supabase.mjs';
import { createLogicalArchive } from '../src/dump.mjs';
import { isRetryableDumpError, runCommand } from '../src/core/process.mjs';
import { isRetryableEngineError } from '../src/run.mjs';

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

const PORT = String(55451);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

const FIXTURE = `
create role supabase_auth_admin nologin nosuperuser;
create role supabase_storage_admin nologin nosuperuser;
create role supabase_realtime_admin nologin nosuperuser;
create role dump_role login nosuperuser inherit;

create schema auth authorization supabase_auth_admin;
create schema storage authorization supabase_storage_admin;
create schema realtime authorization supabase_realtime_admin;

set role supabase_auth_admin;
create type auth.aal_level as enum ('aal1', 'aal2');
revoke all on type auth.aal_level from public;
create table auth.users (id int primary key, aal auth.aal_level);
insert into auth.users values (1, 'aal1');
create table auth.identities (id int primary key);
insert into auth.identities values (1);
reset role;

set role supabase_storage_admin;
create type storage.buckettype as enum ('STANDARD');
revoke all on type storage.buckettype from public;
create table storage.buckets (name text primary key, type storage.buckettype);
insert into storage.buckets values ('client-files', 'STANDARD');
create table storage.objects (id int primary key, bucket_id text);
insert into storage.objects values (1, 'client-files');
create table storage.migrations (id int primary key, name text);
insert into storage.migrations values (1, 'init');
reset role;

set role supabase_realtime_admin;
create type realtime.action as enum ('INSERT', 'UPDATE');
revoke all on type realtime.action from public;
create table realtime.messages (id int primary key, action realtime.action);
insert into realtime.messages values (1, 'INSERT');
create table realtime.schema_migrations (version text primary key);
insert into realtime.schema_migrations values ('1');
reset role;

create table public.users (id int primary key);
insert into public.users values (1);

grant usage on schema storage, realtime, public to dump_role;
grant select on table storage.buckets, storage.objects to dump_role;
grant select on table realtime.messages to dump_role;
grant select on table public.users to dump_role;
grant select on table auth.users, auth.identities to dump_role;

do $$
declare r record;
begin
  for r in
    select n.nspname, t.typname
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname in ('auth', 'storage', 'realtime')
      and t.typisdefined
      and t.typtype in ('e', 'd')
  loop
    execute format('grant usage on type %I.%I to dump_role', r.nspname, r.typname);
  end loop;
end $$;
`;

test('permission denied for schema/table is not retried and preflight is not retried', () => {
  assert.equal(isRetryableDumpError(new Error('permission denied for schema auth')), false);
  assert.equal(isRetryableDumpError(new Error('permission denied for table migrations')), false);
  assert.equal(isRetryableEngineError(new Error('Dump preflight blocked: schema:auth USAGE')), false);
  assert.equal(isRetryableEngineError(new Error('transient network')), true);
});

test('preflight lists missing schema USAGE and later-table SELECT; dump is blocked until granted', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-dump-priv-'));
  const workRoot = await mkdtemp(join(tmpdir(), 'nx-dump-priv-work-'));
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

  const pgEnv = {
    PGHOST: '127.0.0.1',
    PGPORT: PORT,
    PGUSER: 'dump_role',
    PGPASSWORD: '',
    PGDATABASE: 'postgres',
    PATH: `${PG_BIN}${delimiter}${process.env.PATH || ''}`,
  };

  const missing = await dumpMissingPrivileges(pgEnv);
  assert.ok(missing.some((item) => item === 'schema:auth USAGE'), missing.join(','));
  assert.ok(missing.some((item) => item === 'table:storage.migrations SELECT'), missing.join(','));
  assert.ok(missing.some((item) => item === 'table:realtime.schema_migrations SELECT'), missing.join(','));
  assert.equal(missing.some((item) => item.startsWith('type:')), false);

  const authDump = await runCommand(bin('pg_dump'), [
    '--no-password', '-Fc', '-n', 'auth', '-f', join(workRoot, 'auth.dump'),
  ], { env: { ...process.env, ...pgEnv } });
  assert.notEqual(authDump.code, 0);
  assert.match(`${authDump.stderr} ${authDump.stdout}`, /permission denied for schema auth/i);

  const storageDump = await runCommand(bin('pg_dump'), [
    '--no-password', '-Fc', '-n', 'storage', '-f', join(workRoot, 'storage.dump'),
  ], { env: { ...process.env, ...pgEnv } });
  assert.notEqual(storageDump.code, 0);
  assert.match(`${storageDump.stderr} ${storageDump.stdout}`, /permission denied for table migrations/i);

  const stages = [];
  const blockedDir = join(workRoot, 'blocked');
  await mkdir(blockedDir, { recursive: true });
  const blocked = await dumpPostgresSchemas(blockedDir, pgEnv, {
    onStage: (line) => stages.push(line),
  });
  assert.equal(blocked.preflight_blocked, true);
  assert.equal(blocked.dump_identity.current_user, 'dump_role');
  assert.ok(stages.some((line) => line.includes('STAGE=dump.identity') && line.includes('current_user=dump_role')));
  assert.ok(stages.some((line) => line.includes('dump.preflight.blocked')));
  await assert.rejects(
    () => createLogicalArchive({
      workRoot: join(workRoot, 'blocked-archive'),
      key: randomBytes(32),
      env: { SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '' },
      dryRun: false,
      pgEnv,
      now: new Date('2026-12-12T00:30:00Z'),
    }),
    /Dump preflight blocked/,
  );

  const grant = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-c',
    `grant usage on schema auth to dump_role;
     grant select on table storage.migrations to dump_role;
     grant select on table realtime.schema_migrations to dump_role;`,
  ]);
  assert.equal(grant.code, 0, grant.stderr);
  assert.deepEqual(await dumpMissingPrivileges(pgEnv), []);

  const ready = await dumpReadinessPreflight(pgEnv);
  assert.equal(ready.blocked, false);
  assert.equal(ready.identity.current_user, 'dump_role');
  const locks = ready.lockResults.length ? ready.lockResults : await dumpLockProbe(pgEnv);
  assert.ok(locks.some((row) => row.schema === 'auth' && row.ok));
  assert.ok(locks.some((row) => row.schema === 'storage' && row.ok));
  assert.ok(locks.every((row) => row.ok), JSON.stringify(locks));

  const okDir = join(workRoot, 'ok');
  const logical = await createLogicalArchive({
    workRoot: okDir,
    key: randomBytes(32),
    env: { SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '' },
    dryRun: false,
    pgEnv,
    now: new Date('2026-12-12T00:30:00Z'),
  });
  assert.equal(logical.completeness.public_dump, true);
  assert.equal(logical.completeness.auth_dump, true);
  assert.equal(logical.completeness.storage_dump, true);
  assert.equal(logical.completeness.realtime_dump, true);
});
