import { completenessGaps, restoreVerificationNotRun } from './backup-contract.mjs';
import { BACKUP_CONTRACT_VERSION, PRODUCTION_REF } from './constants.mjs';

export const RESTORE_TARGET_KINDS = Object.freeze([
  'isolated-local',
  'new-supabase-project',
  'self-hosted-supabase',
  'aws-rds',
  'plain-postgres',
]);

export function completenessFrom(inventory) {
  const policies = Number(inventory.queries.public_policies);
  const aclBytes = Number(inventory.globals?.roles_sql_bytes || 0);
  return {
    public_dump: Boolean(
      inventory.schemas?.public && inventory.schemas.public.dump_bytes > 0 && inventory.schemas.public.dump_exit_code === 0,
    ),
    auth_dump: Boolean(
      inventory.schemas?.auth && inventory.schemas.auth.dump_bytes > 0 && inventory.schemas.auth.dump_exit_code === 0,
    ),
    storage_dump: Boolean(
      inventory.schemas?.storage && inventory.schemas.storage.dump_bytes > 0 && inventory.schemas.storage.dump_exit_code === 0,
    ),
    realtime_dump: inventory.schemas?.realtime
      ? Boolean(inventory.schemas.realtime.dump_bytes > 0 && inventory.schemas.realtime.dump_exit_code === 0)
      : true,
    secrets_key_present: true,
    storage_file_count_matches_objects: Boolean(inventory.consistency?.ok),
    rls_policies_present: Number.isFinite(policies) && policies > 0,
    roles_catalog_present: aclBytes > 0,
    jwt_secret_present: Boolean(inventory.secrets_envelope?.present?.includes?.('SUPABASE_JWT_SECRET')),
  };
}

export function buildRestoreCapabilities(inventory) {
  const complete = completenessFrom(inventory);
  return {
    source_profile: 'production-supabase',
    auth: {
      kind: 'gotrue-schema',
      mfa: true,
      dump_present: complete.auth_dump,
      jwt_in_envelope: complete.jwt_secret_present,
    },
    storage: {
      kind: 'supabase-storage-api',
      schema_dump: complete.storage_dump,
      files_match_objects: complete.storage_file_count_matches_objects,
    },
    rls: { policies_in_schema_sql: complete.rls_policies_present },
    roles_and_acl: {
      roles_sql: complete.roles_catalog_present,
      dump_includes_acl_and_owner: true,
      role_passwords_included: false,
      note: 'Role passwords are not readable without superuser. Isolated restore creates NOLOGIN stand-ins for ownership/ACL.',
    },
    restore_targets: {
      'isolated-local': { allowed: true, complete_stack_required: true },
      'new-supabase-project': {
        allowed: true,
        requires: ['gotrue', 'postgrest', 'storage-api', 'jwt-secret'],
      },
      'self-hosted-supabase': {
        allowed: true,
        requires: ['gotrue', 'postgrest', 'storage-api', 'jwt-secret'],
      },
      'aws-selfhosted-supabase': {
        allowed: true,
        requires: ['gotrue', 'postgrest', 'storage-api', 'postgresql-17', 'jwt-secret-or-relogin'],
        note: 'RDS-only is not this profile. Auth/MFA/Storage/PostgREST must run with PostgreSQL.',
      },
      'aws-rds': {
        allowed: false,
        reason: 'RDS is not GoTrue/PostgREST/Storage. Preflight must fail before restore.',
      },
      'plain-postgres': {
        allowed: false,
        reason: 'PostgreSQL data alone is not a complete NodexPro restore.',
      },
    },
  };
}

export function postgresOnlyRestoreIsComplete() {
  return false;
}

export function buildManifest(inventory) {
  const envelope = inventory.secrets_envelope || {};
  return {
    created_at_local: inventory.created_at_local,
    source_project_ref: PRODUCTION_REF,
    source_profile: 'production-supabase',
    restore: 'NEVER restore these files into production ttysmceteiknzputejvc. Use isolated-local restore only.',
    backup_contract_version: inventory.backup_contract_version ?? BACKUP_CONTRACT_VERSION,
    completeness: completenessFrom(inventory),
    completeness_gaps: completenessGaps(inventory),
    storage_consistency: inventory.consistency
      ? {
          ok: inventory.consistency.ok === true,
          snapshot_ok: inventory.consistency.snapshot_ok === true,
          catalog_match: inventory.consistency.catalog_match === true,
          content_match: inventory.consistency.content_match === true,
          live_catalog_match: inventory.consistency.live_catalog_match === true,
          document_refs_match: inventory.consistency.document_refs_match === true,
          count_only_is_sufficient: false,
          content_mismatch_count: Number(inventory.consistency.content_mismatch_count ?? 0),
          missing_file_count: Number(inventory.consistency.missing_file_count ?? 0),
          skipped_downloads: Number(inventory.consistency.skipped_downloads ?? 0),
        }
      : undefined,
    secret_classes: envelope.classes
      ? {
          decrypt_required_missing: envelope.classes.required_decrypt_missing,
          jwt_replaceable: envelope.classes.jwt_replaceable,
          present_names: envelope.present || [],
          missing_names: envelope.missing || [],
        }
      : undefined,
    discovery: inventory.discovery
      ? {
          dumpable: inventory.discovery.dumpable,
          application: inventory.discovery.application,
          undumped: inventory.discovery.undumped,
        }
      : undefined,
    restore_verification: restoreVerificationNotRun(null),
    restore_capabilities: buildRestoreCapabilities(inventory),
    extensions: inventory.extensions ?? [],
    pg_version: inventory.pg_version ?? null,
    dump_role: inventory.dump_role ?? null,
    component_versions: {
      pg_dump: inventory.pg_dump_version ?? '17',
      archive_format: 'nxb1',
      backup_contract: inventory.backup_contract_version ?? BACKUP_CONTRACT_VERSION,
    },
    checksums: inventory.checksums ?? checksumsFromInventory(inventory),
  };
}

export function checksumsFromInventory(inventory) {
  const dumps = {};
  for (const [name, row] of Object.entries(inventory.schemas || {})) {
    if (row?.dump_sha256) dumps[`${name}.dump`] = row.dump_sha256;
    if (row?.schema_sql_sha256) dumps[`${name}.schema.sql`] = row.schema_sql_sha256;
  }
  const storage_files = {};
  for (const file of inventory.copied_files || []) {
    const bucket = String(file?.bucket ?? '').trim();
    const name = String(file?.name ?? '').trim();
    const sha = String(file?.sha256 ?? '').trim();
    if (bucket && name && sha) storage_files[`${bucket}/${name}`] = sha;
  }
  return {
    snapshot_fingerprint: inventory.snapshot_fingerprint ?? null,
    dumps,
    storage_files,
  };
}
