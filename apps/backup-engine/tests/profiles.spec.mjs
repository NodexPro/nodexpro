import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_ROLE,
  PRODUCTION_REF,
  SESSION_POOLER_PORT,
} from '../src/core/constants.mjs';
import {
  assertCloudPgTarget,
  assertGitRepo,
  assertProductionPgHost,
  assertR2Endpoint,
  assertRestoreTarget,
  pgEnvFromProcess,
  unsupportedProviderRestore,
} from '../src/core/profiles.mjs';
import { postgresOnlyRestoreIsComplete } from '../src/core/manifest.mjs';

const REF = PRODUCTION_REF;
const POOLER = 'aws-1-ap-southeast-1.pooler.supabase.com';
const DIRECT = `db.${REF}.supabase.co`;
const LEGACY = `postgres.${REF}`;
const BACKUP = `${BACKUP_ROLE}.${REF}`;
const PASS = 'fixture-not-a-secret';

function uri({ user = BACKUP, host = POOLER, port = SESSION_POOLER_PORT, db = 'postgres', query = 'sslmode=require' } = {}) {
  const q = query ? `?${query}` : '';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(PASS)}@${host}:${port}/${db}${q}`;
}

test('production pooler accepts nodexpro_backup.<ref> and legacy postgres.<ref>', () => {
  const backup = pgEnvFromProcess({ BACKUP_DATABASE_URL: uri() });
  assert.equal(backup.PGUSER, BACKUP);
  assert.equal(backup.dump_host_kind, 'supabase_session_pooler');
  assert.equal(backup.dump_profile, 'production-supabase');
  assertCloudPgTarget(backup);

  const legacy = pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: LEGACY }) });
  assert.equal(legacy.PGUSER, LEGACY);
  assertCloudPgTarget(legacy);
});

test('generic backup.<ref> and cli_login are rejected', () => {
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: `backup.${REF}` }) }),
    /Dump host is not the production project/,
  );
  assert.throws(
    () =>
      pgEnvFromProcess({
        BACKUP_DATABASE_URL: uri({ user: `cli_login_postgres.${REF}` }),
      }),
    /CLI login role is temporary/,
  );
});

test('direct nodexpro_backup is accepted; localhost restore dump is refused', () => {
  const env = pgEnvFromProcess({
    BACKUP_DATABASE_URL: uri({ user: BACKUP_ROLE, host: DIRECT }),
  });
  assert.equal(env.dump_host_kind, 'direct');
  assert.throws(() => assertCloudPgTarget(env), /Session pooler/);
  assert.throws(
    () => assertProductionPgHost({ host: '127.0.0.1', user: BACKUP_ROLE, port: '5432', sslmode: 'require' }),
    /unexpected dump host/,
  );
});

test('isolated restore accepts localhost and refuses production', () => {
  const ok = assertRestoreTarget({ host: '127.0.0.1', database: 'nodexpro_restore_drill' });
  assert.equal(ok.profile, 'isolated-local');
  assert.throws(
    () => assertRestoreTarget({ host: DIRECT, database: 'postgres' }),
    /production/,
  );
});

test('RDS and plain Postgres are not complete restore targets', () => {
  assert.equal(unsupportedProviderRestore('aws-rds').ok, false);
  assert.equal(unsupportedProviderRestore('plain-postgres').ok, false);
  assert.equal(unsupportedProviderRestore('aws-selfhosted-supabase').ok, true);
  assert.equal(postgresOnlyRestoreIsComplete(), false);
});

test('R2 must be EU nodexpro-backups; git repo must be production', () => {
  assert.doesNotThrow(() =>
    assertR2Endpoint('https://abc123.eu.r2.cloudflarestorage.com', 'nodexpro-backups'),
  );
  assert.throws(
    () => assertR2Endpoint('https://abc123.r2.cloudflarestorage.com', 'nodexpro-backups'),
    /EU Cloudflare R2/,
  );
  assert.doesNotThrow(() => assertGitRepo('https://github.com/NodexPro/nodexpro.git'));
  assert.throws(() => assertGitRepo('https://github.com/other/nodexpro.git'), /GitHub repository/);
});
