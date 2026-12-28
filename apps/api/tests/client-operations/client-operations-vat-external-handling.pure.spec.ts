import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isForbiddenHandlingCadenceChange,
  isForbiddenManualYesNotRelevant,
  isoDateOnlyOrNull,
  mapVatFrequencyUiToStored,
  mapVatStoredToUiFrequency,
  nextVatHandlingRevisionFrom,
  resolveVatHandlingForPeriod,
  shouldSkipVatOfficeWorkForHandling,
  vatDueTabInHandlingWindow,
  vatFrequencyOptionsByVatType,
  vatFrequencyOptionsForVatType,
  vatRegistrationNeedsHandlingRpc,
  vatReportDueOperationalPeriodKey,
  vatStatusPreservesFilingHistory,
  VAT_EXTERNAL_TITLE_KEY,
} from '../../src/domains/client-operations/client-operations-vat-handling.pure.js';
import {
  resolveMaterialBroughtForPeriod,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { canonicalVatFromBusinessType } from '../../src/domains/client-operations/vat-divuach.js';
import { clientReportingSetupGaps } from '../../src/domains/client-operations/client-operations-reporting-setup-gaps.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function liveTax(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: false,
    income_tax_advance_enabled: false,
    income_tax_advance_frequency: null,
    income_tax_advance_handling: 'office',
    income_tax_deductions_enabled: false,
    income_tax_deductions_file_number: null,
    income_tax_deductions_frequency: null,
    income_tax_deductions_handling: 'office',
    national_insurance_type: null,
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: null,
    ...over,
  };
}

test('UI external token maps to handling and does not write vat_frequency', () => {
  assert.deepEqual(
    mapVatFrequencyUiToStored({
      vatType: 'yes',
      uiFrequency: 'external',
      previousFrequency: 'monthly',
    }),
    { frequency: 'monthly', handling: 'external', writeFrequency: false },
  );
  assert.deepEqual(
    mapVatFrequencyUiToStored({
      vatType: 'yes',
      uiFrequency: 'monthly',
      previousFrequency: 'monthly',
    }),
    { frequency: 'monthly', handling: 'office', writeFrequency: false },
  );
  assert.equal(
    mapVatStoredToUiFrequency({ frequency: 'monthly', handling: 'external' }),
    'external',
  );
});

test('manual מע״מ=כן + לא רלוונטי is forbidden; פטור auto is not that pair', () => {
  assert.equal(isForbiddenManualYesNotRelevant({ vat_type: 'yes', vat_frequency: 'not_relevant' }), true);
  assert.equal(isForbiddenManualYesNotRelevant({ vat_type: 'patur', vat_frequency: 'not_relevant' }), false);
  assert.equal(isForbiddenManualYesNotRelevant({ vat_type: 'no', vat_frequency: 'not_relevant' }), false);
  assert.deepEqual(
    canonicalVatFromBusinessType({
      business_type: 'עוסק פטור',
      vat_type: 'yes',
      vat_frequency: 'not_relevant',
    }),
    { vat_type: 'patur', vat_frequency: 'not_relevant' },
  );
});

test('yes dropdown options exclude לא רלוונטי; no and פטור keep current choices', () => {
  const yes = vatFrequencyOptionsForVatType({ vat_type: 'yes', osek_patur: false }).map((o) => o.value);
  assert.deepEqual(yes, ['monthly', 'bi_monthly', 'external']);
  const no = vatFrequencyOptionsForVatType({ vat_type: 'no', osek_patur: false }).map((o) => o.value);
  assert.ok(no.includes('not_relevant'));
  assert.ok(!no.includes('external'));
  const patur = vatFrequencyOptionsForVatType({ vat_type: 'patur', osek_patur: true }).map((o) => o.value);
  assert.deepEqual(patur, ['not_relevant']);
  const catalogs = vatFrequencyOptionsByVatType({ osek_patur: false });
  assert.deepEqual(catalogs.yes.map((o) => o.value), ['monthly', 'bi_monthly', 'external']);
  assert.ok(!catalogs.no.map((o) => o.value).includes('external'));
  const readModel = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-tab-read-model.service.ts'),
    'utf8',
  );
  assert.match(readModel, /options_by_vat_type: vatFrequencyOptionsByVatType/);
  assert.match(readModel, /vatFrequencyOptionsForVatType/);
});

test('while טיפול חיצוני the dropdown offers only the saved legal cadence plus external', () => {
  assert.deepEqual(
    vatFrequencyOptionsForVatType({
      vat_type: 'yes',
      osek_patur: false,
      handling: 'external',
      legal_frequency: 'monthly',
    }).map((o) => o.value),
    ['monthly', 'external'],
  );
  assert.deepEqual(
    vatFrequencyOptionsForVatType({
      vat_type: 'yes',
      osek_patur: false,
      handling: 'external',
      legal_frequency: 'bi_monthly',
    }).map((o) => o.value),
    ['bi_monthly', 'external'],
  );
});

