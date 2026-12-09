/**
 * Same dump flags and NXB1 packing as Windows Create-FullLogicalBackup.ps1 / Pack-DrKit.ps1.
 * Not a second archive format. Restore remains Restore-IsolatedLocal.ps1 on Windows.
 */
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { protectNxFile, sha256Hex, unprotectNxBuffer, verifyNxHmac } from './nxb1.mjs';
import { withRetry } from './retry.mjs';

export const PRODUCTION_REF = 'ttysmceteiknzputejvc';
export const PG_DUMP_ARGS = ['--no-password', '-Fc', '--no-owner', '--no-acl', '--role=postgres'];
export const KNOWN_SCHEMAS = ['public', 'auth', 'storage', 'vault', 'extensions', 'realtime', 'graphql_public', 'net', 'cron'];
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

function stampNow(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}_${pad(now.getUTCHours())}-${pad(now.getUTCMinutes())}`;
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      cwd: options.cwd,
      stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    if (child.stdout) child.stdout.on('data', (chunk) => stdout.push(chunk));
    if (child.stderr) child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
  });
}

export function assertProductionPgHost(host) {
  const value = String(host ?? '');
  if (!value.includes('supabase.com')) throw new Error('Refusing unexpected dump host.');
  if (!value.includes(PRODUCTION_REF)) throw new Error('Dump host is not the production project.');
  if (/kabefnmcyhughnyvoxiw|jgxezhjctrgfbmmkqqhn/.test(value)) {
    throw new Error('Resolved secrets refused: a value belongs to a non-production project.');
  }
}

export function pgEnvFromProcess(env = process.env) {
  const url = String(env.BACKUP_DATABASE_URL ?? env.DATABASE_URL ?? '').trim();
  if (url.startsWith('postgres')) {
    const parsed = new URL(url);
    const host = decodeURIComponent(parsed.hostname);
    assertProductionPgHost(host);
    return {
      PGHOST: host,
      PGPORT: parsed.port || '5432',
      PGUSER: decodeURIComponent(parsed.username),
      PGPASSWORD: decodeURIComponent(parsed.password),
      PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, '') || 'postgres'),
      PGSSLMODE: 'require',
    };
  }
  const host = String(env.PGHOST ?? '').trim();
  assertProductionPgHost(host);
  return {
    PGHOST: host,
    PGPORT: String(env.PGPORT ?? '5432'),
    PGUSER: String(env.PGUSER ?? 'postgres'),
    PGPASSWORD: String(env.PGPASSWORD ?? ''),
    PGDATABASE: String(env.PGDATABASE ?? 'postgres'),
    PGSSLMODE: 'require',
  };
}

async function psqlCount(pgEnv, sql) {
  const out = await runCommand('psql', ['--no-password', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    env: { ...process.env, ...pgEnv },
  });
  if (out.code !== 0) return 'error';
  const first = out.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return first || 'error';
}

async function dumpSchema(workDir, pgEnv, schema) {
  const file = join(workDir, `${schema}.dump`);
  const sqlFile = join(workDir, `${schema}.schema.sql`);
  const dump = await withRetry(async () => {
    const result = await runCommand('pg_dump', [...PG_DUMP_ARGS, '-n', schema, '-f', file], {
      env: { ...process.env, ...pgEnv },
    });
    const size = await fileSize(file);
    if (result.code !== 0 || size <= 0) throw new Error(`pg_dump ${schema} exit ${result.code}`);
    return { code: 0, size };
  });
  const sql = await runCommand(
    'pg_dump',
    ['--no-password', '-Fp', '--schema-only', '--role=postgres', '-n', schema, '-f', sqlFile],
    { env: { ...process.env, ...pgEnv } },
  );
  const sqlSize = await fileSize(sqlFile);
  let sqlPolicies = 0;
  if (sqlSize > 0) {
    const text = await readFile(sqlFile, 'utf8');
    sqlPolicies = (text.match(/^CREATE POLICY/gm) || []).length;
  }
  return {
    dump_exit_code: dump.code,
    dump_bytes: dump.size,
    schema_sql_exit_code: sql.code,
    schema_sql_bytes: sqlSize,
    schema_sql_create_policy: sqlPolicies,
  };
}

async function fileSize(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

async function copyStorage(workDir, env) {
  const url = String(env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '');
  if (!url.includes(PRODUCTION_REF) || !key) throw new Error('Storage credentials not resolved for production.');
  const destRoot = join(workDir, 'storage-objects');
  await mkdir(destRoot, { recursive: true });
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  const bucketsRaw = String(env.BACKUP_STORAGE_BUCKETS ?? 'client-files,document-files,organization-assets,income-documents');
  const buckets = bucketsRaw.split(',').map((name) => name.trim()).filter(Boolean);
  const result = {};
  let files = 0;
  for (const bucket of buckets) {
    const copied = await copyBucket(url, headers, bucket, join(destRoot, bucket), '');
    result[bucket] = copied;
    files += copied.files;
  }
  return { result, files };
}

async function copyBucket(base, headers, bucket, localDir, prefix) {
  await mkdir(localDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  let offset = 0;
  while (true) {
    const res = await fetch(`${base}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) return { exit_code: 1, files: 0, bytes: 0 };
    const page = await res.json();
    const items = Array.isArray(page) ? page : [];
    if (items.length === 0) break;
    for (const item of items) {
      if (!item?.name) continue;
      const child = prefix ? `${prefix}${item.name}` : item.name;
      if (item.id == null) {
        const sub = await copyBucket(base, headers, bucket, join(localDir, item.name), `${child}/`);
        files += sub.files;
        bytes += sub.bytes;
      } else {
        const encoded = child.split('/').map(encodeURIComponent).join('/');
        const fileRes = await fetch(`${base}/storage/v1/object/${bucket}/${encoded}`, { headers });
        if (!fileRes.ok) continue;
        const buf = Buffer.from(await fileRes.arrayBuffer());
        await writeFile(join(localDir, item.name), buf);
        files += 1;
        bytes += buf.length;
      }
    }
    offset += items.length;
    if (items.length < 100) break;
  }
  return { exit_code: 0, files, bytes };
}

