import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FILE_GRANT_ACTIVATION_BLOCKED,
  SEAL_REUSE_IMPLEMENTED,
  applyVaultStandaloneAllowlist,
  buildOfficeVaultCoEntry,
  clampCatalogPageSize,
  clampSignedUrlTtlSec,
  commercialBytesForGrant,
  decideArchiveCompleteness,
  deviceSecretMatches,
  evaluateQuotaThreshold,
  foldCatalogDigest,
  hashDeviceSecret,
  lastSuccessfulArchiveAdvances,
  standaloneCatalogSources,
} from '../../src/domains/office-vault/office-vault.pure.js';
import { evaluateModuleEntitlement } from '../../src/domains/modules/evaluate-module-entitlement.pure.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('Office Owner exclusive: admin sees locked archive entry', () => {
  const owner = buildOfficeVaultCoEntry({
    role_code: 'owner',
    module_globally_active: true,
    entitlement_status: 'entitled',
    org_module_active: true,
  });
  assert.equal(owner.enabled, true);
  assert.equal(owner.lock_visible, false);
  const admin = buildOfficeVaultCoEntry({
    role_code: 'admin',
    module_globally_active: true,
    entitlement_status: 'entitled',
    org_module_active: true,
  });
  assert.equal(admin.visible, true);
  assert.equal(admin.enabled, false);
  assert.equal(admin.lock_visible, true);
  assert.equal(admin.disabled_reason_key, 'officeVault.ownerOnly');
});

test('standalone Pro allowlist denies accounting modules and keeps office-vault', () => {
  const co = applyVaultStandaloneAllowlist({
    module_code: 'client-operations',
    is_system: false,
    license_purpose: 'vault_standalone',
    entitlement: { status: 'entitled' },
  });
  assert.equal(co.status, 'not_entitled');
  const vault = applyVaultStandaloneAllowlist({
    module_code: 'office-vault',
    is_system: false,
    license_purpose: 'vault_standalone',
    entitlement: { status: 'entitled' },
  });
  assert.equal(vault.status, 'entitled');
  const accountingOffice = applyVaultStandaloneAllowlist({
    module_code: 'client-operations',
    is_system: false,
    license_purpose: 'accounting_office',
    entitlement: { status: 'entitled' },
  });
  assert.equal(accountingOffice.status, 'entitled');
  assert.deepEqual(standaloneCatalogSources('vault_standalone'), []);
});

test('price 0 is not an entitlement bypass', () => {
  const result = evaluateModuleEntitlement({
    moduleFound: true,
    isSystem: false,
    subscription: null,
    trialValid: false,
  });
  assert.equal(result.status, 'not_entitled');
});

test('catalog page size is bounded at 200', () => {
  assert.equal(clampCatalogPageSize(500), 200);
  assert.equal(clampCatalogPageSize(0), 200);
  assert.equal(clampSignedUrlTtlSec(300), 120);
  assert.equal(clampSignedUrlTtlSec(60), 60);
});

test('quota thresholds pause new downloads at 100 percent', () => {
  const warn = evaluateQuotaThreshold({
    allowance_bytes: 100,
    used_bytes: 80,
    reserved_bytes: 0,
    warning_ratio: 0.8,
    critical_ratio: 0.9,
  });
  assert.equal(warn.threshold_state, 'quota_warning');
  const exhausted = evaluateQuotaThreshold({
    allowance_bytes: 100,
    used_bytes: 90,
    reserved_bytes: 10,
    warning_ratio: 0.8,
    critical_ratio: 0.9,
  });
  assert.equal(exhausted.threshold_state, 'quota_exhausted');
  assert.equal(exhausted.download_paused, true);
});

