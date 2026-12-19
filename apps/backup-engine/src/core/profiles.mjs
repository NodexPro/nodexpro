/**
 * Named provider profiles. Arbitrary hosts are refused.
 * Production dump profile is exact identity, not a hostname suffix.
 */
import {
  ALLOWED_DIRECT_USERS,
  ALLOWED_GIT_REPO,
  ALLOWED_POOLER_USERS,
  ALLOWED_R2_BUCKET,
  BLOCKED_PROJECT_REFS,
  DIRECT_HOST,
  POOLER_HOST_RE,
  PRODUCTION_REF,
  SESSION_POOLER_PORT,
  SSL_FORBIDDEN,
  SSL_REQUIRED,
} from './constants.mjs';

export const PROVIDER_PROFILES = Object.freeze({
  'production-supabase': Object.freeze({
    id: 'production-supabase',
    kind: 'supabase-cloud',
    environment: 'production',
    projectRef: PRODUCTION_REF,
    dumpAllowed: true,
    restoreAllowed: false,
    database: 'postgres',
    port: SESSION_POOLER_PORT,
    tlsModes: [...SSL_REQUIRED],
    poolerUsers: [...ALLOWED_POOLER_USERS],
    directUsers: [...ALLOWED_DIRECT_USERS],
    auth: { kind: 'gotrue-schema', mfa: true },
    storage: { kind: 'supabase-storage-api' },
  }),
  'isolated-local': Object.freeze({
    id: 'isolated-local',
    kind: 'supabase-selfhost',
    environment: 'restore-lab',
    projectRef: null,
    dumpAllowed: false,
    restoreAllowed: true,
    hosts: Object.freeze(['127.0.0.1', 'localhost']),
    database: 'nodexpro_restore_drill',
    tlsModes: Object.freeze(['disable']),
    auth: { kind: 'gotrue-schema', mfa: true },
    storage: { kind: 'filesystem' },
  }),
  'aws-selfhosted-supabase': Object.freeze({
    id: 'aws-selfhosted-supabase',
    kind: 'supabase-selfhost',
    supported: true,
    dumpAllowed: false,
    restoreAllowed: true,
    environment: 'aws-restore-lab',
    auth: { kind: 'gotrue-schema', mfa: true },
    storage: { kind: 'supabase-storage-api' },
    reason:
      'Self-hosted GoTrue, PostgREST, Storage API, and PostgreSQL 17 on AWS. Not an RDS-only host.',
  }),
  'aws-rds': Object.freeze({
    id: 'aws-rds',
    kind: 'aws-rds',
    supported: false,
    dumpAllowed: false,
    restoreAllowed: false,
    reason:
      'AWS RDS is not a GoTrue/PostgREST/Storage host. auth.uid(), MFA, RLS JWT switching, and Storage API are unsupported until a self-hosted Auth stack is attached.',
  }),
  'plain-postgres': Object.freeze({
    id: 'plain-postgres',
    kind: 'postgres',
    supported: false,
    dumpAllowed: false,
    restoreAllowed: false,
    reason:
      'Plain PostgreSQL can hold dumped rows. It does not provide Auth, MFA, Storage API, or PostgREST RLS. Not a complete restore target.',
  }),
  'aws-s3': Object.freeze({
    id: 'aws-s3',
    kind: 's3',
    supported: false,
    reason: 'Object-store adapter for AWS S3 is reserved. Production archives use Cloudflare R2 EU.',
  }),
});

export function getProviderProfile(id) {
  const profile = PROVIDER_PROFILES[id];
  if (!profile) throw new Error(`Unknown provider profile: ${id}`);
  return profile;
}

export function refuseBlockedProject(text) {
  const value = String(text ?? '');
  if (BLOCKED_PROJECT_REFS.some((ref) => value.includes(ref))) {
    throw new Error('Resolved secrets refused: a value belongs to a non-production project.');
  }
}