async function writeSecretsEnvelope(workDir, key, env) {
  const present = [];
  const missing = [];
  const lines = ['# NodexPro restore secrets envelope. Production project only. Do not commit. Do not print.'];
  for (const name of SECRET_NAMES) {
    const value = String(env[name] ?? '').trim();
    if (value) {
      present.push(name);
      lines.push(`${name}=${value}`);
    } else {
      missing.push(name);
    }
  }
  const plain = join(workDir, 'runtime-secrets.env');
  const out = join(workDir, 'runtime-secrets.env.aes');
  await writeFile(plain, `${lines.join('\n')}\n`, 'utf8');
  await protectNxFile(plain, out, key);
  await rm(plain, { force: true });
  return { present, missing, encrypted_file: 'runtime-secrets.env.aes' };
}

async function tarDirectory(parent, name, outFile) {
  const result = await runCommand('tar', ['-cf', outFile, name], { cwd: parent });
  if (result.code !== 0) throw new Error('tar failed');
}

async function gitBundle(outFile, env) {
  const token = String(env.BACKUP_GIT_TOKEN ?? '').trim();
  const repo = String(env.BACKUP_GIT_REPO ?? '').trim();
  if (!token || !repo) throw new Error('git bundle skipped: BACKUP_GIT_TOKEN or BACKUP_GIT_REPO missing');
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
    errors: [],
    warnings: [],
  };

  if (dryRun) {
    await writeFile(join(workDir, 'public.dump'), 'dry-public');
    await writeFile(join(workDir, 'auth.dump'), 'dry-auth');
    await writeFile(join(workDir, 'storage.dump'), 'dry-storage');
    await writeFile(join(workDir, 'public.schema.sql'), 'CREATE POLICY dry ON public.users USING (true);\n');
    await mkdir(join(workDir, 'storage-objects', 'client-files'), { recursive: true });
    await writeFile(join(workDir, 'storage-objects', 'client-files', 'sample.txt'), 'dry');
    inventory.schemas.public = { dump_exit_code: 0, dump_bytes: 10, schema_sql_create_policy: 1 };
    inventory.schemas.auth = { dump_exit_code: 0, dump_bytes: 8 };
    inventory.schemas.storage = { dump_exit_code: 0, dump_bytes: 11 };
    inventory.queries.public_users = '1';
    inventory.queries.auth_users = '1';
    inventory.queries.storage_objects = '1';
    inventory.storage_copy['client-files'] = { exit_code: 0, files: 1, bytes: 3 };
  } else {
    const pgEnv = pgEnvFromProcess(env);
    const namespaces = await psqlCount(
      pgEnv,
      "select string_agg(nspname, ',' order by nspname) from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema';",
    );
    inventory.queries.namespaces = namespaces;
    const present = String(namespaces)
      .split(',')
      .map((name) => name.trim())
      .filter((name) => KNOWN_SCHEMAS.includes(name));
    const ordered = ['public', 'auth', 'storage', 'vault'].filter((name) => present.includes(name) || present.length === 0);
    for (const extra of present) {
      if (!ordered.includes(extra)) ordered.push(extra);
    }
    for (const schema of ordered.length ? ordered : ['public', 'auth', 'storage', 'vault']) {
      try {
        inventory.schemas[schema] = await dumpSchema(workDir, pgEnv, schema);
      } catch (error) {
        inventory.errors.push(`dump ${schema} failed`);
        inventory.schemas[schema] = { dump_exit_code: 1, dump_bytes: 0 };
      }
    }
    const queries = {
      public_users: 'set role postgres; select count(*)::int from public.users;',
      auth_users: 'set role postgres; select count(*)::int from auth.users;',
      storage_objects: 'set role postgres; select count(*)::int from storage.objects;',
      storage_bucket_names: "set role postgres; select string_agg(name, ',' order by name) from storage.buckets;",
      public_policies: "set role postgres; select count(*)::int from pg_policies where schemaname='public';",
    };
    for (const [key, sql] of Object.entries(queries)) {
      inventory.queries[key] = await psqlCount(pgEnv, sql);
    }
    try {
      const copied = await copyStorage(workDir, env);
      inventory.storage_copy = copied.result;
    } catch (error) {
      inventory.warnings.push('storage copy failed');
    }
  }

  inventory.secrets_envelope = await writeSecretsEnvelope(workDir, key, env);
  await writeFile(join(workDir, 'inventory.json'), JSON.stringify(inventory, null, 2));
  await writeFile(
    join(workDir, 'MANIFEST.json'),
    JSON.stringify(
      {
        created_at_local: inventory.created_at_local,
        source_project_ref: PRODUCTION_REF,
        restore: 'NEVER restore these files into production ttysmceteiknzputejvc. Use Restore-IsolatedLocal.ps1.',
        completeness: completenessFrom(inventory),
      },
      null,
      2,
    ),
  );

  const tarPath = join(workRoot, `${workName}.tar`);
  await tarDirectory(workRoot, workName, tarPath);
  const nxb1Path = join(workRoot, `${workName}.tar.nxb1`);
  await protectNxFile(tarPath, nxb1Path, key);
  await rm(tarPath, { force: true });
  const archive = await readFile(nxb1Path);
  if (!verifyNxHmac(archive, key)) throw new Error('Local HMAC verification failed after encrypt.');
  return {
    workName,
    workDir,
    archivePath: nxb1Path,
    archiveBytes: archive.length,
    archiveSha256: sha256Hex(archive),
    archiveBuf: archive,
    inventory,
    completeness: completenessFrom(inventory),
  };
}

