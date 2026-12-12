import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  incomeTaxAdvanceObligationCoversOperationalPeriod,
  incomeTaxAdvanceStatusPreservesFilingHistory,
  isIncomeTaxAdvanceExternalHandling,
  mapIncomeTaxAdvanceFrequencyUiToStored,
  mapIncomeTaxAdvanceStoredToUiFrequency,
} from '../../src/domains/client-operations/client-operations-income-tax-advance-handling.pure.js';
import {
  incomeTaxAdvanceFilingPeriodIdentity,
  resolveIncomeTaxAdvanceMaterialForPeriod,
  resolveRegistryObligationSemantics,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { formatIncomeTaxAdvanceRegistryFrequencyDisplayHe } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import { registryIncomeTaxAdvanceShowsExternalSquare } from '../../../web/src/lib/client-operations-ita-external-cell.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('UI external token maps to handling, never a stored frequency', () => {
  assert.deepEqual(
    mapIncomeTaxAdvanceFrequencyUiToStored({ enabled: true, uiFrequency: 'external' }),
    { frequency: null, handling: 'external' },
  );
  assert.deepEqual(
    mapIncomeTaxAdvanceFrequencyUiToStored({ enabled: true, uiFrequency: 'monthly' }),
    { frequency: 'monthly', handling: 'office' },
  );
  assert.equal(
    mapIncomeTaxAdvanceStoredToUiFrequency({ frequency: null, handling: 'external' }),
    'external',
  );
  assert.equal(isIncomeTaxAdvanceExternalHandling('external'), true);
});

test('external handling greys every working month and is not due', () => {
  const live = {
    vat_type: null,
    vat_frequency: null,
    payroll_flag: null,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: null,
    income_tax_advance_handling: 'external',
    income_tax_deductions_enabled: null,
    income_tax_deductions_file_number: null,
    income_tax_deductions_frequency: null,
    national_insurance_type: null,
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: null,
  };
  const even = resolveRegistryObligationSemantics({
    periodKey: '2026-08',
    openPeriodKey: '2026-08',
    live,
  });
  const odd = resolveRegistryObligationSemantics({
    periodKey: '2026-07',
    openPeriodKey: '2026-07',
    live,
  });
  assert.equal(even.income_tax_advance.configured, true);
  assert.equal(even.income_tax_advance.due, false);
  assert.equal(even.income_tax_advance.handling, 'external');
  assert.equal(odd.income_tax_advance.configured, true);
  assert.equal(odd.income_tax_advance.due, false);
  assert.equal(
    incomeTaxAdvanceFilingPeriodIdentity({
      enabled: true,
      frequency: null,
      handling: 'external',
      operational_period_key: '2026-08',
    }),
    null,
  );
  const cell = resolveIncomeTaxAdvanceMaterialForPeriod({
    period_fact: false,
    has_period_fact: true,
    legacy_profile_flag: null,
    operational_period_key: '2026-08',
    default_period_key: '2026-08',
    advance_configured: true,
    advance_due: false,
    handling: 'external',
  });
  assert.equal(cell.configured, true);
  assert.equal(cell.editable, false);
  assert.equal(cell.handling, 'external');
  assert.equal(cell.title_key, 'clientOperations.incomeTaxAdvancesExternalHandling');
  assert.equal(
    formatIncomeTaxAdvanceRegistryFrequencyDisplayHe({
      enabled: true,
      frequency: null,
      handling: 'external',
    }),
    'טיפול חיצוני',
  );

  const historical = resolveRegistryObligationSemantics({
    periodKey: '2026-07',
    openPeriodKey: '2026-08',
    live,
    snapshot: {
      income_tax_advance_enabled: true,
      income_tax_advance_frequency: 'monthly',
    },
  });
  assert.equal(historical.income_tax_advance.configured, true);
  assert.equal(historical.income_tax_advance.due, false);
  assert.equal(historical.income_tax_advance.handling, 'external');
  const historicalCell = resolveIncomeTaxAdvanceMaterialForPeriod({
    period_fact: false,
    has_period_fact: true,
    legacy_profile_flag: null,
    operational_period_key: '2026-07',
    default_period_key: '2026-08',
    advance_configured: true,
    advance_due: false,
    handling: 'external',
  });
  assert.equal(historicalCell.configured, true);
  assert.equal(historicalCell.editable, false);
  assert.equal(historicalCell.handling, 'external');
  assert.equal(historicalCell.title_key, 'clientOperations.incomeTaxAdvancesExternalHandling');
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
  assert.match(tab, /income_tax_advance_frequency[\s\S]*value: 'external'/);
  assert.match(settings, /isIncomeTaxAdvanceUiExternalFrequency/);
  assert.match(
    settings,
    /!isIncomeTaxAdvanceExternalHandling\(r\.income_tax_advance_handling\)/,
  );
  assert.doesNotMatch(settings, /freq: new Set\(\[[^\]]*external/);
});

test('external handling deactivates current ITA office work without delete or filed', () => {
  const core = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const catalog = readFileSync(join(dir, '../../src/shared/platform-event-catalog.ts'), 'utf8');
  const helperStart = core.indexOf('async function excludeIncomeTaxAdvanceOfficeObligationForExternalHandling');
  const helper = core.slice(helperStart);
  assert.match(core, /excludeIncomeTaxAdvanceOfficeObligationForExternalHandling/);
  assert.match(helper, /obligation_type', 'income_tax_advance'/);
  assert.match(helper, /status: 'resolved'/);
  assert.doesNotMatch(helper, /reported_and_paid/);
  assert.doesNotMatch(helper, /\.delete\(/);
  assert.match(helper, /emitObligationOfficeResponsibilityEndedWorkEvent/);
  assert.match(helper, /income_tax_advance_external_handling/);
  assert.match(catalog, /client_operations\.obligation_office_responsibility_ended/);
  assert.match(core, /onConflict: 'organization_id,client_id,obligation_type,period_key'/);
});

test('current-period ITA identities cover monthly and range keys; history is preserved', () => {
  assert.equal(
    incomeTaxAdvanceObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-11',
      operationalPeriodKey: '2026-11',
    }),
    true,
  );
  assert.equal(
    incomeTaxAdvanceObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-10_2026-11',
      operationalPeriodKey: '2026-11',
    }),
    true,
  );
  assert.equal(
    incomeTaxAdvanceObligationCoversOperationalPeriod({
      obligationPeriodKey: '2026-10',
      operationalPeriodKey: '2026-11',
    }),
    false,
  );
  assert.equal(incomeTaxAdvanceStatusPreservesFilingHistory('reported'), true);
  assert.equal(incomeTaxAdvanceStatusPreservesFilingHistory('ready_to_report'), false);
});