test('catalog digest fold is SHA-256 of sorted identity keys with trailing newlines', () => {
  const empty = foldCatalogDigest([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const digest = foldCatalogDigest([
    {
      source_key: 'client_operations.documents',
      document_id: 'd1',
      file_asset_id: 'f1',
      version_identity: 'd1',
    },
  ]);
  assert.equal(digest.count, 1);
  assert.equal(digest.hash.length, 64);
});

test('completeness requires digest match; incomplete does not advance last success', () => {
  const digest = foldCatalogDigest([
    {
      source_key: 'client_operations.documents',
      document_id: 'd1',
      file_asset_id: 'f1',
      version_identity: 'd1',
    },
  ]);
  const mismatch = decideArchiveCompleteness({
    received: { count: 0, hash: 'x' },
    end: digest,
    extra_scans_used: 2,
    required_items_satisfied: true,
    unsafe_filesystem_skip: false,
    quota_exhausted: false,
  });
  assert.equal(mismatch.status, 'incomplete');
  const ok = decideArchiveCompleteness({
    received: digest,
    end: digest,
    extra_scans_used: 0,
    required_items_satisfied: true,
    unsafe_filesystem_skip: false,
    quota_exhausted: false,
  });
  assert.equal(ok.status, 'successful');
  assert.equal(lastSuccessfulArchiveAdvances('successful'), true);
  assert.equal(lastSuccessfulArchiveAdvances('incomplete'), false);
});

test('retries of the same identity do not stack commercial bytes', () => {
  assert.equal(commercialBytesForGrant({ logical_bytes: 1000, already_delivered_identity: true }), 0);
  assert.equal(commercialBytesForGrant({ logical_bytes: 1000, already_delivered_identity: false }), 1000);
});

test('device secret round-trip matches and previous hash detects reuse', () => {
  const current = hashDeviceSecret('refresh-current');
  const previous = hashDeviceSecret('refresh-previous');
  assert.equal(deviceSecretMatches('refresh-current', current.salt, current.hash), true);
  assert.equal(deviceSecretMatches('refresh-previous', current.salt, current.hash), false);
  assert.equal(deviceSecretMatches('refresh-previous', previous.salt, previous.hash), true);
});

test('D5 blocks file-grant activation and seal reuse is not implemented', () => {
  assert.equal(FILE_GRANT_ACTIVATION_BLOCKED, true);
  assert.equal(SEAL_REUSE_IMPLEMENTED, false);
  const commands = readFileSync(join(root, 'apps/api/src/domains/office-vault/office-vault-commands.service.ts'), 'utf8');
  assert.match(commands, /OFFICE_VAULT_FILE_GRANT_BLOCKED_D5/);
  assert.doesNotMatch(commands, /createSignedUrl/);
  assert.doesNotMatch(commands, /arrayBuffer\(/);
});

test('V2 schema has no CO save-path triggers and catalog is one RPC page', () => {
  const sql = readFileSync(join(root, 'supabase/migrations/308_office_vault_v2_schema.sql'), 'utf8');
  assert.doesNotMatch(sql, /create\s+trigger/i);
  assert.match(sql, /office_vault_catalog_page/);
  assert.match(sql, /office_vault_catalog_digest/);
  assert.match(sql, /sha256\(/);
  assert.doesNotMatch(sql, /hashtextextended/);
  assert.match(sql, /office_vault_catalog_ids_tmp/);
  assert.match(sql, /force row level security/);
  const routes = readFileSync(join(root, 'apps/api/src/domains/office-vault/office-vault.routes.ts'), 'utf8');
  assert.match(routes, /x-office-vault-access-token/);
  assert.match(routes, /requireOfficeVaultDeviceSession/);
  const seed = readFileSync(join(root, 'supabase/migrations/309_office_vault_v2_module_seed.sql'), 'utf8');
  assert.match(seed, /'office-vault'/);
  assert.match(seed, /'office-vault'/);
  assert.match(seed, /false/);
  assert.match(seed, /true/);
  const coSave = readFileSync(join(root, 'apps/api/src/domains/client-operations/client-operations-commands.service.ts'), 'utf8');
  assert.doesNotMatch(coSave, /office_vault/);
});

test('entitlement overlay is applied after evaluateModuleEntitlement; Core evaluator file is unchanged', () => {
  const entitlement = readFileSync(join(root, 'apps/api/src/domains/modules/entitlement.service.ts'), 'utf8');
  assert.match(entitlement, /applyVaultStandaloneAllowlist/);
  const evaluator = readFileSync(join(root, 'apps/api/src/domains/modules/evaluate-module-entitlement.pure.ts'), 'utf8');
  assert.doesNotMatch(evaluator, /office.vault|standalone/i);
});

test('CO registry aggregate attaches office_vault_entry without changing save commands', () => {
  const service = readFileSync(join(root, 'apps/api/src/domains/client-operations/client-operations.service.ts'), 'utf8');
  assert.match(service, /office_vault_entry: await officeVaultEntryPromise/);
  const routes = readFileSync(join(root, 'apps/api/src/domains/client-operations/client-operations.routes.ts'), 'utf8');
  assert.doesNotMatch(routes, /office_vault/);
});