function completenessFrom(inventory) {
  const copiedFiles = Object.values(inventory.storage_copy || {}).reduce((sum, row) => sum + Number(row.files || 0), 0);
  const storageObjects = Number(inventory.queries.storage_objects);
  return {
    public_dump: Boolean(inventory.schemas.public && inventory.schemas.public.dump_bytes > 0 && inventory.schemas.public.dump_exit_code === 0),
    auth_dump: Boolean(inventory.schemas.auth && inventory.schemas.auth.dump_bytes > 0 && inventory.schemas.auth.dump_exit_code === 0),
    storage_dump: Boolean(inventory.schemas.storage && inventory.schemas.storage.dump_bytes > 0 && inventory.schemas.storage.dump_exit_code === 0),
    secrets_key_present: true,
    storage_file_count_matches_objects: Number.isFinite(storageObjects) && copiedFiles === storageObjects && copiedFiles > 0,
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
    `NodexPro disaster-recovery kit\nCreated: ${new Date().toISOString()}\nProduction project: ${PRODUCTION_REF}\nNEVER restore into production.\nDecrypt with Windows Restore-IsolatedLocal.ps1 and the offline backup.key.\n`,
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
    await writeFile(join(stage, 'GIT-BUNDLE-MISSING.txt'), 'git bundle was not created. BACKUP_GIT_TOKEN/BACKUP_GIT_REPO required.\n');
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

export function engineStatusFrom(components) {
  const required = [
    components.postgres,
    components.auth,
    components.storage_schema,
    components.storage_files,
    components.git_bundle,
    components.secrets_envelope,
    components.logical_archive_verified,
    components.r2_verified,
  ];
  const trueCount = required.filter(Boolean).length;
  if (trueCount === required.length) return 'COMPLETE';
  if (trueCount === 0 || !components.postgres) return 'FAILED';
  return 'PARTIAL';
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
  };
}

export { mkdir };
