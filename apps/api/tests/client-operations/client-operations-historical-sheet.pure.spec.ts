/**
 * Annual workspace historical Excel — sheet kind, first-year 12 tabs, 2027 fill.
 * Does not change VAT / ITA / ITD / PCN / osek-patur cadence helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAvailablePeriodSheets,
  buildWorkStartDataProtection,
  buildHistoricalSheetColumns,
  parseHistoricalSheetMutations,
  parseTsvGrid,
  resolveClientOperationsPeriodSheetKind,
  sanitizeHistoricalSheetCellText,
} from '../../src/domains/client-operations/client-operations-historical-sheet.pure.js';
import {
  buildClientOperationsWorkYearChrome,
  decideOpenClientOperationsWorkYear,
  decideSetOfficeWorkStart,
  listCalendarYearPeriodKeys,
  listFirstWorkYearPeriodKeys,
  listFirstWorkYearWorkingPeriodKeys,
  listIncompleteOpenedWorkYearIdentityGroups,
  listMissingFirstYearHistoricalPeriodKeys,
  previousIncompletePeriodKeys,
  resolveObservedFirstWorkingPeriodKey,
} from '../../src/domains/client-operations/client-operations-work-year.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('office starting 10.26 gets 12 first-year identities: 9 historical + 3 working', () => {
  const keys = listFirstWorkYearPeriodKeys('2026-10');
  assert.deepEqual(keys, listCalendarYearPeriodKeys(2026));
  assert.deepEqual(listFirstWorkYearWorkingPeriodKeys('2026-10'), ['2026-10', '2026-11', '2026-12']);
  const sheets = buildAvailablePeriodSheets({
    periodKeys: keys,
    workStartPeriodKey: '2026-10',
  });
  assert.equal(sheets.filter((sheet) => sheet.sheet_kind === 'historical').length, 9);
  assert.equal(sheets.filter((sheet) => sheet.sheet_kind === 'working').length, 3);
  assert.equal(resolveClientOperationsPeriodSheetKind({
    periodKey: '2026-09',
    workStartPeriodKey: '2026-10',
  }), 'historical');
  assert.equal(resolveClientOperationsPeriodSheetKind({
    periodKey: '2026-10',
    workStartPeriodKey: '2026-10',
  }), 'working');
});

test('work-start contradiction keeps working tabs and hides the table banner', () => {
  assert.equal(
    resolveClientOperationsPeriodSheetKind({
      periodKey: '2026-09',
      workStartPeriodKey: '2026-10',
      protectedWorkingPeriodKeys: ['2026-09'],
    }),
    'working',
  );
  const protection = buildWorkStartDataProtection({
    workStartPeriodKey: '2026-10',
    protectedWorkingPeriodKeys: ['2026-09'],
  });
  assert.deepEqual(protection?.contradiction_period_keys, ['2026-09']);
  assert.equal(protection?.banner_visible, false);
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  assert.match(view, /banner_visible === true/);
  assert.doesNotMatch(
    view,
    /work_start_data_protection\?\.contradiction_period_keys\?\.length \?/,
  );
});

test('office starting 01.26 gets 12 working tabs', () => {
  const keys = listFirstWorkYearPeriodKeys('2026-01');
  const sheets = buildAvailablePeriodSheets({
    periodKeys: keys,
    workStartPeriodKey: '2026-01',
  });
  assert.equal(sheets.length, 12);
  assert.ok(sheets.every((sheet) => sheet.sheet_kind === 'working'));
});

test('legacy office 08.26-12.26 without work-start fills 01.26-07.26 historical only', () => {
  const known = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  assert.equal(resolveObservedFirstWorkingPeriodKey(known), '2026-08');
  assert.deepEqual(
    listMissingFirstYearHistoricalPeriodKeys({
      workYear: 2026,
      knownPeriodKeys: known,
      workStartPeriodKey: null,
    }),
    ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'],
  );
  const groups = listIncompleteOpenedWorkYearIdentityGroups({
    knownPeriodKeys: known,
    workStartPeriodKey: null,
  });
  assert.deepEqual(groups, [
    {
      work_year: 2026,
      period_keys: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'],
    },
  ]);
  const after = [...known, ...groups[0]!.period_keys];
  const sheets = buildAvailablePeriodSheets({
    periodKeys: after,
    workStartPeriodKey: '2026-08',
  });
  assert.equal(sheets.filter((sheet) => sheet.sheet_kind === 'historical').length, 7);
  assert.deepEqual(
    sheets.filter((sheet) => sheet.sheet_kind === 'working').map((sheet) => sheet.operational_period_key),
    known,
  );
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: known,
    persistedPeriodKeys: known,
    selectedPeriodKey: '2026-11',
    defaultPeriodKey: '2026-11',
    workStartPeriodKey: null,
  });
  assert.equal(chrome.needs_identity_completion, true);
  assert.equal(chrome.plus_action, 'open_work_year');
  assert.equal(chrome.complete_work_year, null);
  assert.equal(chrome.next_openable_year, 2027);
});

test('missing work-start never converts existing periods to historical', () => {
  const sheets = buildAvailablePeriodSheets({
    periodKeys: ['2026-02', '2026-05', '2026-08'],
    workStartPeriodKey: null,
  });
  assert.ok(sheets.every((sheet) => sheet.sheet_kind === 'working'));
  const protectedWorking = resolveClientOperationsPeriodSheetKind({
    periodKey: '2026-09',
    workStartPeriodKey: '2026-10',
    protectedWorkingPeriodKeys: ['2026-09'],
  });
  assert.equal(protectedWorking, 'working');
});

test('previous-incomplete KPI periods exclude historical months', () => {
  const known = [...listCalendarYearPeriodKeys(2026), '2027-01'];
  assert.deepEqual(
    previousIncompletePeriodKeys({
      knownPeriodKeys: known,
      selectedPeriodKey: '2027-01',
      workStartPeriodKey: '2026-10',
    }),
    ['2026-10', '2026-11', '2026-12'],
  );
});

test('already-open 01.27 is completed to 12 working identities without duplicates', () => {
  const known = ['2026-10', '2026-11', '2026-12', '2027-01'];
  const groups = listIncompleteOpenedWorkYearIdentityGroups({
    knownPeriodKeys: known,
    workStartPeriodKey: '2026-10',
  });
  const y2026 = groups.find((group) => group.work_year === 2026);
  const y2027 = groups.find((group) => group.work_year === 2027);
  assert.deepEqual(y2026?.period_keys, listCalendarYearPeriodKeys(2026).filter((key) => key < '2026-10'));
  assert.equal(y2027?.period_keys.length, 11);
  assert.equal(y2027?.period_keys.includes('2027-01'), false);
  const reopen = decideOpenClientOperationsWorkYear({
    requestedYear: 2027,
    knownPeriodKeys: [...known, ...listCalendarYearPeriodKeys(2027).filter((key) => key !== '2027-01')],
    workStartPeriodKey: '2026-10',
  });
  assert.equal(reopen.ok, true);
  if (reopen.ok) assert.deepEqual(reopen.period_keys, []);
});

test('historical cells are sanitized literal text; formulas are not executed', () => {
  assert.equal(sanitizeHistoricalSheetCellText('=1+1'), '=1+1');
  assert.equal(sanitizeHistoricalSheetCellText('<script>alert(1)</script>'), '<script>alert(1)</script>');
  assert.equal(sanitizeHistoricalSheetCellText('a\u0000b'), 'ab');
  assert.deepEqual(parseTsvGrid('A\tB\nC\tD'), [
    ['A', 'B'],
    ['C', 'D'],
  ]);
  const mutations = parseHistoricalSheetMutations([
    {
      op: 'insert_row',
      row_id: '11111111-1111-4111-8111-111111111111',
      sort_index: 0,
      cells: { client_name: '=cmd', folder: 'ignored' },
    },
  ]);
  assert.equal(mutations[0]?.op, 'insert_row');
  if (mutations[0]?.op === 'insert_row') {
    assert.equal(mutations[0].cells.client_name, '=cmd');
    assert.equal(mutations[0].cells.folder, undefined);
  }
  assert.ok(buildHistoricalSheetColumns().every((column) => column.cell_kind === 'text' && column.editable));
  assert.ok(!buildHistoricalSheetColumns().some((column) => column.key === 'folder'));
});

test('GET registry remains read-only for historical identities and cells', () => {
  const registryService = read('../../src/domains/client-operations/client-operations.service.ts');
  const getRegistry = read('../../src/domains/client-operations/client-operations.routes.ts');
  assert.doesNotMatch(registryService, /persistOfficeWorkStartPeriodKey|insertOpenedWorkYearPeriodKeys/);
  assert.match(registryService, /loadClientOperationsHistoricalSheet/);
  assert.match(registryService, /selected_sheet_kind/);
  const getSlice = getRegistry.slice(
    getRegistry.indexOf("router.get('/registry'"),
    getRegistry.indexOf("router.post('/registry/commands'"),
  );
  assert.doesNotMatch(
    getSlice,
    /insertOpenedWorkYearPeriodKeys|saveClientOperationsHistoricalSheet|persistOfficeWorkStartPeriodKey/,
  );
});

test('historical sheet storage is not granted to PostgREST anon/authenticated', () => {
  const sql = read('../../../../supabase/migrations/233_client_operations_historical_sheets.sql');
  for (const table of [
    'client_operations_historical_sheet_rows',
    'client_operations_historical_sheet_cells',
    'client_operations_historical_sheet_revisions',
    'client_operations_historical_sheet_change_log',
  ]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} force row level security;`));
    assert.match(
      sql,
      new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated;`),
    );
    assert.match(sql, new RegExp(`grant all on table public\\.${table} to service_role;`));
  }
  assert.match(sql, /co_historical_sheet_rows_select_org_member[\s\S]*for select to authenticated[\s\S]*organizations_for_current_auth_user/);
  assert.match(sql, /co_historical_sheet_cells_select_org_member[\s\S]*for select to authenticated[\s\S]*organizations_for_current_auth_user/);
  assert.match(sql, /co_historical_sheet_revisions_select_org_member[\s\S]*for select to authenticated[\s\S]*organizations_for_current_auth_user/);
  assert.match(sql, /co_historical_sheet_change_log_select_org_member[\s\S]*for select to authenticated[\s\S]*organizations_for_current_auth_user/);
  assert.doesNotMatch(
    sql,
    /grant (select|insert|update|delete|all) on table public\.client_operations_historical_sheet_\w+ to (anon|authenticated|public)/i,
  );
  assert.match(sql, /revoke all on function public\.list_client_operations_protected_working_period_keys\(uuid\) from anon, authenticated;/);
});

test('historical save is a named command returning the historical aggregate; tax-save opt remains', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  const historicalService = read('../../src/domains/client-operations/client-operations-historical-sheet.service.ts');
  const tax = read('../../src/domains/client-operations/client-tax-commands.service.ts');
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  const page = read('../../../web/src/pages/ClientOperationsRegistry.tsx');
  const tabs = read('../../../web/src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx');
  assert.match(custom, /SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND/);
  assert.match(custom, /COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND/);
  assert.match(custom, /resolveUnambiguousFirstYearWorkStartPeriodKey/);
  assert.match(custom, /persistOfficeWorkStartPeriodKey/);
  assert.match(custom, /listClientOperationsRegistry\(ctx, responseQuery\)/);
  assert.doesNotMatch(custom, /replaceMaterializationCache/);
  assert.match(historicalService, /save_client_operations_historical_sheet/);
  assert.match(historicalService, /persistHistoricalSheetAtomically/);
  assert.match(historicalService, /isSupabaseMissingRpcError/);
  const mig235 = read('../../../../supabase/migrations/235_client_operations_itd_external_handling_and_strict.sql');
  assert.match(mig235, /client_operations_historical_sheet_cells_row_period_fkey/);
  assert.match(mig235, /create or replace function public.save_client_operations_historical_sheet/);
  assert.match(mig235, /HISTORICAL_SHEET_REVISION_CONFLICT/);
  assert.match(historicalService, /lastActor && lastActor !== input\.ctx\.user\.id/);
  const mig234 = read('../../../../supabase/migrations/234_client_operations_legacy_first_year_historical.sql');
  assert.match(mig234, /client_operations_work_start_period_key is null/);
  assert.match(mig234, /unambiguous/);
  assert.match(mig234, /generate_series\(/);
  assert.match(mig234, /period_key < org\.client_operations_work_start_period_key/);
  assert.match(mig234, /DO NOT APPLY/);
  assert.doesNotMatch(mig234, /update public\.client_operations_period_applicability_snapshots/);
  assert.match(historicalService, /CLIENT_OPERATIONS_HISTORICAL_SHEET_SAVED/);
  assert.doesNotMatch(custom, /ensurePeriodApplicabilitySnapshots\(\{[\s\S]*historical/);
  assert.match(tax, /skipReadback: true/);
  assert.match(view, /ClientOperationsHistoricalSheetGrid/);
  assert.match(view, /data-sheet-kind|available_period_sheets/);
  assert.doesNotMatch(view, /localStorage|sessionStorage|indexedDB/i);
  assert.match(page, /complete_client_operations_incomplete_work_years/);
  assert.match(page, /historical_sheet/);
  assert.match(tabs, /is-historical/);
  assert.doesNotMatch(tabs, /listFirstWorkYearPeriodKeys|workStartPeriodKey\s*</);
});

test('set office work start still write-once and does not guess for existing offices', () => {
  const blocked = decideSetOfficeWorkStart({
    workStartPeriodKey: '2026-10',
    persistedPeriodKeys: ['2026-02', '2026-05'],
    existingWorkStartPeriodKey: null,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, 'OFFICE_ALREADY_HAS_PERIODS');
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: ['2026-10', '2026-11', '2026-12', '2027-01'],
    persistedPeriodKeys: ['2026-10', '2026-11', '2026-12', '2027-01'],
    selectedPeriodKey: '2027-01',
    defaultPeriodKey: '2026-11',
    workStartPeriodKey: '2026-10',
  });
  assert.equal(chrome.needs_identity_completion, true);
  assert.equal(chrome.complete_work_year, 2027);
});
