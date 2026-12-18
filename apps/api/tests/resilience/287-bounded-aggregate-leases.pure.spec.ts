import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const sql = readFileSync(join(repoRoot, 'supabase/migrations/287_resilience_04_05_rpcs.sql'), 'utf8');

test('287 journal is display-bounded and keeps SQL-complete financial totals', () => {
  assert.match(sql, /p_entry_limit integer default 200/);
  assert.match(sql, /p_focus_entry_id uuid default null/);
  assert.match(sql, /p_entry_offset integer default 0/);
  assert.match(sql, /entries_has_more/);
  assert.match(sql, /entries_offset/);
  assert.match(sql, /offset v_offset/);
  assert.match(sql, /financial_totals',\s*public\.accounting_base_summary_totals/);
  assert.match(sql, /entry_counts/);
  assert.match(sql, /period_entry_counts/);
  assert.match(sql, /limit v_limit/);
  assert.doesNotMatch(
    sql,
    /select jsonb_agg\(to_jsonb\(e\) order by e\.entry_date desc, e\.created_at desc\)\s+from public\.accounting_entries e\s+where e\.organization_id = p_organization_id\s*\)/,
  );
  assert.match(sql, /grant execute[\s\S]*accounting_base_refreshed_aggregate\(uuid, integer, uuid, integer\)[\s\S]*to service_role/);
  assert.doesNotMatch(sql, /grant execute[\s\S]*to authenticated/i);
});

test('287 summary_totals uses active finalized entries and does not mix currencies', () => {
  const totalsFn = sql.slice(
    sql.indexOf('create or replace function public.accounting_base_summary_totals'),
    sql.indexOf('create or replace function public.accounting_base_post_income_document_with_summaries'),
  );
  assert.match(totalsFn, /e\.status = 'active'/);
  assert.match(totalsFn, /e\.posting_state = 'finalized'/);
  assert.match(totalsFn, /group by e\.direction, e\.currency/);
  assert.match(totalsFn, /group by e\.period_id, e\.currency/);
  assert.match(totalsFn, /group by e\.category_id, e\.currency/);
  assert.doesNotMatch(totalsFn, /max\(e\.currency\)/);
  assert.doesNotMatch(totalsFn, /group by e\.direction\s*$/m);
});

test('287 leases support CAS, expire-not-delete, and renewal by current holder', () => {
  assert.match(sql, /platform_job_try_lease/);
  assert.match(sql, /platform_job_renew_lease/);
  assert.match(sql, /expires_at >= clock_timestamp\(\)/);
  assert.match(sql, /set expires_at = clock_timestamp\(\) - interval '1 second'/);
  assert.match(sql, /on conflict \(job_key\) do update/);
  assert.match(sql, /public\.platform_job_leases\.holder = excluded\.holder/);
});

test('287 DLQ requeue is tenant-scoped CAS and service_role only', () => {
  assert.match(sql, /document_upload_session_requeue_dead/);
  assert.match(sql, /organization_id = p_organization_id/);
  assert.match(sql, /processing_attempts = 0/);
  assert.match(sql, /status = 'uploaded'/);
  assert.match(sql, /TERMINAL_SUCCESS/);
  assert.match(sql, /NOT_DEAD/);
  const api = readFileSync(
    join(repoRoot, 'apps/api/src/domains/documents/documents-commands.service.ts'),
    'utf8',
  );
  assert.match(api, /executeRequeueDeadDocumentUploadCommand/);
  assert.match(api, /DOCUMENT_PROCESSING_REQUEUED/);
});

test('03A credit 6002 is a known test-document exception and is not a production repair', () => {
  const report = readFileSync(join(repoRoot, 'docs/resilience/close-i-iii-final-report.md'), 'utf8');
  assert.match(report, /№6002/);
  assert.match(report, /test document/);
  assert.match(report, /known 03A exception/i);
  assert.doesNotMatch(report, /production repair executed/i);
});