test('mixed cadence while enabling or disabling טיפול חיצוני is forbidden, not ignored', () => {
  assert.equal(
    isForbiddenHandlingCadenceChange({ uiFrequency: 'external', previousFrequency: 'monthly' }),
    false,
  );
  assert.equal(
    isForbiddenHandlingCadenceChange({ uiFrequency: 'monthly', previousFrequency: 'monthly' }),
    false,
  );
  assert.equal(
    isForbiddenHandlingCadenceChange({ uiFrequency: 'bi_monthly', previousFrequency: 'monthly' }),
    true,
  );
  assert.equal(
    isForbiddenHandlingCadenceChange({ uiFrequency: 'monthly', previousFrequency: 'bi_monthly' }),
    true,
  );
});

test('A2 revisions: selected tab forward, unopened months inherit, later revision preserved', () => {
  const revisions = [
    { effective_from_period_key: '2026-11', handling: 'external' as const },
    { effective_from_period_key: '2027-02', handling: 'office' as const },
  ];
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-09', revisions }), 'office');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-10', revisions }), 'office');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-11', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-12', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2027-01', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2027-02', revisions }), 'office');
  assert.equal(nextVatHandlingRevisionFrom(revisions, '2026-11'), '2027-02');
  assert.equal(nextVatHandlingRevisionFrom(revisions, '2027-02'), null);
  assert.equal(
    vatDueTabInHandlingWindow({ dueTab: '2026-10', selected: '2026-11', nextFrom: '2027-02' }),
    false,
  );
  assert.equal(
    vatDueTabInHandlingWindow({ dueTab: '2026-12', selected: '2026-11', nextFrom: '2027-02' }),
    true,
  );
  assert.equal(
    vatDueTabInHandlingWindow({ dueTab: '2027-02', selected: '2026-11', nextFrom: '2027-02' }),
    false,
  );
});

test('later 12.26 handling change does not move 02.27 revision', () => {
  const revisions = [
    { effective_from_period_key: '2026-11', handling: 'external' as const },
    { effective_from_period_key: '2026-12', handling: 'office' as const },
    { effective_from_period_key: '2027-02', handling: 'office' as const },
  ];
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-11', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-12', revisions }), 'office');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2027-01', revisions }), 'office');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2027-02', revisions }), 'office');
});

test('W2 due tab uses even end month of bimonthly identity without splitting the pair', () => {
  assert.equal(vatReportDueOperationalPeriodKey('2026-09-10'), '2026-10');
  assert.equal(vatReportDueOperationalPeriodKey('2026-11'), '2026-11');
  assert.equal(vatReportDueOperationalPeriodKey('2026-11-12'), '2026-12');
});

test('clients without revisions stay office; night-pass skip only when period is external', () => {
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-11', revisions: [] }), 'office');
  assert.equal(shouldSkipVatOfficeWorkForHandling({ periodKey: '2026-11', revisions: [] }), false);
  assert.equal(
    shouldSkipVatOfficeWorkForHandling({
      periodKey: '2026-11',
      revisions: [{ effective_from_period_key: '2026-11', handling: 'external' }],
    }),
    true,
  );
});

test('external overlay greys VAT square, not KPI/due, without changing cadence helpers', () => {
  const live = liveTax();
  const novOffice = resolveRegistryObligationSemantics({
    periodKey: '2026-11',
    openPeriodKey: '2026-11',
    live,
  });
  assert.equal(novOffice.vat.due, true);
  assert.equal(novOffice.vat.handling, 'office');
  const novExternal = resolveRegistryObligationSemantics({
    periodKey: '2026-11',
    openPeriodKey: '2026-11',
    live,
    vatHandling: 'external',
  });
  assert.equal(novExternal.vat.configured, true);
  assert.equal(novExternal.vat.due, false);
  assert.equal(novExternal.vat.handling, 'external');
  assert.equal(novExternal.vat.vat_frequency, 'monthly');
  const cell = resolveMaterialBroughtForPeriod({
    period_fact: false,
    has_period_fact: true,
    legacy_profile_flag: false,
    operational_period_key: '2026-11',
    default_period_key: '2026-11',
    vat_configured: true,
    vat_due: true,
    handling: 'external',
  });
  assert.equal(cell.configured, true);
  assert.equal(cell.due, false);
  assert.equal(cell.editable, false);
  assert.equal(cell.handling, 'external');
  assert.equal(cell.title_key, VAT_EXTERNAL_TITLE_KEY);
});

test('setup gap skips vat_frequency when selected-period handling is external', () => {
  const gap = clientReportingSetupGaps({
    business_type: 'עוסק מורשה',
    vat_type: 'yes',
    vat_frequency: 'monthly',
    vat_due_type: 'regular',
    vat_handling: 'external',
  });
  assert.ok(!gap.missing.includes('vat_frequency'));
});

test('NULL due_date does not become nullT00:00:00.000Z', () => {
  assert.equal(isoDateOnlyOrNull(null), null);
  assert.equal(isoDateOnlyOrNull('null'), null);
  assert.equal(isoDateOnlyOrNull('2026-11-16'), '2026-11-16');
});

