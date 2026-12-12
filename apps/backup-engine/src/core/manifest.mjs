import { PRODUCTION_REF } from './constants.mjs';

export const RESTORE_TARGET_KINDS = Object.freeze([
  'isolated-local',
  'new-supabase-project',
  'self-hosted-supabase',
  'aws-rds',
  'plain-postgres',
]);

export function completenessFrom(inventory) {
  const copiedFiles = Object.values(inventory.storage_copy || {}).reduce(
    (sum, row) => sum + Number(row.files || 0),
    0,
  );
  const storageObjects = Number(inventory.queries.storage_objects);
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
    storage_file_count_matches_objects:
      Number.isFinite(storageObjects) && copiedFiles === storageObjects && copiedFiles > 0,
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
  return {
    created_at_local: inventory.created_at_local,
    source_project_ref: PRODUCTION_REF,
    source_profile: 'production-supabase',
    restore: 'NEVER restore these files into production ttysmceteiknzputejvc. Use isolated-local restore only.',
    completeness: completenessFrom(inventory),
    restore_capabilities: buildRestoreCapabilities(inventory),
    extensions: inventory.extensions ?? [],
    pg_version: inventory.pg_version ?? null,
    dump_role: inventory.dump_role ?? null,
    component_versions: {
      pg_dump: inventory.pg_dump_version ?? '17',
      archive_format: 'nxb1',
    },
    checksums: inventory.checksums ?? {},
  };
}
