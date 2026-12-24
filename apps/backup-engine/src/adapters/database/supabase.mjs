import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { classifyNamespaces, isSafeSchemaName, missingPrivilegeSchema } from '../../core/discovery.mjs';
import {
  FILE_ASSET_COLUMNS_SQL,
  STORAGE_COLUMNS_SQL,
  catalogFingerprint,
  fileAssetRefsSelectSql,
  storageCatalogSelectSql,
} from '../../core/consistency.mjs';
import { KNOWN_SCHEMAS, PG_DUMP_ARGS, PG_DUMP_SCHEMA_ARGS, REQUIRED_DUMP_SCHEMAS } from '../../core/constants.mjs';
import { createSnapshotSession, parseJsonQuery } from './snapshot-session.mjs';
import { emitStage, sanitizeDumpStderr } from '../../core/log.mjs';
import {
  dumpClientEnv,
  fileSha256Hex,
  fileSize,
  isRetryableDumpError,
  psqlCount,
  psqlJsonQuery,
  runCommand,
  summarizeDumpError,
} from '../../core/process.mjs';
import { withRetry } from '../../retry.mjs';

const ROLES_SQL = `
select format(
  'DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = %L) THEN CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION; END IF; END $$;',
  r.rolname,
  r.rolname
)
from pg_roles r
where r.rolname !~ '^pg_'
  and r.rolname not in ('postgres', 'nodexpro_backup')
  and not r.rolsuper
order by r.rolname
`;

const EXTENSIONS_SQL = `
select coalesce(json_agg(json_build_object('name', extname, 'version', extversion) order by extname), '[]'::json)
from pg_extension
`;

const PG_VERSION_SQL = `select current_setting('server_version')`;

function dumpSchemasSqlList(schemaNames) {
  const names = (schemaNames?.length ? schemaNames : KNOWN_SCHEMAS).filter(isSafeSchemaName);
  return names.map((name) => `'${name}'`).join(',') || `'public'`;
}

const DUMP_IDENTITY_SQL = `
select json_build_object(
  'current_user', current_user::text,
  'session_user', session_user::text,
  'current_role', current_role::text,
  'setting_role', current_setting('role', true),
  'transaction_read_only', current_setting('transaction_read_only', true),
  'default_transaction_read_only', current_setting('default_transaction_read_only', true),
  'database', current_database()
)::text
`;

function dumpMissingPrivilegesSql(schemaNames) {
  const list = dumpSchemasSqlList(schemaNames);
  return `
with
dump_ns as materialized (
  select n.oid as nspoid, n.nspname
  from pg_namespace n
  where n.nspname in (${list})
),
tables as materialized (
  select c.oid, n.nspoid, n.nspname, c.relname
  from pg_class c
  join dump_ns n on n.nspoid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and c.relpersistence <> 't'
),
sequences as materialized (
  select c.oid, n.nspoid, n.nspname, c.relname
  from pg_class c
  join dump_ns n on n.nspoid = c.relnamespace
  where c.relkind = 'S'
),
types as materialized (
  select t.oid, n.nspoid, n.nspname, t.typname
  from pg_type t
  join dump_ns n on n.nspoid = t.typnamespace
  where t.typisdefined
    and (
      t.typtype in ('e', 'd')
      or (
        t.typtype = 'c'
        and exists (
          select 1 from pg_class cls
          where cls.oid = t.typrelid and cls.relkind = 'c'
        )
      )
    )
)
select coalesce(string_agg(q.item, '|' order by q.item), '')
from (
  select format('schema:%s USAGE', n.nspname) as item
  from dump_ns n
  where not has_schema_privilege(n.nspoid, 'USAGE')
  union all
  select format('table:%s.%s SELECT', t.nspname, t.relname)
  from tables t
  where has_schema_privilege(t.nspoid, 'USAGE')
    and not has_table_privilege(t.oid, 'SELECT')
  union all
  select format('sequence:%s.%s SELECT', s.nspname, s.relname)
  from sequences s
  where has_schema_privilege(s.nspoid, 'USAGE')
    and not has_sequence_privilege(s.oid, 'SELECT')
  union all
  select format('type:%s.%s USAGE', y.nspname, y.typname)
  from types y
  where has_schema_privilege(y.nspoid, 'USAGE')
    and not has_type_privilege(y.oid, 'USAGE')
) q
`;
}

