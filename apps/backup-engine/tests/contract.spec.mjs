import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_CONTRACT_VERSION,
  classifySecretNames,
  completenessGaps,
  componentsFromInventory,
  restoreVerificationNotRun,
  storageConsistency,
} from '../src/core/backup-contract.mjs';
import { catalogFingerprint, evaluateBackupConsistency } from '../src/core/consistency.mjs';
import { classifyNamespace, classifyNamespaces } from '../src/core/discovery.mjs';
import { engineStatusFrom, jobStatusFrom, PG_DUMP_ARGS } from '../src/dump.mjs';
import { PG_RESTORE_ARGS } from '../src/core/constants.mjs';
import { buildManifest, checksumsFromInventory } from '../src/core/manifest.mjs';
import { preflightRestoreTarget } from '../src/adapters/restore/isolated-supabase.mjs';
import { unsupportedProviderRestore } from '../src/core/profiles.mjs';

function matchingStorage(rows) {
  const snapshot_fingerprint = catalogFingerprint(rows);
  const copied_files = rows.map((row) => ({
    bucket: row.bucket,
    name: row.name,
    id: row.id,
    skipped: false,
    bytes: Number(row.meta_size),
    sha256: 'x',
    etag: row.meta_etag,
  }));
  return {
    snapshot_id: '00000003-1',
    snapshot_catalog: rows,
    snapshot_fingerprint,
    live_fingerprint: snapshot_fingerprint,
    copied_files,
    document_refs: [],
    consistency: evaluateBackupConsistency({
      snapshot_id: '00000003-1',
      snapshot_catalog: rows,
      snapshot_fingerprint,
      live_fingerprint: snapshot_fingerprint,
      copied_files,
      document_refs: [],
      skipped_downloads: 0,
      objects_before: rows.length,
      objects_after: rows.length,
      copied_count: rows.length,
    }),
  };
}

test('application and graphql schemas are dump candidates; catalogs are not', () => {
  assert.equal(classifyNamespace('public').class, 'required');
  assert.equal(classifyNamespace('graphql').dump, true);
  assert.equal(classifyNamespace('accounting').class, 'application');
  assert.equal(classifyNamespace('accounting').dump, true);
  assert.equal(classifyNamespace('pg_catalog').dump, false);
  assert.equal(classifyNamespace('information_schema').dump, false);
  assert.equal(classifyNamespace('pgbouncer').dump, false);
  const found = classifyNamespaces('auth,extensions,graphql,graphql_public,public,realtime,storage,vault');
  assert.ok(found.dumpable.includes('graphql'));
  assert.ok(found.dumpable.includes('public'));
});

test('undumped discovered schema and missing decrypt keys forbid COMPLETE', () => {
  const inventory = {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
    },
    queries: { storage_objects: '2', storage_objects_after: '2', storage_bucket_names: 'client-files' },
    storage_copy: { 'client-files': { exit_code: 0, files: 2, skipped: 0 } },
    secrets_envelope: {
      encrypted_file: 'runtime-secrets.env.aes',
      present: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
      missing: ['CLIENT_DATA_ENCRYPTION_KEY'],
    },
    discovery: { undumped: [{ name: 'graphql', reason: 'missing_privileges' }], application: [] },
    errors: [],
  };
  const gaps = completenessGaps(inventory);
  assert.ok(gaps.includes('undumped_schema:graphql'));
  assert.ok(gaps.some((gap) => gap.startsWith('missing_required_secret:')));
  const components = componentsFromInventory(inventory, { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'PARTIAL');
  assert.notEqual(engineStatusFrom(components), 'COMPLETE');
});

