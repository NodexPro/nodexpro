/**
 * Guards the backup-role SQL so tests fail if grants become writable or include GRANT postgres.
 */
export function inspectBackupRoleSql(sql) {
  const text = String(sql ?? '');
  const lower = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .toLowerCase();
  return {
    creates_backup_role: /create role nodexpro_backup\b/.test(lower),
    grants_postgres: /grant\s+postgres\s+to\s+nodexpro_backup/.test(lower),
    sequence_usage: /grant\s+[^;]*usage\s+on\s+all\s+sequences/.test(lower),
    sequence_select: /grant\s+select\s+on\s+all\s+sequences/.test(lower),
    table_select: /grant\s+select\s+on\s+all\s+tables/.test(lower),
    grant_type_usage: /grant\s+usage\s+on\s+type/.test(lower),
    table_writes: /grant\s+(insert|update|delete|truncate)\b/.test(lower),
    mass_revoke_all_functions: /revoke\s+all\s+on\s+all\s+functions/.test(lower),
    mass_revoke_all_procedures: /revoke\s+all\s+on\s+all\s+procedures/.test(lower),
    mass_revoke_all_tables: /revoke\s+all\s+on\s+all\s+tables/.test(lower),
    mass_revoke_all_sequences: /revoke\s+all\s+on\s+all\s+sequences/.test(lower),
    revoke_public_execute_targeted: /revoke execute on function/.test(lower) && /from public/.test(lower),
    global_revoke_functions_from_public: /revoke\s+all\s+on\s+all\s+functions[\s\S]{0,80}from public/.test(lower),
    atomic_do_block: /do \$backup_role\$/.test(lower),
    abort_if_exists: /already exists/.test(lower),
    fail_closed_public_vault: /refusing nodexpro_backup/.test(lower),
    fail_closed_skips_extension_owned:
      /not an exemption/.test(lower) === false && /deptype = 'e'/.test(lower) && /pg_depend/.test(lower),
    fail_closed_includes_extension: /extension membership is not an exemption/.test(lower),
    leftover_excludes_noncallable: /event_trigger/.test(lower) && /trigger/.test(lower),
    fail_closed_all_dump_schemas: /has_schema_privilege\('nodexpro_backup'/.test(lower),
    fail_closed_not_only_volatile:
      /prosrc/.test(lower) && /prokind = 'p'/.test(lower) && /provolatile = 'v'/.test(lower),
    fail_closed_sequence_write: /has_sequence_privilege\('nodexpro_backup'/.test(lower),
    fail_closed_column_write: /attacl/.test(lower),
    creates_nologin: /create role nodexpro_backup[\s\S]{0,160}nologin/.test(lower),
    enables_login_in_create: /alter role nodexpro_backup login/.test(lower),
    mutates_public_table_acl: /revoke insert, update, delete, truncate on table/.test(lower),
    mutates_public_sequence_acl: /revoke usage, update on sequence/.test(lower),
    mutates_public_column_acl: /revoke insert \(%i\), update \(%i\) on table/.test(lower),
    uses_aclexplode: /aclexplode\(/.test(lower),
    bypassrls_denied_rolls_back: /bypassrls was denied/.test(lower),
    bypassrls: /bypassrls/.test(lower),
    connection_limit_2: /connection limit 2/.test(lower),
    nosuperuser: /nosuperuser/.test(lower),
    noreplication: /noreplication/.test(lower),
  };
}

export function assertBackupRoleSqlSafe(sql) {
  const facts = inspectBackupRoleSql(sql);
  if (!facts.creates_backup_role) throw new Error('SQL must create nodexpro_backup.');
  if (facts.grants_postgres) throw new Error('SQL must not GRANT postgres.');
  if (facts.sequence_usage) throw new Error('SQL must not GRANT USAGE on sequences (USAGE allows nextval/setval).');
  if (!facts.sequence_select) throw new Error('SQL must GRANT SELECT on sequences for dump of last_value.');
  if (!facts.table_select) throw new Error('SQL must GRANT SELECT on tables.');
  if (!facts.grant_type_usage) {
    throw new Error('SQL must GRANT USAGE ON TYPE so pg_dump can COPY enum/composite columns.');
  }
  if (facts.table_writes) throw new Error('SQL must not grant INSERT/UPDATE/DELETE/TRUNCATE.');
  if (facts.mass_revoke_all_functions || facts.mass_revoke_all_procedures) {
    throw new Error('SQL must not REVOKE ALL ON ALL FUNCTIONS/PROCEDURES; hosted Storage routines are not owned by postgres, and a new role has no named GRANTs to revoke.');
  }
  if (facts.mass_revoke_all_tables || facts.mass_revoke_all_sequences) {
    throw new Error('SQL must not REVOKE ALL ON ALL TABLES/SEQUENCES from a new backup role; GRANT SELECT is sufficient and leftover checks writes.');
  }
  if (!facts.revoke_public_execute_targeted) {
    throw new Error('SQL must REVOKE EXECUTE FROM PUBLIC only on targeted SECURITY DEFINER routines.');
  }
  if (facts.global_revoke_functions_from_public) {
    throw new Error('SQL must not REVOKE ALL ON ALL FUNCTIONS FROM PUBLIC.');
  }
  if (!facts.atomic_do_block) throw new Error('SQL must be one DO block so SQL Editor cannot leave a partial role.');
  if (!facts.abort_if_exists) throw new Error('SQL must abort if nodexpro_backup already exists.');
  if (!facts.fail_closed_public_vault) {
    throw new Error('SQL must refuse the role when public/vault volatile SECURITY DEFINER stays PUBLIC-only.');
  }
  if (facts.fail_closed_skips_extension_owned) {
    throw new Error('SQL must not skip extension-owned SECURITY DEFINER in fail-closed.');
  }
  if (!facts.fail_closed_includes_extension) {
    throw new Error('SQL must treat extension membership as not an exemption.');
  }
  if (!facts.leftover_excludes_noncallable) {
    throw new Error('SQL must exclude trigger/event_trigger from leftover (not SQL-callable).');
  }
  if (!facts.fail_closed_all_dump_schemas) {
    throw new Error('SQL fail-closed must cover every schema granted to the backup role.');
  }
  if (!facts.fail_closed_not_only_volatile) {
    throw new Error('SQL fail-closed must not rely only on VOLATILE; include procedures and mutating prosrc.');
  }
  if (!facts.fail_closed_sequence_write) {
    throw new Error('SQL fail-closed must check sequence USAGE/UPDATE.');
  }
  if (!facts.fail_closed_column_write) {
    throw new Error('SQL fail-closed must check column-level write ACLs.');
  }
  if (!facts.creates_nologin) throw new Error('SQL must create nodexpro_backup NOLOGIN.');
  if (facts.enables_login_in_create) {
    throw new Error('SQL must not ALTER LOGIN inside create; login is only after verify.');
  }
  if (facts.mutates_public_table_acl || facts.mutates_public_sequence_acl || facts.mutates_public_column_acl) {
    throw new Error('SQL must not change PUBLIC grants on tables, columns, or sequences; leftover must abort.');
  }
  if (!facts.uses_aclexplode) throw new Error('SQL must use aclexplode so PUBLIC is not mistaken for a named GRANT.');
  if (!facts.bypassrls_denied_rolls_back) throw new Error('SQL must raise on BYPASSRLS denial so the DO block rolls back.');
  if (!facts.bypassrls) throw new Error('SQL must request BYPASSRLS so RLS does not empty the dump.');
  if (!facts.connection_limit_2) throw new Error('SQL must set CONNECTION LIMIT 2.');
  if (!facts.nosuperuser) throw new Error('SQL must be NOSUPERUSER.');
  return facts;
}

export function inspectPublicExecuteSql(sql) {
  const stripped = String(sql ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .toLowerCase();
  return {
    creates_role: /create\s+role/.test(stripped),
    grants: /\bgrant\b/.test(stripped),
    revokes: /\brevoke\b/.test(stripped),
    uses_aclexplode: /aclexplode\(/.test(stripped),
    uses_acldefault: /acldefault\(/.test(stripped),
    uses_grantee_zero: /grantee = 0/.test(stripped),
    has_privilege_public_role: /has_\w+_privilege\(\s*'public'/.test(stripped),
    all_dump_schemas: /graphql_public/.test(stripped) && /extensions/.test(stripped) && /cron/.test(stripped),
    not_only_volatile: /provolatile/.test(stripped) && /security_definer/.test(stripped),
    includes_procedures: /prokind/.test(stripped),
    includes_inherited_public: /inherits_public/.test(stripped),
    includes_column_acl: /attacl/.test(stripped),
    includes_set_role: /set_role/.test(stripped),
    includes_pg_catalog: /pg_catalog/.test(stripped),
    includes_extensions: /pg_extension/.test(stripped),
    includes_pg_depend: /pg_depend/.test(stripped),
    uses_deptype_e: /deptype = 'e'/.test(stripped),
    includes_recursive_membership: /backup_role_tree/.test(stripped),
  };
}

export function inspectDumpReadGrantSql(sql) {
  const body = String(sql ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
  const lower = body.toLowerCase();
  const lockAt = body.search(/set local lock_timeout/i);
  const advisoryAt = body.search(/pg_advisory_xact_lock/i);
  return {
    atomic_do_block: /do \$backup_dump_read\$/.test(lower),
    grants_postgres: /grant\s+postgres\s+to\s+nodexpro_backup/.test(lower),
    grant_schema_usage: /grant usage on schema/.test(lower),
    grant_table_select: /grant select on table/.test(lower),
    grant_sequence_select: /grant select on sequence/.test(lower),
    grant_type_usage: /grant usage on type/.test(lower),
    grant_execute: /grant\s+execute/.test(lower),
    table_writes: /grant\s+(insert|update|delete|truncate)\b/.test(lower),
    grant_to_public: /to public/.test(lower),
    leftover_fail_closed: /still missing dump-read privileges/.test(lower),
    lock_timeout_before_advisory: lockAt >= 0 && advisoryAt > lockAt,
    alters_role: /alter role/.test(lower),
    covers_auth_storage_realtime: /'auth'/.test(lower) && /'storage'/.test(lower) && /'realtime'/.test(lower),
  };
}

export function inspectPgReadAllDataGrantSql(sql) {
  const body = String(sql ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
  const lower = body.toLowerCase();
  const lockAt = body.search(/set local lock_timeout/i);
  const advisoryAt = body.search(/pg_advisory_xact_lock/i);
  return {
    atomic_do_block: /do \$backup_read_all\$/.test(lower),
    grants_postgres: /grant\s+postgres\s+to\s+nodexpro_backup/.test(lower),
    grants_pg_read_all_data: /grant pg_read_all_data to nodexpro_backup/.test(lower),
    grants_pg_write_all_data: /grant pg_write_all_data/.test(lower),
    grants_authenticated: /grant authenticated to nodexpro_backup/.test(lower),
    grant_execute: /grant\s+execute/.test(lower),
    table_writes: /grant\s+(insert|update|delete|truncate)\b/.test(lower),
    creates_role: /create role/.test(lower),
    alters_login: /alter role nodexpro_backup login/.test(lower),
    set_false: /set false/.test(lower),
    admin_false: /admin false/.test(lower),
    leftover_fail_closed: /leftover capabilities for nodexpro_backup/.test(lower),
    leftover_definer: /prosecdef/.test(lower) && /prokind in \('f', 'p'\)/.test(lower),
    leftover_definer_execute: /has_function_privilege\('nodexpro_backup'/.test(lower) && /'execute'/.test(lower),
    leftover_definer_system_schemas: /definer_ns/.test(lower),
    leftover_definer_not_prosrc: !/prosrc/.test(lower),
    leftover_uses_acl_catalog: /proacl/.test(lower) || /attacl/.test(lower) || /aclexplode\(/.test(lower),
    leftover_column_write:
      /has_column_privilege\('nodexpro_backup'/.test(lower)
      && /'insert'/.test(lower)
      && /'update'/.test(lower),
    leftover_sequence_write: /has_sequence_privilege\('nodexpro_backup'/.test(lower) && /'usage'/.test(lower),
    leftover_schema_create: /schema_create:/.test(lower),
    leftover_includes_lo_create: /function:lo_create/.test(lower),
    revokes_from_backup_only: /revoke[\s\S]{0,80}from nodexpro_backup/.test(lower),
    revokes_from_public: /revoke[\s\S]{0,80}from public/.test(lower),
    lock_timeout_before_advisory: lockAt >= 0 && advisoryAt > lockAt,
    requires_bypassrls: /rolbypassrls/.test(lower),
  };
}

export function inspectDumpPrivilegeDiagnosticSql(sql) {
  const lower = String(sql ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .toLowerCase();
  return {
    has_grant: /\bgrant\b/.test(lower),
    has_revoke: /\brevoke\b/.test(lower),
    has_set_role: /set role/.test(lower),
    has_alter: /\balter\b/.test(lower),
    named_backup_role: /has_schema_privilege\('nodexpro_backup'/.test(lower),
    lists_tables: /has_table_privilege\('nodexpro_backup'/.test(lower),
    lists_sequences: /has_sequence_privilege\('nodexpro_backup'/.test(lower),
    lists_types: /has_type_privilege\('nodexpro_backup'/.test(lower),
  };
}
