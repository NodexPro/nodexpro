/**
 * /clients table double-click opens the office editor modal in place.
 * Source + i18n + pure helpers. No network.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildUpdateClientCommandPayload,
  draftFromClientListRow,
} from '../src/pages/client-create-form.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { edit: { title: string; save: string }; table: Record<string, string> };
  common: { create: string };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { edit: { title: string; save: string }; table: Record<string, string> };
  common: { create: string };
};

const openEdit = src.slice(src.indexOf('const openEditClient'), src.indexOf('const createClient'));
const saveBranch = src.slice(src.indexOf('if (editingClientId)'), src.indexOf('const created = await apiJson'));

test('1. double-click opens the editor modal on /clients without changing the URL', () => {
  assert.match(src, /onDoubleClick=\{\(\) => openEditClient\(c\)\}/);
  assert.match(src, /data-testid="clients-editor-dialog"/);
  assert.match(src, /setShowCreate\(true\)/);
  assert.doesNotMatch(openEdit, /navigate\(/);
  assert.doesNotMatch(openEdit, /client-operations/);
  assert.doesNotMatch(openEdit, /clientCardPath/);
  assert.doesNotMatch(src, /openExistingClient/);
});

test('2. selected client fields prefill from the list aggregate row', () => {
  assert.match(openEdit, /draftFromClientListRow\(row\)/);
  assert.match(openEdit, /setCreateTaxId\(draft\.tax_id\)/);
  assert.match(openEdit, /setCreateName\(draft\.display_name\)/);
  assert.match(openEdit, /setCreateEmail\(draft\.email\)/);
  assert.match(openEdit, /setCreatePhone\(draft\.phone\)/);
  assert.match(openEdit, /setCreateBusinessType\(draft\.business_type/);
  const draft = draftFromClientListRow({
    business_type: 'חברה',
    email: 'example@company.com',
    phone: '0501234567',
    display_name: 'Acme',
    tax_id: '514',
    client_type: 'business_customer',
  });
  assert.equal(draft.business_type, 'חברה');
  assert.equal(draft.email, 'example@company.com');
  assert.equal(draft.phone, '0501234567');
});

test('3. empty saved fields stay empty for manual input', () => {
  const draft = draftFromClientListRow({
    display_name: 'Blank Co',
    tax_id: '515',
    client_type: 'business_customer',
    email: null,
    phone: null,
    website: null,
    city: null,
    street: null,
    postal_code: null,
    country_code: null,
    business_type: null,
  });
  assert.equal(draft.email, '');
  assert.equal(draft.phone, '');
  assert.equal(draft.website, '');
  assert.equal(draft.city, '');
  assert.equal(draft.street, '');
  assert.equal(draft.business_type, '');
  assert.match(src, /value=\{createWebsite\}/);
  assert.match(src, /value=\{createCity\}/);
  assert.match(src, /value=\{createStreet\}/);
  assert.match(src, /value=\{createPostalCode\}/);
  assert.match(src, /value=\{createBusinessType\}/);
});

test('4. Save uses named update_client command, not PATCH', () => {
  assert.match(saveBranch, /orgClientUpdateCommand\(orgId, editingClientId\)/);
  assert.match(saveBranch, /buildUpdateClientCommandPayload/);
  assert.match(saveBranch, /method: 'POST'/);
  assert.doesNotMatch(saveBranch, /method: 'PATCH'/);
  assert.match(src, /clients\.edit\.save/);
  const payload = buildUpdateClientCommandPayload(
    {
      tax_id: '514',
      display_name: 'Acme',
      client_type: 'business_customer',
      phone: '0501234567',
      email: 'example@company.com',
      website: '',
      country_code: '',
      city: '',
      street: '',
      postal_code: '',
      business_type: 'חברה',
    },
    { view: 'all', sort_by: 'display_name', sort_dir: 'asc', limit: 20, offset: 0, locale: 'he' },
  );
  assert.equal(payload.business_type, 'חברה');
  assert.equal(payload.email, 'example@company.com');
  assert.equal(payload.clients_list_query.locale, 'he');
});

test('5. table row refreshes from the returned clients_list aggregate', () => {
  assert.match(saveBranch, /refreshedList && Array\.isArray\(refreshedList\.items\)/);
  assert.match(saveBranch, /setList\(refreshedList\.items\)/);
  assert.doesNotMatch(saveBranch, /location\.reload|window\.location/);
  assert.match(src, /closeClientModal\(\)/);
});

test('6. reopening reads the refreshed list row, not local leftover state', () => {
  assert.match(openEdit, /draftFromClientListRow\(row\)/);
  assert.match(src, /const openCreateClient/);
  assert.match(src, /resetClientForm\(\)/);
  assert.match(src, /setEditingClientId\(row\.id\)/);
});

test('7. HE/EN titles and RTL/LTR modal direction', () => {
  assert.equal(he.clients.edit.title, 'עריכת לקוח');
  assert.equal(en.clients.edit.title, 'Edit Client');
  assert.equal(he.clients.edit.save, 'שמירה');
  assert.equal(en.clients.edit.save, 'Save');
  assert.equal(he.clients.table.type, 'סוג עסק');
  assert.equal(he.clients.table.taxId, 'ח.פ / מספר עוסק');
  assert.equal(he.clients.table.email, 'אימייל');
  assert.equal(he.clients.table.phone, 'טלפון');
  assert.match(src, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  assert.match(src, /editingClientId \? t\('clients\.edit\.title'\) : t\('clients\.create\.title'\)/);
});

test('8. office editor writes stay scoped to the active organization client', () => {
  assert.match(src, /orgClientUpdateCommand\(orgId, editingClientId\)/);
  assert.match(src, /auth\.me\.activeOrganizationId/);
  assert.doesNotMatch(saveBranch, /organizationId:|org_id:/);
  assert.match(saveBranch, /locale: lang === 'he' \? 'he' : 'en'/);
});
