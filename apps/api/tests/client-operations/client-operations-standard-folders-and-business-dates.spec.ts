/**
 * Production hotfix: canonical document folders + Core treatment/business dates.
 * GET remains read-only. created_at is not rewritten. Period membership stays on created_at.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIsoDateOnly } from '../../src/shared/business-time.js';

const dir = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(dir, '../../src/domains', rel), 'utf8');
const migration = (name: string) => readFileSync(join(dir, '../../../../supabase/migrations', name), 'utf8');

const REQUIRED_STANDARD_FOLDERS = [
  ['opening_dossier', 'פתיחת תיק'],
  ['withholdings', 'תיק ניכויים'],
  ['id_and_license', 'ת.ז ורישיון נהיגה'],
  ['business_certificate', 'תעודת עוסק'],
  ['letters', 'מכתבים'],
  ['forms', 'טפסים'],
  ['assessments', 'שומות'],
  ['payroll', 'שכר'],
  ['case_closure', 'סגירת תיק'],
] as const;

test('canonical folder list includes the nine standard names in existing order', () => {
  const documents = src('client-operations/client-documents-tab.service.ts');
  const listStart = documents.indexOf('export const CLIENT_DOCUMENT_DEFAULT_FOLDERS');
  const list = documents.slice(listStart, listStart + 1800);
  let lastIdx = -1;
  for (const [systemKey, nameHe] of REQUIRED_STANDARD_FOLDERS) {
    const idx = list.indexOf(`system_key: '${systemKey}'`);
    assert.ok(idx > lastIdx, systemKey);
    assert.match(list.slice(idx, idx + 120), new RegExp(`name_he: '${nameHe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`));
    lastIdx = idx;
  }
});

test('GET case stays read-only; create/import/initialize seed folders', () => {
  const caseService = src('client-operations/client-operations.service.ts');
  const fnStart = caseService.indexOf('export async function getClientOperationsCase');
  const fn = caseService.slice(fnStart, fnStart + 9000);
  assert.doesNotMatch(fn, /seedStandardClientDocumentFolders/);
  assert.doesNotMatch(fn, /ensureClientDocumentFolders/);
  assert.match(fn, /readOnly:\s*true/);
  assert.match(fn, /skipEnsureDefaultFolders:\s*true/);

  const createSrc = src('clients/clients.service.ts');
  const createFn = createSrc.slice(
    createSrc.indexOf('export async function createClient'),
    createSrc.indexOf('export async function updateClient'),
  );
  assert.match(createFn, /seedStandardClientDocumentFolders\(orgId, canonicalId\)/);
  assert.match(createFn, /treatment_started_on: treatmentStartedOn/);
  assert.match(createFn, /business_opened_on: businessOpenedOn/);
  assert.doesNotMatch(createFn, /created_at:/);

  const importSrc = src('clients/client-import-export.service.ts');
  assert.match(importSrc, /seedStandardClientDocumentFolders\(orgId, createdId\)/);

  const documents = src('client-operations/client-documents-tab.service.ts');
  assert.match(documents, /initialize_client_document_folders/);
  assert.match(documents, /export async function seedStandardClientDocumentFolders/);
  assert.match(documents, /ignoreDuplicates: true/);
  assert.match(documents, /\.update\(\{ archived_at: null \}\)/);
});

test('idempotent folder backfill is tenant-scoped and does not rewrite user folders', () => {
  const sql = migration('237_client_document_standard_folders_backfill.sql');
  for (const [, nameHe] of REQUIRED_STANDARD_FOLDERS) {
    assert.match(sql, new RegExp(nameHe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(sql, /from public\.clients c/);
  assert.match(sql, /c\.organization_id/);
  assert.match(sql, /where not exists/);
  assert.match(sql, /d\.system_key = f\.system_key/);
  assert.match(sql, /on conflict \(organization_id, client_id\) do nothing/);
  assert.match(sql, /on conflict \(organization_id, client_id, system_key\) do nothing/);
  assert.match(sql, /set archived_at = null/);
  assert.doesNotMatch(sql, /is_archived/);
  assert.doesNotMatch(sql, /set name_he/);
  assert.doesNotMatch(sql, /set sort_order/);
  assert.doesNotMatch(sql, /delete from public\.client_document_folders/);
  assert.doesNotMatch(sql, /delete from public\.client_documents/);
});

test('Core treatment/business dates are independent of created_at and CO period membership', () => {
  const sql = migration('238_clients_treatment_and_business_opened_dates.sql');
  assert.match(sql, /add column if not exists treatment_started_on date/);
  assert.match(sql, /add column if not exists business_opened_on date/);
  assert.match(sql, /set treatment_started_on = \(created_at at time zone 'Asia\/Jerusalem'\)::date/);
  assert.doesNotMatch(sql, /set created_at/);
  assert.doesNotMatch(sql, /set business_opened_on = \(created_at/);

  const caseService = src('client-operations/client-operations.service.ts');
  const fnStart = caseService.indexOf('export async function getClientOperationsCase');
  const fn = caseService.slice(fnStart, fnStart + 12000);
  assert.match(fn, /started_at: \(client as \{ treatment_started_on\?: string \| null \}\)\.treatment_started_on \?\? null/);
  assert.doesNotMatch(fn, /started_at: client\.created_at/);
  assert.match(fn, /business_opened_on: \(client as \{ business_opened_on\?: string \| null \}\)\.business_opened_on \?\? null/);

  const updateStart = caseService.indexOf('export async function updateClientOperationsClientProfile');
  const updateFn = caseService.slice(updateStart, updateStart + 9000);
  assert.match(updateFn, /treatment_started_on: treatmentStartedOn/);
  assert.doesNotMatch(updateFn, /business_opened_on: businessOpenedOn/);
  assert.doesNotMatch(updateFn, /created_at:/);

  const profileSrc = src('client-operations/client-business-profile.service.ts');
  assert.match(profileSrc, /business_open_date = parseDateOnlyOptional\(body\.business_open_date\)/);
  assert.match(profileSrc, /editable: canEdit/);
  assert.match(profileSrc, /persistCoreBusinessOpenedOn/);
  assert.match(profileSrc, /key: 'business_open_date'[\s\S]{0,500}group_key: 'business_scope'/);
  assert.doesNotMatch(profileSrc, /clientCreatedAt/);
  assert.doesNotMatch(profileSrc, /r\.business_open_date as string/);
  assert.doesNotMatch(profileSrc, /peak_months: is_seasonal_business \? peak_months : null,\s*\n\s*business_open_date/);

  const period = src('client-operations/client-operations-operational-period.pure.ts');
  const membership = period.slice(
    period.indexOf('export function clientExistsInOperationalPeriod'),
    period.indexOf('export function clientExistsInOperationalPeriod') + 1200,
  );
  assert.match(membership, /client_created_at/);
  assert.doesNotMatch(membership, /business_opened_on/);
  assert.doesNotMatch(membership, /treatment_started_on/);
});

test('parseIsoDateOnly accepts calendar dates and rejects garbage', () => {
  assert.equal(parseIsoDateOnly('2024-02-29'), '2024-02-29');
  assert.equal(parseIsoDateOnly('2024-02-30'), null);
  assert.equal(parseIsoDateOnly(''), null);
  assert.equal(parseIsoDateOnly('2024-13-01'), null);
  assert.equal(parseIsoDateOnly(null), null);
});
