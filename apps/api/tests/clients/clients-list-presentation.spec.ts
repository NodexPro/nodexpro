import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN,
  CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE,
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
  assert.match(service, /email, phone/);
  assert.match(routes, /resolvePersistedUiLanguage/);
  assert.match(routes, /req\.query\.locale/);
  assert.doesNotMatch(service, /tax_id\.length|display_name\.includes/);
  assert.match(clientsPage, /params\.set\('locale'/);
  assert.match(clientsPage, /businessTypeDisplay\(c\)/);
  assert.doesNotMatch(clientsPage, /<td>\{c\.business_type_display_he\}<\/td>/);
});
