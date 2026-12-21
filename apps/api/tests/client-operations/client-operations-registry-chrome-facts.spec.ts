import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHROME_HANDLER_ELIGIBILITY_PERMISSION_CODES,
  mapClientOperationsRegistryChromeFactsJson,
} from '../../src/domains/client-operations/client-operations-registry-chrome-facts.pure.js';
import { buildUserPeriodDataCopySourcePeriods } from '../../src/domains/client-operations/client-operations-user-period-data-copy.pure.js';
import { toClientOperationsUserCellFormattingMap } from '../../src/domains/client-operations/client-operations-cell-presentation.pure.js';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration248 = readFileSync(
  join(repoRoot, 'supabase/migrations/248_client_operations_registry_chrome_facts.sql'),
  'utf8',
);
const migration247 = readFileSync(
  join(repoRoot, 'supabase/migrations/247_client_operations_quick_profile_and_handler_audit.sql'),
  'utf8',
);
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);

test('248 is chrome facts only and does not rewrite 244-247', () => {
  assert.match(migration248, /client_operations_registry_chrome_facts/);
  assert.match(migration248, /set search_path = public/);
  assert.match(migration248, /security definer/);
  assert.match(migration248, /grant execute on function public\.client_operations_registry_chrome_facts[\s\S]*to service_role/);
  assert.match(migration248, /p_office_scope boolean default false/);
  assert.match(migration248, /when p_office_scope then/);
  assert.match(migration248, /p_subject_user_id = p_user_id/);
  assert.doesNotMatch(migration248, /grant execute[\s\S]*to authenticated/);
  assert.doesNotMatch(migration248, /create or replace function public\.client_operations_registry_facts/);
  assert.doesNotMatch(migration248, /core_request_security_facts/);
  assert.doesNotMatch(migration248, /client_operations_quick_profile_facts/);
  assert.doesNotMatch(migration248, /due_date|sheet_kind|work_engine/i);
  assert.match(migration247, /client_operations_quick_profile_facts/);
});

test('GET registry starts chrome, ruleset, and office-wide facts before workspace await', () => {
  const fnStart = serviceSource.indexOf('export async function listClientOperationsRegistry');
  const fn = serviceSource.slice(fnStart, fnStart + 9000);
  const chromeAt = fn.indexOf('loadClientOperationsRegistryChromeFactsRpc');
  const rulesetAt = fn.indexOf('resolveOrganizationActiveRuleset');
  const registryAt = fn.indexOf('loadClientOperationsRegistryFactsRpc');
  const workspaceAt = fn.indexOf('await resolveClientOperationsWorkspaceScopeFromContext');
  assert.ok(chromeAt >= 0 && rulesetAt >= 0 && registryAt >= 0 && workspaceAt >= 0);
  assert.ok(chromeAt < workspaceAt);
  assert.ok(rulesetAt < workspaceAt);
  assert.ok(registryAt < workspaceAt);
  assert.match(fn, /officeWideEarly/);
  assert.match(fn, /const officeScope = roleHasOfficeClientAccess/);
  assert.match(serviceSource, /preloadedUserColumnFacts/);
  assert.match(serviceSource, /officeScope: viewerOfficeScope === true/);
  const rpcSource = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-chrome-facts.rpc.ts'),
    'utf8',
  );
  assert.match(rpcSource, /p_office_scope: input\.officeScope === true/);
});

