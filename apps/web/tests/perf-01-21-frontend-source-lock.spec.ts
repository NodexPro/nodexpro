import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = join(dir, '../src');
const read = (rel: string) => readFileSync(join(src, rel), 'utf8');

test('PERF-09 registry search uses an in-memory index rebuilt from rows', () => {
  const view = read('components/client-operations/ClientOperationsRegistryView.tsx');
  const field = read('components/client-operations/ClientOperationsRegistrySearchField.tsx');
  const lib = read('lib/client-operations-search-suggestions.pure.ts');
  assert.match(view, /buildClientOperationsSearchIndex\(rows\)/);
  assert.match(view, /ClientOperationsRegistrySearchField/);
  assert.match(field, /matchClientOperationsRegistrySuggestionsFromIndex\(searchIndex, searchDraft\)/);
  assert.match(field, /memo\(function ClientOperationsRegistrySearchField/);
  assert.match(lib, /export function buildClientOperationsSearchIndex/);
  assert.doesNotMatch(lib, /permission|statusToUi|TABLE_COLUMNS/);
});

test('PERF-12 DocFlow send uses command-returned aggregates, not a follow-up GET', () => {
  const modal = read('components/income/IncomeDocumentDocflowSendModal.tsx');
  const issued = read('components/income/IncomeIssuedDocumentViewModal.tsx');
  const sendFn = modal.slice(modal.indexOf('const handleSend'));
  const sendBody = sendFn.slice(0, sendFn.indexOf('if (!open)'));
  assert.match(sendBody, /executeIncomeCommand\(aggregate\.send_form\.command/);
  assert.match(sendBody, /income_document_docflow_send_aggregate/);
  assert.match(sendBody, /income_issued_document_view_aggregate/);
  assert.doesNotMatch(sendBody, /fetchIncomeDocumentDocflowSendAggregate/);
  assert.doesNotMatch(sendBody, /fetchIncomeIssuedDocumentViewAggregate/);
  const after = issued.slice(issued.indexOf('onAfterSendComplete={async (issuedView)'));
  const afterBody = after.slice(0, after.indexOf('/>'));
  assert.match(afterBody, /setAggregate\(issuedView/);
  assert.doesNotMatch(afterBody, /loadAggregate\(\)/);
});

test('PERF-13 route pages are lazy and chunk load errors can refresh', () => {
  const app = read('App.tsx');
  assert.match(app, /const LandingPage = lazyPage/);
  assert.match(app, /const Login = lazyPage/);
  assert.match(app, /const PlatformOwnerShell = lazyPage/);
  assert.match(app, /const ClientPortalDocflow = lazyPage/);
  assert.match(app, /class RouteChunkErrorBoundary/);
  assert.match(app, /window\.location\.reload\(\)/);
  assert.doesNotMatch(app, /from '\.\/pages\/Login'/);
});

test('PERF-15 abort is wired for case, income and accounting GETs only', () => {
  const cse = read('pages/ClientOperationsClientCase.tsx');
  const income = read('pages/IncomeWorkspacePage.tsx');
  const accounting = read('pages/AccountingEntriesWorkspacePage.tsx');
  const incomeApi = read('api/income.ts');
  assert.match(cse, /new AbortController\(\)/);
  assert.match(income, /fetchIncomeWorkspaceAggregate\(\{ signal \}\)/);
  assert.match(accounting, /void load\(0, 200, ac\.signal\)/);
  assert.match(incomeApi, /signal: options\?\.signal/);
  const incomeCmd = read('api/income.ts');
  assert.doesNotMatch(
    incomeCmd.slice(incomeCmd.indexOf('export async function executeIncomeCommand')),
    /signal\?: AbortSignal/,
  );
});