const DUMP_LOCK_TARGETS_SQL = `
with tables as materialized (
  select c.oid, n.oid as nspoid, n.nspname, c.relname
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'auth', 'storage', 'realtime')
    and c.relkind in ('r', 'p')
    and c.relpersistence <> 't'
)
select coalesce(json_agg(json_build_object('schema', schema_name, 'table', table_name) order by schema_name), '[]'::json)::text
from (
  select distinct on (t.nspname)
    t.nspname as schema_name,
    t.relname as table_name
  from tables t
  where has_schema_privilege(t.nspoid, 'USAGE')
    and has_table_privilege(t.oid, 'SELECT')
  order by t.nspname, t.relname
) targets
`;

async function psqlText(pgEnv, sql) {
  const out = await runCommand('psql', ['--no-password', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    env: dumpClientEnv(pgEnv),
  });
  if (out.code !== 0) return '';
  return out.stdout;
}

const MISSING_TYPE_USAGE_SQL = `
select string_agg(format('%I.%I', n.nspname, t.typname), ', ' order by n.nspname, t.typname)
from pg_type t
join pg_namespace n on n.oid = t.typnamespace
where has_schema_privilege(n.oid, 'USAGE')
  and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast')
  and n.nspname not like 'pg_temp%'
  and n.nspname not like 'pg_toast_temp%'
  and t.typisdefined
  and (
    t.typtype in ('e', 'd')
    or (
      t.typtype = 'c'
      and exists (
        select 1
        from pg_class cls
        where cls.oid = t.typrelid
          and cls.relkind = 'c'
      )
    )
  )
  and not has_type_privilege(t.oid, 'USAGE')
`;

export async function missingTypeUsage(pgEnv) {
  const raw = (await psqlText(pgEnv, MISSING_TYPE_USAGE_SQL)).trim().split(/\r?\n/).find(Boolean) || '';
  return raw && raw !== '' ? raw : '';
}

function parseJsonText(raw, fallback) {
  try {
    return JSON.parse(String(raw || '').trim().split(/\r?\n/).find(Boolean) || '');
  } catch {
    return fallback;
  }
}

export async function dumpIdentity(pgEnv) {
  const out = await runCommand('psql', ['--no-password', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', DUMP_IDENTITY_SQL], {
    env: dumpClientEnv(pgEnv),
  });
  if (out.code !== 0) return { error: sanitizeDumpStderr(out.stderr || out.stdout || '') };
  return parseJsonText(out.stdout, {});
}

export async function dumpMissingPrivileges(pgEnv, schemaNames) {
  const out = await runCommand('psql', ['--no-password', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', dumpMissingPrivilegesSql(schemaNames)], {
    env: dumpClientEnv(pgEnv),
  });
  if (out.code !== 0) {
    const err = sanitizeDumpStderr(out.stderr || out.stdout || 'preflight privilege query failed');
    return [`preflight_sql_error:${err}`];
  }
  const raw = String(out.stdout || '').trim().split(/\r?\n/).find(Boolean) || '';
  if (!raw) return [];
  return raw.split('|').map((item) => item.trim()).filter(Boolean);
}

export async function dumpLockProbe(pgEnv) {
  const targets = parseJsonText(await psqlText(pgEnv, DUMP_LOCK_TARGETS_SQL), []);
  const results = [];
  for (const target of Array.isArray(targets) ? targets : []) {
    const schema = String(target?.schema || '');
    const table = String(target?.table || '');
    if (!schema || !table) continue;
    const sql = [
      "set default_transaction_read_only = off",
      'begin',
      "set local lock_timeout = '1s'",
      "set local statement_timeout = '2s'",
      `lock table ${JSON.stringify(schema)}.${JSON.stringify(table)} in access share mode`,
      'rollback',
    ].join('; ');
    const out = await runCommand('psql', ['--no-password', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
      env: dumpClientEnv(pgEnv),
    });
    const stderr = sanitizeDumpStderr(out.stderr || out.stdout || '');
    results.push({
      schema,
      table,
      ok: out.code === 0,
      error: out.code === 0 ? '' : stderr,
    });
  }
  return results;
}

