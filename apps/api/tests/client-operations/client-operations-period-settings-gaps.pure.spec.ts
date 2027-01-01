/**
 * Independent locks for GAP-01 / GAP-02 / GAP-03.
 * Tax save rebuilds the effective period and later grains; earlier history stays frozen.
 * Do not invent טיפול חיצוני, cadence, filings, payments, or documents.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeOperationalPeriodApplicability,
  periodKeysToReconcileOnTaxSave,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function live(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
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

function semantics(
  periodKey: string,
  openPeriodKey: string,
  liveInputs: OperationalPeriodSnapshotInputs,
  snapshot: object | null = null,
) {
  return resolveRegistryObligationSemantics({
    periodKey,
    openPeriodKey,
    live: liveInputs,
    snapshot,
  });
}

const opened2026 = [
  '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
];

test('GAP-01 January captured without ITA does not inherit an April ITA enable', () => {
  const afterApril = live({
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
  });
  const janPinned = {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    income_tax_advance_enabled: null,
    income_tax_advance_frequency: null,
    income_tax_advance_applicable: false,
  };
  const jan = semantics('2026-01', '2026-04', afterApril, janPinned);
  assert.equal(jan.income_tax_advance.configured, false);
  assert.equal(jan.income_tax_advance.due, false);

  const keys = periodKeysToReconcileOnTaxSave({
    effectivePeriodKey: '2026-04',
    openPeriodKey: '2026-04',
    existingSnapshotPeriodKeys: ['2026-01', '2026-04', '2026-12'],
    openedPeriodKeys: opened2026,
  });
  assert.ok(!keys.includes('2026-01'));
  assert.ok(!keys.includes('2026-03'));
  assert.deepEqual(
    keys.filter((key) => key < '2026-04'),
    [],
    'April tax save must not rewrite January–March history',
  );
});

test('GAP-02 a December snapshot captured before April must not hide April-forward ITA after December closes', () => {
  const afterApril = live({
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
  });
  const keys = periodKeysToReconcileOnTaxSave({
    effectivePeriodKey: '2026-04',
    openPeriodKey: '2026-03',
    existingSnapshotPeriodKeys: ['2026-01', '2026-12'],
    openedPeriodKeys: opened2026,
  });
  assert.ok(keys.includes('2026-04'));
  assert.ok(keys.includes('2026-12'));
  assert.ok(!keys.includes('2026-01'));

  const appl = computeOperationalPeriodApplicability('2026-12', afterApril);
  assert.equal(appl.income_tax_advance_applicable, true);
  const refreshedDec = {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_applicable: appl.income_tax_advance_applicable,
  };
  const decAfterClose = semantics('2026-12', '2027-01', afterApril, refreshedDec);
  assert.equal(decAfterClose.income_tax_advance.configured, true);
  assert.equal(decAfterClose.income_tax_advance.due, true);
  assert.equal(decAfterClose.income_tax_advance.handling, 'office');
});

test('GAP-03 January captured VAT cadence does not inherit an April cadence change', () => {
  const afterApril = live({ vat_frequency: 'bi_monthly' });
  const janPinned = { vat_type: 'yes', vat_frequency: 'monthly' };
  const jan = semantics('2026-01', '2026-04', afterApril, janPinned);
  assert.equal(jan.vat.vat_frequency, 'monthly');
  assert.equal(jan.vat.due, true);
  const apr = semantics('2026-04', '2026-04', afterApril, null);
  assert.equal(apr.vat.vat_frequency, 'bi_monthly');

  const keys = periodKeysToReconcileOnTaxSave({
    effectivePeriodKey: '2026-04',
    openPeriodKey: '2026-04',
    existingSnapshotPeriodKeys: ['2026-01', '2026-04'],
    openedPeriodKeys: opened2026,
  });
  assert.ok(!keys.includes('2026-01'));
  assert.ok(keys.includes('2026-04'));
});

test('historical selected tab yields no snapshot rebuild keys', () => {
  assert.deepEqual(
    periodKeysToReconcileOnTaxSave({
      effectivePeriodKey: '2026-01',
      openPeriodKey: '2026-04',
      existingSnapshotPeriodKeys: opened2026,
      openedPeriodKeys: opened2026,
    }),
    [],
  );
});

test('tax-settings command paths pass the selected period into reconcile', () => {
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-commands.service.ts'),
    'utf8',
  );
  const taxCommands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  assert.match(commands, /operationalPeriodKey:\s*selectedPeriodKey/);
  assert.match(taxCommands, /operationalPeriodKey:\s*selectedPeriodKey/);
});
