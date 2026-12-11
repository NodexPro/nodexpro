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
const createSqlPath = join(dir, '../sql/create-nodexpro-backup-role.sql');
const enableLoginSqlPath = join(dir, '../sql/enable-nodexpro-backup-login.sql');
const PORT = String(55441);
const PG_BIN = [
  process.env.NODEXPRO_PG_BIN,
  'C:\\Users\\hatoo\\AppData\\Local\\NodexPro\\tools\\pg17\\postgresql-17.12.0-x86_64-pc-windows-msvc\\bin',
].find((path) => path && existsSync(join(path, 'postgres.exe')));

function bin(name) {
  return join(PG_BIN, `${name}.exe`);
}

function flag(out) {
  const value = String(out.stdout ?? out).trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
  if (['t', 'true', '1'].includes(value)) return true;
  if (['f', 'false', '0'].includes(value)) return false;
  return value;
}

async function psql(dataDir, sql, extra = {}) {
  const out = await runCommand(bin('psql'), [
    '--no-password',
    '-h', '127.0.0.1',
    '-p', PORT,
    '-U', extra.user ?? 'postgres',
    '-d', extra.database ?? 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-tA',
    '-c', sql,
  ], { env: { ...process.env, PGDATA: dataDir, PGCONNECT_TIMEOUT: '8' } });
  return out;
}

async function psqlFile(dataDir, file, extra = {}) {
  return runCommand(bin('psql'), [
    '--no-password',
    '-h', '127.0.0.1',
    '-p', PORT,
    '-U', extra.user ?? 'postgres',
    '-d', extra.database ?? 'postgres',
    '-v', 'ON_ERROR_STOP=1',
    '-f', file,
  ], { env: { ...process.env, PGDATA: dataDir, PGCONNECT_TIMEOUT: '8' } });
}

const FIXTURE = `
create role authenticated nologin;
create role anon nologin;
create role service_role nologin;
create schema if not exists auth;
create schema if not exists storage;
create schema if not exists vault;
grant usage on schema vault to service_role;

create table public.items (id int primary key, n int, secret text);
insert into public.items values (1, 10, 'fixture-secret');
create sequence public.items_seq;
create table vault.secrets (id int primary key, secret text);
insert into vault.secrets values (1, 'fixture-secret');

create function public.biz_write(p int) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items (id, n) values (p, p)
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on function public.biz_write(int) to public;
grant execute on function public.biz_write(int) to authenticated;

create procedure public.biz_proc(p int)
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items (id, n) values (p, p)
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on procedure public.biz_proc(int) to public;
grant execute on procedure public.biz_proc(int) to service_role;

create function public.invoker_write(p int) returns void
language plpgsql security invoker set search_path = public
as $$ begin
  insert into public.items (id, n) values (p, p)
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on function public.invoker_write(int) to public;

create function public.stable_helper() returns int
language sql security definer stable set search_path = public
as $$ select n from public.items where id = 1 $$;
grant execute on function public.stable_helper() to public;

create function auth.uid() returns uuid
language sql security definer stable
as $$ select '00000000-0000-0000-0000-000000000000'::uuid $$;

create function vault.put_secret(p text) returns void
language plpgsql security definer set search_path = vault
as $$ begin
  insert into vault.secrets values (2, p)
  on conflict (id) do update set secret = excluded.secret;
end $$;
grant execute on function vault.put_secret(text) to public;
grant execute on function vault.put_secret(text) to service_role;

create table public.accounting_entries (
  id int primary key,
  organization_id int not null,
  amount numeric not null
);
insert into public.accounting_entries values (1, 1, 100);

create function public.accounting_base_consume_income_tax_invoice_credit(p_id int, p_amount numeric)
returns jsonb
language plpgsql security definer set search_path = public
as $$ begin
  update public.accounting_entries
     set amount = amount + p_amount
   where id = p_id;
  if not found then
    insert into public.accounting_entries values (p_id, 1, p_amount);
  end if;
  return jsonb_build_object('consumed', p_amount);
end $$;
grant execute on function public.accounting_base_consume_income_tax_invoice_credit(int, numeric) to public;
grant execute on function public.accounting_base_consume_income_tax_invoice_credit(int, numeric) to service_role;

create function public.client_operations_fees_tab_facts()
returns jsonb
language sql security definer stable set search_path = public
as $$ select jsonb_build_object('amount', amount) from public.accounting_entries where id = 1 $$;
grant execute on function public.client_operations_fees_tab_facts() to public;
grant execute on function public.client_operations_fees_tab_facts() to service_role;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create function vault.ext_owned_write(p text) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.accounting_entries values (800, 1, 1)
  on conflict (id) do nothing;
end $$;
alter extension pgcrypto add function vault.ext_owned_write(text);
grant execute on function vault.ext_owned_write(text) to public;
`;

