import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  incomeTaxDeductionsNiAutoEligible,
  incomeTaxDeductionsObligationCoversOperationalPeriod,
  incomeTaxDeductionsOfficeReportingComplete,
  incomeTaxDeductionsStatusPreservesFilingHistory,
  isIncomeTaxDeductionsExternalHandling,
  mapIncomeTaxDeductionsFrequencyUiToStored,
  mapIncomeTaxDeductionsStoredToUiFrequency,
} from '../../src/domains/client-operations/client-operations-income-tax-deductions-handling.pure.js';
import {
  buildIncomeTaxDeductionsRegistryCell,
  resolveIncomeTaxDeductionsApplicability,
  resolveRegistryObligationSemantics,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('UI external token maps to handling, never a stored frequency', () => {
  assert.deepEqual(
    mapIncomeTaxDeductionsFrequencyUiToStored({ enabled: true, uiFrequency: 'external' }),
    { frequency: null, handling: 'external' },
  );
  assert.deepEqual(
    mapIncomeTaxDeductionsFrequencyUiToStored({ enabled: true, uiFrequency: 'monthly' }),
    { frequency: 'monthly', handling: 'office' },
  );
  assert.equal(
    mapIncomeTaxDeductionsStoredToUiFrequency({ frequency: null, handling: 'external' }),
    'external',
  );
  assert.equal(isIncomeTaxDeductionsExternalHandling('external'), true);
  assert.equal(isIncomeTaxDeductionsExternalHandling('office'), false);
});

test('external handling is complete with file and does not require cadence', () => {
  assert.equal(
    incomeTaxDeductionsOfficeReportingComplete({
      enabled: true,
      fileNumber: '123456',
      frequency: null,
      handling: 'external',
    }),
    true,
  );
  assert.equal(
    incomeTaxDeductionsOfficeReportingComplete({
      enabled: true,
      fileNumber: '123456',
      frequency: null,
      handling: 'office',
    }),
    false,
  );
  assert.equal(
    incomeTaxDeductionsNiAutoEligible({ enabled: true, fileNumber: '123456' }),
    true,
  );
});

test('external handling is not ITD-due; NI coupling stays file-based', () => {
  assert.equal(
    resolveIncomeTaxDeductionsApplicability({
      file_number: '123456',
      frequency: 'monthly',
      operational_period_key: '2026-08',
      handling: 'external',
    }),
    false,
  );
  assert.equal(
    resolveIncomeTaxDeductionsApplicability({
      file_number: '123456',
      frequency: 'monthly',
      operational_period_key: '2026-08',
      handling: 'office',
    }),
    true,
  );
  const cell = buildIncomeTaxDeductionsRegistryCell({
    configured: true,
    due: false,
    completed: false,
    handling: 'external',
  });
  assert.equal(cell.applicable, false);
  assert.equal(cell.editable, false);
  assert.equal(cell.handling, 'external');
  assert.equal(cell.title_key, 'clientOperations.incomeTaxDeductionsExternalHandling');
});

test('live external handling greys every working month without faking a frequency', () => {
  const semantics = resolveRegistryObligationSemantics({
    periodKey: '2026-08',
    openPeriodKey: '2026-08',
    live: {
      vat_type: null,
      vat_frequency: null,
      payroll_flag: null,
      income_tax_advance_enabled: null,
      income_tax_advance_frequency: null,
      income_tax_deductions_enabled: true,
      income_tax_deductions_file_number: '123456',
      income_tax_deductions_frequency: null,
      income_tax_deductions_handling: 'external',
      national_insurance_type: null,
      national_insurance_monthly_amount: null,
      national_insurance_deductions_file_number: '12345600',
    },
  });
  assert.equal(semantics.income_tax_deductions.configured, true);
  assert.equal(semantics.income_tax_deductions.due, false);
  assert.equal(semantics.income_tax_deductions.handling, 'external');
  assert.equal(semantics.national_insurance_deductions.configured, true);
  assert.equal(semantics.national_insurance_deductions.due, true);
});

test('dropdown option is UI-only; ALLOW.freq stays cadence-only', () => {
  const tab = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-tab-read-model.service.ts'),
    'utf8',
  );
  const settings = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-settings.service.ts'),
    'utf8',
  );
  assert.match(tab, /value: 'external'/);
  assert.match(settings, /freq: new Set\(\['monthly', 'bi_monthly', 'semi_annual'\]\)/);
  assert.match(settings, /isIncomeTaxDeductionsUiExternalFrequency/);
  assert.doesNotMatch(settings, /freq: new Set\(\[[^\]]*external/);
});

test('effective-period ITD identities cover monthly and range keys', () => {
  assert.equal(
    incomeTaxDeductionsObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-11',
      operationalPeriodKey: '2026-11',
    }),
    true,
  );
  assert.equal(
    incomeTaxDeductionsObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-10_2026-11',
      operationalPeriodKey: '2026-11',
    }),
    true,
  );
  assert.equal(
    incomeTaxDeductionsObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-10',
      operationalPeriodKey: '2026-11',
    }),
    false,
  );
  assert.equal(incomeTaxDeductionsStatusPreservesFilingHistory('reported'), true);
  assert.equal(incomeTaxDeductionsStatusPreservesFilingHistory('ready_to_process'), false);
});

test('external handling deactivates current ITD office work without delete or filed', () => {
  const core = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const catalog = readFileSync(join(dir, '../../src/shared/platform-event-catalog.ts'), 'utf8');
  const dashboard = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const helperStart = core.indexOf('async function excludeIncomeTaxDeductionsOfficeObligationForExternalHandling');
  const helper = core.slice(helperStart);
  assert.match(core, /excludeIncomeTaxDeductionsOfficeObligationForExternalHandling/);
  assert.match(helper, /obligation_type', 'income_tax_deductions'/);
  assert.match(helper, /status: 'resolved'/);
  assert.doesNotMatch(helper, /reported_and_paid/);
  assert.doesNotMatch(helper, /\.delete\(/);
  assert.match(helper, /emitObligationOfficeResponsibilityEndedWorkEvent/);
  assert.match(catalog, /client_operations\.obligation_office_responsibility_ended/);
  assert.match(dashboard, /obligationFactIsActive\(itdFact\?\.is_active\)/);
  assert.doesNotMatch(core, /national_insurance_deductions[\s\S]{0,80}excludeIncomeTaxDeductions/);
});