test('filed statuses are not office-exclusion targets; ALLOW.vat_frequency stays legal-only', () => {
  assert.equal(vatStatusPreservesFilingHistory('reported'), true);
  assert.equal(vatStatusPreservesFilingHistory('ready_to_report'), false);
  const settings = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-settings.service.ts'),
    'utf8',
  );
  assert.match(settings, /vat_frequency: new Set\(\['monthly', 'bi_monthly', 'not_relevant'\]\)/);
  assert.doesNotMatch(settings, /vat_frequency: new Set\(\[[^\]]*external/);
});

test('enable and disable טיפול חיצוני never write vat_frequency, even if a different cadence token is sent', () => {
  assert.deepEqual(
    mapVatFrequencyUiToStored({
      vatType: 'yes',
      uiFrequency: 'monthly',
      previousFrequency: 'monthly',
    }),
    { frequency: 'monthly', handling: 'office', writeFrequency: false },
  );
  assert.deepEqual(
    mapVatFrequencyUiToStored({
      vatType: 'yes',
      uiFrequency: 'bi_monthly',
      previousFrequency: 'monthly',
    }),
    { frequency: 'monthly', handling: 'office', writeFrequency: false },
  );
  assert.deepEqual(
    mapVatFrequencyUiToStored({
      vatType: 'yes',
      uiFrequency: 'external',
      previousFrequency: 'bi_monthly',
    }),
    { frequency: 'bi_monthly', handling: 'external', writeFrequency: false },
  );
});

test('handling RPC is required for external and for office restore, not for ordinary cadence save', () => {
  assert.equal(
    vatRegistrationNeedsHandlingRpc({
      vatType: 'yes',
      uiFrequency: 'external',
      selectedPeriodKey: '2026-11',
      currentHandling: 'office',
    }),
    true,
  );
  assert.equal(
    vatRegistrationNeedsHandlingRpc({
      vatType: 'yes',
      uiFrequency: 'monthly',
      selectedPeriodKey: '2026-11',
      currentHandling: 'external',
    }),
    true,
  );
  assert.equal(
    vatRegistrationNeedsHandlingRpc({
      vatType: 'yes',
      uiFrequency: 'monthly',
      selectedPeriodKey: '2026-11',
      currentHandling: 'office',
    }),
    false,
  );
  assert.equal(
    vatRegistrationNeedsHandlingRpc({
      vatType: 'patur',
      uiFrequency: 'not_relevant',
      selectedPeriodKey: '2026-11',
      currentHandling: 'office',
    }),
    false,
  );
});

test('W2 bimonthly due tab 12.26 is inside 11.26–02.27 window and 10.26 is not', () => {
  assert.equal(vatReportDueOperationalPeriodKey('2026-11-12'), '2026-12');
  assert.equal(
    vatDueTabInHandlingWindow({ dueTab: '2026-12', selected: '2026-11', nextFrom: '2027-02' }),
    true,
  );
  assert.equal(
    vatDueTabInHandlingWindow({ dueTab: '2026-10', selected: '2026-11', nextFrom: '2027-02' }),
    false,
  );
});

test('handling-only RPC is atomic, service_role, and does not recompute after write', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/307_client_operations_vat_handling_revisions.sql'),
    'utf8',
  );
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  const tasks = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  assert.match(sql, /create table if not exists public\.client_vat_handling_revisions/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /grant execute on function public\.apply_client_tax_vat_handling_patch/);
  assert.match(sql, /to service_role/);
  assert.match(sql, /from anon, authenticated/);
  assert.match(sql, /VERSION_CONFLICT/);
  assert.match(sql, /on conflict \(organization_id, client_id, effective_from_period_key\) do update/);
  assert.doesNotMatch(sql, /foreach v_id in array/);
  assert.match(sql, /o\.id = any\(p_deactivate_ids\)/);
  assert.match(commands, /applyVatHandlingRegistrationCommand/);
  assert.match(commands, /timer\.mark\('vat_handling_patch'\)[\s\S]*return outHandling/);
  assert.doesNotMatch(
    commands.slice(commands.indexOf('vat_handling_patch'), commands.indexOf('return outHandling')),
    /recomputeClientObligationsAndTasks/,
  );
  assert.match(tasks, /isoDateOnlyOrNull\(ob\.due_date\)/);
  assert.doesNotMatch(tasks, /String\(ob\.due_date\)\.slice\(0, 10\)T00:00:00/);
  assert.match(tasks, /shouldSkipVatOfficeWorkForHandling/);
  const handling = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-vat-handling.service.ts'),
    'utf8',
  );
  const caseRead = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const mapper = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-vat-handling.pure.ts'),
    'utf8',
  );
  const settingsBlock = handling.slice(handling.indexOf('const settings:'), handling.indexOf('p_settings: settings'));
  assert.match(handling, /isForbiddenHandlingCadenceChange/);
  assert.match(handling, /לא ניתן לשנות תדירות מע״מ בעת הפעלה או כיבוי של טיפול חיצוני/);
  assert.doesNotMatch(settingsBlock, /vat_frequency/);
  assert.doesNotMatch(mapper, /writeFrequency: true/);
  assert.match(caseRead, /legal_frequency: vatLegalFrequency/);
});
