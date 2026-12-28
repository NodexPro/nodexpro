import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registryVatShowsExternalSquare } from '../src/lib/client-operations-vat-external-cell.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('VAT reporting square is grey only when aggregate marks טיפול חיצוני', () => {
  assert.equal(registryVatShowsExternalSquare({}), false);
  assert.equal(
    registryVatShowsExternalSquare({ material_cells: { vat: { handling: 'office' } } }),
    false,
  );
  assert.equal(
    registryVatShowsExternalSquare({ material_cells: { vat: { handling: 'external' } } }),
    true,
  );
  assert.equal(
    registryVatShowsExternalSquare({
      cell_label_keys: { vat: 'clientOperations.vatExternalHandling' },
    }),
    true,
  );
});

test('VAT טיפול חיצוני i18n keys exist in he, en, and ru', () => {
  const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
    clientOperations: { vatExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
    clientOperations: { vatExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  const ru = JSON.parse(readFileSync(join(dir, '../src/i18n/ru.json'), 'utf8')) as {
    clientOperations: { vatExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  assert.equal(he.clientOperations.vatExternalHandling, 'טיפול חיצוני');
  assert.equal(he.clientOperations.taxes?.frequency?.external, 'טיפול חיצוני');
  assert.equal(en.clientOperations.vatExternalHandling, 'External handling');
  assert.equal(en.clientOperations.taxes?.frequency?.external, 'External handling');
  assert.equal(ru.clientOperations.vatExternalHandling, 'Внешнее обслуживание');
  assert.equal(ru.clientOperations.taxes?.frequency?.external, 'Внешнее обслуживание');
});

test('registry view renders VAT external square from aggregate handling, not a local period rule', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const tab = readFileSync(join(dir, '../src/components/ClientTaxesTab.tsx'), 'utf8');
  assert.match(view, /registryVatShowsExternalSquare/);
  assert.match(view, /client-operations-vat-external-square/);
  assert.match(view, /client-operations-vat-external-material-dash/);
  const squareBlock = view.slice(
    view.indexOf('client-operations-vat-external-square'),
    view.indexOf('client-operations-vat-external-square') + 700,
  );
  assert.match(squareBlock, /—/);
  assert.doesNotMatch(squareBlock, /type="checkbox"/);
  assert.match(tab, /resolveVatFrequencySelectOptions/);
  assert.match(tab, /optionsByVatType: vatFrequencyField\?\.options_by_vat_type/);
  assert.doesNotMatch(tab, /operational_period_key.*>.selected/);
});

test('VAT טיפול חיצוני case GET from the registry always sends the selected operational period', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(view, /moduleClientOperationsCase\(r\.client_id, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
  assert.match(view, /moduleClientOperationsCase\(clientId, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
  assert.match(view, /moduleClientOperationsCase\(modalData\.client\.id, \{[\s\S]*operational_period_key: viewedCheckboxPeriodKey/);
  assert.doesNotMatch(view, /moduleClientOperationsCase\(clientId\)\s/);
});