export async function dumpReadinessPreflight(pgEnv, input = {}, options = {}) {
  const identity = await dumpIdentity(pgEnv);
  const pgUser = String(pgEnv?.PGUSER ?? '');
  emitStage(
    input,
    `STAGE=dump.identity current_user=${identity.current_user || ''} session_user=${identity.session_user || ''} current_role=${identity.current_role || ''} pguser=${pgUser} read_only=${identity.default_transaction_read_only || ''}`,
  );
  const dumpable = options.schemas?.length ? options.schemas : KNOWN_SCHEMAS;
  const required = options.requiredSchemas?.length ? options.requiredSchemas : REQUIRED_DUMP_SCHEMAS;
  const missing = [
    ...(identity.error ? [`preflight_sql_error:${identity.error}`] : []),
    ...(await dumpMissingPrivileges(pgEnv, dumpable)),
  ];
  const requiredMissing = missing.filter((item) => {
    if (item.startsWith('preflight_sql_error:')) return true;
    const schema = missingPrivilegeSchema(item);
    return required.includes(schema);
  });
  emitStage(input, `STAGE=dump.preflight missing_privileges=${missing.length} required_missing=${requiredMissing.length}`);
  for (const item of missing.slice(0, 40)) {
    emitStage(input, `STAGE=dump.preflight.missing ${item}`);
  }
  const lockResults = requiredMissing.length ? [] : await dumpLockProbe(pgEnv);
  const lockFailed = lockResults.filter((row) => !row.ok);
  for (const row of lockResults) {
    emitStage(
      input,
      `STAGE=dump.lock_probe schema=${row.schema} table=${row.table} ok=${row.ok ? '1' : '0'}${row.error ? ` ${row.error}` : ''}`,
    );
  }
  const blocked = requiredMissing.length > 0 || lockFailed.length > 0;
  if (blocked) emitStage(input, 'STAGE=dump.preflight.blocked');
  return { identity, missing, requiredMissing, lockResults, blocked };
}

