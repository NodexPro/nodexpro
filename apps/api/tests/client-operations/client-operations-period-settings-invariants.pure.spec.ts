/**
 * Independent period-settings / snapshot integrity locks.
 * Asserts approved business results, not production algorithm copy.
 * Does not change VAT cadence, NI 100/102, payroll, annual, or capital rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  historicalPeriodUsesFrozenSnapshot,
  isEmptyPreSetupObligationSnapshot,
  resolveIncomeTaxAdvancePeriodHandling,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import {
  nextVatHandlingRevisionFrom,
  resolveVatHandlingForPeriod,
} from '../../src/domains/client-operations/client-operations-vat-handling.pure.js';
import { officeResponsibleForReportingFamilyInPeriod } from '../../src/domains/client-operations/client-operations-office-responsibility.pure.js';
import {
  listCalendarYearPeriodKeys,
  listWorkYearPeriodKeysToOpen,
} from '../../src/domains/client-operations/client-operations-work-year.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function live(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: false,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_handling: 'office',
    income_tax_deductions_enabled: true,
    income_tax_deductions_file_number: 'ITD-1',
    income_tax_deductions_frequency: 'monthly',
    income_tax_deductions_handling: 'office',
    national_insurance_type: 'yes',
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: 'NI-1',
    ...over,
  };
}

function semantics(
  periodKey: string,
  openPeriodKey: string,
  liveInputs: OperationalPeriodSnapshotInputs,
  snapshot: object | null = null,
  vatHandling?: string | null,
) {
  return resolveRegistryObligationSemantics({
    periodKey,
    openPeriodKey,
    live: liveInputs,
    snapshot,
    vatHandling,
  });
}

const emptyItaSnap = {
  vat_type: 'yes',
  vat_frequency: 'monthly',
  income_tax_advance_enabled: null,
  income_tax_advance_frequency: null,
  income_tax_advance_applicable: false,
};

test('opening a calendar year yields 12 tab identities and does not freeze tax', () => {
  assert.deepEqual(listCalendarYearPeriodKeys(2027), [
    '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06',
    '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12',
  ]);
  assert.deepEqual(
    listWorkYearPeriodKeysToOpen({
      workYear: 2027,
      workStartPeriodKey: '2026-10',
      openedYears: [2026],
    }),
    listCalendarYearPeriodKeys(2027),
  );
  const workYear = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-work-year.service.ts'),
    'utf8',
  );
  assert.match(workYear, /Identities only — never writes applicability snapshots or tax settings/);
  assert.doesNotMatch(workYear, /ensurePeriodApplicabilitySnapshots|client_tax_settings/);
});

test('registry GET does not write snapshots or opened-year identities', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const routes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  const getSlice = routes.slice(
    routes.indexOf("router.get('/registry'"),
    routes.indexOf("router.post('/registry/commands'"),
  );
  assert.doesNotMatch(registry, /ensurePeriodApplicabilitySnapshots/);
  assert.doesNotMatch(getSlice, /ensurePeriodApplicabilitySnapshots|insertOpenedWorkYearPeriodKeys/);
});

test('VAT handling April-forward keeps a later July office revision', () => {
  const revisions = [
    { effective_from_period_key: '2026-04', handling: 'external' as const },
    { effective_from_period_key: '2026-07', handling: 'office' as const },
  ];
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-03', revisions }), 'office');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-04', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-06', revisions }), 'external');
  assert.equal(resolveVatHandlingForPeriod({ periodKey: '2026-07', revisions }), 'office');
  assert.equal(nextVatHandlingRevisionFrom(revisions, '2026-04'), '2026-07');
});

test('pinned historical VAT cadence is not overwritten by a later live frequency change', () => {
  const janPinned = { vat_type: 'yes', vat_frequency: 'monthly' };
  const liveAfter = live({ vat_frequency: 'bi_monthly' });
  const jan = semantics('2026-01', '2026-04', liveAfter, janPinned);
  const apr = semantics('2026-04', '2026-04', liveAfter, null);
  assert.equal(jan.vat.vat_frequency, 'monthly');
  assert.equal(jan.vat.due, true);
  assert.equal(apr.vat.vat_frequency, 'bi_monthly');
  assert.equal(apr.vat.due, true);
});

test('stale ITA snapshot applicable=false is not טיפול חיצוני on open or future tabs', () => {
  const row = semantics('2026-12', '2026-11', live({ income_tax_advance_frequency: 'bi_monthly' }), emptyItaSnap);
  assert.equal(row.income_tax_advance.handling, 'office');
  assert.equal(row.income_tax_advance.configured, true);
  assert.equal(row.income_tax_advance.due, true);
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-12',
      openPeriodKey: '2026-11',
      liveHandling: 'office',
      snapshotApplicable: false,
      configured: true,
      frequencyDue: true,
    }),
    'office',
  );
  assert.equal(
    officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_advance',
      periodKey: '2026-12',
      openPeriodKey: '2026-11',
      incomeTaxAdvance: {
        liveHandling: 'office',
        snapshotApplicable: false,
        configured: true,
        frequencyDue: true,
      },
    }),
    true,
  );
});

test('missing snapshot and empty {} are not טיפול חיצוני and do not pin history', () => {
  assert.equal(isEmptyPreSetupObligationSnapshot({}), true);
  assert.equal(historicalPeriodUsesFrozenSnapshot('2026-01', '2026-04', {}), false);
  assert.equal(historicalPeriodUsesFrozenSnapshot('2026-01', '2026-04', null), false);
  const missing = semantics('2026-12', '2026-11', live(), null);
  assert.equal(missing.income_tax_advance.handling, 'office');
  assert.equal(missing.vat.handling, 'office');
});

test('live ITA/ITD external is not retroactive; NI 100/102 has no external handling', () => {
  const liveExt = live({
    income_tax_advance_handling: 'external',
    income_tax_deductions_handling: 'external',
  });
  const oct = semantics('2026-10', '2026-11', liveExt, {
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_deductions_enabled: true,
    income_tax_deductions_frequency: 'monthly',
  });
  const nov = semantics('2026-11', '2026-11', liveExt, null);
  assert.equal(oct.income_tax_advance.handling, 'office');
  assert.equal(oct.income_tax_deductions.handling, 'office');
  assert.equal(nov.income_tax_advance.handling, 'external');
  assert.equal(nov.income_tax_deductions.handling, 'external');
  assert.equal(
    officeResponsibleForReportingFamilyInPeriod({
      family: 'national_insurance_deductions',
      periodKey: '2026-12',
      openPeriodKey: '2026-11',
    }),
    true,
  );
});

test('bi_monthly ITA is due on even tabs only; monthly is due every tab; handling stays office', () => {
  const monthly = live({ income_tax_advance_frequency: 'monthly' });
  const bi = live({ income_tax_advance_frequency: 'bi_monthly' });
  assert.equal(semantics('2026-11', '2026-11', monthly).income_tax_advance.due, true);
  assert.equal(semantics('2026-12', '2026-11', monthly).income_tax_advance.due, true);
  assert.equal(semantics('2026-11', '2026-11', bi).income_tax_advance.due, false);
  assert.equal(semantics('2026-12', '2026-11', bi).income_tax_advance.due, true);
  assert.equal(semantics('2026-11', '2026-11', bi).income_tax_advance.handling, 'office');
  assert.equal(semantics('2026-12', '2026-11', bi).income_tax_advance.handling, 'office');
});

test('reload of the same tab is stable; tab order 11.26→12.26→01.27→11.26 does not flip handling', () => {
  const open = '2026-11';
  const current = live({ income_tax_advance_frequency: 'bi_monthly' });
  const tabs = ['2026-11', '2026-12', '2027-01', '2026-11'] as const;
  const first = tabs.map((tab) => semantics(tab, open, current, tab === '2026-12' ? emptyItaSnap : null));
  const second = tabs.map((tab) => semantics(tab, open, current, tab === '2026-12' ? emptyItaSnap : null));
  assert.deepEqual(second, first);
  assert.equal(first[0]?.income_tax_advance.handling, 'office');
  assert.equal(first[1]?.income_tax_advance.handling, 'office');
  assert.equal(first[2]?.income_tax_advance.handling, 'office');
});

test('annual and capital modules do not read period applicability snapshots', () => {
  const annual = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.ts'),
    'utf8',
  );
  assert.doesNotMatch(annual, /period_applicability_snapshots|resolveRegistryObligationSemantics/);
});

test('reconcile refuses historical selected tabs; material ensure is the remaining snapshot insert', () => {
  const periodSvc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.service.ts'),
    'utf8',
  );
  const custom = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts'),
    'utf8',
  );
  const reconcile = periodSvc.slice(
    periodSvc.indexOf('export async function reconcileCurrentOpenPeriodApplicabilitySnapshotForClient'),
    periodSvc.indexOf('export async function upsertPeriodMaterialFact'),
  );
  assert.match(reconcile, /selected < openPeriodKey/);
  assert.match(reconcile, /periodKeysToReconcileOnTaxSave/);
  assert.match(reconcile, /replace_client_operations_period_applicability_snapshot/);
  assert.equal((custom.match(/ensurePeriodApplicabilitySnapshots\(/g) ?? []).length, 1);
});
