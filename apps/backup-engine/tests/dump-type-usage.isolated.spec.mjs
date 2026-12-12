import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dumpPostgresSchemas, missingTypeUsage } from '../src/adapters/database/supabase.mjs';
import { isRetryableDumpError } from '../src/core/process.mjs';
import { createLogicalArchive, engineStatusFrom } from '../src/dump.mjs';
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

const PORT = String(55449);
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
create function auth.use_aal(x auth.aal_level) returns auth.aal_level
  language sql stable as $$ select x $$;
create table auth.users (id int primary key, aal auth.aal_level);
insert into auth.users values (1, 'aal1');
create table auth.identities (id int primary key);
insert into auth.identities values (1);
create table auth.mfa_factors (id int primary key, factor_type auth.aal_level);
insert into auth.mfa_factors values (1, 'aal2');
reset role;

set role supabase_storage_admin;
create type storage.buckettype as enum ('STANDARD');
revoke all on type storage.buckettype from public;
create function storage.use_bucket(t storage.buckettype) returns storage.buckettype
  language sql stable as $$ select t $$;
create table storage.buckets (name text primary key, type storage.buckettype);
insert into storage.buckets values ('client-files', 'STANDARD');
create table storage.objects (id int primary key, bucket_id text);
insert into storage.objects values (1, 'client-files');
reset role;

set role supabase_realtime_admin;
create type realtime.action as enum ('INSERT', 'UPDATE');
revoke all on type realtime.action from public;
create type realtime.wal_column as (name text, type_oid oid);
revoke all on type realtime.wal_column from public;
create function realtime.use_action(a realtime.action) returns realtime.action
  language sql stable as $$ select a $$;
create table realtime.messages (id int primary key, action realtime.action);
insert into realtime.messages values (1, 'INSERT');
reset role;

create table public.users (id int primary key);
insert into public.users values (1);

grant usage on schema auth, storage, realtime, public to dump_role;
grant select on all tables in schema auth to dump_role;
grant select on all tables in schema storage to dump_role;
grant select on all tables in schema realtime to dump_role;
grant select on all tables in schema public to dump_role;
`;

test('permission denied for type is not retried', () => {
  assert.equal(isRetryableDumpError(new Error('pg_dump auth exit 1: permission denied for type aal_level')), false);
  assert.equal(isRetryableDumpError(new Error('transient network')), true);
});

test('pg_dump of admin-owned enum schemas fails without type USAGE and succeeds after GRANT USAGE ON TYPES', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-type-usage-'));
  const workRoot = await mkdtemp(join(tmpdir(), 'nx-type-work-'));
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

  const missingBefore = await missingTypeUsage(pgEnv);
  assert.match(missingBefore, /aal_level/);
  assert.match(missingBefore, /buckettype/);
  assert.match(missingBefore, /action/);

  const deniedDir = join(workRoot, 'denied');
  await mkdir(deniedDir, { recursive: true });
  const deniedStages = [];
  const denied = await dumpPostgresSchemas(deniedDir, pgEnv, {
    onStage: (line) => deniedStages.push(line),
  });
  assert.ok(deniedStages.some((line) => line.includes('missing_type_usage=1')));
  if (denied.schemas.auth?.dump_exit_code !== 0) {
    const deniedText = (denied.errors || []).join('\n');
    assert.match(deniedText, /permission denied|pg_dump auth/i);
    assert.ok(deniedStages.some((line) => line.startsWith('STAGE=dump.stderr name=auth')));
    assert.doesNotMatch(deniedStages.join('\n'), /postgresql:\/\//);
  }
  assert.equal(
    engineStatusFrom({
      postgres: true,
      auth: false,
      storage_schema: false,
      storage_files: true,
      git_bundle: true,
      secrets_envelope: true,
      realtime: false,
    }),
    'PARTIAL',
  );

  const grant = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-c',
    `do $$
     declare r record;
     begin
       for r in
         select n.nspname, t.typname
         from pg_type t
         join pg_namespace n on n.oid = t.typnamespace
         where n.nspname in ('auth', 'storage', 'realtime')
           and t.typisdefined
           and (
             t.typtype in ('e', 'd')
             or (
               t.typtype = 'c'
               and exists (
                 select 1 from pg_class cls
                 where cls.oid = t.typrelid and cls.relkind = 'c'
               )
             )
           )
       loop
         execute format('grant usage on type %I.%I to dump_role', r.nspname, r.typname);
       end loop;
     end $$;`,
  ]);
  assert.equal(grant.code, 0, grant.stderr);
  assert.equal(await missingTypeUsage(pgEnv), '');

  const okDir = join(workRoot, 'ok');
  const stages = [];
  const logical = await createLogicalArchive({
    workRoot: okDir,
    key: randomBytes(32),
    env: { SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '' },
    dryRun: false,
    pgEnv,
    now: new Date('2026-12-12T00:30:00Z'),
    onStage: (line) => stages.push(line),
  });
  assert.equal(logical.completeness.public_dump, true);
  assert.equal(logical.completeness.auth_dump, true);
  assert.equal(logical.completeness.storage_dump, true);
  assert.equal(logical.completeness.realtime_dump, true);
  assert.ok(logical.inventory.schemas.realtime.dump_exit_code === 0);
  assert.equal(logical.inventory.queries.auth_mfa_factors, '1');
  assert.equal(logical.inventory.queries.auth_users, '1');
  assert.equal(logical.inventory.queries.storage_objects, '1');
  assert.doesNotMatch(JSON.stringify(logical.inventory.errors || []), /permission denied for type/i);
  assert.ok(stages.some((line) => line.includes('missing_type_usage=0')));
});
