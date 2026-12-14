import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const migration265 = readFileSync(
  join(dir, '../../../../supabase/migrations/265_audit_log_action_indexes.sql'),
  'utf8',
);
const coreSchema = readFileSync(join(dir, '../../../../supabase/migrations/001_core_schema.sql'), 'utf8');
const historyIndex = readFileSync(
  join(dir, '../../../../supabase/migrations/071_audit_log_client_ops_history_index.sql'),
  'utf8',
);
const mfa = readFileSync(join(dir, '../../src/domains/auth/privileged-mfa.service.ts'), 'utf8');
const auditEvents = readFileSync(join(dir, '../../src/shared/audit-events.ts'), 'utf8');
const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');

test('PERF-01 adds action indexes without duplicating existing audit_log indexes', () => {
  assert.match(migration265, /idx_audit_log_action_created/);
  assert.match(migration265, /idx_audit_log_actor_action_created/);
  assert.match(migration265, /create index if not exists idx_audit_log_action_created/);
  assert.match(migration265, /on public\.audit_log \(action, created_at desc\)/);
  assert.match(migration265, /on public\.audit_log \(actor_user_id, action, created_at desc\)/);
  assert.match(coreSchema, /idx_audit_log_org_created/);
  assert.match(coreSchema, /idx_audit_log_actor /);
  assert.match(historyIndex, /idx_audit_log_org_module_created/);
  assert.doesNotMatch(migration265, /create index[^\n]*idx_audit_log_org_created/);
  assert.doesNotMatch(migration265, /drop index/i);
  assert.doesNotMatch(migration265, /delete from public\.audit_log/i);
});

test('SELECT audit_log.id WHERE action stays a presence check, not a disabled security event', () => {
  assert.match(
    mfa,
    /from\('audit_log'\)\.select\('id'\)\.eq\('action', 'security\.platform_owner_mfa_activated'\)/,
  );
  assert.match(mfa, /select\('payload_json'\)/);
  assert.match(mfa, /\.eq\('actor_user_id', userId\)/);
  assert.match(mfa, /\.eq\('action', MFA_PROMPT_ACTION\)/);
  assert.match(mfa, /\.order\('created_at', \{ ascending: false \}\)/);
});

test('writeAudit remains a single insert and SLA does not audit unchanged status', () => {
  assert.match(auditEvents, /from\('audit_log'\)\.insert\(/);
  assert.equal((auditEvents.match(/from\('audit_log'\)\.insert\(/g) ?? []).length, 1);
  assert.match(sla, /auditOnStatusChange && sideEffects.auditStatusChange && nextStatus !== previousStatus/);
  assert.doesNotMatch(sla, /disable.*audit/i);
});
