import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const taxesSrc = readFileSync(join(dir, '../src/components/ClientTaxesTab.tsx'), 'utf8');
const readModelSrc = readFileSync(
  join(dir, '../../api/src/domains/client-operations/client-tax-tab-read-model.service.ts'),
  'utf8',
);

test('לא command keeps enabled false and named update_tax_income_advances', () => {
  const handler = taxesSrc.slice(taxesSrc.indexOf('const handleIncomeTaxAdvanceSelectChange'));
  assert.match(handler, /income_tax_advance_ui_selection: v/);
  assert.match(handler, /income_tax_advance_enabled: false/);
  assert.match(handler, /update_tax_income_advances/);
  assert.doesNotMatch(handler, /income_tax_advance_enabled:\s*v === 'yes'/);
  assert.match(taxesSrc, /JSON\.stringify\(\{[\s\S]*type,[\s\S]*payload:/);
});

test('UI renders backend income_tax_advance_ui_selection including no', () => {
  assert.match(taxesSrc, /modalDraft\.income_tax_advance_ui_selection/);
  assert.match(readModelSrc, /value: 'no', label_he: 'לא'/);
  assert.match(readModelSrc, /value: 'choose', label_he: 'בחר'/);
  assert.match(readModelSrc, /value: 'yes', label_he: 'כן'/);
});
