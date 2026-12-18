import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migrationsDir = join(repoRoot, 'supabase', 'migrations');

function readMig(name: string): string {
  return readFileSync(join(migrationsDir, name), 'utf8');
}

function readSrc(rel: string): string {
  return readFileSync(join(repoRoot, rel), 'utf8');
}

test('285 and 286 exist; 280/281 stay out of canonical migrations', () => {
  assert.equal(existsSync(join(migrationsDir, '280_financial_command_receipts.sql')), false);
  assert.equal(
    existsSync(join(migrationsDir, '281_resilience_postgrest_statement_timeout_60s.sql')),
    false,
  );
  assert.equal(existsSync(join(migrationsDir, '285_apply_client_fee_service_line_atomic.sql')), true);
  assert.equal(
    existsSync(join(migrationsDir, '286_accounting_base_post_income_document_atomic.sql')),
    true,
  );
});

test('285 fees line write is one SECURITY DEFINER transaction with CAS', () => {
  const sql = readMig('285_apply_client_fee_service_line_atomic.sql');
  assert.match(sql, /apply_client_fee_service_line_write/);
  assert.match(sql, /security definer/);
  assert.match(sql, /for update/);
  assert.match(sql, /VERSION_CONFLICT/);
  assert.match(sql, /p_op text/);
  assert.match(sql, /insert into public\.client_fee_service_lines/);
  assert.match(sql, /insert into public\.client_fee_price_history/);
  assert.match(sql, /read_model_version = p_expected_version \+ 1/);
  assert.match(sql, /grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /to authenticated/i);
  assert.doesNotMatch(sql, /to anon/i);
});

test('285 agreement write is one SECURITY DEFINER transaction with history', () => {
  const sql = readMig('285_apply_client_fee_service_line_atomic.sql');
  assert.match(sql, /apply_client_fee_agreement_write/);
  assert.match(sql, /p_op = 'insert' then v_line_id/);
  assert.match(sql, /p_op = 'delete' then null/);
  assert.match(sql, /Fee history service_line_id does not match the written line/);
  assert.match(sql, /history required/);
  assert.match(sql, /p_line \? 'catalog_code'/);
  assert.match(sql, /client_id = p_client_id/);
  assert.match(sql, /from public, anon, authenticated/);
});

