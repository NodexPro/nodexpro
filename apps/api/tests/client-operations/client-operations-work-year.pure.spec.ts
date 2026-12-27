/**
 * Annual workspace — period management contracts.
 * Does not change VAT / ITA / ITD / PCN / osek-patur cadence helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod,
  isIncomeTaxFrequencyApplicableForOperationalPeriod,
  isVatBiMonthlyApplicableForOperationalPeriod,
  isVatMonthlyApplicableForOperationalPeriod,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { resolvePcnRegistryCell } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import {
  buildClientOperationsWorkYearChrome,
  decideConfirmLegacyOfficeWorkStart,
  decideOpenClientOperationsWorkYear,
  decideSetOfficeWorkStart,
  listCalendarYearPeriodKeys,
  listFirstWorkYearPeriodKeys,
  previousIncompletePeriodKeys,
  resolveWorkYearLandingPeriodKey,
  yearTabPeriodKeysForSelectedPeriod,
} from '../../src/domains/client-operations/client-operations-work-year.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const YEAR_2027 = listCalendarYearPeriodKeys(2027);

test('1 — first work year from October creates twelve tabs (9 historical + 3 working)', () => {
  const year2026 = listCalendarYearPeriodKeys(2026);
  assert.deepEqual(listFirstWorkYearPeriodKeys('2026-10'), year2026);
  const start = decideSetOfficeWorkStart({
    workStartPeriodKey: '2026-10',
    persistedPeriodKeys: [],
    existingWorkStartPeriodKey: null,
  });
  assert.equal(start.ok, true);
  if (start.ok) {
    assert.equal(start.already_set, false);
    assert.deepEqual(start.period_keys, year2026);
  }
  const again = decideSetOfficeWorkStart({
    workStartPeriodKey: '2026-10',
    persistedPeriodKeys: ['2026-10', '2026-11', '2026-12'],
    existingWorkStartPeriodKey: '2026-10',
  });
  assert.equal(again.ok, true);
  if (again.ok) {
    assert.equal(again.already_set, true);
    assert.deepEqual(again.period_keys, year2026);
  }
  const immutable = decideSetOfficeWorkStart({
    workStartPeriodKey: '2026-11',
    persistedPeriodKeys: ['2026-10', '2026-11', '2026-12'],
    existingWorkStartPeriodKey: '2026-10',
  });
  assert.equal(immutable.ok, false);
  if (!immutable.ok) assert.equal(immutable.code, 'WORK_START_IMMUTABLE');
  const decision = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: [],
    workStartPeriodKey: '2026-10',
  });
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.already_open, false);
    assert.deepEqual(decision.period_keys, listCalendarYearPeriodKeys(2026));
  }
  const empty = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: [],
    persistedPeriodKeys: [],
    selectedPeriodKey: '2026-09',
    defaultPeriodKey: '2026-09',
    workStartPeriodKey: null,
  });
  assert.equal(empty.needs_work_start, true);
  assert.equal(empty.plus_action, 'set_office_work_start');
  assert.equal(empty.can_open_next_year, false);
});

test('2 — opening the next year creates exactly twelve tabs', () => {
  const decision = decideOpenClientOperationsWorkYear({
    requestedYear: 2027,
    knownPeriodKeys: ['2026-10', '2026-11', '2026-12'],
    workStartPeriodKey: '2026-10',
  });
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.already_open, false);
    assert.deepEqual(decision.period_keys, YEAR_2027);
    assert.equal(decision.period_keys.length, 12);
  }
});

test('3 — reopening an existing year is idempotent', () => {
  const decision = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: ['2026-10', '2026-11', '2026-12'],
  });
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.already_open, true);
    assert.deepEqual(
      decision.period_keys,
      listCalendarYearPeriodKeys(2026).filter((key) => key < '2026-10'),
    );
  }
  const withStart = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: ['2026-10', '2026-11', '2026-12'],
    workStartPeriodKey: '2026-10',
  });
  assert.equal(withStart.ok, true);
  if (withStart.ok) {
    assert.equal(withStart.already_open, true);
    assert.deepEqual(
      withStart.period_keys,
      listCalendarYearPeriodKeys(2026).filter((key) => key < '2026-10'),
    );
  }
  const complete = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: listCalendarYearPeriodKeys(2026),
    workStartPeriodKey: '2026-10',
  });
  assert.equal(complete.ok, true);
  if (complete.ok) {
    assert.equal(complete.already_open, true);
    assert.deepEqual(complete.period_keys, []);
  }
});

test('pre-annual 01.27 subsequent year is completed to twelve tab identities', () => {
  const known = ['2026-10', '2026-11', '2026-12', '2027-01'];
  const tabs = yearTabPeriodKeysForSelectedPeriod({
    knownPeriodKeys: known,
    selectedPeriodKey: '2027-01',
  });
  assert.deepEqual(tabs, ['2027-01']);
  const decision = decideOpenClientOperationsWorkYear({
    requestedYear: 2027,
    knownPeriodKeys: known,
    workStartPeriodKey: '2026-10',
  });
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.already_open, true);
    assert.deepEqual(decision.period_keys, YEAR_2027.filter((key) => key !== '2027-01'));
    assert.equal(decision.period_keys.length, 11);
    assert.equal(decision.period_keys.includes('2027-01'), false);
  }
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: known,
    persistedPeriodKeys: known,
    selectedPeriodKey: '2027-01',
    defaultPeriodKey: '2026-11',
    workStartPeriodKey: '2026-10',
  });
  assert.equal(chrome.plus_action, 'complete_work_year');
  assert.equal(chrome.complete_work_year, 2027);
  assert.equal(chrome.needs_identity_completion, true);
  assert.equal(chrome.can_open_next_year, false);
  assert.equal(chrome.next_openable_year, null);
});

test('4 — skipped months and skipped years are rejected for new opens', () => {
  const skipYear = decideOpenClientOperationsWorkYear({
    requestedYear: 2028,
    knownPeriodKeys: ['2026-10', '2026-11', '2026-12'],
  });
  assert.equal(skipYear.ok, false);
  if (!skipYear.ok) assert.equal(skipYear.code, 'WORK_YEAR_SKIP_NOT_ALLOWED');
  assert.deepEqual(listCalendarYearPeriodKeys(2027), [
    '2027-01',
    '2027-02',
    '2027-03',
    '2027-04',
    '2027-05',
    '2027-06',
    '2027-07',
    '2027-08',
    '2027-09',
    '2027-10',
    '2027-11',
    '2027-12',
  ]);
});

test('5 — year switch shows only that year tabs; landing stays in-year', () => {
  const known = ['2026-10', '2026-11', '2026-12', ...YEAR_2027];
  assert.deepEqual(
    yearTabPeriodKeysForSelectedPeriod({ knownPeriodKeys: known, selectedPeriodKey: '2027-04' }),
    YEAR_2027,
  );
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: known,
    selectedPeriodKey: '2027-04',
    defaultPeriodKey: '2026-11',
  });
  assert.equal(chrome.selected_year, 2027);
  assert.equal(chrome.opened_years.find((y) => y.year === 2026)?.landing_period_key, '2026-11');
  assert.equal(chrome.opened_years.find((y) => y.year === 2027)?.landing_period_key, '2027-01');
});

test('5b — landing prefers first working month when default is now historical', () => {
  const year2026 = listCalendarYearPeriodKeys(2026);
  assert.equal(
    resolveWorkYearLandingPeriodKey({
      workYear: 2026,
      knownPeriodKeys: year2026,
      defaultPeriodKey: '2026-09',
      workStartPeriodKey: '2026-10',
    }),
    '2026-10',
  );
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: year2026,
    persistedPeriodKeys: year2026,
    selectedPeriodKey: '2026-09',
    defaultPeriodKey: '2026-09',
    workStartPeriodKey: '2026-10',
  });
  assert.equal(chrome.opened_years.find((y) => y.year === 2026)?.landing_period_key, '2026-10');
  assert.equal(
    resolveWorkYearLandingPeriodKey({
      workYear: 2026,
      knownPeriodKeys: year2026,
      defaultPeriodKey: '2026-11',
      workStartPeriodKey: '2026-10',
    }),
    '2026-11',
  );
});

test('6/24 — ambiguous first year waits for Owner/Admin confirmation', () => {
  const known = ['2026-02', '2026-05'];
  assert.deepEqual(
    yearTabPeriodKeysForSelectedPeriod({ knownPeriodKeys: known, selectedPeriodKey: '2026-05' }),
    ['2026-02', '2026-05'],
  );
  const reopen = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: known,
  });
  assert.equal(reopen.ok, true);
  if (reopen.ok) {
    assert.equal(reopen.already_open, true);
    assert.deepEqual(reopen.period_keys, []);
  }
  const nextYear = decideOpenClientOperationsWorkYear({
    requestedYear: 2027,
    knownPeriodKeys: known,
  });
  assert.equal(nextYear.ok, false);
  if (!nextYear.ok) assert.equal(nextYear.code, 'WORK_START_NOT_CONFIGURED');
  const backfill = decideSetOfficeWorkStart({
    workStartPeriodKey: '2026-01',
    persistedPeriodKeys: known,
    existingWorkStartPeriodKey: null,
  });
  assert.equal(backfill.ok, false);
  if (!backfill.ok) assert.equal(backfill.code, 'OFFICE_ALREADY_HAS_PERIODS');
  const confirm = decideConfirmLegacyOfficeWorkStart({
    workStartPeriodKey: '2026-02',
    persistedPeriodKeys: known,
    existingWorkStartPeriodKey: null,
  });
  assert.equal(confirm.ok, true);
  if (confirm.ok) {
    assert.equal(confirm.legacy_confirm, true);
    assert.deepEqual(
      confirm.period_keys,
      ['2026-01', '2026-03', '2026-04', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'],
    );
    assert.equal(confirm.period_keys.includes('2026-02'), false);
    assert.equal(confirm.period_keys.includes('2026-05'), false);
  }
  const laterYear = decideOpenClientOperationsWorkYear({
    requestedYear: 2026,
    knownPeriodKeys: [...known, '2027-01'],
  });
  assert.equal(laterYear.ok, true);
  if (laterYear.ok) {
    assert.equal(laterYear.already_open, true);
    assert.deepEqual(laterYear.period_keys, []);
  }
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: known,
    persistedPeriodKeys: known,
    selectedPeriodKey: '2026-05',
    defaultPeriodKey: '2026-11',
    workStartPeriodKey: null,
  });
  assert.equal(chrome.needs_work_start, false);
  assert.equal(chrome.plus_action, 'confirm_legacy_work_start');
  assert.equal(chrome.needs_legacy_work_start_confirmation, true);
  assert.equal(chrome.legacy_work_start_year, 2026);
  assert.equal(chrome.next_openable_year, null);
  assert.equal(chrome.can_open_next_year, false);
  assert.equal(chrome.needs_identity_completion, false);
  assert.equal(chrome.complete_work_year, null);
  const subsequent = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: [...known, '2027-01'],
    persistedPeriodKeys: [...known, '2027-01'],
    selectedPeriodKey: '2027-01',
    defaultPeriodKey: '2026-11',
    workStartPeriodKey: null,
  });
  assert.equal(subsequent.plus_action, 'confirm_legacy_work_start');
  assert.equal(subsequent.needs_identity_completion, true);
  assert.equal(subsequent.complete_work_year, 2027);
});

test('7/8/9 — previous incomplete stays cross-year and navigates by period key', () => {
  const known = ['2026-10', '2026-11', '2026-12', ...YEAR_2027];
  assert.deepEqual(
    previousIncompletePeriodKeys({ knownPeriodKeys: known, selectedPeriodKey: '2027-01' }),
    ['2026-10', '2026-11', '2026-12'],
  );
  const chrome = buildClientOperationsWorkYearChrome({
    knownPeriodKeys: known,
    selectedPeriodKey: '2026-11',
    defaultPeriodKey: '2027-01',
  });
  assert.equal(chrome.selected_year, 2026);
  assert.equal(
    yearTabPeriodKeysForSelectedPeriod({ knownPeriodKeys: known, selectedPeriodKey: '2026-11' }).includes(
      '2026-11',
    ),
    true,
  );
});

test('10 — VAT monthly every tab; bimonthly even tabs only', () => {
  for (const key of YEAR_2027) {
    assert.equal(isVatMonthlyApplicableForOperationalPeriod(key), true);
    const month = Number(key.slice(5, 7));
    assert.equal(isVatBiMonthlyApplicableForOperationalPeriod(key), month % 2 === 0);
  }
});

test('11 — ITA cadence matches periodic VAT', () => {
  for (const key of YEAR_2027) {
    assert.equal(isIncomeTaxFrequencyApplicableForOperationalPeriod('monthly', key), true);
    const month = Number(key.slice(5, 7));
    assert.equal(isIncomeTaxFrequencyApplicableForOperationalPeriod('bi_monthly', key), month % 2 === 0);
  }
});

test('12/13 — ITD monthly / even bimonthly / semi-annual 06 and 12 only', () => {
  for (const key of YEAR_2027) {
    const month = Number(key.slice(5, 7));
    assert.equal(isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod('monthly', key), true);
    assert.equal(
      isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod('bi_monthly', key),
      month % 2 === 0,
    );
    assert.equal(
      isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod('semi_annual', key),
      month === 6 || month === 12,
    );
  }
});

test('14 — PCN remains bound to periodic VAT applicability', () => {
  assert.deepEqual(resolvePcnRegistryCell({ vat_due_type: 'pcn', vat_applicable: true }), {
    configured: true,
    applicable: true,
    display: 'PCN',
  });
  assert.deepEqual(resolvePcnRegistryCell({ vat_due_type: 'pcn', vat_applicable: false }), {
    configured: true,
    applicable: false,
    display: 'PCN',
  });
});

test('15-20 — work-year module does not rewrite locked reporting / Work Engine / legal dues', () => {
  const pure = read('../../src/domains/client-operations/client-operations-work-year.pure.ts');
  const service = read('../../src/domains/client-operations/client-operations-work-year.service.ts');
  assert.doesNotMatch(pure, /isVatBiMonthlyApplicable|osekPatur|national_insurance|annual_report|capital_declaration/);
  assert.doesNotMatch(service, /ensurePeriodApplicabilitySnapshots|work-engine|country-pack|reporting_calendar/);
  assert.doesNotMatch(service, /from\('client_operations_period_applicability_snapshots'\)/);
});

test('21 — GET registry no longer writes snapshots', () => {
  const registryService = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.doesNotMatch(registryService, /ensurePeriodApplicabilitySnapshots/);
  assert.doesNotMatch(registryService, /persistOfficeWorkStartPeriodKey|insertOpenedWorkYearPeriodKeys/);
  assert.match(registryService, /loadPeriodApplicabilitySnapshots/);
  assert.match(registryService, /officeWidePhase1/);
  assert.match(registryService, /startPhase1FacetInputs/);
  assert.match(registryService, /loadOfficeWorkStartPeriodKey/);
  assert.match(registryService, /previousIncompletePeriodKeys/);
  assert.match(registryService, /can_confirm_legacy_work_start: roleHasOfficeAdministration/);
  assert.match(registryService, /confirm_client_operations_legacy_work_start/);
  const getRegistry = read('../../src/domains/client-operations/client-operations.routes.ts');
  const getSlice = getRegistry.slice(
    getRegistry.indexOf("router.get('/registry'"),
    getRegistry.indexOf("router.post('/registry/commands'"),
  );
  assert.doesNotMatch(getSlice, /ensurePeriodApplicabilitySnapshots|insertOpenedWorkYearPeriodKeys|persistOfficeWorkStartPeriodKey/);
});

test('22/23 — named command is tenant-scoped, audited, and idempotent on unique identity', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  assert.match(custom, /OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND/);
  assert.match(custom, /SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND/);
  assert.match(custom, /COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND/);
  assert.match(custom, /decideOpenClientOperationsWorkYear/);
  assert.match(custom, /decideSetOfficeWorkStart/);
  assert.match(custom, /decideConfirmLegacyOfficeWorkStart/);
  assert.match(custom, /LEGACY_WORK_START_CONFIRMATION_FORBIDDEN/);
  assert.match(custom, /insertOpenedWorkYearPeriodKeys/);
  assert.match(custom, /CLIENT_OPERATIONS_WORK_YEAR_OPENED/);
  assert.match(custom, /CLIENT_OPERATIONS_OFFICE_WORK_START_SET/);
  assert.match(custom, /assertEdit\(ctx\)/);
  assert.match(custom, /loadOfficeWorkStartPeriodKey\(orgId\)/);
  const persist = read('../../src/domains/client-operations/client-operations-work-year.service.ts');
  assert.match(persist, /organization_id/);
  assert.match(persist, /onConflict: 'organization_id,operational_period_key'/);
  assert.match(persist, /ignoreDuplicates: true/);
  const mig = read('../../../../supabase/migrations/232_client_operations_opened_work_years.sql');
  assert.match(mig, /unique \(organization_id, operational_period_key\)/);
  assert.match(mig, /enable row level security/);
  assert.match(mig, /client_operations_work_start_period_key/);
  assert.match(mig, /CLIENT_OPERATIONS_WORK_START_IMMUTABLE/);
  assert.match(mig, /DO NOT APPLY/);
  assert.doesNotMatch(mig, /update public\.organizations[\s\S]*client_operations_work_start_period_key\s*=/);
});

test('source: FE year selector is presentation-only; + opens year command', () => {
  const tabs = read('../../../web/src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx');
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  const page = read('../../../web/src/pages/ClientOperationsRegistry.tsx');
  assert.match(tabs, /workYear/);
  assert.match(tabs, /open_client_operations_work_year|onOpenWorkYear/);
  assert.match(tabs, /onSetOfficeWorkStart/);
  assert.match(tabs, /clientOperations\.periods\.openNewWorkYear/);
  assert.match(tabs, /clientOperations\.periods\.setWorkStartTitle/);
  assert.match(tabs, /clientOperations\.periods\.confirmLegacyWorkStartTitle/);
  assert.match(tabs, /confirm_legacy_work_start/);
  assert.match(tabs, /clientOperations\.periods\.completeYearTitle/);
  assert.match(tabs, /useState\(needsWorkStart\)/);
  assert.doesNotMatch(tabs, /useState\(needsLegacyConfirm\)/);
  assert.doesNotMatch(tabs, /Array\.from\(\{\s*length:\s*12/);
  assert.doesNotMatch(tabs, /listFirstWorkYearPeriodKeys|listCalendarYearPeriodKeys/);
  assert.match(view, /open_client_operations_work_year/);
  assert.match(view, /set_client_operations_office_work_start/);
  assert.match(view, /trailing=\{mobileWorkspace \|\| isHistoricalSheet \? null : renderPreviousPeriods\(\)\}/);
  assert.match(page, /work_year/);
  assert.doesNotMatch(page, /isVatBiMonthlyApplicable|listCalendarYearPeriodKeys/);
});

test('source: office work-start is Core write-once, never created_at', () => {
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  const persist = read('../../src/domains/client-operations/client-operations-work-year.service.ts');
  assert.match(service, /loadOfficeWorkStartPeriodKey\(orgId\)/);
  assert.match(service, /needs_work_start/);
  assert.match(custom, /loadOfficeWorkStartPeriodKey\(orgId\)/);
  assert.match(custom, /SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND/);
  assert.match(persist, /client_operations_work_start_period_key/);
  assert.doesNotMatch(custom, /clients\.created_at.*work_start|work_start.*created_at/);
  assert.doesNotMatch(service, /created_at.*work_start|work_start.*created_at/);
  assert.doesNotMatch(service, /persistOfficeWorkStartPeriodKey|insertOpenedWorkYearPeriodKeys/);
});
