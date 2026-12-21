import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));
const migration273 = readFileSync(
  join(dir, '../../../../supabase/migrations/273_apply_annual_report_filed_atomic.sql'),
  'utf8',
);
const serviceSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts'),
  'utf8',
);
const guardSrc = readFileSync(
  join(dir, '../../src/shared/file-content-guard.pure.ts'),
  'utf8',
);
const bridgeSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-obligations-work-engine-bridge.ts'),
  'utf8',
);

test('273 is a filing stamp RPC, not a reuse of 264 document OCC', () => {
  assert.match(migration273, /create or replace function public\.apply_annual_report_filed_atomic\(/);
  assert.doesNotMatch(migration273, /read_model_version = v_next_version/);
  assert.match(migration273, /client_annual_submission_rows/);
  assert.match(migration273, /file_asset_id/);
  assert.match(migration273, /filed_in_operational_period_key/);
  assert.match(migration273, /client_annual_report_year_instances/);
  assert.match(migration273, /status = 'completed'/);
  assert.match(migration273, /grant execute[\s\S]*to service_role/);
  assert.match(migration273, /revoke all on function[\s\S]*from anon, authenticated/);
  assert.match(migration273, /Do not apply until owner review/);
});

test('273 locks tenant client, serializes concurrent filings, and rolls back on any exception', () => {
  const fn = migration273.slice(migration273.indexOf('as $$'));
  assert.match(fn, /organization_memberships m/);
  assert.match(fn, /c\.organization_id = p_organization_id/);
  assert.match(fn, /for update/);
  assert.match(fn, /pg_advisory_xact_lock/);
  assert.match(fn, /file_assets f[\s\S]*f\.organization_id = p_organization_id/);
  assert.match(fn, /file_asset not for client/);
  assert.match(fn, /client_annual_document_rows/);
  assert.match(fn, /client_annual_submission_files/);
  assert.match(fn, /client_documents/);
  assert.match(fn, /annual-report/);
  assert.match(fn, /get diagnostics v_n = row_count/);
  assert.match(fn, /insert into public\.client_annual_report_year_instances/);
  assert.match(fn, /tab_scope = 'annual_report'/);
  assert.doesNotMatch(fn, /delete from public\.client_annual_submission_rows/);
  assert.doesNotMatch(fn, /delete from public\.client_annual_report_year_instances/);
  assert.doesNotMatch(fn, /work_items/);
});

test('273 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('273_apply_annual_report_filed_atomic.sql', migration273);
});

test('273 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('273_apply_annual_report_filed_atomic.sql', migration273);
});

test('annual filed command fail-closes when 273 is missing and does not stitch PostgREST writes', () => {
  const filed = serviceSrc.slice(serviceSrc.indexOf('export async function fileClientOperationsAnnualReport'));
  const body = filed.slice(0, filed.indexOf('export async function fileClientOperationsCapitalDeclaration'));
  assert.match(body, /ANNUAL_FILING_RPC_UNAVAILABLE/);
  assert.match(body, /isSupabaseMissingRpcError/);
  assert.doesNotMatch(body, /from\('client_annual_submission_rows'\)/);
  assert.doesNotMatch(body, /from\('client_annual_report_year_instances'\)/);
});

test('BUG-014 PDF guard has no AF* allowlist and still rejects /JS', () => {
  assert.match(guardSrc, /\\\/JavaScript\\b\|\\\/JS\\b\|\\\/RichMedia\\b\|\\\/Launch\\b/);
  assert.doesNotMatch(guardSrc, /isAdobeAcroFormCalculationJs/);
  assert.doesNotMatch(guardSrc, /ADOBE_ACROFORM_CALC_API/);
});

