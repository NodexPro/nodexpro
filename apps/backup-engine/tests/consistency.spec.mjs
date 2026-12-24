import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogFingerprint,
  evaluateBackupConsistency,
  normalizeEtag,
} from '../src/core/consistency.mjs';
import { completenessGaps, componentsFromInventory } from '../src/core/backup-contract.mjs';
import { engineStatusFrom } from '../src/dump.mjs';

function file(overrides = {}) {
  return {
    bucket: 'client-files',
    name: 'doc.pdf',
    id: 'aaaaaaaa-1111-1111-1111-111111111111',
    updated_at: '2026-12-12T00:00:00Z',
    version: 'v1',
    meta_size: '100',
    meta_etag: 'etag-a',
    ...overrides,
  };
}

function copiedFrom(row, overrides = {}) {
  return {
    bucket: row.bucket,
    name: row.name,
    id: row.id,
    skipped: false,
    bytes: Number(row.meta_size),
    sha256: 'abc',
    etag: row.meta_etag,
    ...overrides,
  };
}

function consistentPair(catalog = [file()], extras = {}) {
  const snapshot_fingerprint = catalogFingerprint(catalog);
  return {
    snapshot_id: '00000003-1',
    snapshot_error: false,
    snapshot_catalog: catalog,
    snapshot_fingerprint,
    live_fingerprint: snapshot_fingerprint,
    copied_files: catalog.map((row) => copiedFrom(row)),
    document_refs: [],
    skipped_downloads: 0,
    objects_before: catalog.length,
    objects_after: catalog.length,
    copied_count: catalog.length,
    ...extras,
  };
}

test('matching snapshot, catalog, content, live fingerprint, and document refs is consistent', () => {
  const report = evaluateBackupConsistency(consistentPair());
  assert.equal(report.ok, true);
  assert.equal(report.snapshot_ok, true);
  assert.equal(report.catalog_match, true);
  assert.equal(report.content_match, true);
  assert.equal(report.live_catalog_match, true);
  assert.equal(report.document_refs_match, true);
  assert.equal(report.count_only_is_sufficient, false);
});

test('content replace with unchanged object count is not COMPLETE', () => {
  const catalog = [file({ meta_etag: 'etag-old', meta_size: '100' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      copied_files: [copiedFrom(catalog[0], { etag: 'etag-new', bytes: 100 })],
      objects_before: 1,
      objects_after: 1,
      copied_count: 1,
    }),
  );
  assert.equal(report.count_only_match, true);
  assert.equal(report.count_only_is_sufficient, false);
  assert.equal(report.content_match, false);
  assert.equal(report.ok, false);
});

test('create one object and delete another with unchanged count is not COMPLETE', () => {
  const catalog = [file({ id: 'id-old', name: 'old.pdf' })];
  const live = [file({ id: 'id-new', name: 'new.pdf' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      live_fingerprint: catalogFingerprint(live),
      copied_files: [copiedFrom(live[0])],
      objects_before: 1,
      objects_after: 1,
      copied_count: 1,
    }),
  );
  assert.equal(report.count_only_match, true);
  assert.equal(report.catalog_match, false);
  assert.equal(report.live_catalog_match, false);
  assert.equal(report.ok, false);
});

test('storage version change with unchanged count is not COMPLETE', () => {
  const catalog = [file({ version: 'v1' })];
  const live = [file({ version: 'v2' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      live_fingerprint: catalogFingerprint(live),
      objects_before: 1,
      objects_after: 1,
      copied_count: 1,
    }),
  );
  assert.equal(report.count_only_match, true);
  assert.equal(report.live_catalog_match, false);
  assert.equal(report.ok, false);
});

test('metadata updated_at change with unchanged count is not COMPLETE', () => {
  const catalog = [file({ updated_at: 't1' })];
  const live = [file({ updated_at: 't2' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      live_fingerprint: catalogFingerprint(live),
      objects_before: 1,
      objects_after: 1,
      copied_count: 1,
    }),
  );
  assert.equal(report.count_only_match, true);
  assert.equal(report.live_catalog_match, false);
  assert.equal(report.ok, false);
});

test('size and etag mismatch against snapshot catalog is not COMPLETE', () => {
  const catalog = [file({ meta_size: '100', meta_etag: 'etag-a', version: 'v1' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      copied_files: [copiedFrom(catalog[0], { bytes: 80, etag: 'etag-b' })],
    }),
  );
  assert.equal(report.content_match, false);
  assert.ok(report.content_mismatches.some((row) => row.reason === 'size'));
  assert.ok(report.content_mismatches.some((row) => row.reason === 'etag'));
  assert.equal(report.ok, false);
});

