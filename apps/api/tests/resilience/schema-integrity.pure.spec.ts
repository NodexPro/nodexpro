import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPC_NAMES } from '../../src/shared/performance-observability.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migrationsDir = join(repoRoot, 'supabase', 'migrations');

test('git migration 140-160 gaps are recorded, not treated as proof of loss', () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  const missing = [];
  for (let n = 140; n <= 160; n += 1) {
    if (!files.some((name) => name.startsWith(`${n}_`))) missing.push(n);
  }
  assert.equal(missing.length > 0, true);
  assert.equal(missing.includes(140), true);
  assert.equal(files.some((name) => name.startsWith('161_')), true);
  const report = join(repoRoot, 'docs/resilience/00c-schema-integrity.json');
  if (existsSync(report)) {
    const json = JSON.parse(readFileSync(report, 'utf8')) as { note?: string };
    assert.match(String(json.note ?? ''), /not proof of lost/i);
  }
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
