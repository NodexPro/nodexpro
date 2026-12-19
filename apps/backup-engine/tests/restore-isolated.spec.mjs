import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateIsolatedRestore,
  postgresOnlyRestoreIsComplete,
  preflightRestoreTarget,
  probeRestoreRuntime,
  refuseProductionRestore,
  restoreVerificationStatuses,
} from '../src/adapters/restore/isolated-supabase.mjs';
import { PRODUCTION_REF } from '../src/core/constants.mjs';

const archive = {
  has_public_dump: true,
  has_auth_dump: true,
  has_storage_dump: true,
  has_roles_sql: true,
  has_schema_acl: true,
  storage_files: 2,
  storage_objects: 2,
  policies: 4,
  mfa_factors: 1,
  jwt_present: true,
};

const restored = {
  public_users: '3',
  auth_users: '3',
  auth_identities: '3',
  storage_objects: '2',
  policies: '4',
  mfa_factors: '1',
};

test('restore verification splits integrity, database, auth, storage, application, and full recovery', () => {
  const split = restoreVerificationStatuses({
    integrity: 'verified',
    postgres: true,
    authSchema: true,
    authRuntime: true,
    storageSchema: true,
    storageRuntime: true,
    files: true,
    applicationRuntime: false,
    complete: true,
  });
  assert.equal(split.backup_integrity, 'verified');
  assert.equal(split.database_restore, 'verified');
  assert.equal(split.auth_restore, 'verified');
  assert.equal(split.storage_restore, 'verified');
  assert.equal(split.application_restore, 'blocked_deferred_to_aws');
  assert.equal(split.full_recovery, 'failed');
});

test('postgres-only restore is PARTIAL and never complete', () => {
  assert.equal(postgresOnlyRestoreIsComplete(), false);
  const result = evaluateIsolatedRestore({ archive, restored, runtime: {} });
  assert.equal(result.postgres_data, true);
  assert.equal(result.postgres_only, true);
  assert.equal(result.complete, false);
  assert.equal(result.status, 'PARTIAL');
  assert.ok(result.blockers.includes('auth_runtime'));
  assert.ok(result.blockers.includes('storage_runtime'));
  assert.ok(result.blockers.includes('rls_runtime'));
});

test('complete isolated restore requires Auth, MFA, Storage files, and RLS probes', () => {
  const result = evaluateIsolatedRestore({
    archive,
    restored,
    runtime: {
      gotrue_health: true,
      storage_health: true,
      rls_probe: true,
      file_open: true,
      mfa_table: true,
    },
  });
  assert.equal(result.complete, true);
  assert.equal(result.status, 'COMPLETE');
  assert.deepEqual(result.blockers, []);
  assert.equal(result.verification.database_restore, 'verified');
  assert.equal(result.verification.auth_restore, 'verified');
  assert.equal(result.verification.storage_restore, 'verified');
  assert.equal(result.verification.application_restore, 'blocked_deferred_to_aws');
  assert.equal(result.verification.full_recovery, 'failed');
});

test('RDS preflight fails before restore; isolated-local is allowed', () => {
  const rds = preflightRestoreTarget('aws-rds');
  assert.equal(rds.ok, false);
  assert.match(rds.reason, /GoTrue|RDS/);
  assert.equal(preflightRestoreTarget('isolated-local').ok, true);
  assert.equal(preflightRestoreTarget('aws-selfhosted-supabase').ok, true);
});

test('production restore path is refused', () => {
  assert.throws(
    () => refuseProductionRestore({ host: `db.${PRODUCTION_REF}.supabase.co`, database: 'postgres' }),
    /Production restore is forbidden/,
  );
  const local = refuseProductionRestore({ host: '127.0.0.1', database: 'nodexpro_restore_drill' });
  assert.equal(local.host, '127.0.0.1');
});

test('runtime probes record live Auth and Storage health', async () => {
  const runtime = await probeRestoreRuntime(
    {
      gotrue: 'http://gotrue.test',
      storage: 'http://storage.test',
      rlsProbe: async () => true,
      fileOpen: async () => true,
      mfaTable: async () => true,
    },
    async (url) => ({ ok: String(url).includes('/health') || String(url).includes('/status') }),
  );
  assert.equal(runtime.gotrue_health, true);
  assert.equal(runtime.storage_health, true);
  assert.equal(runtime.rls_probe, true);
  assert.equal(runtime.file_open, true);
  assert.equal(runtime.mfa_table, true);
});
