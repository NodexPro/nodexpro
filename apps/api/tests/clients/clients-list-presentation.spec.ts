import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN,
  CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE,
  coreClientsBusinessTypeOptions,
  formatCoreClientsListBusinessTypeDisplay,
  formatCoreClientsListBusinessTypeDisplayHe,
  parseClientsListLocale,
} from '../../src/domains/clients/clients-list-presentation.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const service = readFileSync(join(dir, '../../src/domains/clients/clients.service.ts'), 'utf8');
const routes = readFileSync(join(dir, '../../src/domains/clients/clients.routes.ts'), 'utf8');
const clientsPage = readFileSync(
  join(dir, '../../../web/src/pages/Clients.tsx'),
  'utf8',
);

test('saved Hebrew business types pass through in HE; empty → לא הוגדר', () => {
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe('חברה'), 'חברה');
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe('עוסק מורשה'), 'עוסק מורשה');
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe('עוסק פטור'), 'עוסק פטור');
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe(null), CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE);
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe('  '), CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE);
  assert.equal(formatCoreClientsListBusinessTypeDisplayHe('—'), CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE);
});

test('EN list display uses official type labels without rewriting stored tokens', () => {
  assert.equal(parseClientsListLocale('en'), 'en');
  assert.equal(parseClientsListLocale('he-IL'), 'he');
  assert.equal(
    formatCoreClientsListBusinessTypeDisplay('עוסק מורשה', 'en'),
    'VAT-registered sole proprietor',
  );
  assert.equal(
    formatCoreClientsListBusinessTypeDisplay('עוסק פטור', 'en'),
    'VAT-exempt sole proprietor',
  );
  assert.equal(formatCoreClientsListBusinessTypeDisplay('חברה', 'en'), 'Company');
  assert.equal(
    formatCoreClientsListBusinessTypeDisplay(null, 'en'),
    CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN,
  );
  assert.equal(CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN, 'Not specified');
});

test('listClients attaches locale-aware display from client_operational_profiles, org-scoped', () => {
  assert.match(service, /client_operational_profiles/);
  assert.match(service, /business_type_display:/);
  assert.match(service, /formatCoreClientsListBusinessTypeDisplay/);
  assert.match(service, /\.eq\('organization_id', orgId\)/);
  assert.match(service, /email, phone, website, country_code, city, address, postal_code/);
  assert.match(service, /street: address/);
  assert.match(service, /business_type_options:/);
  assert.match(routes, /resolvePersistedUiLanguage/);
  assert.match(routes, /req\.query\.locale/);
  assert.doesNotMatch(service, /tax_id\.length|display_name\.includes/);
  assert.match(clientsPage, /params\.set\('locale'/);
  assert.match(clientsPage, /businessTypeDisplay\(c\)/);
  assert.doesNotMatch(clientsPage, /<td>\{c\.business_type_display_he\}<\/td>/);
});

test('office editor business-type options include חברה and an empty fill-later value', () => {
  const he = coreClientsBusinessTypeOptions('he');
  const en = coreClientsBusinessTypeOptions('en');
  assert.equal(he[0]?.value, '');
  assert.equal(he[0]?.label, CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE);
  assert.ok(he.some((opt) => opt.value === 'חברה' && opt.label === 'חברה'));
  assert.ok(en.some((opt) => opt.value === 'חברה' && opt.label === 'Company'));
  assert.ok(he.some((opt) => opt.value === 'שותפות' && opt.label === 'שותפות'));
  assert.ok(en.some((opt) => opt.value === 'שותפות' && opt.label === 'Partnership'));
});