test('v2 COMPLETE requires secrets, discovery, buckets, and consistency', () => {
  const inventory = {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
      graphql: { dump_exit_code: 0, dump_bytes: 4 },
    },
    queries: {
      storage_objects: '2',
      storage_objects_after: '2',
      storage_bucket_names: 'client-files,docs',
      auth_mfa_factors: '0',
    },
    storage_copy: {
      'client-files': { exit_code: 0, files: 1, skipped: 0 },
      docs: { exit_code: 0, files: 1, skipped: 0 },
    },
    ...matchingStorage([
      {
        bucket: 'client-files',
        name: 'a.txt',
        id: '1',
        updated_at: 't',
        version: 'v',
        meta_size: '4',
        meta_etag: 'e1',
      },
      {
        bucket: 'docs',
        name: 'b.txt',
        id: '2',
        updated_at: 't',
        version: 'v',
        meta_size: '4',
        meta_etag: 'e2',
      },
    ]),
    secrets_envelope: {
      encrypted_file: 'runtime-secrets.env.aes',
      present: [
        'CLIENT_DATA_ENCRYPTION_KEY',
        'SENSITIVE_ACCESS_CODE_PEPPER',
        'LEGAL_IDENTITY_HASH_SALT',
      ],
      missing: ['SUPABASE_JWT_SECRET', 'AI_GATEWAY_ENCRYPTION_KEY'],
    },
    discovery: { undumped: [], application: [] },
    errors: [],
  };
  const classes = classifySecretNames(
    inventory.secrets_envelope.present,
    inventory.secrets_envelope.missing,
  );
  assert.equal(classes.required_decrypt_missing.length, 0);
  assert.equal(classes.jwt_replaceable, true);
  assert.deepEqual(completenessGaps(inventory), []);
  const components = componentsFromInventory(inventory, { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'COMPLETE');
  assert.equal(jobStatusFrom({ completeness: 'COMPLETE', integrity: 'verified' }), 'COMPLETE');
  assert.equal(jobStatusFrom({ completeness: 'COMPLETE', integrity: 'failed' }), 'FAILED');
});

test('storage drift and skipped downloads are not COMPLETE', () => {
  const inventory = {
    schemas: { public: { dump_exit_code: 0, dump_bytes: 1 }, auth: { dump_exit_code: 0, dump_bytes: 1 }, storage: { dump_exit_code: 0, dump_bytes: 1 } },
    queries: { storage_objects: '5', storage_objects_after: '6', storage_bucket_names: 'client-files' },
    storage_copy: { 'client-files': { exit_code: 0, files: 4, skipped: 1 } },
    secrets_envelope: { encrypted_file: 'x', present: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT', 'AI_GATEWAY_ENCRYPTION_KEY'], missing: [] },
    discovery: { undumped: [] },
    errors: [],
  };
  const consistency = storageConsistency(inventory);
  assert.equal(consistency.drift, true);
  assert.equal(consistency.files_match_objects, false);
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
});

test('Restore Verified is never implied by backup COMPLETE or another archive', () => {
  const verification = restoreVerificationNotRun('abc');
  assert.equal(verification.status, 'not_run');
  assert.equal(verification.archive_sha256, 'abc');
  assert.equal(verification.contract_version, BACKUP_CONTRACT_VERSION);
  assert.match(verification.note, /never copied from another archive/i);
});

test('Independent Engine dump/restore keep owners and ACL', () => {
  assert.deepEqual(PG_DUMP_ARGS, ['--no-password', '-Fc']);
  assert.deepEqual(PG_RESTORE_ARGS, ['--no-password']);
  assert.equal(PG_DUMP_ARGS.includes('--no-owner'), false);
  assert.equal(PG_DUMP_ARGS.includes('--no-acl'), false);
  assert.equal(PG_DUMP_ARGS.includes('--role=postgres'), false);
  assert.equal(PG_RESTORE_ARGS.includes('--no-owner'), false);
  assert.equal(PG_RESTORE_ARGS.includes('--no-acl'), false);
});

test('manifest checksums collect dump and storage hashes', () => {
  const checksums = checksumsFromInventory({
    snapshot_fingerprint: 'fp1',
    schemas: { public: { dump_sha256: 'AA', schema_sql_sha256: 'BB' } },
    copied_files: [{ bucket: 'client-files', name: 'a.txt', sha256: 'cc' }],
  });
  assert.equal(checksums.snapshot_fingerprint, 'fp1');
  assert.equal(checksums.dumps['public.dump'], 'AA');
  assert.equal(checksums.dumps['public.schema.sql'], 'BB');
  assert.equal(checksums.storage_files['client-files/a.txt'], 'cc');
  const manifest = buildManifest({
    created_at_local: 't',
    schemas: { public: { dump_sha256: 'AA', dump_bytes: 1, dump_exit_code: 0 } },
    queries: { public_policies: 1 },
    copied_files: [{ bucket: 'docs', name: 'b.txt', sha256: 'dd' }],
  });
  assert.equal(manifest.checksums.dumps['public.dump'], 'AA');
  assert.equal(manifest.checksums.storage_files['docs/b.txt'], 'dd');
});

test('AWS self-hosted Supabase is an allowed restore profile; RDS is not', () => {
  assert.equal(preflightRestoreTarget('aws-selfhosted-supabase').ok, true);
  assert.equal(preflightRestoreTarget('aws-rds').ok, false);
  assert.equal(unsupportedProviderRestore('aws-rds').ok, false);
  assert.equal(unsupportedProviderRestore('aws-selfhosted-supabase').ok, true);
});