test('286 posts entry, source link, document columns, and audit in one RPC', () => {
  const sql = readMig('286_accounting_base_post_income_document_atomic.sql');
  assert.doesNotMatch(sql, /create unique index[\s\S]*uq_accounting_entry_links_income_source/i);
  assert.match(sql, /Do not add uq_accounting_entry_links_income_source/);
  assert.match(sql, /handleLinkEntryToEntity/);
  assert.match(sql, /relation_type = 'source'/);
  assert.match(sql, /target_entity_type = 'module_entity'/);
  assert.match(sql, /accounting_base_post_income_document/);
  assert.match(sql, /security definer/);
  assert.match(sql, /for update/);
  assert.match(sql, /document_status is distinct from 'issued'/);
  assert.match(sql, /INCOME_ACCOUNTING_POSTING_MISMATCH/);
  assert.match(sql, /INCOME_ACCOUNTING_POSTING_CONFLICT/);
  assert.match(sql, /income_document:' \|\| v_doc\.document_type/);
  assert.match(sql, /Canonical AB posting amount is net/);
  assert.match(sql, /v_doc_amount := coalesce\(\(v_doc\.totals_snapshot_json->>'subtotal_reference'\)::numeric, 0\)/);
  assert.doesNotMatch(
    sql,
    /v_doc_amount := round\(coalesce\(\(v_doc\.totals_snapshot_json->>'grand_total_reference'/,
  );
  assert.match(sql, /v_income_link_count > 1/);
  assert.doesNotMatch(sql, /order by l\.created_at asc\s+limit 1/i);
  assert.match(sql, /v_entry\.entry_date is distinct from v_doc\.issue_date/);
  assert.match(sql, /p\.period_start <= v_doc\.issue_date/);
  assert.match(sql, /accounting_base\.entry_created/);
  assert.match(sql, /from public, anon, authenticated/);
  assert.match(sql, /accounting_posting_status = 'posted'/);
  assert.match(sql, /'replay', true/);
  assert.match(sql, /grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /to authenticated/i);
  assert.doesNotMatch(sql, /drop function if exists public\.accounting_base_record_and_allocate_income_payment/);
});

test('03A production diagnostic is read-only and capped', () => {
  const sql = readSrc('docs/resilience/03a-production-readonly.sql');
  assert.match(sql, /set statement_timeout = '8s'/);
  assert.match(sql, /limit 50/i);
  assert.match(sql, /posted_entry_missing_audit/);
  assert.match(sql, /posted_entry_document_mismatch/);
  assert.match(sql, /posted_entry_period_mismatch/);
  assert.match(sql, /cross_tenant_fee_history/);
  assert.match(sql, /posted_amount_vs_document_totals/);
  assert.match(sql, /credit_posted_gross_instead_of_net/);
  assert.match(sql, /subtotal_reference/);
  assert.match(sql, /canonical_net_amount/);
  assert.match(sql, /lines_snapshot_json/);
  assert.doesNotMatch(sql, /Credit notes use grand_total_reference/);
  assert.doesNotMatch(sql, /^\s*(insert|update|delete|drop|alter|create)\b/im);
});

test('users-roles aggregate batches close-access blockers', () => {
  const agg = readSrc('apps/api/src/domains/memberships/users-roles-aggregate.service.ts');
  const blockers = readSrc('apps/api/src/domains/memberships/member-close-access-blockers.service.ts');
  assert.match(agg, /loadCloseAccessBlockersForUsers/);
  const memberMap = agg.slice(agg.indexOf('memberships.map'), agg.indexOf('rows.sort'));
  assert.doesNotMatch(memberMap, /loadCloseAccessBlockers\(/);
  assert.match(blockers, /countOpenTodosByUsers/);
  assert.match(blockers, /countHandlerClientsByUsers/);
});

test('fees line commands use the atomic RPC and do not sequential-write lines', () => {
  const src = readSrc('apps/api/src/domains/client-operations/client-fees-tab.service.ts');
  assert.match(src, /apply_client_fee_service_line_write/);
  assert.match(src, /apply_client_fee_agreement_write/);
  assert.match(src, /applyFeeServiceLineWrite/);
  assert.match(src, /applyFeeAgreementWrite/);
  assert.match(src, /op: 'insert'/);
  assert.match(src, /op: 'update'/);
  assert.match(src, /op: 'delete'/);
  assert.match(src, /VERSION_CONFLICT/);
  const writeSlice = src.slice(src.indexOf('async function addFeeServiceLineCommand'));
  assert.doesNotMatch(writeSlice, /\.from\('client_fee_service_lines'\)\s*\.(insert|update|delete)/);
  assert.doesNotMatch(writeSlice, /await loadServiceLinesForAgreement\(agreementId\);\s*\n\s*const totalAfter/);
});

test('fees add buttons disable while saveBusy', () => {
  const src = readSrc('apps/web/src/components/ClientFeesTab.tsx');
  assert.match(src, /if \(saveBusy \|\| !canAddInc/);
  assert.match(src, /if \(saveBusy \|\| !canAddCust/);
  assert.match(src, /onClick=\{addIncluded\} disabled=\{saveBusy\}/);
  assert.match(src, /onClick=\{addCustom\} disabled=\{saveBusy\}/);
});

test('income posting TS has no sequential entry/link fallback', () => {
  const posting = readSrc('apps/api/src/domains/accounting-base/income-document-posting.service.ts');
  const apply = readSrc('apps/api/src/domains/income/income-accounting-posting.service.ts');
  assert.match(posting, /accounting_base_post_income_document_with_summaries/);
  assert.doesNotMatch(posting, /forCommandCreateEntry/);
  assert.doesNotMatch(posting, /forCommandCreateLink/);
  assert.doesNotMatch(posting, /forCommandUpdateEntry/);
  assert.match(posting, /INCOME_ACCOUNTING_POSTING_CONFLICT/);
  assert.match(posting, /No sequential PostgREST fallback/);
  assert.match(apply, /Do NOT mutate totals_snapshot_json/);
  assert.match(apply, /in\('accounting_posting_status', \['pending', 'failed'\]\)/);
  assert.doesNotMatch(apply, /applyAccountingPostingForIssuedDocument\.updatePosted/);
});

test('282/283/284 remain the released payment/delivery protection', () => {
  assert.equal(existsSync(join(migrationsDir, '282_accounting_invoice_payment_financial_version.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '283_delivery_attempts_pending_unique.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '284_drop_legacy_income_payment_rpc.sql')), true);
  const paymentSrc = readSrc('apps/api/src/domains/accounting-base/accounting-base-income-payment.service.ts');
  assert.match(paymentSrc, /accounting_base_record_and_allocate_income_payment/);
});
