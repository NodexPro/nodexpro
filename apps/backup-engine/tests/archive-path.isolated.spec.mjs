import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dumpGlobals } from '../src/adapters/database/supabase.mjs';
import { redactSecrets, sanitizeDumpStderr } from '../src/core/log.mjs';
import { createLogicalArchive, inspectNxb1Tar } from '../src/dump.mjs';
import { verifyNxHmac } from '../src/nxb1.mjs';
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
const PORT = String(55447);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

const FIXTURE = `
create schema if not exists auth;
create schema if not exists storage;
create table public.users (id int primary key);
insert into public.users values (1);
create table auth.users (id int primary key);
insert into auth.users values (1);
create table auth.identities (id int primary key);
insert into auth.identities values (1);
create table auth.mfa_factors (id int primary key);
create table storage.buckets (name text primary key);
insert into storage.buckets values ('client-files');
create table storage.objects (id int primary key, bucket_id text);
insert into storage.objects values (1, 'client-files');
`;

test('object shorthand pg_version is the production ReferenceError', () => {
  assert.throws(
    () => {
      const pgVersion = '17.6';
      void pgVersion;
      return { pg_version };
    },
    { name: 'ReferenceError', message: /pg_version is not defined/ },
  );
});

test('stage logs redact secrets and never echo connection URIs as values', () => {
  assert.match(redactSecrets('PGPASSWORD=super-secret STAGE=dump.start'), /<redacted>/);
  assert.doesNotMatch(redactSecrets('PGPASSWORD=super-secret STAGE=dump.start'), /super-secret/);
  assert.equal(redactSecrets('STAGE=dump.schema name=public status=ok bytes=12'), 'STAGE=dump.schema name=public status=ok bytes=12');
  const stderr = sanitizeDumpStderr(
    'pg_dump: error: connection to server at "aws-1.pooler.supabase.com" failed: postgresql://nodexpro_backup:hunter2@host/postgres password=hunter2 permission denied for type aal_level',
  );
  assert.match(stderr, /permission denied for type aal_level/);
  assert.doesNotMatch(stderr, /hunter2/);
  assert.doesNotMatch(stderr, /postgresql:\/\//);
  assert.match(stderr, /<redacted-uri>|<redacted>/);
});

test('dumpGlobals and full non-dry archive path set pg_version', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-archive-path-'));
  const workRoot = await mkdtemp(join(tmpdir(), 'nx-archive-work-'));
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
    '-D',
    dataDir,
    '-U',
    'postgres',
    '--auth-local=trust',
    '--auth-host=trust',
    '--encoding=UTF8',
    '--no-locale',
    '--no-sync',
  ]);
  assert.equal(init.code, 0, 'initdb failed');
  const start = await runSilent(bin('pg_ctl'), [
    '-D',
    dataDir,
    '-l',
    logFile,
    '-w',
    'start',
    '-o',
    `-p ${PORT} -h 127.0.0.1`,
  ]);
  assert.equal(start.code, 0, 'pg_ctl start failed');
  started = true;

  const fixtureFile = join(dataDir, 'fixture.sql');
  await writeFile(fixtureFile, FIXTURE);
  const fixture = await runCommand(bin('psql'), [
    '--no-password',
    '-h',
    '127.0.0.1',
    '-p',
    PORT,
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    '-f',
    fixtureFile,
  ]);
  assert.equal(fixture.code, 0, fixture.stderr || fixture.stdout);

  const pgEnv = {
    PGHOST: '127.0.0.1',
    PGPORT: PORT,
    PGUSER: 'postgres',
    PGPASSWORD: '',
    PGDATABASE: 'postgres',
    PATH: `${PG_BIN}${delimiter}${process.env.PATH || ''}`,
  };

  const globalsDir = join(workRoot, 'globals');
  await mkdir(globalsDir, { recursive: true });
  const globals = await dumpGlobals(globalsDir, pgEnv);
  assert.ok(globals.pg_version, 'dumpGlobals must return pg_version without throwing');
  assert.match(String(globals.pg_version), /17/);

  const stages = [];
  const key = randomBytes(32);
  const logical = await createLogicalArchive({
    workRoot,
    key,
    env: {
      SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: '',
    },
    dryRun: false,
    pgEnv,
    now: new Date('2026-12-12T00:07:00Z'),
    onStage: (line) => stages.push(line),
  });

  assert.doesNotMatch(JSON.stringify(logical.inventory), /pg_version is not defined/);
  assert.ok(logical.inventory.pg_version, 'full archive inventory must set pg_version');
  assert.equal(logical.manifest.pg_version, logical.inventory.pg_version);
  assert.equal(verifyNxHmac(logical.archiveBuf, key), true);
  const listing = inspectNxb1Tar(logical.archiveBuf, key);
  assert.equal(listing.hmac_ok, true);
  assert.equal(listing.has_public_dump, true);
  assert.equal(listing.has_auth_dump, true);
  assert.equal(listing.has_storage_dump, true);
  assert.equal(listing.has_roles_sql, true);
  assert.equal(listing.has_manifest, true);
  assert.ok(logical.completeness.public_dump);
  assert.ok(logical.completeness.auth_dump);
  assert.ok(logical.completeness.storage_dump);
  assert.ok(stages.includes('STAGE=logical.start'));
  assert.ok(stages.includes('STAGE=dump.start'));
  assert.ok(stages.includes('STAGE=logical.envelope'));
  assert.ok(stages.includes('STAGE=dump.globals'));
  assert.ok(stages.some((line) => line.startsWith('STAGE=dump.globals.done pg_version_set=1')));
  assert.ok(stages.some((line) => line.startsWith('STAGE=logical.done')));
  assert.ok(stages.every((line) => !/password|service_role|token=/i.test(line) || /<redacted>/.test(line)));

  const manifestText = await readFile(join(logical.workDir, 'MANIFEST.json'), 'utf8');
  const manifest = JSON.parse(manifestText);
  assert.ok(manifest.pg_version);
});
