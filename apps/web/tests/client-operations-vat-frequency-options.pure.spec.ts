/**
 * BUG-022 restore: רישום מע״מ frequency options follow tax_tab catalogs.
 * טיפול חיצוני is handling, not vat_frequency.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveVatFrequencySelectOptions } from '../src/lib/client-operations-vat-frequency-options.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

const YES_CATALOG = [
  { value: 'monthly', label_he: 'חודשי' },
  { value: 'bi_monthly', label_he: 'דו-חודשי' },
  { value: 'external', label_he: 'טיפול חיצוני' },
];
const NO_CATALOG = [
  { value: 'monthly', label_he: 'חודשי' },
  { value: 'bi_monthly', label_he: 'דו-חודשי' },
  { value: 'not_relevant', label_he: 'לא רלוונטי' },
];

test('מע״מ = כן shows טיפול חיצוני even when saved options omitted it', () => {
  const values = resolveVatFrequencySelectOptions({
    vatType: 'yes',
    osekPatur: false,
    savedUiFrequency: 'monthly',
    fieldOptions: NO_CATALOG,
  }).map((o) => o.value);
  assert.deepEqual(values, ['monthly', 'bi_monthly', 'external']);
});

test('modal draft כן uses options_by_vat_type.yes from the aggregate', () => {
  const values = resolveVatFrequencySelectOptions({
    vatType: 'yes',
    osekPatur: false,
    savedUiFrequency: 'not_relevant',
    fieldOptions: NO_CATALOG,
    optionsByVatType: { yes: YES_CATALOG, no: NO_CATALOG },
  }).map((o) => o.value);
  assert.deepEqual(values, ['monthly', 'bi_monthly', 'external']);
});

test('while saved טיפול חיצוני the specialized field.options stay (legal cadence + external)', () => {
  const specialized = [
    { value: 'monthly', label_he: 'חודשי' },
    { value: 'external', label_he: 'טיפול חיצוני' },
  ];
  const values = resolveVatFrequencySelectOptions({
    vatType: 'yes',
    osekPatur: false,
    savedUiFrequency: 'external',
    fieldOptions: specialized,
    optionsByVatType: { yes: YES_CATALOG },
  }).map((o) => o.value);
  assert.deepEqual(values, ['monthly', 'external']);
});

test('vat_type no does not invent טיפול חיצוני', () => {
  const values = resolveVatFrequencySelectOptions({
    vatType: 'no',
    osekPatur: false,
    savedUiFrequency: 'not_relevant',
    fieldOptions: NO_CATALOG,
  }).map((o) => o.value);
  assert.ok(values.includes('not_relevant'));
  assert.ok(!values.includes('external'));
});

test('רישום מע״מ modal renders catalogs, not a hardcoded fallback without external', () => {
  const tab = readFileSync(join(dir, '../src/components/ClientTaxesTab.tsx'), 'utf8');
  assert.match(tab, /resolveVatFrequencySelectOptions/);
  assert.match(tab, /vatFrequencyOptions\.map/);
  assert.doesNotMatch(
    tab,
    /vatFrequencyField\?\.options \?\? \[\s*\{ value: 'monthly'/,
  );
  assert.match(tab, /operational_period_key: taxTab\.operational_period_key/);
});

test('registry client-case GET keeps the selected operational tab', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(view, /moduleClientOperationsCase\(r\.client_id, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
  assert.match(view, /moduleClientOperationsCase\(clientId, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
  assert.match(view, /moduleClientOperationsCase\(modalData\.client\.id, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
});
