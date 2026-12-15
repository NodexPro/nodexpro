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

test('save_accounting_income_block persists the whole income block in one RPC with sequential fallback', () => {
  const migration277 = readFileSync(
    join(dir, '../../../../supabase/migrations/277_save_client_accounting_income_block_atomic.sql'),
    'utf8',
  );
  assert.match(migration277, /create or replace function public\.save_client_accounting_income_block\(/);
  assert.match(migration277, /apply_client_accounting_income_custom_field_values/);
  assert.match(migration277, /INCOME_BLOCK_VERSION_CONFLICT/);
  assert.match(migration277, /for update/);
  assert.match(migration277, /income_management_notes/);
  assert.match(migration277, /from anon, authenticated/);
  assert.doesNotMatch(migration277, /grant execute[\s\S]{0,120}to authenticated/);
  assert.match(accounting, /SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC/);
  assert.match(accounting, /persistIncomeBlock/);
  assert.match(accounting, /persistIncomeBlockSequential/);
  assert.match(incomeCf, /SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC/);
  const incomeStart = accounting.indexOf("} else if (blockKey === 'income')");
  const incomeFn = accounting.slice(incomeStart, accounting.indexOf("} else if (blockKey === 'documents')"));
  assert.match(incomeFn, /await persistIncomeBlock\(/);
  assert.doesNotMatch(incomeFn, /\.from\('client_accounting_income_sources'\)/);
});

test('Release A perf: income custom fields ride the existing SQL aggregate; add/remove do not discard a modal rebuild', () => {
  const migration276 = readFileSync(
    join(dir, '../../../../supabase/migrations/276_income_custom_fields_aggregate_and_batch_apply.sql'),
    'utf8',
  );
  const tabFacts = readFileSync(join(srcDir, 'client-operations-tab-facts.rpc.ts'), 'utf8');
  assert.match(migration276, /'income_custom_fields'/);
  assert.match(migration276, /apply_client_accounting_income_custom_field_values/);
  assert.match(migration276, /grant execute on function public\.apply_client_accounting_income_custom_field_values/);
  assert.match(migration276, /from anon, authenticated/);
  assert.doesNotMatch(migration276, /grant execute[\s\S]{0,80}to authenticated/);
  assert.match(tabFacts, /income_custom_fields/);
  assert.match(incomeCf, /APPLY_INCOME_CUSTOM_FIELD_VALUES_RPC/);
  assert.match(incomeCf, /isSupabaseMissingRpcError/);

  const addStart = accounting.indexOf('export async function addIncomeCustomFieldApi');
  const removeStart = accounting.indexOf('export async function removeIncomeCustomFieldApi');
  assert.notEqual(addStart, -1);
  assert.notEqual(removeStart, -1);
  const addFn = accounting.slice(addStart, removeStart);
  const removeFn = accounting.slice(removeStart);
  assert.doesNotMatch(addFn, /getAccountingBlockModal/);
  assert.doesNotMatch(removeFn, /getAccountingBlockModal/);
  assert.match(commands, /await addIncomeCustomFieldApi/);
  assert.match(commands, /const out = await getClientOperationsCase/);

  const loadStart = accounting.indexOf('async function loadAccountingWorkspaceFacts');
  const loadFn = accounting.slice(loadStart, accounting.indexOf('function buildAccountingTabResponse'));
  assert.match(loadFn, /rpc\.incomeCustomFields !== undefined/);
  assert.doesNotMatch(loadFn, /Promise\.all\(\[\s*loadAccountingWorkspaceFactsRpc/);
});

function sqlFunctionBody(sql: string, name: string): string {
  const needle = `create or replace function public.${name}(`;
  const i = sql.toLowerCase().indexOf(needle);
  assert.notEqual(i, -1, `missing ${name}`);
  const as = sql.indexOf('as $$', i);
  const end = sql.indexOf('$$;', as);
  return sql.slice(as + 6, end).replace(/\r\n/g, '\n').replace(/^\s+/, '').replace(/\s+$/, '');
}

function stripIncomeCustomFieldsBag(body: string): string {
  return body
    .replace(
      /\n[ \t]*'income_custom_fields',\s*coalesce\(\([\s\S]*?client_accounting_income_custom_fields[\s\S]*?\), '\[\]'::jsonb\),/g,
      '',
    )
    .replace(/^\s+/, '')
    .replace(/\s+$/, '');
}

test('migration 276 inline facts only add income_custom_fields to 245; accounting facts only add the same key to 240', () => {
  const migration240 = readFileSync(
    join(dir, '../../../../supabase/migrations/240_client_operations_tab_facts_rpc.sql'),
    'utf8',
  );
  const migration245 = readFileSync(
    join(dir, '../../../../supabase/migrations/245_client_operations_case_workspace_inline_facts_rpc.sql'),
    'utf8',
  );
  const migration276 = readFileSync(
    join(dir, '../../../../supabase/migrations/276_income_custom_fields_aggregate_and_batch_apply.sql'),
    'utf8',
  );
  const inline245 = sqlFunctionBody(migration245, 'client_operations_case_workspace_inline_facts');
  const inline276 = sqlFunctionBody(migration276, 'client_operations_case_workspace_inline_facts');
  assert.match(inline276, /income_custom_fields/);
  assert.doesNotMatch(inline245, /income_custom_fields/);
  assert.equal(stripIncomeCustomFieldsBag(inline276), inline245);
  assert.match(inline245, /'em_custom_fields'/);
  assert.match(inline245, /'obligations'/);
  assert.match(inline245, /'vat_frequency'/);
  assert.match(inline245, /'national_insurance_monthly_amount'/);

  const acc240 = sqlFunctionBody(migration240, 'client_operations_accounting_workspace_facts');
  const acc276 = sqlFunctionBody(migration276, 'client_operations_accounting_workspace_facts');
  assert.match(acc276, /income_custom_fields/);
  assert.doesNotMatch(acc240, /income_custom_fields/);
  assert.equal(stripIncomeCustomFieldsBag(acc276), acc240);
});