export function decodeComponent(value) {
  try {
    return decodeURIComponent(String(value ?? '').trim());
  } catch {
    throw new Error('Refusing unexpected dump host.');
  }
}

export function normalizeSslMode(sslmode) {
  const value = String(sslmode ?? '').trim().toLowerCase();
  if (!value) return 'require';
  if (SSL_FORBIDDEN.has(value)) throw new Error('PostgreSQL dump requires SSL.');
  if (!SSL_REQUIRED.has(value)) throw new Error('PostgreSQL dump requires SSL.');
  return value;
}

function refuseTemporaryCliLogin(user) {
  if (/^cli_login_/i.test(String(user ?? ''))) {
    throw new Error('CLI login role is temporary and is not allowed for Backup Engine.');
  }
}

function sslModeFromUrl(parsed) {
  const params = parsed.searchParams;
  const sslmode = params.get('sslmode');
  const ssl = String(params.get('ssl') ?? '').trim().toLowerCase();
  if (ssl === 'false' || ssl === '0' || ssl === 'disable') throw new Error('PostgreSQL dump requires SSL.');
  return sslmode;
}

/**
 * Accept only the production direct host or session pooler (port 5432).
 * Pooler identity is an exact allowlist. cli_login_* is refused.
 */
export function assertProductionPgHost(input) {
  const conn = typeof input === 'string' || input == null ? { host: input } : input;
  const host = decodeComponent(conn.host).toLowerCase();
  const user = decodeComponent(conn.user);
  const port = String(conn.port ?? SESSION_POOLER_PORT).trim() || SESSION_POOLER_PORT;
  const sslmode = normalizeSslMode(conn.sslmode);
  refuseBlockedProject(`${host}\n${user}`);
  refuseTemporaryCliLogin(user);
  if (!host) throw new Error('Refusing unexpected dump host.');
  if (host.includes(':') || host.includes('/') || host.includes('\\') || host.includes(' ')) {
    throw new Error('Refusing unexpected dump host.');
  }
  if (port !== SESSION_POOLER_PORT) {
    throw new Error('PostgreSQL dump requires session pooler or direct port 5432.');
  }

  if (host === DIRECT_HOST) {
    if (user && !ALLOWED_DIRECT_USERS.includes(user)) {
      throw new Error('Dump host is not the production project.');
    }
    return {
      kind: 'direct',
      profile: 'production-supabase',
      host,
      user: user || 'postgres',
      port,
      sslmode,
    };
  }

  if (POOLER_HOST_RE.test(host)) {
    if (!ALLOWED_POOLER_USERS.includes(user)) {
      throw new Error('Dump host is not the production project.');
    }
    return {
      kind: 'supabase_session_pooler',
      profile: 'production-supabase',
      host,
      user,
      port,
      sslmode,
    };
  }

  throw new Error('Refusing unexpected dump host.');
}

/** Render Frankfurt is IPv4-only. Official Session pooler is the IPv4 path. */
export function assertCloudPgTarget(pgEnv) {
  if (!pgEnv || pgEnv.dump_host_kind !== 'supabase_session_pooler') {
    throw new Error(
      'Backup Engine requires Session pooler on port 5432. Direct db host is IPv6 and unreachable from Render Frankfurt.',
    );
  }
  if (!ALLOWED_POOLER_USERS.includes(String(pgEnv.PGUSER ?? ''))) {
    throw new Error('Dump host is not the production project.');
  }
  if (String(pgEnv.PGDATABASE ?? '') !== 'postgres') {
    throw new Error('Dump database must be postgres.');
  }
}