test('chrome mapper keeps TypeScript as the meaning layer', () => {
  const mapped = mapClientOperationsRegistryChromeFactsJson({
    note_types: [{ code: 'general', label_he: 'כללי', sort_order: 1, allows_reminder: true }],
    custom_columns: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        organization_id: '22222222-2222-4222-8222-222222222222',
        key: 'user_1',
        label: 'A',
        data_type: 'text',
        position: 1,
        visible: true,
        width_px: 80,
        auto_extend_to_future: false,
        auto_extend_from_period_key: null,
        legacy_baseline_period_key: null,
        legacy_baseline_completed_at: null,
      },
    ],
    known_period_keys: ['2026-01', '2026-02'],
    protected_working_period_keys: ['2026-01'],
    work_start_period_key: '2026-01',
    clients_added_generation: 3,
    copy_custom_period_keys: ['2026-01'],
    copy_manual_period_keys: ['2026-02'],
    active_memberships: [
      {
        user_id: '33333333-3333-4333-8333-333333333333',
        role_code: 'staff',
        email: 'a@example.com',
        full_name: 'Ada',
      },
    ],
    handler_role_permissions: [{ role_code: 'staff', permission_code: 'client_operations.edit' }],
    manual_rows_setup_complete: true,
    manual_row_values: [{ manual_row_slot: 1, column_key: 'notes', value_text: 'hello' }],
    user_column_facts: {
      visibility_column_ids: ['11111111-1111-4111-8111-111111111111'],
      visibility_rows: [
        {
          column_id: '11111111-1111-4111-8111-111111111111',
          operational_period_key: '2026-02',
        },
      ],
      setup_complete: true,
      unbaselined_legacy_meaningful: [],
      period_meaningful: [],
      legacy_meaningful: [],
    },
    cell_presentations: [
      {
        row_kind: 'manual',
        row_id: 'manual:01',
        column_key: 'notes',
        presentation: { bold: true },
      },
    ],
    sheet_preferences: {
      hidden_column_keys: ['user_1'],
      system_column_widths: { client_name: 120 },
      setup_warning_dismissed_clients_added_token: '3',
    },
  });
  assert.equal(mapped.usedRpc, true);
  assert.equal(mapped.noteTypes[0]?.code, 'general');
  assert.equal(mapped.customColumns[0]?.key, 'user_1');
  assert.deepEqual(mapped.knownPeriodKeys, ['2026-01', '2026-02']);
  assert.equal(mapped.workStartPeriodKey, '2026-01');
  assert.equal(mapped.clientsAddedGeneration, '3');
  assert.deepEqual(
    mapped.copySourcePeriods,
    buildUserPeriodDataCopySourcePeriods({
      customPeriodKeys: ['2026-01'],
      manualPeriodKeys: ['2026-02'],
    }),
  );
  assert.equal(mapped.handlerFilterOptions[0]?.display_name, 'Ada');
  assert.equal(mapped.manualRowValuesBySlotColumn.get('1:notes'), 'hello');
  assert.equal(mapped.userColumnFacts.setupComplete, true);
  assert.deepEqual(
    mapped.cellFormatting,
    toClientOperationsUserCellFormattingMap([
      {
        row_kind: 'manual',
        row_id: 'manual:01',
        column_key: 'notes',
        presentation: { bold: true },
      },
    ]),
  );
  assert.deepEqual(mapped.sheetLayout.hidden_column_keys, ['user_1']);
});

test('empty office directory maps to no handler options', () => {
  const mapped = mapClientOperationsRegistryChromeFactsJson({
    active_memberships: [],
    handler_role_permissions: [],
    custom_columns: [],
    note_types: [],
    known_period_keys: [],
    protected_working_period_keys: [],
    copy_custom_period_keys: [],
    copy_manual_period_keys: [],
    manual_row_values: [],
    cell_presentations: [],
    user_column_facts: {
      visibility_column_ids: [],
      visibility_rows: [],
      setup_complete: false,
      unbaselined_legacy_meaningful: [],
      period_meaningful: [],
      legacy_meaningful: [],
    },
  });
  assert.deepEqual(mapped.handlerFilterOptions, []);
  assert.equal(mapped.manualRowValuesBySlotColumn.size, 0);
});

test('handler eligibility codes stay aligned with membership access', () => {
  const membership = readFileSync(
    join(dir, '../../src/domains/memberships/organization-membership-access.ts'),
    'utf8',
  );
  for (const code of CHROME_HANDLER_ELIGIBILITY_PERMISSION_CODES) {
    assert.match(membership, new RegExp(`'${code}'`));
  }
  assert.match(serviceSource, /preloadedUserColumnFacts/);
});

test('248 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('248_client_operations_registry_chrome_facts.sql', migration248);
});

test('248 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('248_client_operations_registry_chrome_facts.sql', migration248);
});
