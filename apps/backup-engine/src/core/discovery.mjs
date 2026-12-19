/**
 * Safe schema discovery for Backup Engine.
 * Does not grant privileges, disable RLS, or dump pg_catalog.
 */
import {
  NEVER_DUMP_SCHEMAS,
  PROVIDER_DUMP_SCHEMAS,
  REQUIRED_DUMP_SCHEMAS,
  SYSTEM_SCHEMAS,
} from './constants.mjs';

const SAFE_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function isSafeSchemaName(name) {
  return SAFE_NAME.test(String(name || ''));
}

export function classifyNamespace(name) {
  const nsp = String(name || '').trim();
  if (!nsp) return { name: nsp, class: 'invalid', dump: false, reason: 'empty' };
  if (SYSTEM_SCHEMAS.includes(nsp) || nsp.startsWith('pg_')) {
    return { name: nsp, class: 'system', dump: false, reason: 'system_catalog' };
  }
  if (NEVER_DUMP_SCHEMAS.includes(nsp)) {
    return { name: nsp, class: 'never_dump', dump: false, reason: 'provider_internal' };
  }
  if (!isSafeSchemaName(nsp)) {
    return { name: nsp, class: 'invalid', dump: false, reason: 'unsafe_name' };
  }
  if (REQUIRED_DUMP_SCHEMAS.includes(nsp)) {
    return { name: nsp, class: 'required', dump: true };
  }
  if (PROVIDER_DUMP_SCHEMAS.includes(nsp)) {
    return { name: nsp, class: 'provider', dump: true };
  }
  return { name: nsp, class: 'application', dump: true };
}

export function classifyNamespaces(raw) {
  const names = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
  const rows = names.map(classifyNamespace);
  const dumpable = rows.filter((row) => row.dump).map((row) => row.name);
  const required = dumpable.filter((name) => REQUIRED_DUMP_SCHEMAS.includes(name));
  const application = rows.filter((row) => row.class === 'application').map((row) => row.name);
  const skipped = rows.filter((row) => !row.dump);
  const ordered = [
    ...REQUIRED_DUMP_SCHEMAS.filter((name) => dumpable.includes(name)),
    ...dumpable.filter((name) => !REQUIRED_DUMP_SCHEMAS.includes(name)),
  ];
  return {
    present: names,
    rows,
    dumpable: ordered,
    required,
    application,
    skipped: skipped.map((row) => ({ name: row.name, class: row.class, reason: row.reason })),
  };
}

export function missingPrivilegeSchema(item) {
  const match = String(item || '').match(/^(?:schema|table|sequence|type):([^.:\s]+)/);
  return match ? match[1] : '';
}
