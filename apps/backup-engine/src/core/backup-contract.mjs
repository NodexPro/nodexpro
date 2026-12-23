/**
 * Versioned backup completeness, integrity, and restore verification.
 * Restore Verified is never copied from another archive.
 */
import { evaluateBackupConsistency } from './consistency.mjs';
import {
  BACKUP_CONTRACT_VERSION,
  SECRET_DECRYPT_EXISTING_DATA,
  SECRET_DECRYPT_REQUIRED,
  SECRET_REPLACEABLE_ON_NEW_INFRA,
  SECRET_RESTORE_ACCOUNTS,
} from './constants.mjs';

export { BACKUP_CONTRACT_VERSION };

export function classifySecretNames(presentNames = [], missingNames = []) {
  const present = new Set(presentNames);
  const missing = new Set(missingNames);
  const pick = (list) => ({
    present: list.filter((name) => present.has(name)),
    missing: list.filter((name) => missing.has(name) || !present.has(name)),
  });
  const decrypt = pick(SECRET_DECRYPT_EXISTING_DATA);
  const requiredMissing = SECRET_DECRYPT_REQUIRED.filter((name) => !present.has(name));
  return {
    decrypt_existing_data: decrypt,
    restore_accounts_security: pick(SECRET_RESTORE_ACCOUNTS),
    replaceable_on_new_infra: pick(SECRET_REPLACEABLE_ON_NEW_INFRA),
    required_decrypt_missing: requiredMissing,
    jwt_replaceable: true,
    note: 'Existing JWT sessions are not required. Users may sign in again on restored Auth.',
  };
}

