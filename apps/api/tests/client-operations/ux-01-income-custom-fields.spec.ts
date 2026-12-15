import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(dir, '../../src/domains/client-operations');
const migration = readFileSync(
  join(dir, '../../../../supabase/migrations/275_client_accounting_income_custom_fields.sql'),
  'utf8',
);
const accounting = readFileSync(join(srcDir, 'client-accounting-tab.service.ts'), 'utf8');
const commands = readFileSync(join(srcDir, 'client-accounting-commands.service.ts'), 'utf8');
const incomeCf = readFileSync(join(srcDir, 'client-income-custom-fields.service.ts'), 'utf8');
const expenseCf = readFileSync(join(srcDir, 'client-expense-mgmt-custom-fields.service.ts'), 'utf8');

test('UX-01.3 income custom fields use a separate table and prefix from expenses', () => {
  assert.match(migration, /client_accounting_income_custom_fields/);
  assert.match(migration, /income_management_notes/);
  assert.match(migration, /enable row level security/);
  assert.match(incomeCf, /inc_cf_/);
  assert.match(incomeCf, /client_accounting_income_custom_fields/);
  assert.doesNotMatch(incomeCf, /client_accounting_expense_mgmt_custom_fields/);
  assert.doesNotMatch(expenseCf, /inc_cf_/);
  assert.match(accounting, /add_income_custom_field|addIncomeCustomFieldApi/);
  assert.match(commands, /add_income_custom_field/);
  assert.match(commands, /remove_income_custom_field/);
  assert.match(accounting, /income_management_notes/);
  assert.doesNotMatch(incomeCf, /recomputeClientObligationsAndTasks|createWorkItem|work_engine/);
});

test('UX-01.3 migration 275 uses protected backend pattern (no authenticated/anon bypass)', () => {
  assert.match(migration, /force row level security/i);
  assert.match(migration, /revoke all on table public\.client_accounting_income_custom_fields from public/i);
  assert.match(migration, /revoke all on table public\.client_accounting_income_custom_fields from anon/i);
  assert.match(migration, /revoke all on table public\.client_accounting_income_custom_fields from authenticated/i);
  assert.match(migration, /grant all on table public\.client_accounting_income_custom_fields to service_role/i);
  assert.doesNotMatch(migration, /organizations_for_current_auth_user/);
  assert.doesNotMatch(migration, /for select to authenticated/);
  assert.doesNotMatch(migration, /for insert to authenticated/);
  assert.match(migration, /organization_id must match clients\.organization_id/);
  assert.match(migration, /organization_id and client_id are immutable/);
  assert.match(migration, /before insert or update on public\.client_accounting_settings/);
  assert.match(migration, /tg_op = 'INSERT' and new\.income_management_notes is not null/);
  assert.match(migration, /for update/);
  assert.match(migration, /at most 8 fields per client/);
  assert.match(migration, /field_key like 'inc_cf_%'/);
  assert.match(accounting, /income_custom_field_added/);
  assert.match(accounting, /income_custom_field_removed/);
  assert.match(accounting, /writeBlockAudit/);
});

test('UX-01.3 income save still uses named commands and returns via full case', () => {
  assert.match(commands, /save_accounting_income_block/);
  assert.match(commands, /getClientOperationsCase/);
  assert.doesNotMatch(commands, /method:\s*'PATCH'/);
});