test('missing file_assets.storage_key in copied files is not COMPLETE', () => {
  const catalog = [file()];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      document_refs: [{ key: 'doc.pdf', bucket: 'client-files' }, { key: 'missing.pdf', bucket: 'client-files' }],
    }),
  );
  assert.equal(report.document_refs_match, false);
  assert.deepEqual(report.missing_document_refs, ['missing.pdf']);
  assert.equal(report.ok, false);
});

test('unavailable PostgreSQL snapshot is not COMPLETE', () => {
  const report = evaluateBackupConsistency({
    snapshot_id: '',
    snapshot_error: true,
    snapshot_catalog: [],
    live_fingerprint: catalogFingerprint([]),
    copied_files: [],
    document_refs: [],
    objects_before: 0,
    objects_after: 0,
    copied_count: 0,
  });
  assert.equal(report.snapshot_ok, false);
  assert.equal(report.ok, false);
  const inventory = {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
    },
    queries: { storage_objects: '0', storage_objects_after: '0', storage_bucket_names: '', auth_mfa_factors: '0' },
    storage_copy: {},
    snapshot_error: true,
    secrets_envelope: {
      encrypted_file: 'x',
      present: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT'],
      missing: [],
    },
    discovery: { undumped: [] },
    errors: [],
  };
  const gaps = completenessGaps(inventory);
  assert.ok(gaps.includes('postgres_snapshot_missing'));
  assert.ok(gaps.includes('backup_inconsistent'));
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
});

test('JWT is not required for COMPLETE when MFA factor count is zero', () => {
  const catalog = [file()];
  const pair = consistentPair(catalog);
  const inventory = {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
    },
    queries: {
      storage_objects: '1',
      storage_objects_after: '1',
      storage_bucket_names: 'client-files',
      auth_mfa_factors: '0',
    },
    storage_copy: { 'client-files': { exit_code: 0, files: 1, skipped: 0 } },
    ...pair,
    secrets_envelope: {
      encrypted_file: 'x',
      present: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT'],
      missing: ['SUPABASE_JWT_SECRET', 'AI_GATEWAY_ENCRYPTION_KEY'],
    },
    discovery: { undumped: [] },
    errors: [],
  };
  assert.deepEqual(completenessGaps(inventory), []);
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'COMPLETE');
});

function completeInventory(pair, extras = {}) {
  return {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
    },
    queries: {
      storage_objects: String(pair.objects_before ?? 1),
      storage_objects_after: String(pair.objects_after ?? 1),
      storage_bucket_names: 'client-files',
      auth_mfa_factors: '0',
    },
    storage_copy: { 'client-files': { exit_code: 0, files: pair.copied_count ?? pair.copied_files?.length ?? 1, skipped: pair.skipped_downloads ?? 0 } },
    ...pair,
    secrets_envelope: {
      encrypted_file: 'x',
      present: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT'],
      missing: [],
    },
    discovery: { undumped: [] },
    errors: [],
    ...extras,
  };
}

test('quoted catalog ETag matches the same unquoted download ETag', () => {
  const quoted = '"c5e8c553235d9af30ef4f6e280790b92"';
  const catalog = [file({ meta_etag: quoted })];
  const pair = consistentPair(catalog, {
    copied_files: [copiedFrom(catalog[0], { etag: quoted.replaceAll('"', '') })],
  });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.catalog_match, true);
  assert.equal(report.content_match, true);
  assert.equal(report.ok, true);
  assert.equal(report.content_mismatch_count, 0);
  assert.equal(report.missing_file_count, 0);
  assert.equal(report.skipped_downloads, 0);
  const components = componentsFromInventory(completeInventory(pair, { consistency: report }), { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'COMPLETE');
  assert.equal(components.content_mismatch_count, 0);
  assert.doesNotMatch(JSON.stringify(components), /c5e8c553235d9af30ef4f6e280790b92/);
});

test('truly different ETags stay PARTIAL', () => {
  const catalog = [file({ meta_etag: '"etag-old"' })];
  const pair = consistentPair(catalog, {
    copied_files: [copiedFrom(catalog[0], { etag: '"etag-new"' })],
  });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.content_match, false);
  assert.equal(report.content_mismatch_count, 1);
  assert.equal(report.ok, false);
  const components = componentsFromInventory(completeInventory(pair, { consistency: report }), { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'PARTIAL');
  assert.equal(components.content_mismatch_count, 1);
  assert.ok(completenessGaps(completeInventory(pair, { consistency: report })).includes('storage_content_mismatch'));
});

test('missing catalog file stays PARTIAL', () => {
  const catalog = [file()];
  const pair = consistentPair(catalog, { copied_files: [], copied_count: 0 });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.catalog_match, false);
  assert.equal(report.missing_file_count, 1);
  assert.equal(report.ok, false);
  const inventory = completeInventory(pair, {
    consistency: report,
    storage_copy: { 'client-files': { exit_code: 0, files: 0, skipped: 0 } },
  });
  const components = componentsFromInventory(inventory, { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'PARTIAL');
  assert.equal(components.missing_file_count, 1);
  assert.ok(completenessGaps(inventory).includes('storage_catalog_copy_mismatch'));
  assert.doesNotMatch(JSON.stringify({
    content_mismatch_count: components.content_mismatch_count,
    missing_file_count: components.missing_file_count,
    skipped_downloads: components.skipped_downloads,
  }), /doc\.pdf/);
});

