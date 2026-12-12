import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  persistIncomeTaxFileNumber,
  resolveIncomeTaxFileNumberDisplay,
  shouldShowIncomeTaxFileNumberOnQuickProfile,
} from '../../src/domains/client-operations/client-operations-income-tax-file-number.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('default display uses the client tax id and does not persist a duplicate', () => {
  assert.equal(
    resolveIncomeTaxFileNumberDisplay({ stored: null, clientTaxId: '012345678' }),
    '012345678',
  );
  assert.equal(persistIncomeTaxFileNumber({ next: '012345678', clientTaxId: '012345678' }), null);
  assert.equal(shouldShowIncomeTaxFileNumberOnQuickProfile({ stored: null, clientTaxId: '012345678' }), false);
});

test('a distinct file number keeps leading zeros and shows on the quick card', () => {
  assert.equal(persistIncomeTaxFileNumber({ next: '001122334', clientTaxId: '012345678' }), '001122334');
  assert.equal(
    resolveIncomeTaxFileNumberDisplay({ stored: '001122334', clientTaxId: '012345678' }),
    '001122334',
  );
  assert.equal(
    shouldShowIncomeTaxFileNumberOnQuickProfile({ stored: '001122334', clientTaxId: '012345678' }),
    true,
  );
  assert.equal(persistIncomeTaxFileNumber({ next: '  ', clientTaxId: '012345678' }), null);
});

test('file-number blur is one named command and skips an unchanged value', () => {
  const taxTab = readFileSync(
    join(dir, '../../../web/src/components/ClientTaxesTab.tsx'),
    'utf8',
  );
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  const registry = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(taxTab, /if \(next === current\) return/);
  assert.match(taxTab, /update_income_tax_file_number/);
  assert.match(taxTab, /keepEditorOpen: true/);
  assert.match(commands, /update_income_tax_file_number: \['income_tax_file_number'\]/);
  assert.match(commands, /getClientOperationsCase/);
  assert.doesNotMatch(commands, /quick-profile/);
  assert.match(registry, /onTaxSettingsSaved[\s\S]*closeQuickProfile/);
});
