import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('PERF-08 notes cell loads period row in parallel with aggregates', () => {
  const src = read('../../src/domains/client-operations/client-operations-notes.service.ts');
  assert.match(src, /Promise\.all\(\[\s*loadNotesAggregatesByClient/);
  assert.match(src, /loadPeriodNotesCellRow/);
});

test('PERF-08 filing Work Engine persist is awaited; mapping stays scheduler-owned', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  const bridge = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  assert.match(custom, /await emitObligationFiledWorkEventUnlessAlreadyPersisted\(/);
  assert.doesNotMatch(custom, /void emitObligationFiledWorkEvent/);
  const filed = bridge.slice(bridge.indexOf('export async function emitObligationFiledWorkEvent'));
  const nextExport = filed.indexOf('\nexport async function ', 1);
  const body = nextExport >= 0 ? filed.slice(0, nextExport) : filed;
  assert.match(body, /persistPendingWorkEventForScheduler/);
  assert.match(body, /scheduleFiledWorkEventMapping/);
  assert.match(bridge, /reprocessPendingWorkEventsForOrg/);
  assert.doesNotMatch(body, /catch \(err\) \{[\s\S]*console\.warn\('\[client_operations → work_engine\] intake failed for filing/);
  assert.doesNotMatch(body, /await intakeWorkEvent/);
});

test('PERF-08 obligations GET does not persist payroll on read', () => {
  const src = read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts');
  const getter = src.slice(src.indexOf('export async function getClientObligationsTabReadModel'));
  const body = getter.slice(0, getter.indexOf('export async function executeClientObligationsCommand'));
  assert.doesNotMatch(body, /persistPayrollSalaryReceivedWhenProfileSaysSo\(/);
});

test('PERF-08 annual שודר stamps go through one atomic RPC with fail-closed missing RPC', () => {
  const src = read('../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts');
  const filed = src.slice(src.indexOf('export async function fileClientOperationsAnnualReport'));
  const next = filed.indexOf('\nexport async function fileClientOperationsCapitalDeclaration');
  const body = next >= 0 ? filed.slice(0, next) : filed;
  assert.match(body, /APPLY_ANNUAL_REPORT_FILED_ATOMIC_RPC/);
  assert.match(body, /ANNUAL_FILING_RPC_UNAVAILABLE/);
  assert.match(src, /apply_annual_report_filed_atomic/);
  assert.doesNotMatch(body, /stampFiledInOperationalPeriodKey/);
  assert.doesNotMatch(body, /from\('client_annual_report_year_instances'\)/);
});

test('PERF-08 document open overlaps link check with file_assets', () => {
  const src = read('../../src/domains/client-operations/client-documents-tab.service.ts');
  const open = src.slice(src.indexOf('export async function getClientDocumentFileOpenUrl'));
  assert.match(open, /Promise\.all\(\[\s*supabaseAdmin[\s\S]*client_documents[\s\S]*file_assets/);
});

test('PERF-08 document send overlaps client email with file_assets', () => {
  const src = read('../../src/domains/client-operations/client-documents-tab.service.ts');
  const send = src.slice(src.indexOf("case 'send_client_document_to_client'"));
  assert.match(send, /Promise\.all\(\[\s*supabaseAdmin[\s\S]*clients[\s\S]*file_assets/);
});

test('PERF-08 document folder archive overlaps profile clear with audit', () => {
  const src = read('../../src/domains/client-operations/client-documents-tab.service.ts');
  const archive = src.slice(src.indexOf("case 'archive_or_delete_client_document_folder'"));
  assert.match(archive, /Promise\.all\(\[\s*supabaseAdmin[\s\S]*client_document_profiles[\s\S]*auditDocuments/);
});

test('PERF-08 command timing splits SQL, PostgREST, Auth, Storage, and waves', () => {
  const src = read('../../src/domains/client-operations/client-operations-command-timing.ts');
  assert.match(src, /db_rpc_calls/);
  assert.match(src, /db_postgrest_calls/);
  assert.match(src, /db_auth_calls/);
  assert.match(src, /db_storage_calls/);
  assert.match(src, /db_sql_ms/);
  assert.match(src, /db_waves/);
});

test('PERF-08 named commands return refreshed case without a follow-up GET', () => {
  const routes = read('../../src/domains/client-operations/client-operations.routes.ts');
  assert.match(routes, /runCommandThenRefreshedCase/);
  assert.match(routes, /refresh: \(\) =>\s*getClientOperationsCase/);
  assert.doesNotMatch(routes, /await getClientOperationsCase[\s\S]{0,80}await getClientOperationsCase/);
});
