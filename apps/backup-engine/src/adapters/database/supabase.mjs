import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { KNOWN_SCHEMAS, PG_DUMP_ARGS, PG_DUMP_SCHEMA_ARGS } from '../../core/constants.mjs';
import { emitStage, sanitizeDumpStderr } from '../../core/log.mjs';
import {
  dumpClientEnv,
  fileSize,
  isRetryableDumpError,
  psqlCount,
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

async function dumpSchema(workDir, pgEnv, schema) {
  const file = join(workDir, `${schema}.dump`);
  const sqlFile = join(workDir, `${schema}.schema.sql`);
  const env = dumpClientEnv(pgEnv);
  const dump = await withRetry(
    async () => {
      const result = await runCommand('pg_dump', [...PG_DUMP_ARGS, '-n', schema, '-f', file], { env });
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
  const sql = await runCommand('pg_dump', [...PG_DUMP_SCHEMA_ARGS, '-n', schema, '-f', sqlFile], { env });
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
    schema_sql_exit_code: sql.code,
    schema_sql_bytes: sqlSize,
    schema_sql_create_policy: sqlPolicies,
    schema_sql_grants: sqlGrants,
    schema_sql_owners: sqlOwners,
  };
}

export async function dumpPostgresSchemas(workDir, pgEnv, input = {}) {
  await mkdir(workDir, { recursive: true });
  const inventory = { schemas: {}, queries: {}, errors: [] };
  const missingTypes = await missingTypeUsage(pgEnv);
  const missingBySchema = missingTypeUsageBySchema(missingTypes);
  if (missingTypes) {
    inventory.errors.push(`missing type USAGE: ${missingTypes}`);
    emitStage(input, `STAGE=dump.preflight missing_type_usage=1`);
  } else {
    emitStage(input, 'STAGE=dump.preflight missing_type_usage=0');
  }
  emitStage(input, 'STAGE=dump.namespaces');
  const namespaces = await psqlCount(
    pgEnv,
    "select string_agg(nspname, ',' order by nspname) from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema';",
  );
  inventory.queries.namespaces = namespaces;
  const present = String(namespaces)
    .split(',')
    .map((name) => name.trim())
    .filter((name) => KNOWN_SCHEMAS.includes(name));
  const ordered = ['public', 'auth', 'storage', 'vault'].filter(
    (name) => present.includes(name) || present.length === 0,
  );
  for (const extra of present) {
    if (!ordered.includes(extra)) ordered.push(extra);
  }
  for (const schema of ordered.length ? ordered : ['public', 'auth', 'storage', 'vault']) {
    try {
      if (missingBySchema[schema]?.length) {
        emitStage(
          input,
          `STAGE=dump.preflight.schema name=${schema} missing_type_usage=1`,
        );
      }
      inventory.schemas[schema] = await dumpSchema(workDir, pgEnv, schema);
      emitStage(
        input,
        `STAGE=dump.schema name=${schema} status=ok bytes=${inventory.schemas[schema].dump_bytes}`,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : `dump ${schema} failed`;
      const stderr = sanitizeDumpStderr(error?.dumpStderr || detail);
      inventory.errors.push(detail);
      inventory.schemas[schema] = { dump_exit_code: 1, dump_bytes: 0, error: detail, stderr };
      const reason = /permission denied for type/i.test(detail)
        ? 'permission_denied_for_type'
        : /permission denied/i.test(detail)
          ? 'permission_denied'
          : 'dump_failed';
      emitStage(input, `STAGE=dump.schema name=${schema} status=failed reason=${reason}`);
      if (stderr) emitStage(input, `STAGE=dump.stderr name=${schema} ${stderr}`);
    }
  }
  emitStage(input, 'STAGE=dump.queries');
  const queries = {
    public_users: 'select count(*)::int from public.users;',
    auth_users: 'select count(*)::int from auth.users;',
    auth_identities: 'select count(*)::int from auth.identities;',
    auth_mfa_factors: `select case when to_regclass('auth.mfa_factors') is null then -1 else (select count(*)::int from auth.mfa_factors) end;`,
    storage_objects: 'select count(*)::int from storage.objects;',
    storage_bucket_names: "select string_agg(name, ',' order by name) from storage.buckets;",
    public_policies: "select count(*)::int from pg_policies where schemaname='public';",
    sequences: "select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'S' and n.nspname in ('public','auth','storage');",
  };
  for (const [key, sql] of Object.entries(queries)) {
    inventory.queries[key] = await psqlCount(pgEnv, sql);
  }
  emitStage(input, 'STAGE=dump.globals');
  inventory.globals = await dumpGlobals(workDir, pgEnv);
  inventory.dump_role = String(pgEnv.PGUSER ?? '');
  inventory.pg_version = inventory.globals.pg_version;
  inventory.extensions = inventory.globals.extensions;
  emitStage(
    input,
    `STAGE=dump.globals.done pg_version_set=${inventory.pg_version ? '1' : '0'}`,
  );
  return inventory;
}