test('download skip stays PARTIAL', () => {
  const catalog = [file()];
  const pair = consistentPair(catalog, {
    copied_files: [copiedFrom(catalog[0], { skipped: true, bytes: 0, etag: '', sha256: '' })],
    skipped_downloads: 1,
    copied_count: 0,
  });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.ok, false);
  assert.equal(report.skipped_downloads, 1);
  assert.equal(report.missing_file_count, 1);
  const inventory = completeInventory(pair, {
    consistency: report,
    storage_copy: { 'client-files': { exit_code: 0, files: 0, skipped: 1 } },
  });
  const components = componentsFromInventory(inventory, { git_bundle: true });
  assert.equal(engineStatusFrom(components), 'PARTIAL');
  assert.equal(components.skipped_downloads, 1);
  assert.ok(completenessGaps(inventory).includes('storage_catalog_copy_mismatch'));
});

test('empty live catalog against a real snapshot is storage_catalog_changed, not COMPLETE', () => {
  const catalog = [file()];
  const pair = consistentPair(catalog, { live_fingerprint: catalogFingerprint([]) });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.live_catalog_match, false);
  assert.equal(report.count_only_match, true);
  assert.equal(report.count_only_is_sufficient, false);
  assert.equal(report.ok, false);
  const inventory = completeInventory(pair, { consistency: report });
  assert.ok(completenessGaps(inventory).includes('storage_catalog_changed'));
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
});

test('catalog change during backup stays PARTIAL', () => {
  const catalog = [file({ updated_at: 't1' })];
  const live = [file({ updated_at: 't2' })];
  const pair = consistentPair(catalog, { live_fingerprint: catalogFingerprint(live) });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.live_catalog_match, false);
  assert.equal(report.ok, false);
  const inventory = completeInventory(pair, { consistency: report });
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
  assert.ok(completenessGaps(inventory).includes('storage_catalog_changed'));
});

test('matching quoted ETags do not hide other completeness gaps', () => {
  const quoted = '"etag-same"';
  const catalog = [file({ meta_etag: quoted })];
  const pair = consistentPair(catalog, {
    copied_files: [copiedFrom(catalog[0], { etag: 'etag-same' })],
  });
  const report = evaluateBackupConsistency(pair);
  assert.equal(report.content_match, true);
  const inventory = completeInventory(pair, {
    consistency: report,
    secrets_envelope: {
      encrypted_file: 'x',
      present: [],
      missing: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT'],
    },
  });
  const gaps = completenessGaps(inventory);
  assert.ok(gaps.some((gap) => gap.startsWith('missing_required_secret:')));
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
});

test('weak ETag is not treated as the same strong ETag', () => {
  assert.notEqual(normalizeEtag('W/"abc"'), normalizeEtag('"abc"'));
  const catalog = [file({ meta_etag: '"abc"' })];
  const report = evaluateBackupConsistency(
    consistentPair(catalog, {
      copied_files: [copiedFrom(catalog[0], { etag: 'W/"abc"' })],
    }),
  );
  assert.equal(report.content_match, false);
  assert.equal(report.ok, false);
});

test('existing MFA factors without JWT secret are not COMPLETE', () => {
  const catalog = [file()];
  const pair = consistentPair(catalog);
  const inventory = {
    schemas: {
      public: { dump_exit_code: 0, dump_bytes: 10 },
      auth: { dump_exit_code: 0, dump_bytes: 8 },
      storage: { dump_exit_code: 0, dump_bytes: 11 },
    },
    queries: {
      storage_objects: '1',
      storage_objects_after: '1',
      storage_bucket_names: 'client-files',
      auth_mfa_factors: '2',
    },
    storage_copy: { 'client-files': { exit_code: 0, files: 1, skipped: 0 } },
    ...pair,
    secrets_envelope: {
      encrypted_file: 'x',
      present: ['CLIENT_DATA_ENCRYPTION_KEY', 'SENSITIVE_ACCESS_CODE_PEPPER', 'LEGAL_IDENTITY_HASH_SALT'],
      missing: ['SUPABASE_JWT_SECRET'],
    },
    discovery: { undumped: [] },
    errors: [],
  };
  const gaps = completenessGaps(inventory);
  assert.ok(gaps.includes('missing_mfa_decrypt_secret'));
  assert.equal(engineStatusFrom(componentsFromInventory(inventory, { git_bundle: true })), 'PARTIAL');
});