test('filed Work Engine persist throws through to the command; mapping is after persist', () => {
  const filed = bridgeSrc.slice(bridgeSrc.indexOf('export async function emitObligationFiledWorkEvent('));
  const body = filed.slice(0, filed.indexOf('export async function emitObligationFiledWorkEventUnlessAlreadyPersisted'));
  assert.match(body, /const persisted = await persistPendingWorkEventForScheduler/);
  assert.match(body, /scheduleFiledWorkEventMapping/);
  assert.match(bridgeSrc, /void reprocessPendingWorkEventsForOrg/);
  assert.doesNotMatch(body, /try \{/);
});

test('274 files obligation and pending work_event in one transaction without editing 214/215/264', () => {
  const migration274 = readFileSync(
    join(dir, '../../../../supabase/migrations/274_apply_client_obligation_filed_event_atomic.sql'),
    'utf8',
  );
  const m214 = readFileSync(
    join(dir, '../../../../supabase/migrations/214_file_client_operations_period_vat_obligation.sql'),
    'utf8',
  );
  const m215 = readFileSync(
    join(
      dir,
      '../../../../supabase/migrations/215_file_client_operations_period_income_tax_advance_obligation.sql',
    ),
    'utf8',
  );
  const m264 = readFileSync(
    join(dir, '../../../../supabase/migrations/264_apply_annual_document_command_atomic.sql'),
    'utf8',
  );
  assert.match(migration274, /file_client_operations_period_vat_obligation_with_filed_event/);
  assert.match(migration274, /file_client_operations_period_income_tax_advance_obligation_with_filed_event/);
  assert.match(migration274, /mark_client_obligation_reported_with_filed_event/);
  assert.match(migration274, /file_client_operations_period_exempt_declaration_with_filed_event/);
  assert.match(migration274, /accepted_pending_mapping/);
  assert.match(migration274, /public\.file_client_operations_period_vat_obligation\(/);
  assert.match(migration274, /public\.file_client_operations_period_income_tax_advance_obligation\(/);
  assert.doesNotMatch(m214, /with_filed_event/);
  assert.doesNotMatch(m215, /with_filed_event/);
  assert.doesNotMatch(m264, /mark_client_obligation_reported_with_filed_event/);
  assert.match(migration274, /revoke all[\s\S]*persist_pending_work_event_from_envelope[\s\S]*service_role/);
  assertRepoMigrationCheckedIn('274_apply_client_obligation_filed_event_atomic.sql', migration274);
});

test('274 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo(
    '274_apply_client_obligation_filed_event_atomic.sql',
    readFileSync(
      join(dir, '../../../../supabase/migrations/274_apply_client_obligation_filed_event_atomic.sql'),
      'utf8',
    ),
  );
});

test('VAT/ITA file and mark_reported use 274 so persist failure rolls the obligation back', () => {
  const core = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const vat = core.slice(core.indexOf('export async function fileClientOperationsPeriodVatObligation'));
  const vatBody = vat.slice(0, vat.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation'));
  assert.match(vatBody, /file_client_operations_period_vat_obligation_filed_audit/);
  assert.match(vatBody, /p_work_event/);
  assert.doesNotMatch(vatBody, /rpc\('file_client_operations_period_vat_obligation'\s*,/);
  const ita = core.slice(core.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation'));
  assert.match(ita, /file_client_operations_period_income_tax_advance_obligation_with_filed_event/);
  assert.match(ita, /p_work_event/);
  assert.match(ita, /shouldFallbackItaPeriodFileToLegacyRpc/);
  assert.match(ita, /rpc\(\s*'file_client_operations_period_income_tax_advance_obligation'\s*,/);
  const mark = core.slice(core.indexOf("case 'mark_obligation_reported':"));
  const markBody = mark.slice(0, mark.indexOf("case 'mark_obligation_reported_and_paid':"));
  assert.match(markBody, /MARK_REPORTED_WITH_FILED_EVENT_RPC/);
  assert.match(markBody, /OBLIGATION_FILED_EVENT_RPC_UNAVAILABLE/);
  const exempt = core.slice(core.indexOf('async function fileClientOperationsPeriodExemptDeclaration'));
  const exemptBody = exempt.slice(0, exempt.indexOf('export async function fileClientOperationsPeriodVatObligation'));
  assert.match(exemptBody, /file_client_operations_period_exempt_declaration_with_filed_event/);
  assert.match(exemptBody, /p_work_event/);
  assert.match(exemptBody, /scheduleFiledWorkEventMapping/);
  assert.doesNotMatch(exemptBody, /persistFiledWorkEventThenMutate/);
  assert.doesNotMatch(bridgeSrc, /persistFiledWorkEventThenMutate/);
  assert.doesNotMatch(bridgeSrc, /retractUnmappedPendingWorkEvent/);
});