export function storageConsistency(inventory) {
  const copiedFiles = Object.values(inventory.storage_copy || {}).reduce(
    (sum, row) => sum + Number(row.files || 0),
      0,
  );
  const skipped = Object.values(inventory.storage_copy || {}).reduce(
    (sum, row) => sum + Number(row.skipped || 0),
      0,
  );
  const objectsBefore = Number(inventory.queries?.storage_objects);
  const objectsAfter = Number(inventory.queries?.storage_objects_after ?? objectsBefore);
  const dbBuckets = String(inventory.queries?.storage_bucket_names || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const copiedBuckets = Object.keys(inventory.storage_copy || {}).filter((name) => {
    const row = inventory.storage_copy[name];
    return row && Number(row.exit_code) === 0;
  });
  const missingBuckets = dbBuckets.filter((name) => !copiedBuckets.includes(name));
  const report =
    inventory.consistency && typeof inventory.consistency.ok === 'boolean'
      ? inventory.consistency
      : evaluateBackupConsistency({
          snapshot_id: inventory.snapshot_id,
          snapshot_error: inventory.snapshot_error === true,
          snapshot_catalog: inventory.snapshot_catalog || [],
          snapshot_fingerprint: inventory.snapshot_fingerprint,
          live_fingerprint: inventory.live_fingerprint,
          copied_files: inventory.copied_files || [],
          document_refs: inventory.document_refs || [],
          document_refs_error: inventory.document_refs_error === true,
          skipped_downloads: skipped,
          objects_before: objectsBefore,
          objects_after: objectsAfter,
          copied_count: copiedFiles,
          storage_copy_failed: inventory.storage_discovery?.api_list_failed === true,
        });
  return {
    objects_before: Number.isFinite(objectsBefore) ? objectsBefore : null,
    objects_after: Number.isFinite(objectsAfter) ? objectsAfter : null,
    copied_files: copiedFiles,
    skipped_downloads: skipped,
    db_buckets: dbBuckets,
    copied_buckets: copiedBuckets,
    missing_buckets: missingBuckets,
    drift: report.live_catalog_match === false,
    files_match_objects: Boolean(report.ok),
    ...report,
  };
}

export function completenessGaps(inventory) {
  const gaps = [];
  const discovery = inventory.discovery || {};
  const undumped = Array.isArray(discovery.undumped) ? discovery.undumped : [];
  for (const row of undumped) {
    gaps.push(`undumped_schema:${row.name || row}`);
  }
  const envelope = inventory.secrets_envelope || {};
  const classes = envelope.classes || classifySecretNames(envelope.present || [], envelope.missing || []);
  for (const name of classes.required_decrypt_missing || []) {
    gaps.push(`missing_required_secret:${name}`);
  }
  const consistency = storageConsistency(inventory);
  if (!consistency.ok) gaps.push('backup_inconsistent');
  if (!consistency.snapshot_ok) gaps.push('postgres_snapshot_missing');
  if (!consistency.content_match) gaps.push('storage_content_mismatch');
  if (!consistency.live_catalog_match) gaps.push('storage_catalog_changed');
  if (!consistency.document_refs_match) gaps.push('document_refs_inconsistent');
  if (!consistency.catalog_match) gaps.push('storage_catalog_copy_mismatch');
  for (const name of consistency.missing_buckets) gaps.push(`missing_bucket:${name}`);
  const mfaCount = Number(inventory.queries?.auth_mfa_factors);
  const presentSecrets = new Set(envelope.present || []);
  if (Number.isFinite(mfaCount) && mfaCount > 0 && !presentSecrets.has('SUPABASE_JWT_SECRET')) {
    gaps.push('missing_mfa_decrypt_secret');
  }
  for (const err of inventory.errors || []) {
    if (err) gaps.push('dump_error');
  }
  if (inventory.storage_discovery?.api_list_failed) gaps.push('storage_bucket_list_failed');
  return [...new Set(gaps)];
}

export function componentsFromInventory(inventory, extras = {}) {
  const gaps = completenessGaps(inventory);
  const schemas = inventory.schemas || {};
  const dumped = (name) =>
    Boolean(schemas[name] && schemas[name].dump_bytes > 0 && schemas[name].dump_exit_code === 0);
  const envelope = inventory.secrets_envelope || {};
  const classes = envelope.classes || classifySecretNames(envelope.present || [], envelope.missing || []);
  const consistency = storageConsistency(inventory);
  const undumped = Array.isArray(inventory.discovery?.undumped) ? inventory.discovery.undumped : [];
  const mfaCount = Number(inventory.queries?.auth_mfa_factors);
  const presentSecrets = new Set(envelope.present || []);
  const mfaDecryptOk = !(Number.isFinite(mfaCount) && mfaCount > 0 && !presentSecrets.has('SUPABASE_JWT_SECRET'));
  return {
    contract_version: BACKUP_CONTRACT_VERSION,
    postgres: dumped('public'),
    auth: dumped('auth'),
    storage_schema: dumped('storage'),
    storage_files: Boolean(consistency.ok) || Boolean(extras.dryRun && consistency.copied_files > 0),
    git_bundle: extras.git_bundle !== false,
    secrets_envelope: Boolean(envelope.encrypted_file),
    realtime: inventory.schemas?.realtime ? dumped('realtime') : true,
    required_secrets: (classes.required_decrypt_missing || []).length === 0,
    discovered_schemas: undumped.length === 0,
    storage_buckets: consistency.missing_buckets.length === 0 && !inventory.storage_discovery?.api_list_failed,
    no_unsupported: undumped.length === 0 && !(inventory.errors || []).length,
    consistency: Boolean(consistency.ok) || Boolean(extras.dryRun && inventory.consistency?.ok),
    mfa_decrypt: mfaDecryptOk,
    content_mismatch_count: Number(consistency.content_mismatch_count ?? 0),
    missing_file_count: Number(consistency.missing_file_count ?? 0),
    skipped_downloads: Number(consistency.skipped_downloads ?? 0),
    gaps,
  };
}

export function restoreVerificationNotRun(archiveSha256) {
  return {
    status: 'not_run',
    archive_sha256: archiveSha256 || null,
    contract_version: BACKUP_CONTRACT_VERSION,
    note: 'Restore Verified is issued only after isolated acceptance tests of this archive. It is never copied from another archive.',
  };
}

export const RESTORE_ACCEPTANCE_TESTS = Object.freeze([
  'archive_hmac',
  'archive_sha256',
  'git_bundle_verify',
  'postgres_schemas_tables_functions',
  'roles_acl_rls_indexes_triggers_extensions',
  'auth_password_login',
  'auth_mfa_enroll_or_existing_factor',
  'storage_api_file_open',
  'client_data_decrypt',
  'api_web_health',
  'tenant_isolation_rbac',
  'implemented_modules_smoke',
  'financial_truth_accounting_base',
  'platform_owner',
  'work_engine',
  'docflow',
  'new_backup_from_restored_host',
  'restore_from_new_backup',
  'no_calls_to_old_infrastructure',
  'outbound_email_payments_webhooks_blocked',
]);