const LEFTOVER = `
create function public.legacy_write(p int) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items (id, n) values (p, p)
  on conflict (id) do update set n = excluded.n;
end $$;
grant execute on function public.legacy_write(int) to public;

create schema if not exists cron;
grant usage on schema cron to service_role;
create function cron.stable_write(p int) returns int
language plpgsql security definer stable set search_path = public
as $$ begin
  insert into public.items (id, n) values (p, p)
  on conflict (id) do nothing;
  return p;
end $$;
grant execute on function cron.stable_write(int) to public;

create schema extra_pub;
grant usage on schema extra_pub to public;
create function extra_pub.hidden_write(p int) returns void
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.items (id, n, secret) values (p, p, 'x')
  on conflict (id) do nothing;
end $$;
grant execute on function extra_pub.hidden_write(int) to public;

grant usage on sequence public.items_seq to public;
grant update (secret) on table public.items to public;
`;

test('isolated PostgreSQL: PUBLIC EXECUTE, atomicity, and read-only backup role', { timeout: 120000 }, async (t) => {
  assert.ok(PG_BIN, 'Local PostgreSQL 17 binaries are required for this test.');
  const dataDir = await mkdtemp(join(tmpdir(), 'nx-backup-role-'));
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

  const fixtureFile = join(dataDir, 'fixture.sql');
  await writeFile(fixtureFile, `${FIXTURE}\n${LEFTOVER}`);
  const fixture = await psqlFile(dataDir, fixtureFile);
  assert.equal(fixture.code, 0, fixture.stderr || fixture.stdout);

  const blocked = await psqlFile(dataDir, createSqlPath);
  assert.notEqual(
    blocked.code,
    0,
    `PUBLIC-only volatile SECURITY DEFINER must abort role creation\nstdout=${blocked.stdout}\nstderr=${blocked.stderr}`,
  );
  assert.match(`${blocked.stderr}\n${blocked.stdout}`, /Refusing nodexpro_backup|legacy_write|stable_write|hidden_write/i);
  assert.match(`${blocked.stderr}\n${blocked.stdout}`, /stable_write|hidden_write|sequence:|column:/i);

  const existsAfterAbort = await psql(dataDir, `select exists(select 1 from pg_roles where rolname = 'nodexpro_backup')`);
  assert.equal(flag(existsAfterAbort), false, existsAfterAbort.stderr);

  const dropLeftover = await psql(
    dataDir,
    'drop function public.legacy_write(int); drop function extra_pub.hidden_write(int);',
  );
  assert.equal(dropLeftover.code, 0, dropLeftover.stderr);

  const blockedExt = await psqlFile(dataDir, createSqlPath);
  assert.notEqual(
    blockedExt.code,
    0,
    `extension-owned PUBLIC-only DEFINER must abort role creation\nstdout=${blockedExt.stdout}\nstderr=${blockedExt.stderr}`,
  );
  assert.match(`${blockedExt.stderr}\n${blockedExt.stdout}`, /ext_owned_write/i);
  const existsAfterExtAbort = await psql(dataDir, `select exists(select 1 from pg_roles where rolname = 'nodexpro_backup')`);
  assert.equal(flag(existsAfterExtAbort), false, existsAfterExtAbort.stderr);

  const nameExtOwned = await psql(
    dataDir,
    `grant execute on function vault.ext_owned_write(text) to service_role;
     grant execute on function cron.stable_write(int) to service_role;`,
  );
  assert.equal(nameExtOwned.code, 0, nameExtOwned.stderr);

  const blockedRelation = await psqlFile(dataDir, createSqlPath);
  assert.notEqual(
    blockedRelation.code,
    0,
    `PUBLIC sequence/column writes must abort without mutating PUBLIC grants\nstdout=${blockedRelation.stdout}\nstderr=${blockedRelation.stderr}`,
  );
  assert.match(`${blockedRelation.stderr}\n${blockedRelation.stdout}`, /sequence:|column:/i);
  const existsAfterRelationAbort = await psql(
    dataDir,
    `select exists(select 1 from pg_roles where rolname = 'nodexpro_backup')`,
  );
  assert.equal(flag(existsAfterRelationAbort), false, existsAfterRelationAbort.stderr);

  const clearRelationPublic = await psql(
    dataDir,
    `revoke usage, update on sequence public.items_seq from public;
     revoke update (secret) on table public.items from public;`,
  );
  assert.equal(clearRelationPublic.code, 0, clearRelationPublic.stderr);

  const created = await psqlFile(dataDir, createSqlPath);
  assert.equal(created.code, 0, created.stderr || created.stdout);

  const roleFacts = await psql(
    dataDir,
    `select concat_ws(',', rolcanlogin::int, rolsuper::int, rolbypassrls::int, rolcreaterole::int, rolcreatedb::int)
     from pg_roles where rolname = 'nodexpro_backup'`,
  );
  assert.equal(roleFacts.stdout.trim(), '0,0,1,0,0', roleFacts.stderr);

  const memberOfPostgres = await psql(dataDir, `select pg_has_role('nodexpro_backup', 'postgres', 'member')`);
  assert.equal(flag(memberOfPostgres), false);

  const second = await psqlFile(dataDir, createSqlPath);
  assert.notEqual(second.code, 0);
  assert.match(`${second.stderr}\n${second.stdout}`, /already exists/);
  const stillBypass = await psql(dataDir, `select rolbypassrls from pg_roles where rolname = 'nodexpro_backup'`);
  assert.equal(flag(stillBypass), true);

  const tableWrites = await psql(
    dataDir,
    `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r','p') and n.nspname in ('public','vault')
       and (has_table_privilege('nodexpro_backup', c.oid, 'insert')
         or has_table_privilege('nodexpro_backup', c.oid, 'update')
         or has_table_privilege('nodexpro_backup', c.oid, 'delete'))`,
  );
  assert.equal(tableWrites.stdout.trim(), '0', tableWrites.stderr);

  const seqUsage = await psql(
    dataDir,
    `select has_sequence_privilege('nodexpro_backup', 'public.items_seq', 'usage')`,
  );
  assert.equal(flag(seqUsage), false);
  const seqUpdate = await psql(
    dataDir,
    `select has_sequence_privilege('nodexpro_backup', 'public.items_seq', 'update')`,
  );
  assert.equal(flag(seqUpdate), false);
  const extraPubUsage = await psql(
    dataDir,
    `select has_schema_privilege('nodexpro_backup', 'extra_pub', 'usage')`,
  );
  assert.equal(flag(extraPubUsage), true, 'fail-closed must cover extra PUBLIC USAGE schemas');
  const columnWrite = await psql(
    dataDir,
    `select exists (
       select 1 from pg_attribute att
       join pg_class c on c.oid = att.attrelid
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'items' and att.attname = 'secret'
         and att.attacl is not null
         and exists (
           select 1 from aclexplode(att.attacl) a
           where a.grantee = 0 and a.privilege_type in ('INSERT', 'UPDATE')
         )
     )`,
  );
  assert.equal(flag(columnWrite), false, 'leftover PUBLIC column UPDATE must be gone before create succeeds');

  const bizExecBackup = await psql(
    dataDir,
    `select has_function_privilege('nodexpro_backup', 'public.biz_write(int)', 'execute')`,
  );
  assert.equal(flag(bizExecBackup), false, 'named-grant SECURITY DEFINER must lose PUBLIC execute for backup');

  const bizExecAuth = await psql(
    dataDir,
    `select has_function_privilege('authenticated', 'public.biz_write(int)', 'execute')`,
  );
  assert.equal(flag(bizExecAuth), true, 'authenticated named GRANT must remain');

  const procExecBackup = await psql(
    dataDir,
    `select has_function_privilege('nodexpro_backup', 'public.biz_proc(int)', 'execute')`,
  );
  assert.equal(flag(procExecBackup), false);

  const procExecService = await psql(
    dataDir,
    `select has_function_privilege('service_role', 'public.biz_proc(int)', 'execute')`,
  );
  assert.equal(flag(procExecService), true);

  const vaultExecBackup = await psql(
    dataDir,
    `select has_function_privilege('nodexpro_backup', 'vault.put_secret(text)', 'execute')`,
  );
  assert.equal(flag(vaultExecBackup), false);

  const financeExecBackup = await psql(
    dataDir,
    `select has_function_privilege('nodexpro_backup', 'public.accounting_base_consume_income_tax_invoice_credit(int, numeric)', 'execute')`,
  );
  assert.equal(flag(financeExecBackup), false, 'financial SECURITY DEFINER must lose PUBLIC execute');

  const financeExecService = await psql(
    dataDir,
    `select has_function_privilege('service_role', 'public.accounting_base_consume_income_tax_invoice_credit(int, numeric)', 'execute')`,
  );
  assert.equal(flag(financeExecService), true, 'service_role financial RPC must remain');

  const feesExecService = await psql(
    dataDir,
    `select has_function_privilege('service_role', 'public.client_operations_fees_tab_facts()', 'execute')`,
  );
  assert.equal(flag(feesExecService), true, 'legitimate aggregate RPC must remain for service_role');

  const extOwnedPublicGone = await psql(
    dataDir,
    `select exists (
       select 1
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a on true
       where n.nspname = 'vault' and p.proname = 'ext_owned_write'
         and a.grantee = 0 and a.privilege_type = 'EXECUTE'
     )`,
  );
  assert.equal(flag(extOwnedPublicGone), false, 'named-grant extension DEFINER must lose PUBLIC execute');

  const extOwnedService = await psql(
    dataDir,
    `select has_function_privilege('service_role', 'vault.ext_owned_write(text)', 'execute')`,
  );
  assert.equal(flag(extOwnedService), true, 'service_role must keep extension DEFINER execute');

  const extOwnedBackup = await psql(
    dataDir,
    `select has_function_privilege('nodexpro_backup', 'vault.ext_owned_write(text)', 'execute')`,
  );
  assert.equal(flag(extOwnedBackup), false, 'backup must not inherit extension DEFINER via PUBLIC');

  const publicCreate = await psql(
    dataDir,
    `select has_schema_privilege('nodexpro_backup', 'public', 'create')`,
  );
  assert.equal(flag(publicCreate), false);

  const asBackup = `
    set role nodexpro_backup;
    select count(*) from public.items;
  `;
  const selectOk = await psql(dataDir, asBackup);
  assert.equal(selectOk.code, 0, selectOk.stderr);
  assert.equal(flag(selectOk), true);

  const insertDenied = await psql(dataDir, `set role nodexpro_backup; insert into public.items (id, n) values (9, 9);`);
  assert.notEqual(insertDenied.code, 0);
  assert.match(`${insertDenied.stderr}`, /permission denied|read-only/i);

  const nextvalDenied = await psql(dataDir, `set role nodexpro_backup; select nextval('public.items_seq');`);
  assert.notEqual(nextvalDenied.code, 0);

  const rpcDenied = await psql(dataDir, `set role nodexpro_backup; select public.biz_write(3);`);
  assert.notEqual(rpcDenied.code, 0);

  const procDenied = await psql(dataDir, `set role nodexpro_backup; call public.biz_proc(4);`);
  assert.notEqual(procDenied.code, 0);

  const invokerDenied = await psql(dataDir, `set role nodexpro_backup; select public.invoker_write(5);`);
  assert.notEqual(invokerDenied.code, 0);

  const vaultWriteDenied = await psql(dataDir, `set role nodexpro_backup; select vault.put_secret('x');`);
  assert.notEqual(vaultWriteDenied.code, 0);

  const vaultInsertDenied = await psql(dataDir, `set role nodexpro_backup; insert into vault.secrets values (9, 'x');`);
  assert.notEqual(vaultInsertDenied.code, 0);

  const vaultSelect = await psql(dataDir, `set role nodexpro_backup; select count(*) from vault.secrets;`);
  assert.equal(vaultSelect.code, 0, vaultSelect.stderr);
  assert.equal(flag(vaultSelect), true);

  const helperOk = await psql(dataDir, `set role nodexpro_backup; select public.stable_helper();`);
  assert.equal(helperOk.code, 0, helperOk.stderr);

  const cronStableDenied = await psql(
    dataDir,
    `set role nodexpro_backup; set default_transaction_read_only = off; select cron.stable_write(30);`,
  );
  assert.notEqual(cronStableDenied.code, 0, 'STABLE DEFINER in cron must not be executable by backup');

  const cronStableServiceExec = await psql(
    dataDir,
    `select has_function_privilege('service_role', 'cron.stable_write(int)', 'execute')`,
  );
  assert.equal(flag(cronStableServiceExec), true, 'service_role must keep STABLE DEFINER execute in cron');

  const authUid = await psql(dataDir, `set role nodexpro_backup; select auth.uid();`);
  assert.equal(authUid.code, 0, authUid.stderr);

  const overrideReadOnly = await psql(
    dataDir,
    `set role nodexpro_backup; set default_transaction_read_only = off; insert into public.items (id, n) values (8, 8);`,
  );
  assert.notEqual(overrideReadOnly.code, 0, 'turning off read-only must still fail without INSERT grant');

  const authStillWrites = await psql(
    dataDir,
    `set role authenticated; select public.biz_write(20); reset role; select n from public.items where id = 20;`,
  );
  assert.equal(authStillWrites.code, 0, authStillWrites.stderr);
  assert.equal(flag(authStillWrites), '20');

  const extWriteDenied = await psql(
    dataDir,
    `set role nodexpro_backup; set default_transaction_read_only = off; select vault.ext_owned_write('x');`,
  );
  assert.notEqual(extWriteDenied.code, 0, 'backup must not write via extension SECURITY DEFINER');

  const digestOk = await psql(
    dataDir,
    `set role nodexpro_backup; select length(extensions.digest('nodexpro', 'sha256')::text) > 0;`,
  );
  assert.equal(digestOk.code, 0, digestOk.stderr);
  assert.equal(flag(digestOk), true, 'INVOKER pgcrypto must remain callable and not write tables');

  const financeDenied = await psql(
    dataDir,
    `set role nodexpro_backup; set default_transaction_read_only = off; select public.accounting_base_consume_income_tax_invoice_credit(1, 5);`,
  );
  assert.notEqual(financeDenied.code, 0, 'backup must not consume financial credit via RPC');

  const financeAmountUnchanged = await psql(dataDir, `select amount::text from public.accounting_entries where id = 1`);
  assert.equal(financeAmountUnchanged.stdout.trim(), '100');

  const serviceFinanceOk = await psql(
    dataDir,
    `set role service_role; select (public.accounting_base_consume_income_tax_invoice_credit(1, 5)->>'consumed'); reset role; select amount::text from public.accounting_entries where id = 1;`,
  );
  assert.equal(serviceFinanceOk.code, 0, serviceFinanceOk.stderr);
  assert.match(serviceFinanceOk.stdout, /105/);

  const serviceFeesOk = await psql(
    dataDir,
    `set role service_role; select public.client_operations_fees_tab_facts()->>'amount';`,
  );
  assert.equal(serviceFeesOk.code, 0, serviceFeesOk.stderr);
  assert.match(serviceFeesOk.stdout, /105/);

  const serviceExtWrite = await psql(
    dataDir,
    `set role service_role; select vault.ext_owned_write('ok'); reset role; select count(*) from public.accounting_entries where id = 800;`,
  );
  assert.equal(serviceExtWrite.code, 0, serviceExtWrite.stderr);
  assert.equal(serviceExtWrite.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1), '1');

  const itemsUnchangedByBackup = await psql(dataDir, `select count(*) from public.items where id in (3,4,5,8,9);`);
  assert.equal(itemsUnchangedByBackup.stdout.trim(), '0');

  const stillNoLogin = await psql(dataDir, `select rolcanlogin from pg_roles where rolname = 'nodexpro_backup'`);
  assert.equal(flag(stillNoLogin), false, 'LOGIN must stay off until enable-nodexpro-backup-login.sql');

  const enabled = await psqlFile(dataDir, enableLoginSqlPath);
  assert.equal(enabled.code, 0, enabled.stderr || enabled.stdout);
  const nowLogin = await psql(dataDir, `select rolcanlogin from pg_roles where rolname = 'nodexpro_backup'`);
  assert.equal(flag(nowLogin), true);

  const dropBackup = await psql(dataDir, 'drop owned by nodexpro_backup; drop role nodexpro_backup;');
  assert.equal(dropBackup.code, 0, dropBackup.stderr);

  const weakRoleCreate = await psql(dataDir, 'create role weak login createrole nosuperuser inherit');
  assert.equal(weakRoleCreate.code, 0, weakRoleCreate.stderr);
  const weakDb = await psql(dataDir, 'create database sec_bypass owner weak');
  assert.equal(weakDb.code, 0, weakDb.stderr);

  const asWeak = await psqlFile(dataDir, createSqlPath, { user: 'weak', database: 'sec_bypass' });
  assert.notEqual(asWeak.code, 0, 'non-superuser must not keep a partial backup role');
  assert.match(`${asWeak.stderr}\n${asWeak.stdout}`, /BYPASSRLS was denied|permission denied|must be superuser|insufficient/i);
  const weakRole = await psql(dataDir, `select exists(select 1 from pg_roles where rolname = 'nodexpro_backup')`);
  assert.equal(flag(weakRole), false, `partial role leaked: ${asWeak.stderr}`);
});
