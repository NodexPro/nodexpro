/**
 * Backup Core facade. Dump flags keep ACL and owners.
 * Restore remains isolated-local; never production.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countStorageObjects, dumpPostgresSchemas, readStorageCatalog } from './adapters/database/supabase.mjs';
import { catalogFingerprint, evaluateBackupConsistency } from './core/consistency.mjs';
import { writeSecretsEnvelope } from './adapters/infra/secrets-envelope.mjs';
import { copyProductionStorage } from './adapters/storage/supabase-storage.mjs';
import {
  componentsFromInventory,
  restoreVerificationNotRun,
} from './core/backup-contract.mjs';
import {
  ALLOWED_DIRECT_USERS,
  ALLOWED_GIT_REPO,
  ALLOWED_POOLER_USERS,
  ALLOWED_R2_BUCKET,
  BACKUP_CONTRACT_VERSION,
  BACKUP_ROLE,
  BLOCKED_PROJECT_REFS,
  KNOWN_SCHEMAS,
  PG_DUMP_ARGS,
  PRODUCTION_REF,
  SECRET_NAMES,
  SESSION_POOLER_PORT,
} from './core/constants.mjs';
import { emitStage } from './core/log.mjs';
import { buildManifest, completenessFrom } from './core/manifest.mjs';
import { runCommand } from './core/process.mjs';
import {
  assertCloudPgTarget,
  assertGitRepo,
  assertProductionPgHost,
  assertR2Endpoint,
  pgEnvFromProcess,
} from './core/profiles.mjs';
import { protectNxFile, sha256Hex, unprotectNxBuffer, verifyNxHmac } from './nxb1.mjs';

export {
  ALLOWED_DIRECT_USERS,
  ALLOWED_GIT_REPO,
  ALLOWED_POOLER_USERS,
  ALLOWED_R2_BUCKET,
  BACKUP_ROLE,
  BLOCKED_PROJECT_REFS,
  KNOWN_SCHEMAS,
  PG_DUMP_ARGS,
  PRODUCTION_REF,
  SECRET_NAMES,
  SESSION_POOLER_PORT,
  BACKUP_CONTRACT_VERSION,
};
export { assertCloudPgTarget, assertGitRepo, assertProductionPgHost, assertR2Endpoint, pgEnvFromProcess };
export { completenessFrom, componentsFromInventory, restoreVerificationNotRun };

function stampNow(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}_${pad(
    now.getUTCHours(),
  )}-${pad(now.getUTCMinutes())}`;
}

async function tarDirectory(parent, name, outFile) {
  const result = await runCommand('tar', ['-cf', outFile, name], { cwd: parent });
  if (result.code !== 0) throw new Error('tar failed');
}

async function gitBundle(outFile, env) {
  const token = String(env.BACKUP_GIT_TOKEN ?? '').trim();
  const repo = String(env.BACKUP_GIT_REPO ?? '').trim();
  if (!token || !repo) throw new Error('git bundle skipped: BACKUP_GIT_TOKEN or BACKUP_GIT_REPO missing');
  assertGitRepo(repo);
  const dir = await mkdtemp(join(tmpdir(), 'nx-git-'));
  try {
    const url = repo.replace('https://', `https://x-access-token:${token}@`);
    const clone = await runCommand('git', ['clone', '--mirror', url, dir]);
    if (clone.code !== 0) throw new Error('git clone --mirror failed');
    const bundle = await runCommand('git', ['bundle', 'create', outFile, '--all'], { cwd: dir });
    if (bundle.code !== 0) throw new Error('git bundle create failed');
    const verify = await runCommand('git', ['bundle', 'verify', outFile], { cwd: dir });
    if (verify.code !== 0) throw new Error('git bundle verify failed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function wipeDir(path) {
  await rm(path, { recursive: true, force: true });
}

export async function createLogicalArchive(input) {
  const { workRoot, key, env, dryRun } = input;
  const stamp = stampNow(input.now);
  const workName = `NodexPro_FullLogical_${stamp}`;
  const workDir = join(workRoot, workName);
  emitStage(input, 'STAGE=logical.start');
  await mkdir(workDir, { recursive: true });
  const inventory = {
    created_at_local: new Date().toISOString(),
    source_project_ref: PRODUCTION_REF,
    dump_host_kind: 'supabase_session_pooler',
    pg_dump_version: '17',
    work_dir: workDir,
    schemas: {},
    queries: {},
    storage_copy: {},
    secrets_envelope: {},
    globals: {},
    extensions: [],
    errors: [],
    warnings: [],
  };

  if (dryRun) {
    await writeFile(join(workDir, 'public.dump'), 'dry-public');
    await writeFile(join(workDir, 'auth.dump'), 'dry-auth');
    await writeFile(join(workDir, 'storage.dump'), 'dry-storage');
    await writeFile(
      join(workDir, 'public.schema.sql'),
      'CREATE POLICY dry ON public.users USING (true);\nGRANT SELECT ON TABLE public.users TO authenticated;\nALTER TABLE public.users OWNER TO postgres;\n',
    );
    await writeFile(
      join(workDir, 'roles.sql'),
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION; END IF; END $$;\n`,
    );
    await writeFile(join(workDir, 'extensions.json'), '[{"name":"pgcrypto","version":"1.3"}]\n');
    await mkdir(join(workDir, 'storage-objects', 'client-files'), { recursive: true });
    await writeFile(join(workDir, 'storage-objects', 'client-files', 'sample.txt'), 'dry');
    inventory.schemas.public = {
      dump_exit_code: 0,
      dump_bytes: 10,
      schema_sql_create_policy: 1,
      schema_sql_grants: 1,
      schema_sql_owners: 1,
    };
    inventory.schemas.auth = { dump_exit_code: 0, dump_bytes: 8 };
    inventory.schemas.storage = { dump_exit_code: 0, dump_bytes: 11 };
    inventory.queries.public_users = '1';
    inventory.queries.auth_users = '1';
    inventory.queries.auth_identities = '1';
    inventory.queries.auth_mfa_factors = '0';
    inventory.queries.storage_objects = '1';
    inventory.queries.storage_objects_after = '1';
    inventory.queries.storage_bucket_names = 'client-files';
    inventory.queries.public_policies = '1';
    inventory.storage_copy['client-files'] = { exit_code: 0, files: 1, bytes: 3, skipped: 0 };
    inventory.consistency = {
      ok: true,
      snapshot_ok: true,
      catalog_match: true,
      content_match: true,
      live_catalog_match: true,
      document_refs_match: true,
      count_only_is_sufficient: false,
    };
    inventory.discovery = {
      present: ['public', 'auth', 'storage'],
      dumpable: ['public', 'auth', 'storage'],
      application: [],
      skipped_system: [],
      undumped: [],
    };
    inventory.globals = { roles_sql_bytes: 120, extensions: [{ name: 'pgcrypto', version: '1.3' }], pg_version: '17' };
    inventory.extensions = inventory.globals.extensions;
    inventory.pg_version = inventory.globals.pg_version;
    inventory.dump_role = BACKUP_ROLE;
  } else {
    const pgEnv = input.pgEnv || pgEnvFromProcess(env);
    if (!input.pgEnv) assertCloudPgTarget(pgEnv);
    inventory.dump_host_kind = pgEnv.dump_host_kind || inventory.dump_host_kind;
    inventory.dump_role = pgEnv.PGUSER;
    emitStage(input, 'STAGE=dump.start');
    const dumped = await dumpPostgresSchemas(workDir, pgEnv, input);
    inventory.schemas = dumped.schemas;
    inventory.queries = dumped.queries;
    inventory.globals = dumped.globals;
    inventory.extensions = dumped.extensions;
    inventory.pg_version = dumped.pg_version;
    inventory.dump_role = dumped.dump_role || pgEnv.PGUSER;
    inventory.dump_identity = dumped.dump_identity;
    inventory.discovery = dumped.discovery;
    inventory.missing_privileges = dumped.missing_privileges;
    inventory.snapshot_id = dumped.snapshot_id;
    inventory.snapshot_catalog = dumped.snapshot_catalog;
    inventory.snapshot_fingerprint = dumped.snapshot_fingerprint;
    inventory.snapshot_error = dumped.snapshot_error;
    inventory.document_refs = dumped.document_refs;
    inventory.document_refs_error = dumped.document_refs_error;
    inventory.errors.push(...(dumped.errors || []));
    if (dumped.preflight_blocked) {
      throw new Error(dumped.errors[0] || 'Dump preflight blocked: missing dump privileges');
    }
    emitStage(input, 'STAGE=storage.copy');
    try {
      const copied = await copyProductionStorage(workDir, env, {
        dbBucketNames: inventory.queries.storage_bucket_names,
      });
      inventory.storage_copy = copied.result;
      inventory.storage_discovery = copied.discovery;
      inventory.copied_files = copied.objects || [];
      emitStage(input, `STAGE=storage.copy.done files=${copied.files}`);
    } catch {
      inventory.warnings.push('storage copy failed');
      inventory.storage_discovery = { api_list_failed: true };
      inventory.copied_files = [];
      emitStage(input, 'STAGE=storage.copy.done files=0');
    }
    try {
      inventory.queries.storage_objects_after = await countStorageObjects(pgEnv);
    } catch {
      inventory.queries.storage_objects_after = inventory.queries.storage_objects;
      inventory.warnings.push('storage object recount failed');
    }
    let liveCatalog = [];
    try {
      liveCatalog = await readStorageCatalog(pgEnv);
    } catch {
      // Fail-closed: empty live catalog cannot match a real snapshot fingerprint.
      liveCatalog = [];
      inventory.warnings.push('live storage catalog read failed');
    }
    const skippedDownloads = Object.values(inventory.storage_copy || {}).reduce(
      (sum, row) => sum + Number(row.skipped || 0),
      0,
    );
    inventory.consistency = evaluateBackupConsistency({
      snapshot_id: inventory.snapshot_id,
      snapshot_error: inventory.snapshot_error === true,
      snapshot_catalog: inventory.snapshot_catalog || [],
      snapshot_fingerprint: inventory.snapshot_fingerprint,
      live_fingerprint: catalogFingerprint(liveCatalog),
      copied_files: inventory.copied_files || [],
      document_refs: inventory.document_refs || [],
      document_refs_error: inventory.document_refs_error === true,
      skipped_downloads: skippedDownloads,
      objects_before: inventory.queries.storage_objects,
      objects_after: inventory.queries.storage_objects_after,
      copied_count: Object.values(inventory.storage_copy || {}).reduce(
        (sum, row) => sum + Number(row.files || 0),
        0,
      ),
      storage_copy_failed: inventory.storage_discovery?.api_list_failed === true,
    });
  }

  emitStage(input, 'STAGE=logical.envelope');
  inventory.secrets_envelope = await writeSecretsEnvelope(workDir, key, env);
  inventory.backup_contract_version = BACKUP_CONTRACT_VERSION;
  const manifest = buildManifest(inventory);
  await writeFile(join(workDir, 'inventory.json'), JSON.stringify(inventory, null, 2));
  await writeFile(join(workDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 2));
  emitStage(input, 'STAGE=logical.encrypt');

  const tarPath = join(workRoot, `${workName}.tar`);
  await tarDirectory(workRoot, workName, tarPath);
  const nxb1Path = join(workRoot, `${workName}.tar.nxb1`);
  await protectNxFile(tarPath, nxb1Path, key);
  await rm(tarPath, { force: true });
  const archive = await readFile(nxb1Path);
  if (!verifyNxHmac(archive, key)) throw new Error('Local HMAC verification failed after encrypt.');
  emitStage(input, `STAGE=logical.done bytes=${archive.length} hmac=ok`);
  return {
    workName,
    workDir,
    archivePath: nxb1Path,
    archiveBytes: archive.length,
    archiveSha256: sha256Hex(archive),
    archiveBuf: archive,
    inventory,
    completeness: completenessFrom(inventory),
    manifest,
  };
}

export async function createDrKitArchive(input) {
  const { workRoot, key, logicalDir, env, dryRun } = input;
  const stamp = stampNow(input.now);
  const stageName = `NodexPro_DR_Kit_${stamp}`;
  const stage = join(workRoot, stageName);
  await mkdir(join(stage, 'data'), { recursive: true });
  await mkdir(join(stage, 'scripts'), { recursive: true });
  await cp(logicalDir, join(stage, 'data'), { recursive: true });
  await writeFile(
    join(stage, 'KIT-README.txt'),
    `NodexPro disaster-recovery kit\nCreated: ${new Date().toISOString()}\nProduction project: ${PRODUCTION_REF}\nNEVER restore into production.\nIsolated restore must verify Auth, MFA, Storage files, and RLS. PostgreSQL-only is PARTIAL.\n`,
  );
  const bundle = join(stage, 'nodexpro-git-full-history.bundle');
  let gitOk = false;
  try {
    if (dryRun) {
      await writeFile(bundle, 'dry-git-bundle');
      gitOk = true;
    } else {
      await gitBundle(bundle, env);
      gitOk = true;
    }
  } catch {
    await writeFile(
      join(stage, 'GIT-BUNDLE-MISSING.txt'),
      'git bundle was not created. BACKUP_GIT_TOKEN/BACKUP_GIT_REPO required.\n',
    );
  }
  const tarPath = join(workRoot, `${stageName}.tar`);
  await tarDirectory(workRoot, stageName, tarPath);
  const nxb1Path = join(workRoot, `${stageName}.tar.nxb1`);
  await protectNxFile(tarPath, nxb1Path, key);
  await rm(tarPath, { force: true });
  const buf = await readFile(nxb1Path);
  if (!verifyNxHmac(buf, key)) throw new Error('DR kit HMAC verification failed after encrypt.');
  return {
    kitName: `${stageName}.tar.nxb1`,
    kitPath: nxb1Path,
    kitBytes: buf.length,
    kitSha256: sha256Hex(buf),
    kitBuf: buf,
    gitOk,
    stage,
  };
}

/** Completeness of dump/files/git/secrets. Not HMAC. contract_version >= 2 adds discovery/secrets/consistency. */
export function engineStatusFrom(components) {
  const version = Number(components.contract_version ?? 1);
  const required = [
    components.postgres,
    components.auth,
    components.storage_schema,
    components.storage_files,
    components.git_bundle,
    components.secrets_envelope,
    components.realtime !== false,
  ];
  if (version >= 2) {
    required.push(
      components.required_secrets === true,
      components.discovered_schemas === true,
      components.storage_buckets === true,
      components.no_unsupported === true,
      components.consistency === true,
      components.mfa_decrypt !== false,
    );
  }
  const trueCount = required.filter(Boolean).length;
  if (trueCount === required.length) return 'COMPLETE';
  if (trueCount === 0 || !components.postgres) return 'FAILED';
  return 'PARTIAL';
}

/** Cryptographic NXB1 HMAC only. Not dump completeness. */
export function archiveIntegrityFrom({ hmac_ok, r2_hmac_ok }) {
  return hmac_ok && r2_hmac_ok ? 'verified' : 'failed';
}

/** Job STATUS: unusable archive is FAILED; otherwise completeness. */
export function jobStatusFrom({ completeness, integrity }) {
  if (integrity !== 'verified') return 'FAILED';
  return completeness;
}

export function inspectNxb1Tar(archiveBuf, key) {
  const tar = unprotectNxBuffer(archiveBuf, key);
  const text = tar.toString('binary');
  return {
    hmac_ok: true,
    has_public_dump: /public\.dump/.test(text),
    has_auth_dump: /auth\.dump/.test(text),
    has_storage_dump: /storage\.dump/.test(text),
    has_secrets_envelope: /runtime-secrets\.env\.aes/.test(text),
    has_roles_sql: /roles\.sql/.test(text),
    has_manifest: /MANIFEST\.json/.test(text),
  };
}

export { mkdir };
