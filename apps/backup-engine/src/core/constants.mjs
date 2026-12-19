/** Shared Backup Engine constants. Not business-domain truth. */

export const PRODUCTION_REF = 'ttysmceteiknzputejvc';
export const SESSION_POOLER_PORT = '5432';
export const BLOCKED_PROJECT_REFS = ['kabefnmcyhughnyvoxiw', 'jgxezhjctrgfbmmkqqhn'];
export const BACKUP_ROLE = 'nodexpro_backup';
export const ALLOWED_GIT_REPO = 'https://github.com/NodexPro/nodexpro.git';
export const ALLOWED_R2_BUCKET = 'nodexpro-backups';
export const ALLOWED_POOLER_USERS = [`postgres.${PRODUCTION_REF}`, `${BACKUP_ROLE}.${PRODUCTION_REF}`];
export const ALLOWED_DIRECT_USERS = ['postgres', `postgres.${PRODUCTION_REF}`, BACKUP_ROLE];
/** Versioned backup completeness contract. Historical archives keep their recorded status. */
export const BACKUP_CONTRACT_VERSION = 2;
export const REQUIRED_DUMP_SCHEMAS = ['public', 'auth', 'storage'];
export const PROVIDER_DUMP_SCHEMAS = [
  'vault',
  'extensions',
  'realtime',
  'graphql_public',
  'graphql',
  'net',
  'cron',
  'supabase_functions',
];
/** Compat export: required + provider-managed dump candidates. Not a closed dump filter. */
export const KNOWN_SCHEMAS = [...REQUIRED_DUMP_SCHEMAS, ...PROVIDER_DUMP_SCHEMAS];
export const NEVER_DUMP_SCHEMAS = ['pgbouncer'];
export const SYSTEM_SCHEMAS = ['information_schema'];
export const DEFAULT_STORAGE_BUCKETS = [
  'client-files',
  'document-files',
  'organization-assets',
  'income-documents',
];
/** Class 1: needed to decrypt already stored client/office data. */
export const SECRET_DECRYPT_EXISTING_DATA = [
  'CLIENT_DATA_ENCRYPTION_KEY',
  'CLIENT_DATA_ENCRYPTION_KEY_PREVIOUS',
  'SENSITIVE_ACCESS_CODE_PEPPER',
  'LEGAL_IDENTITY_HASH_SALT',
  'AI_GATEWAY_ENCRYPTION_KEY',
];
export const SECRET_DECRYPT_REQUIRED = [
  'CLIENT_DATA_ENCRYPTION_KEY',
  'SENSITIVE_ACCESS_CODE_PEPPER',
  'LEGAL_IDENTITY_HASH_SALT',
];
/** Class 2: restore accounts/MFA. Password hashes live in auth.users; JWT sessions may be replaced. */
export const SECRET_RESTORE_ACCOUNTS = ['SUPABASE_JWT_SECRET'];
/** Class 3: safe to replace on a new host after users sign in again. */
export const SECRET_REPLACEABLE_ON_NEW_INFRA = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_JWT_SECRET',
  'SUPABASE_DB_PASSWORD',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'APP_URL',
  'CORS_ALLOWED_ORIGINS',
  'PLATFORM_OWNER_EMAIL',
  'PLATFORM_OWNER_PHONE',
  'INTERNAL_CRON_SECRET',
];
export const SECRET_NAMES = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'CLIENT_DATA_ENCRYPTION_KEY',
  'CLIENT_DATA_ENCRYPTION_KEY_PREVIOUS',
  'SENSITIVE_ACCESS_CODE_PEPPER',
  'PLATFORM_OWNER_EMAIL',
  'PLATFORM_OWNER_PHONE',
  'RESEND_API_KEY',
  'INTERNAL_CRON_SECRET',
  'EMAIL_FROM',
  'APP_URL',
  'CORS_ALLOWED_ORIGINS',
  'AI_GATEWAY_ENCRYPTION_KEY',
  'SUPABASE_JWT_SECRET',
  'SUPABASE_DB_PASSWORD',
  'LEGAL_IDENTITY_HASH_SALT',
];
/** Custom format keeps ACL and owners. Backup role is not postgres; do not SET ROLE postgres. */
export const PG_DUMP_ARGS = ['--no-password', '-Fc'];
export const PG_DUMP_SCHEMA_ARGS = ['--no-password', '-Fp', '--schema-only'];
/** Isolated restore must keep owners/ACL. Never copy the weak --no-owner --no-acl path. */
export const PG_RESTORE_ARGS = ['--no-password'];
export const DIRECT_HOST = `db.${PRODUCTION_REF}.supabase.co`;
export const POOLER_HOST_RE = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;
export const SSL_REQUIRED = new Set(['require', 'verify-ca', 'verify-full']);
export const SSL_FORBIDDEN = new Set(['disable', 'allow', 'prefer']);