test('registry renders a grey inactive ITA square with external tooltip instead of a dash', () => {
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const helper = readFileSync(
    join(dir, '../../../web/src/lib/client-operations-ita-external-cell.pure.ts'),
    'utf8',
  );
  const rpc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-facts.rpc.ts'),
    'utf8',
  );
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  assert.match(view, /registryIncomeTaxAdvanceShowsExternalSquare/);
  assert.match(view, /client-operations-ita-external-square/);
  assert.match(view, /nx-co-sheet__material-slot is-inactive/);
  assert.match(view, /clientOperations\.incomeTaxAdvancesExternalHandling/);
  assert.doesNotMatch(
    view.slice(view.indexOf('registryIncomeTaxAdvanceShowsExternalSquare'), view.indexOf('registryIncomeTaxAdvanceShowsExternalSquare') + 800),
    /nx-co-sheet__plain-dash/,
  );
  assert.match(helper, /handling === 'external'/);
  assert.match(rpc, /income_tax_advance_handling/);
  assert.match(registry, /income_tax_advance_handling/);
  assert.match(registry, /from\('client_tax_settings'\)/);
  assert.match(registry, /select\('client_id, income_tax_advance_handling'\)/);
  assert.equal(
    registryIncomeTaxAdvanceShowsExternalSquare({
      material_cells: { income_tax_advance: { handling: 'external' } },
    }),
    true,
  );
  assert.equal(
    registryIncomeTaxAdvanceShowsExternalSquare({
      material_cells: { income_tax_advance: { handling: 'office' } },
      cell_label_keys: {},
    }),
    false,
  );
  assert.equal(
    registryIncomeTaxAdvanceShowsExternalSquare({
      cell_label_keys: { income_tax_advance: 'clientOperations.incomeTaxAdvancesExternalHandling' },
    }),
    true,
  );
});

test('tax nested modals reuse the shared Client Operations save chrome', () => {
  const taxTab = readFileSync(join(dir, '../../../web/src/components/ClientTaxesTab.tsx'), 'utf8');
  assert.match(taxTab, /useClientOperationsModalSave/);
  assert.match(taxTab, /ClientOperationsModalSaveChrome/);
  assert.match(taxTab, /handleSaveVatRegistration/);
  assert.match(taxTab, /handleAdvanceModalSave/);
  assert.match(taxTab, /handleDeductionsModalSave/);
  assert.match(taxTab, /handleNationalInsuranceModalSave/);
  assert.match(taxTab, /taxSaveChrome/);
  assert.doesNotMatch(taxTab, /const \[isSaving, setIsSaving\]/);
});

test('migration 259 is additive, atomic for custom-column settings, and keeps schema on rollback', () => {
  const migration = readFileSync(
    join(dir, '../../../../supabase/migrations/259_client_operations_ita_handling_and_file_number.sql'),
    'utf8',
  );
  assert.match(migration, /add column if not exists income_tax_advance_handling/);
  assert.match(migration, /add column if not exists income_tax_file_number/);
  assert.match(migration, /apply_client_operations_custom_column_period_settings/);
  assert.match(migration, /on conflict \(organization_id, column_id, operational_period_key\) do nothing/);
  assert.match(migration, /auto_extend_to_future = coalesce\(p_auto_extend_to_future, false\)/);
  assert.match(migration, /grant execute on function public\.apply_client_operations_custom_column_period_settings/);
  assert.match(migration, /Do NOT drop those columns/);
  assert.match(migration, /Safe rollback of BUG-002–007 is API \+ Web only/);
  assert.doesNotMatch(migration, /drop column if exists income_tax_advance_handling/);
  assert.doesNotMatch(migration, /drop column if exists income_tax_file_number/);
  assert.doesNotMatch(migration, /period_values/);
});
