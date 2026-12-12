import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertBackupRoleSqlSafe,
  inspectBackupRoleSql,
  inspectDumpPrivilegeDiagnosticSql,
  inspectDumpReadGrantSql,
  inspectPgReadAllDataGrantSql,
  inspectPublicExecuteSql,
} from '../src/core/role-sql.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

test('backup role SQL is atomic, read-only, targeted PUBLIC EXECUTE, never GRANT postgres', async () => {
  const sql = await readFile(join(dir, '../sql/create-nodexpro-backup-role.sql'), 'utf8');
  const facts = assertBackupRoleSqlSafe(sql);
  assert.equal(facts.grants_postgres, false);
  assert.equal(facts.sequence_usage, false);
  assert.equal(facts.sequence_select, true);
  assert.equal(facts.grant_type_usage, true);
  assert.equal(facts.mass_revoke_all_functions, false);
  assert.equal(facts.mass_revoke_all_procedures, false);
  assert.equal(facts.mass_revoke_all_tables, false);
  assert.equal(facts.mass_revoke_all_sequences, false);
  assert.equal(facts.revoke_public_execute_targeted, true);
  assert.equal(facts.global_revoke_functions_from_public, false);
  assert.equal(facts.atomic_do_block, true);
  assert.equal(facts.fail_closed_public_vault, true);
  assert.equal(facts.fail_closed_skips_extension_owned, false);
  assert.equal(facts.fail_closed_includes_extension, true);
  assert.equal(facts.leftover_excludes_noncallable, true);
  assert.equal(facts.fail_closed_all_dump_schemas, true);
  assert.equal(facts.fail_closed_not_only_volatile, true);
  assert.equal(facts.fail_closed_sequence_write, true);
  assert.equal(facts.fail_closed_column_write, true);
  assert.equal(facts.creates_nologin, true);
  assert.equal(facts.enables_login_in_create, false);
  assert.equal(facts.mutates_public_table_acl, false);
  assert.equal(facts.mutates_public_sequence_acl, false);
  assert.equal(facts.mutates_public_column_acl, false);
  assert.equal(facts.bypassrls, true);
  assert.doesNotMatch(sql, /grant insert/i);
  assert.doesNotMatch(sql, /grant update/i);
  assert.doesNotMatch(sql, /grant delete/i);
  assert.match(sql, /grant-nodexpro-backup-dump-read\.sql/);
  assert.doesNotMatch(sql, /grant postgres to nodexpro_backup/i);
  assert.match(sql, /grant usage on schema/i);
  assert.match(sql, /revoke create on schema/i);
  assert.match(sql, /aclexplode/i);
  assert.match(sql, /current_database\(\)/i);
  assert.match(sql, /nologin/i);
  assert.doesNotMatch(sql, /alter role nodexpro_backup login/i);
});

test('type USAGE grant SQL does not raise privileges', async () => {
  const sql = await readFile(join(dir, '../sql/grant-nodexpro-backup-type-usage.sql'), 'utf8');
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
  assert.match(body, /grant usage on type/i);
  assert.doesNotMatch(body, /grant usage on all types in schema/i);
  assert.doesNotMatch(body, /grant postgres to nodexpro_backup/i);
  assert.doesNotMatch(body, /grant\s+execute/i);
  assert.doesNotMatch(body, /grant insert|grant update|grant delete/i);
  assert.doesNotMatch(body, /alter role nodexpro_backup login/i);
  assert.doesNotMatch(body, /to public/i);
  assert.doesNotMatch(body, /alter policy|create policy|alter table|create function/i);
  assert.match(body, /pg_advisory_xact_lock/);
  assert.match(body, /relkind = 'c'/);
  assert.match(body, /typtype in \('e', 'd'\)/);
  const lockAt = body.search(/set local lock_timeout/i);
  const advisoryAt = body.search(/pg_advisory_xact_lock/i);
  assert.ok(lockAt >= 0 && advisoryAt > lockAt, 'lock_timeout must be set before advisory lock');
});

test('dump-read GRANT SQL is read-only SELECT/USAGE and fail-closed', async () => {
  const sql = await readFile(join(dir, '../sql/grant-nodexpro-backup-dump-read.sql'), 'utf8');
  const facts = inspectDumpReadGrantSql(sql);
  assert.equal(facts.atomic_do_block, true);
  assert.equal(facts.grants_postgres, false);
  assert.equal(facts.grant_schema_usage, true);
  assert.equal(facts.grant_table_select, true);
  assert.equal(facts.grant_sequence_select, true);
  assert.equal(facts.grant_type_usage, true);
  assert.equal(facts.grant_execute, false);
  assert.equal(facts.table_writes, false);
  assert.equal(facts.grant_to_public, false);
  assert.equal(facts.leftover_fail_closed, true);
  assert.equal(facts.lock_timeout_before_advisory, true);
  assert.equal(facts.alters_role, false);
  assert.equal(facts.covers_auth_storage_realtime, true);
});

