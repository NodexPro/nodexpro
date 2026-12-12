import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const PORT = String(55455);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

const FIXTURE = `
create role dump_role login nosuperuser inherit bypassrls;

create schema net;
create table net.http_request_queue (id int primary key);
create table net._http_response (id int primary key);
grant usage on schema net to public;
grant insert, select, update, delete on net.http_request_queue, net._http_response to public;

create schema cron;
revoke all on schema cron from public;
create function cron.schedule() returns int language sql security definer as $$ select 1 $$;
grant execute on function cron.schedule() to public;
`;

test('REVOKE FROM dump_role does not remove PUBLIC net/cron/lo or pg_read_all_data schema USAGE', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-pub-iso-'));
  const logFile = join(dataDir, 'pg.log');
  let started = false;
  t.after(async () => {
    if (started) await runSilent(bin('pg_ctl'), ['-D', dataDir, 'stop', '-m', 'fast', '-w']);
    await rm(dataDir, { recursive: true, force: true });
  });

  assert.equal((await runSilent(bin('initdb'), [
    '-D', dataDir, '-U', 'postgres', '--auth-local=trust', '--auth-host=trust',
    '--encoding=UTF8', '--no-locale', '--no-sync',
  ])).code, 0);
  assert.equal((await runSilent(bin('pg_ctl'), [
    '-D', dataDir, '-l', logFile, '-w', 'start', '-o', `-p ${PORT} -h 127.0.0.1`,
  ])).code, 0);
  started = true;

  const fixtureFile = join(dataDir, 'fixture.sql');
  await writeFile(fixtureFile, FIXTURE);
  const fixture = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-f', fixtureFile,
  ]);
  assert.equal(fixture.code, 0, fixture.stderr);

  const probe = async (sql) => {
    const out = await runCommand(bin('psql'), [
      '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
      '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql,
    ]);
    assert.equal(out.code, 0, out.stderr);
    return out.stdout.trim();
  };

  assert.equal(await probe(`select has_table_privilege('dump_role', 'net.http_request_queue', 'INSERT')`), 't');
  assert.equal(await probe(`select has_schema_privilege('dump_role', 'cron', 'USAGE')`), 'f');
  assert.equal(await probe(`select has_function_privilege('dump_role', 'cron.schedule()', 'EXECUTE')`), 't');
  assert.equal(await probe(`select has_function_privilege('dump_role', 'lo_create(oid)', 'EXECUTE')`), 't');

  const grant = await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-c', 'grant pg_read_all_data to dump_role with inherit true, set false, admin false;',
  ]);
  assert.equal(grant.code, 0, grant.stderr);
  assert.equal(await probe(`select has_schema_privilege('dump_role', 'cron', 'USAGE')`), 't');

  await runCommand(bin('psql'), [
    '--no-password', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', 'postgres',
    '-c',
    `revoke insert, update, delete, truncate on table net.http_request_queue, net._http_response from dump_role;
     revoke usage on schema net from dump_role;
     revoke usage on schema cron from dump_role;
     revoke execute on function cron.schedule() from dump_role;
     revoke execute on function lo_create(oid) from dump_role;`,
  ]);

  assert.equal(await probe(`select has_table_privilege('dump_role', 'net.http_request_queue', 'INSERT')`), 't', 'PUBLIC INSERT survives named REVOKE');
  assert.equal(await probe(`select has_schema_privilege('dump_role', 'net', 'USAGE')`), 't', 'PUBLIC or implicit USAGE on net survives');
  assert.equal(await probe(`select has_schema_privilege('dump_role', 'cron', 'USAGE')`), 't', 'pg_read_all_data USAGE on cron survives named REVOKE');
  assert.equal(await probe(`select has_function_privilege('dump_role', 'cron.schedule()', 'EXECUTE')`), 't', 'PUBLIC EXECUTE on cron.schedule survives');
  assert.equal(await probe(`select has_function_privilege('dump_role', 'lo_create(oid)', 'EXECUTE')`), 't', 'PUBLIC EXECUTE on lo_create survives');
});
