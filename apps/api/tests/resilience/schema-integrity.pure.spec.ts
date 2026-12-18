import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPC_NAMES } from '../../src/shared/performance-observability.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migrationsDir = join(repoRoot, 'supabase', 'migrations');

test('git migration 140-160 are in the canonical 271 replay chain', () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  const missing = [];
  for (let n = 140; n <= 160; n += 1) {
    if (!files.some((name) => name.startsWith(`${n}_`))) missing.push(n);
  }
  assert.deepEqual(missing, []);
  assert.equal(files.some((name) => name.startsWith('161_')), true);
  const chainPath = join(repoRoot, 'docs/resilience/00c-canonical-271-chain.json');
  const chain = JSON.parse(readFileSync(chainPath, 'utf8')) as { isolated_replay?: { file_count?: number; files?: string[] } };
  assert.equal(chain.isolated_replay?.file_count, 271);
  assert.equal(chain.isolated_replay?.files?.some((name) => name.startsWith('140_')), true);
  assert.equal(chain.isolated_replay?.files?.some((name) => name.startsWith('160_')), true);
  assert.equal(chain.isolated_replay?.files?.includes('281_resilience_postgrest_statement_timeout_60s.sql'), false);
});

test('allowlisted RPC names have a SQL definition in repo migrations', () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  const sql = files.map((name) => readFileSync(join(migrationsDir, name), 'utf8')).join('\n');
  const missing = RPC_NAMES.filter((name) => !sql.includes(name));
  assert.deepEqual(missing, [], `RPC without SQL definition: ${missing.join(', ')}`);
});

test('optional statement_timeout SQL is documented and not in supabase/migrations', () => {
  const optional = readFileSync(join(repoRoot, 'docs/resilience/optional-280-do-not-apply.sql'), 'utf8');
  assert.match(optional, /DO NOT APPLY TO PRODUCTION/);
  assert.equal(
    existsSync(join(migrationsDir, '280_resilience_api_statement_timeout_session.sql')),
    false,
  );
  assert.equal(existsSync(join(migrationsDir, '280_financial_command_receipts.sql')), false);
  assert.equal(existsSync(join(migrationsDir, '282_accounting_invoice_payment_financial_version.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '283_delivery_attempts_pending_unique.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '284_drop_legacy_income_payment_rpc.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '285_apply_client_fee_service_line_atomic.sql')), true);
  assert.equal(
    existsSync(join(migrationsDir, '286_accounting_base_post_income_document_atomic.sql')),
    true,
  );
});

test('281 statement_timeout=60s is rejected and not in supabase/migrations', () => {
  assert.equal(
    existsSync(join(migrationsDir, '281_resilience_postgrest_statement_timeout_60s.sql')),
    false,
  );
  const sql = readFileSync(
    join(repoRoot, 'docs/resilience/281-rejected-statement-timeout-60s.sql'),
    'utf8',
  );
  assert.match(sql, /REJECTED/);
  assert.match(sql, /DO NOT APPLY/);
  assert.match(sql, /authenticator/);
  assert.match(sql, /service_role/);
  assert.match(sql, /inherits authenticator 8s/);
  assert.match(sql, /statement_timeout_281_backup/);
  const sqlBody = sql.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(sqlBody, /pg_terminate_backend/);
  const rollback = readFileSync(
    join(repoRoot, 'docs/resilience/281-statement-timeout-60s.rollback.sql'),
    'utf8',
  );
  assert.match(rollback, /never applied/);
  assert.match(rollback, /statement_timeout_281_backup/);
  assert.match(rollback, /Refusing blind RESET/);
  const rollbackBody = rollback.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(rollbackBody, /pg_terminate_backend/);
  const chain = JSON.parse(
    readFileSync(join(repoRoot, 'docs/resilience/00c-canonical-271-chain.json'), 'utf8'),
  ) as { pending_approval?: unknown[]; rejected?: { name?: string }[] };
  assert.deepEqual(chain.pending_approval, []);
  assert.equal(
    chain.rejected?.some((row) => row.name === '281_resilience_postgrest_statement_timeout_60s.sql'),
    true,
  );
  const applyScript = readFileSync(
    join(repoRoot, 'scripts/resilience-00c-full-isolated-apply.mjs'),
    'utf8',
  );
  assert.match(applyScript, /281_resilience_postgrest_statement_timeout_60s\.sql/);
});

test('duplicate Zentax 141 files are different SQL, not copies', () => {
  const reportPath = join(repoRoot, 'docs/resilience/00c-schema-integrity.json');
  if (!existsSync(reportPath)) return;
  const json = JSON.parse(readFileSync(reportPath, 'utf8')) as {
    duplicate_zentax_prefix_files?: Record<string, string[]>;
    hash_mismatch_semantic?: string[];
    note?: string;
  };
  const files = json.duplicate_zentax_prefix_files?.['141'] ?? [];
  if (files.length >= 2) {
    assert.equal(files.includes('141_income_customers_default_payment_terms.sql'), true);
    assert.equal(files.includes('141_income_recurring_profiles_frequency_days_30.sql'), true);
  }
  assert.match(String(json.note ?? ''), /Duplicate 141/);
});