test('pg_read_all_data GRANT SQL is membership-only and fail-closed', async () => {
  const sql = await readFile(join(dir, '../sql/grant-nodexpro-backup-pg-read-all-data.sql'), 'utf8');
  const facts = inspectPgReadAllDataGrantSql(sql);
  assert.equal(facts.atomic_do_block, true);
  assert.equal(facts.grants_postgres, false);
  assert.equal(facts.grants_pg_read_all_data, true);
  assert.equal(facts.grants_pg_write_all_data, false);
  assert.equal(facts.grants_authenticated, false);
  assert.equal(facts.grant_execute, false);
  assert.equal(facts.table_writes, false);
  assert.equal(facts.creates_role, false);
  assert.equal(facts.alters_login, false);
  assert.equal(facts.set_false, true);
  assert.equal(facts.admin_false, true);
  assert.equal(facts.leftover_fail_closed, true);
  assert.equal(facts.leftover_definer, true);
  assert.equal(facts.leftover_definer_execute, true);
  assert.equal(facts.leftover_definer_system_schemas, true);
  assert.equal(facts.leftover_definer_not_prosrc, true);
  assert.equal(facts.leftover_uses_acl_catalog, false);
  assert.equal(facts.leftover_column_write, true);
  assert.equal(facts.leftover_sequence_write, true);
  assert.equal(facts.leftover_schema_create, true);
  assert.equal(facts.revokes_from_backup_only, false);
  assert.equal(facts.revokes_from_public, false);
  assert.equal(facts.leftover_includes_lo_create, false);
  assert.equal(facts.lock_timeout_before_advisory, true);
  assert.equal(facts.requires_bypassrls, true);
});

test('net/cron/lo inspect SQL is read-only', async () => {
  const sql = await readFile(join(dir, '../sql/inspect-nodexpro-backup-net-cron-lo.sql'), 'utf8');
  const facts = inspectDumpPrivilegeDiagnosticSql(sql);
  assert.equal(facts.has_grant, false);
  assert.equal(facts.has_revoke, false);
  assert.equal(facts.has_set_role, false);
  assert.equal(facts.has_alter, false);
});

test('dump-privilege diagnostic SQL is read-only', async () => {
  const sql = await readFile(join(dir, '../sql/inspect-nodexpro-backup-dump-privileges.sql'), 'utf8');
  const facts = inspectDumpPrivilegeDiagnosticSql(sql);
  assert.equal(facts.has_grant, false);
  assert.equal(facts.has_revoke, false);
  assert.equal(facts.has_set_role, false);
  assert.equal(facts.has_alter, false);
  assert.equal(facts.named_backup_role, true);
  assert.equal(facts.lists_tables, true);
  assert.equal(facts.lists_sequences, true);
  assert.equal(facts.lists_types, true);
});

test('enable-login SQL is a separate post-verify step', async () => {
  const sql = await readFile(join(dir, '../sql/enable-nodexpro-backup-login.sql'), 'utf8');
  assert.match(sql, /alter role nodexpro_backup login/i);
  assert.doesNotMatch(sql, /create role/i);
  assert.doesNotMatch(sql, /grant postgres/i);
});

test('inspect-public-execute.sql is read-only', async () => {
  const sql = await readFile(join(dir, '../sql/inspect-public-execute.sql'), 'utf8');
  const facts = inspectPublicExecuteSql(sql);
  assert.equal(facts.creates_role, false);
  assert.equal(facts.grants, false);
  assert.equal(facts.revokes, false);
  assert.equal(facts.uses_aclexplode, true);
  assert.equal(facts.uses_acldefault, true);
  assert.equal(facts.uses_grantee_zero, true);
  assert.equal(facts.has_privilege_public_role, false);
  assert.equal(facts.all_dump_schemas, true);
  assert.equal(facts.not_only_volatile, true);
  assert.equal(facts.includes_procedures, true);
  assert.equal(facts.includes_inherited_public, true);
  assert.equal(facts.includes_column_acl, true);
  assert.equal(facts.includes_set_role, true);
  assert.equal(facts.includes_pg_catalog, true);
  assert.equal(facts.includes_extensions, true);
  assert.equal(facts.includes_pg_depend, true);
  assert.equal(facts.uses_deptype_e, true);
  assert.equal(facts.includes_recursive_membership, true);
});

test('unsafe SQL is rejected by the inspector', () => {
  const bad = `
    create role nodexpro_backup login;
    grant postgres to nodexpro_backup;
    grant usage on all sequences in schema public to nodexpro_backup;
  `;
  const facts = inspectBackupRoleSql(bad);
  assert.equal(facts.grants_postgres, true);
  assert.equal(facts.sequence_usage, true);
  assert.throws(() => assertBackupRoleSqlSafe(bad), /GRANT postgres/);
});
