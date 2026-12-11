/** Shared Backup Engine constants. Not business-domain truth. */

export const PRODUCTION_REF = 'ttysmceteiknzputejvc';
export const SESSION_POOLER_PORT = '5432';
export const BLOCKED_PROJECT_REFS = ['kabefnmcyhughnyvoxiw', 'jgxezhjctrgfbmmkqqhn'];
export const BACKUP_ROLE = 'nodexpro_backup';
export const ALLOWED_GIT_REPO = 'https://github.com/NodexPro/nodexpro.git';
export const ALLOWED_R2_BUCKET = 'nodexpro-backups';
export const ALLOWED_POOLER_USERS = [`postgres.${PRODUCTION_REF}`, `${BACKUP_ROLE}.${PRODUCTION_REF}`];
export const ALLOWED_DIRECT_USERS = ['postgres', `postgres.${PRODUCTION_REF}`, BACKUP_ROLE];
export const KNOWN_SCHEMAS = [
  'public',
  'auth',
  'storage',
  'vault',
  'extensions',
  'realtime',
  'graphql_public',
  'net',
  'cron',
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
export const DIRECT_HOST = `db.${PRODUCTION_REF}.supabase.co`;
export const POOLER_HOST_RE = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;
export const SSL_REQUIRED = new Set(['require', 'verify-ca', 'verify-full']);
export const SSL_FORBIDDEN = new Set(['disable', 'allow', 'prefer']);
