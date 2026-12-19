/**
 * Isolated restore preflight and completeness.
 * PostgreSQL row restore alone is never COMPLETE.
 * Production hosts are refused.
 */
import { PRODUCTION_REF } from '../../core/constants.mjs';
import { assertRestoreTarget, unsupportedProviderRestore } from '../../core/profiles.mjs';
import { postgresOnlyRestoreIsComplete } from '../../core/manifest.mjs';

export { postgresOnlyRestoreIsComplete };

export function refuseProductionRestore(input) {
  const blob = `${input?.host ?? ''}\n${input?.path ?? ''}\n${input?.database ?? ''}`;
  if (blob.includes(PRODUCTION_REF) || /supabase\.co/i.test(blob)) {
    throw new Error('Production restore is forbidden without a separate owner approval.');
  }
  return assertRestoreTarget({
    host: input?.host ?? '127.0.0.1',
    database: input?.database ?? 'nodexpro_restore_drill',
  });
}

export function preflightRestoreTarget(profileId) {
  if (
    profileId === 'isolated-local' ||
    profileId === 'new-supabase-project' ||
    profileId === 'self-hosted-supabase' ||
    profileId === 'aws-selfhosted-supabase'
  ) {
    return { ok: true, profile: profileId };
  }
  return unsupportedProviderRestore(profileId);
}

/**
 * @param {{
 *   archive: {
 *     has_public_dump?: boolean,
 *     has_auth_dump?: boolean,
 *     has_storage_dump?: boolean,
 *     has_roles_sql?: boolean,
 *     has_schema_acl?: boolean,
 *     storage_files?: number,
 *     storage_objects?: number,
 *     policies?: number,
 *     mfa_factors?: number | string,
 *     jwt_present?: boolean,
 *   },
 *   restored?: {
 *     public_users?: string | number,
 *     auth_users?: string | number,
 *     auth_identities?: string | number,
 *     storage_objects?: string | number,
 *     policies?: string | number,
 *     mfa_factors?: string | number,
 *   },
 *   runtime?: {
 *     gotrue_health?: boolean,
 *     storage_health?: boolean,
 *     rls_probe?: boolean,
 *     file_open?: boolean,
 *     mfa_table?: boolean,
 *   },
 * }} input
 */
export function evaluateIsolatedRestore(input) {
  const archive = input.archive ?? {};
  const restored = input.restored ?? {};
  const runtime = input.runtime ?? {};
  const postgres = Boolean(archive.has_public_dump && restored.public_users != null && restored.public_users !== 'error');
  const authSchema = Boolean(archive.has_auth_dump && restored.auth_users != null && restored.auth_users !== 'error');
  const storageSchema = Boolean(archive.has_storage_dump && restored.storage_objects != null);
  const files =
    Number(archive.storage_files) > 0 &&
    Number(archive.storage_files) === Number(archive.storage_objects ?? restored.storage_objects);
  const rls = Number(archive.policies ?? restored.policies) > 0;
  const mfa = archive.mfa_factors !== 'error' && archive.mfa_factors != null;
  const authRuntime = Boolean(runtime.gotrue_health && runtime.mfa_table);
  const storageRuntime = Boolean(runtime.storage_health && runtime.file_open);
  const rlsRuntime = Boolean(runtime.rls_probe);
  const postgresOnly = postgres && !authRuntime && !storageRuntime;
  const complete = Boolean(
    postgres &&
      authSchema &&
      storageSchema &&
      files &&
      rls &&
      mfa &&
      archive.jwt_present &&
      authRuntime &&
      storageRuntime &&
      rlsRuntime,
  );
  const applicationRuntime = Boolean(runtime.api_health && runtime.web_health);
  const verification = restoreVerificationStatuses({
    integrity: archive.integrity,
    postgres,
    authSchema,
    authRuntime,
    storageSchema,
    storageRuntime,
    files,
    rlsRuntime,
    applicationRuntime,
    complete,
  });
  return {
    postgres_data: postgres,
    auth_schema: authSchema,
    storage_schema: storageSchema,
    storage_files: files,
    rls_policies: rls,
    mfa_catalog: mfa,
    jwt_present: Boolean(archive.jwt_present),
    roles_sql: Boolean(archive.has_roles_sql),
    acl_in_schema: Boolean(archive.has_schema_acl),
    auth_runtime: authRuntime,
    storage_runtime: storageRuntime,
    rls_runtime: rlsRuntime,
    application_runtime: applicationRuntime,
    postgres_only: postgresOnly,
    postgres_only_is_complete: postgresOnlyRestoreIsComplete(),
    complete,
    restore_verification: complete && applicationRuntime ? 'verified' : 'not_verified',
    verification,
    status: complete ? 'COMPLETE' : postgres || authSchema ? 'PARTIAL' : 'FAILED',
    blockers: [
      !postgres ? 'postgres_data' : null,
      !authSchema ? 'auth_schema' : null,
      !storageSchema ? 'storage_schema' : null,
      !files ? 'storage_files' : null,
      !rls ? 'rls_policies' : null,
      !mfa ? 'mfa_catalog' : null,
      !archive.jwt_present ? 'jwt_secret' : null,
      !authRuntime ? 'auth_runtime' : null,
      !storageRuntime ? 'storage_runtime' : null,
      !rlsRuntime ? 'rls_runtime' : null,
    ].filter(Boolean),
  };
}

export const RESTORE_VERIFICATION_KEYS = Object.freeze([
  'backup_integrity',
  'database_restore',
  'auth_restore',
  'storage_restore',
  'application_restore',
  'full_recovery',
]);

export function restoreVerificationStatuses(input) {
  const backupIntegrity =
    input.integrity === 'verified' ? 'verified' : input.integrity === 'failed' ? 'failed' : 'not_run';
  const database = input.postgres ? 'verified' : 'failed';
  const auth = input.authSchema && input.authRuntime ? 'verified' : 'failed';
  const storage = input.storageSchema && input.storageRuntime && input.files ? 'verified' : 'failed';
  const application = input.applicationRuntime
    ? 'verified'
    : 'blocked_deferred_to_aws';
  const full =
    backupIntegrity === 'verified' &&
    database === 'verified' &&
    auth === 'verified' &&
    storage === 'verified' &&
    application === 'verified'
      ? 'verified'
      : 'failed';
  return {
    backup_integrity: backupIntegrity,
    database_restore: database,
    auth_restore: auth,
    storage_restore: storage,
    application_restore: application,
    full_recovery: full,
  };
}

export async function probeRestoreRuntime(endpoints = {}, fetchImpl = fetch) {
  const gotrue = String(endpoints.gotrue ?? '').replace(/\/$/, '');
  const storage = String(endpoints.storage ?? '').replace(/\/$/, '');
  const result = {
    gotrue_health: false,
    storage_health: false,
    rls_probe: false,
    file_open: false,
    mfa_table: false,
  };
  if (gotrue) {
    try {
      const res = await fetchImpl(`${gotrue}/health`);
      result.gotrue_health = res.ok;
    } catch {
      result.gotrue_health = false;
    }
  }
  if (storage) {
    try {
      const res = await fetchImpl(`${storage}/status`);
      result.storage_health = res.ok;
    } catch {
      result.storage_health = false;
    }
  }
  if (typeof endpoints.rlsProbe === 'function') {
    result.rls_probe = Boolean(await endpoints.rlsProbe());
  }
  if (typeof endpoints.fileOpen === 'function') {
    result.file_open = Boolean(await endpoints.fileOpen());
  }
  if (typeof endpoints.mfaTable === 'function') {
    result.mfa_table = Boolean(await endpoints.mfaTable());
  }
  return result;
}
