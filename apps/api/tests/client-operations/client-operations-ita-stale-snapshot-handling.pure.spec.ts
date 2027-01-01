/**
 * ITA handling must not be reconstructed from snapshot applicability (e5389c66 regression).
 * applicable=false, NULL snapshot fields, and a missing snapshot are not טיפול חיצוני.
 * Tab switch does not change office/external. Cadence חודשי / דו־חודשי is unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  officeResponsibleForReportingFamilyInPeriod,
} from '../../src/domains/client-operations/client-operations-office-responsibility.pure.js';
import {
  resolveIncomeTaxAdvancePeriodHandling,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function liveOffice(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: false,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_handling: 'office',
    income_tax_deductions_enabled: null,
    income_tax_deductions_file_number: null,
    income_tax_deductions_frequency: null,
    national_insurance_type: null,
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: null,
    ...over,
  };
}

function semantics(
  periodKey: string,
  openPeriodKey: string,
  live: OperationalPeriodSnapshotInputs,
  snapshot: object | null = null,
) {
  return resolveRegistryObligationSemantics({ periodKey, openPeriodKey, live, snapshot });
}

const staleDec1 = {
  vat_type: 'yes',
  vat_frequency: 'monthly',
  income_tax_advance_enabled: null,
  income_tax_advance_frequency: null,
  income_tax_advance_applicable: false,
};

test('1 — monthly office: 11.26 → 12.26 → 01.27 → 11.26 keeps office handling', () => {
  const live = liveOffice({ income_tax_advance_frequency: 'monthly' });
  const novSnap = {
    ...staleDec1,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_applicable: true,
  };
  const openNov = '2026-11';
  for (const tab of ['2026-11', '2026-12', '2027-01'] as const) {
    const row = semantics(tab, openNov, live, tab === '2026-12' ? staleDec1 : novSnap);
    assert.equal(row.income_tax_advance.handling, 'office', tab);
    assert.equal(row.income_tax_advance.configured, true, tab);
    assert.equal(row.income_tax_advance.due, true, tab);
  }
  const back = semantics('2026-11', openNov, live, novSnap);
  assert.equal(back.income_tax_advance.handling, 'office');
  assert.deepEqual(semantics('2026-12', openNov, live, staleDec1), semantics('2026-12', openNov, live, staleDec1));
});

test('2 — bi_monthly office: even due, odd not due, handling stays office', () => {
  const live = liveOffice({ income_tax_advance_frequency: 'bi_monthly' });
  const open = '2026-11';
  const nov = semantics('2026-11', open, live, {
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'bi_monthly',
    income_tax_advance_applicable: false,
  });
  const dec = semantics('2026-12', open, live, staleDec1);
  assert.equal(nov.income_tax_advance.handling, 'office');
  assert.equal(nov.income_tax_advance.configured, true);
  assert.equal(nov.income_tax_advance.due, false);
  assert.equal(dec.income_tax_advance.handling, 'office');
  assert.equal(dec.income_tax_advance.configured, true);
  assert.equal(dec.income_tax_advance.due, true);
});

test('3 — live external stays external on open and future tabs', () => {
  const live = liveOffice({
    income_tax_advance_handling: 'external',
    income_tax_advance_frequency: null,
  });
  const nov = semantics('2026-11', '2026-11', live, null);
  const dec = semantics('2026-12', '2026-11', live, staleDec1);
  assert.equal(nov.income_tax_advance.handling, 'external');
  assert.equal(nov.income_tax_advance.due, false);
  assert.equal(dec.income_tax_advance.handling, 'external');
  assert.equal(dec.income_tax_advance.due, false);
});

test('4 — production 01.12 snapshot NULL/false does not override live office + cadence', () => {
  const live = liveOffice({ income_tax_advance_frequency: 'bi_monthly' });
  const handling = resolveIncomeTaxAdvancePeriodHandling({
    periodKey: '2026-12',
    openPeriodKey: '2026-11',
    liveHandling: 'office',
    snapshotApplicable: false,
    configured: true,
    frequencyDue: true,
  });
  const row = semantics('2026-12', '2026-11', live, staleDec1);
  assert.equal(handling, 'office');
  assert.equal(row.income_tax_advance.handling, 'office');
  assert.equal(row.income_tax_advance.due, true);
  assert.equal(row.income_tax_advance.configured, true);
});

test('5 — missing snapshot does not change live office settings', () => {
  const live = liveOffice();
  const row = semantics('2026-12', '2026-11', live, null);
  assert.equal(row.income_tax_advance.handling, 'office');
  assert.equal(row.income_tax_advance.configured, true);
  assert.equal(row.income_tax_advance.due, true);
});

test('6 — first mark in a new month: empty snapshot + live office is not external', () => {
  const live = liveOffice({ income_tax_advance_frequency: 'monthly' });
  const row = semantics('2027-01', '2026-12', live, {});
  assert.equal(row.income_tax_advance.handling, 'office');
  assert.equal(row.income_tax_advance.due, true);
});

test('7-8 — live external from the open period does not rewrite a closed office month', () => {
  const live = liveOffice({ income_tax_advance_handling: 'external' });
  const oct = semantics('2026-10', '2026-11', live, {
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_applicable: true,
  });
  const nov = semantics('2026-11', '2026-11', live, null);
  assert.equal(oct.income_tax_advance.handling, 'office');
  assert.equal(oct.income_tax_advance.due, true);
  assert.equal(nov.income_tax_advance.handling, 'external');
});

test('10 — KPI / Work Engine helper matches cell handling', () => {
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
  assert.equal(
    officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_advance',
      periodKey: '2026-12',
      openPeriodKey: '2026-11',
      incomeTaxAdvance: {
        liveHandling: 'external',
        snapshotApplicable: true,
        configured: true,
        frequencyDue: true,
      },
    }),
    false,
  );
});

test('11 — registry GET does not write snapshots; handling resolver ignores applicable', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const period = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.pure.ts'),
    'utf8',
  );
  const helperStart = period.indexOf('export function resolveIncomeTaxAdvancePeriodHandling');
  const helper = period.slice(helperStart, helperStart + 900);
  assert.doesNotMatch(registry, /ensurePeriodApplicabilitySnapshots/);
  assert.doesNotMatch(helper, /snapshotApplicable === false/);
  assert.match(helper, /void input\.snapshotApplicable/);
});

test('12 — reload of the same tab does not flip handling', () => {
  const live = liveOffice({ income_tax_advance_frequency: 'bi_monthly' });
  const first = semantics('2026-12', '2026-11', live, staleDec1);
  const second = semantics('2026-12', '2026-11', live, staleDec1);
  assert.deepEqual(second, first);
  assert.equal(first.income_tax_advance.handling, 'office');
});