export function missingTypeUsageBySchema(list) {
  const map = {};
  for (const item of String(list || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    const dot = item.indexOf('.');
    if (dot <= 0) continue;
    const schema = item.slice(0, dot).replace(/"/g, '');
    (map[schema] ||= []).push(item);
  }
  return map;
}

export async function dumpGlobals(workDir, pgEnv) {
  const rolesText = await psqlText(pgEnv, ROLES_SQL);
  const rolesFile = join(workDir, 'roles.sql');
  const header =
    '-- Isolated restore stand-in roles. NOLOGIN. No passwords. Not a pg_dumpall.\n' +
    '-- Ownership/ACL names are preserved; role secrets stay in the NXB1 envelope / GoTrue JWT.\n';
  await writeFile(rolesFile, `${header}${rolesText}`, 'utf8');
  const extensionsRaw = (await psqlText(pgEnv, EXTENSIONS_SQL)).trim().split(/\r?\n/).find(Boolean) || '[]';
  let extensions = [];
  try {
    extensions = JSON.parse(extensionsRaw);
  } catch {
    extensions = [];
  }
  await writeFile(join(workDir, 'extensions.json'), `${JSON.stringify(extensions, null, 2)}\n`, 'utf8');
  const pgVersion = (await psqlText(pgEnv, PG_VERSION_SQL)).trim().split(/\r?\n/).find(Boolean) || null;
  return {
    roles_sql_bytes: await fileSize(rolesFile),
    extensions,
    pg_version: pgVersion,
  };
}

async function dumpSchema(workDir, pgEnv, schema, snapshotId = '') {
  const file = join(workDir, `${schema}.dump`);
  const sqlFile = join(workDir, `${schema}.schema.sql`);
  const env = dumpClientEnv(pgEnv);
  const snapshotArgs = snapshotId ? [`--snapshot=${snapshotId}`] : [];
  const dump = await withRetry(
    async () => {
      const result = await runCommand('pg_dump', [...PG_DUMP_ARGS, ...snapshotArgs, '-n', schema, '-f', file], { env });
      const size = await fileSize(file);
      if (result.code !== 0 || size <= 0) {
        const error = new Error(summarizeDumpError(schema, result));
        error.dumpStderr = sanitizeDumpStderr(result.stderr || result.stdout || '');
        throw error;
      }
      return { code: 0, size, stderr: result.stderr };
    },
    { attempts: 3, baseMs: 5000, shouldRetry: isRetryableDumpError },
  );
  const sql = await runCommand('pg_dump', [...PG_DUMP_SCHEMA_ARGS, ...snapshotArgs, '-n', schema, '-f', sqlFile], { env });
  const sqlSize = await fileSize(sqlFile);
  let sqlPolicies = 0;
  let sqlGrants = 0;
  let sqlOwners = 0;
  if (sqlSize > 0) {
    const text = await readFile(sqlFile, 'utf8');
    sqlPolicies = (text.match(/^CREATE POLICY/gm) || []).length;
    sqlGrants = (text.match(/^GRANT /gm) || []).length;
    sqlOwners = (text.match(/^ALTER .* OWNER TO /gm) || []).length;
  }
  return {
    dump_exit_code: dump.code,
    dump_bytes: dump.size,
    dump_sha256: dump.size > 0 ? await fileSha256Hex(file) : null,
    schema_sql_exit_code: sql.code,
    schema_sql_bytes: sqlSize,
    schema_sql_sha256: sqlSize > 0 ? await fileSha256Hex(sqlFile) : null,
    schema_sql_create_policy: sqlPolicies,
    schema_sql_grants: sqlGrants,
    schema_sql_owners: sqlOwners,
  };
}

export async function countStorageObjects(pgEnv) {
  return psqlCount(pgEnv, 'select count(*)::int from storage.objects;');
}

export async function readStorageCatalog(pgEnv) {
  const columnsCsv = await psqlCount(pgEnv, STORAGE_COLUMNS_SQL);
  if (!columnsCsv || columnsCsv === 'error') {
    throw new Error('storage.objects column discovery failed');
  }
  const raw = await psqlJsonQuery(pgEnv, storageCatalogSelectSql(columnsCsv));
  const parsed = parseJsonQuery(raw, null);
  if (!Array.isArray(parsed)) {
    throw new Error('storage catalog JSON parse failed');
  }
  return parsed;
}

export async function dumpPostgresSchemas(workDir, pgEnv, input = {}) {
  await mkdir(workDir, { recursive: true });
  const inventory = { schemas: {}, queries: {}, errors: [], discovery: { undumped: [] } };
  emitStage(input, 'STAGE=dump.namespaces');
  const namespaces = await psqlCount(
    pgEnv,
    "select string_agg(nspname, ',' order by nspname) from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema';",
  );
  inventory.queries.namespaces = namespaces;
  const classified = classifyNamespaces(namespaces && namespaces !== 'error' ? namespaces : '');
  inventory.discovery = {
    present: classified.present,
    dumpable: classified.dumpable,
    application: classified.application,
    skipped_system: classified.skipped,
    undumped: [],
  };
  const dumpable = classified.dumpable.length ? classified.dumpable : [...REQUIRED_DUMP_SCHEMAS];
  const readiness = await dumpReadinessPreflight(pgEnv, input, {
    schemas: dumpable,
    requiredSchemas: REQUIRED_DUMP_SCHEMAS.filter((name) => dumpable.includes(name) || classified.present.includes(name)),
  });
  inventory.dump_identity = readiness.identity;
  inventory.dump_role = readiness.identity.current_user || String(pgEnv.PGUSER ?? '');
  inventory.missing_privileges = readiness.missing;
  const missingTypes = readiness.missing.filter((item) => item.startsWith('type:'));
  const missingBySchema = missingTypeUsageBySchema(
    missingTypes.map((item) => item.replace(/^type:/, '').replace(/ USAGE$/, '')).join(', '),
  );
  emitStage(input, `STAGE=dump.preflight missing_type_usage=${missingTypes.length ? 1 : 0}`);
  if (readiness.blocked) {
    inventory.preflight_blocked = true;
    const detail = (readiness.requiredMissing || readiness.missing).join(', ') || readiness.lockResults
      .filter((row) => !row.ok)
      .map((row) => `lock ${row.schema}.${row.table}: ${row.error}`)
      .join(', ') || 'dump privileges missing';
    inventory.errors.push(`Dump preflight blocked: ${detail}`);
    return inventory;
  }
  const skipSchemas = new Set(
    readiness.missing.map(missingPrivilegeSchema).filter((name) => name && !REQUIRED_DUMP_SCHEMAS.includes(name)),
  );
  const columnsCsv = await psqlCount(pgEnv, STORAGE_COLUMNS_SQL);
  let snapshot = null;
  let snapshotId = '';
  try {
    if (!columnsCsv || columnsCsv === 'error') {
      throw new Error('storage.objects column discovery failed');
    }
    snapshot = createSnapshotSession(pgEnv);
    snapshotId = await snapshot.start();
    emitStage(input, `STAGE=dump.snapshot id_set=${snapshotId ? '1' : '0'}`);
    const catalogRaw = await snapshot.query(storageCatalogSelectSql(columnsCsv));
    const snapshotCatalog = parseJsonQuery(catalogRaw, null);
    if (!Array.isArray(snapshotCatalog)) {
      throw new Error('snapshot catalog JSON parse failed');
    }
    inventory.snapshot_catalog = snapshotCatalog;
    inventory.snapshot_id = snapshotId;
    inventory.snapshot_fingerprint = catalogFingerprint(inventory.snapshot_catalog);
    try {
      const assetCols = await snapshot.query(FILE_ASSET_COLUMNS_SQL);
      const refsRaw = await snapshot.query(fileAssetRefsSelectSql(assetCols));
      inventory.document_refs = parseJsonQuery(refsRaw, []);
    } catch {
      inventory.document_refs = [];
      inventory.document_refs_error = true;
    }
  } catch (error) {
    inventory.snapshot_error = true;
    inventory.snapshot_id = '';
    inventory.snapshot_catalog = [];
    inventory.document_refs = [];
    const detail = sanitizeDumpStderr(error instanceof Error ? error.message : 'snapshot failed');
    emitStage(input, `STAGE=dump.snapshot status=failed${detail ? ` reason=${detail}` : ''}`);
    if (snapshot) await snapshot.close().catch(() => undefined);
    snapshot = null;
  }
  try {
  for (const schema of dumpable) {
    if (skipSchemas.has(schema)) {
      inventory.discovery.undumped.push({ name: schema, reason: 'missing_privileges' });
      emitStage(input, `STAGE=dump.schema name=${schema} status=skipped reason=missing_privileges`);
      continue;
    }
    try {
      if (missingBySchema[schema]?.length) {
        emitStage(
          input,
          `STAGE=dump.preflight.schema name=${schema} missing_type_usage=1`,
        );
      }
      inventory.schemas[schema] = await dumpSchema(workDir, pgEnv, schema, snapshotId);
      emitStage(
        input,
        `STAGE=dump.schema name=${schema} status=ok bytes=${inventory.schemas[schema].dump_bytes}`,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : `dump ${schema} failed`;
      const stderr = sanitizeDumpStderr(error?.dumpStderr || detail);
      inventory.errors.push(detail);
      inventory.schemas[schema] = { dump_exit_code: 1, dump_bytes: 0, error: detail, stderr };
      inventory.discovery.undumped.push({ name: schema, reason: 'dump_failed' });
      const reason = /permission denied for type/i.test(detail)
        ? 'permission_denied_for_type'
        : /permission denied/i.test(detail)
          ? 'permission_denied'
          : 'dump_failed';
      emitStage(input, `STAGE=dump.schema name=${schema} status=failed reason=${reason}`);
      if (stderr) emitStage(input, `STAGE=dump.stderr name=${schema} ${stderr}`);
    }
  }
  } finally {
    if (snapshot) await snapshot.close().catch(() => undefined);
  }
  emitStage(input, 'STAGE=dump.queries');
  const inventorySql =
    'select json_build_object(' +
    "'public_users', (select count(*)::int from public.users)," +
    "'auth_users', (select count(*)::int from auth.users)," +
    "'auth_identities', (select count(*)::int from auth.identities)," +
    "'auth_mfa_factors', (select case when to_regclass('auth.mfa_factors') is null then -1 else (select count(*)::int from auth.mfa_factors) end)," +
    "'storage_objects', (select count(*)::int from storage.objects)," +
    "'storage_bucket_names', (select string_agg(name, ',' order by name) from storage.buckets)," +
    "'public_policies', (select count(*)::int from pg_policies where schemaname='public')," +
    "'sequences', (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'S' and n.nspname in ('public','auth','storage'))" +
    ')';
  const inventoryRaw = await psqlCount(pgEnv, inventorySql);
  const parsed = parseJsonQuery(inventoryRaw, null);
  for (const key of [
    'public_users',
    'auth_users',
    'auth_identities',
    'auth_mfa_factors',
    'storage_objects',
    'storage_bucket_names',
    'public_policies',
    'sequences',
  ]) {
    const value = parsed?.[key];
    inventory.queries[key] = value == null ? 'error' : String(value);
  }
  emitStage(input, 'STAGE=dump.globals');
  inventory.globals = await dumpGlobals(workDir, pgEnv);
  inventory.dump_role = readiness.identity.current_user || String(pgEnv.PGUSER ?? '');
  inventory.pg_version = inventory.globals.pg_version;
  inventory.extensions = inventory.globals.extensions;
  emitStage(
    input,
    `STAGE=dump.globals.done pg_version_set=${inventory.pg_version ? '1' : '0'}`,
  );
  return inventory;
}