export function assertRestoreTarget(input) {
  const host = String(input?.host ?? '').trim().toLowerCase();
  const database = String(input?.database ?? '').trim();
  if (!host) throw new Error('Restore host is required.');
  if (host.includes(PRODUCTION_REF) || host.includes('supabase.co') || POOLER_HOST_RE.test(host)) {
    throw new Error('Refusing restore host that is production or a cloud dump target.');
  }
  const profile = getProviderProfile('isolated-local');
  if (!profile.hosts.includes(host)) {
    throw new Error('Restore is allowed only on 127.0.0.1 or localhost.');
  }
  if (database && database !== profile.database && database !== 'postgres') {
    throw new Error('Restore database must be the isolated drill database.');
  }
  return { profile: profile.id, host, database: database || profile.database };
}

export function assertGitRepo(repo) {
  const value = String(repo ?? '').trim().replace(/\/$/, '');
  if (!value) throw new Error('BACKUP_GIT_REPO is required for git bundle.');
  const normalized = value.toLowerCase().endsWith('.git') ? value : `${value}.git`;
  if (normalized.toLowerCase() !== ALLOWED_GIT_REPO.toLowerCase()) {
    throw new Error('BACKUP_GIT_REPO must be the production NodexPro GitHub repository.');
  }
}

export function assertR2Endpoint(endpoint, bucket) {
  let parsed;
  try {
    parsed = new URL(String(endpoint ?? '').trim());
  } catch {
    throw new Error('R2_ENDPOINT is invalid.');
  }
  if (parsed.protocol !== 'https:') throw new Error('R2_ENDPOINT must use HTTPS.');
  if (!/\.eu\.r2\.cloudflarestorage\.com$/i.test(parsed.hostname)) {
    throw new Error('R2_ENDPOINT must be the EU Cloudflare R2 endpoint.');
  }
  if (String(bucket ?? '').trim() !== ALLOWED_R2_BUCKET) {
    throw new Error('R2_BUCKET must be nodexpro-backups.');
  }
}

export function pgEnvFromProcess(env = process.env) {
  const url = String(env.BACKUP_DATABASE_URL ?? env.DATABASE_URL ?? '').trim();
  if (url.startsWith('postgres')) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('Refusing unexpected dump host.');
    }
    refuseBlockedProject(`${parsed.hostname}\n${parsed.username}\n${parsed.pathname}`);
    const host = decodeComponent(parsed.hostname);
    const user = decodeComponent(parsed.username);
    const port = parsed.port || SESSION_POOLER_PORT;
    const asserted = assertProductionPgHost({
      host,
      user,
      port,
      sslmode: sslModeFromUrl(parsed) || env.PGSSLMODE,
    });
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, '') || 'postgres');
    if (database !== 'postgres') throw new Error('Dump database must be postgres.');
    return {
      PGHOST: asserted.host,
      PGPORT: asserted.port,
      PGUSER: asserted.user,
      PGPASSWORD: decodeURIComponent(parsed.password),
      PGDATABASE: database,
      PGSSLMODE: asserted.sslmode,
      dump_host_kind: asserted.kind,
      dump_profile: asserted.profile,
    };
  }
  const asserted = assertProductionPgHost({
    host: String(env.PGHOST ?? '').trim(),
    user: String(env.PGUSER ?? 'postgres').trim(),
    port: String(env.PGPORT ?? SESSION_POOLER_PORT).trim(),
    sslmode: env.PGSSLMODE,
  });
  const database = String(env.PGDATABASE ?? 'postgres').trim() || 'postgres';
  if (database !== 'postgres') throw new Error('Dump database must be postgres.');
  return {
    PGHOST: asserted.host,
    PGPORT: asserted.port,
    PGUSER: asserted.user,
    PGPASSWORD: String(env.PGPASSWORD ?? ''),
    PGDATABASE: database,
    PGSSLMODE: asserted.sslmode,
    dump_host_kind: asserted.kind,
    dump_profile: asserted.profile,
  };
}

export function unsupportedProviderRestore(profileId) {
  const profile = getProviderProfile(profileId);
  if (profile.restoreAllowed) return { ok: true, profile };
  return {
    ok: false,
    profile: profile.id,
    reason: profile.reason || 'This provider profile is not a supported restore target.',
  };
}
