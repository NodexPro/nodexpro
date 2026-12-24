import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveIncomeTaxAdvanceUiSelection,
  incomeTaxAdvanceSelectionChangesObligationIdentity,
  resolveIncomeTaxAdvanceStatusToProfile,
} from '../../src/domains/client-operations/client-tax-income-advance-selection.pure.js';
import { clientReportingSetupGaps } from '../../src/domains/client-operations/client-operations-reporting-setup-gaps.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('BUG-018: false is not בחר; לא is filled; null/undefined stay unset', () => {
  assert.equal(
    deriveIncomeTaxAdvanceUiSelection({
      income_tax_advance_enabled: false,
      profileAdvanceStatus: 'לא',
    }),
    'no',
  );
  assert.equal(
    deriveIncomeTaxAdvanceUiSelection({
      income_tax_advance_enabled: false,
      profileAdvanceStatus: null,
    }),
    'choose',
  );
  assert.equal(
    deriveIncomeTaxAdvanceUiSelection({
      income_tax_advance_enabled: false,
      profileAdvanceStatus: undefined,
    }),
    'choose',
  );
  assert.equal(
    deriveIncomeTaxAdvanceUiSelection({
      income_tax_advance_enabled: null,
      profileAdvanceStatus: 'לא',
    }),
    'no',
  );
  assert.equal(
    deriveIncomeTaxAdvanceUiSelection({
      income_tax_advance_enabled: true,
      profileAdvanceStatus: 'לא',
    }),
    'yes',
  );

  assert.equal(
    resolveIncomeTaxAdvanceStatusToProfile({
      income_tax_advance_enabled: false,
      income_tax_advance_percent: null,
      income_tax_advance_frequency: null,
      selectionInBody: 'no',
    }),
    'לא',
  );
  assert.equal(
    resolveIncomeTaxAdvanceStatusToProfile({
      income_tax_advance_enabled: false,
      income_tax_advance_percent: null,
      income_tax_advance_frequency: null,
      selectionInBody: 'choose',
    }),
    null,
  );
  assert.equal(
    resolveIncomeTaxAdvanceStatusToProfile({
      income_tax_advance_enabled: false,
      income_tax_advance_percent: null,
      income_tax_advance_frequency: null,
      selectionInBody: undefined,
    }),
    undefined,
  );

  assert.equal(
    incomeTaxAdvanceSelectionChangesObligationIdentity({
      previousEnabled: false,
      nextEnabled: false,
    }),
    false,
  );

  const unsetGaps = clientReportingSetupGaps({
    business_type: 'osek_murshe',
    vat_type: 'no',
    vat_frequency: null,
    vat_due_type: null,
    income_tax_advance_enabled: false,
    income_tax_advance_profile_status: null,
    national_insurance_type: 'not_applicable',
  });
  assert.deepEqual(unsetGaps.missing, ['income_tax_advance_applicability']);

  const noGaps = clientReportingSetupGaps({
    business_type: 'osek_murshe',
    vat_type: 'no',
    vat_frequency: null,
    vat_due_type: null,
    income_tax_advance_enabled: false,
    income_tax_advance_profile_status: 'לא',
    national_insurance_type: 'not_applicable',
  });
  assert.deepEqual(noGaps.missing, []);
  assert.deepEqual(noGaps.blocked, []);
});

test('BUG-018: בחר→לא does not change tax obligation identity key', () => {
  const taxSettings = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-settings.service.ts'),
    'utf8',
  );
  const identity = taxSettings.slice(
    taxSettings.indexOf('export function taxSettingsObligationIdentityKey'),
    taxSettings.indexOf('export type UpdateClientTaxSettingsOptions'),
  );
  assert.match(identity, /income_tax_advance_enabled/);
  assert.doesNotMatch(identity, /income_tax_advance_ui_selection|income_tax_advance_status/);
  assert.equal(
    incomeTaxAdvanceSelectionChangesObligationIdentity({
      previousEnabled: false,
      nextEnabled: false,
    }),
    false,
  );
  assert.equal(
    incomeTaxAdvanceSelectionChangesObligationIdentity({
      previousEnabled: false,
      nextEnabled: true,
    }),
    true,
  );
});

test('BUG-018: לא is written to the operational profile even when identity is unchanged', () => {
  const taxSettings = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-settings.service.ts'),
    'utf8',
  );
  assert.match(taxSettings, /syncIncomeTaxAdvanceStatusToProfile/);
  const afterIdentity = taxSettings.slice(
    taxSettings.indexOf('} else if (niAmountChanged)'),
  );
  assert.match(afterIdentity, /if \(!obligation_identity_changed\)/);
  assert.match(afterIdentity, /syncIncomeTaxAdvanceStatusToProfile\(/);
  assert.match(taxSettings, /deriveIncomeTaxAdvanceUiSelection\(/);
  assert.match(taxSettings, /resolveIncomeTaxAdvanceStatusToProfile\(/);
});

test('BUG-018 command payload keeps false and ui_selection no', () => {
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  assert.match(commands, /update_tax_income_advances: \[[\s\S]*income_tax_advance_ui_selection/);
  assert.match(commands, /Object\.prototype\.hasOwnProperty\.call\(p, k\)/);
  const web = readFileSync(
    join(dir, '../../../web/src/components/ClientTaxesTab.tsx'),
    'utf8',
  );
  assert.match(
    web,
    /runTaxCommand\('update_tax_income_advances', \{\s*income_tax_advance_ui_selection: v,\s*income_tax_advance_enabled: false,/,
  );
  assert.doesNotMatch(web, /income_tax_advance_enabled:\s*!!/);
});
