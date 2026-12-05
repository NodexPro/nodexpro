import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualChecklistRowStatus,
  belongsToWorkYear,
  daysRemainingUntilDue,
  isAnnualInstanceToHandle,
  isCapitalInstanceToHandle,
  parsePrintableReportType,
  presentMissingDocuments,
  printableReportCopy,
  sortHandleReportRows,
  sortSubmittedReportRows,
  type HandleReportRow,
} from '../../src/domains/client-operations/client-operations-printable-reports.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration249 = readFileSync(
  join(repoRoot, 'supabase/migrations/249_client_operations_printable_report_facts.sql'),
  'utf8',
);
const migration248 = readFileSync(
  join(repoRoot, 'supabase/migrations/248_client_operations_registry_chrome_facts.sql'),
  'utf8',
);
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);
const routesSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
  'utf8',
);
const reportService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-printable-reports.service.ts'),
  'utf8',
);

test('249 is printable-report facts only and does not rewrite 244-248', () => {
  assert.match(migration249, /client_operations_printable_report_facts/);
  assert.match(migration249, /set search_path = public/);
  assert.match(migration249, /security definer/);
  assert.match(migration249, /grant execute on function public\.client_operations_printable_report_facts[\s\S]*to service_role/);
  assert.doesNotMatch(migration249, /grant execute[\s\S]*to authenticated/);
  assert.doesNotMatch(migration249, /create or replace function public\.client_operations_registry_facts/);
  assert.doesNotMatch(migration249, /client_operations_registry_chrome_facts/);
  assert.doesNotMatch(migration249, /due_date|sheet_kind|work_engine/i);
  assert.match(migration248, /client_operations_registry_chrome_facts/);
});

test('249 file is also expected in the canonical Zentax migrations folder', () => {
  const zentax = join(
    process.env.USERPROFILE ?? '',
    'OneDrive',
    'שולחן העבודה',
    'Zentax',
    'supabase',
    'migrations',
    '249_client_operations_printable_report_facts.sql',
  );
  assert.equal(existsSync(zentax), true, `missing canonical copy at ${zentax}`);
  assert.equal(readFileSync(zentax, 'utf8'), migration249);
});

test('registry GET does not load printable reports', () => {
  assert.doesNotMatch(serviceSource, /printable-report|printable_report/);
  assert.match(routesSource, /\/registry\/printable-report/);
  assert.match(reportService, /getClientOperationsPrintableReport/);
  assert.doesNotMatch(reportService, /getClientOperationsCase\(/);
  assert.doesNotMatch(reportService, /listClientOperationsRegistry\(/);
  assert.match(reportService, /authorized_client_ids/);
});

test('include clients with a due date and exclude filed or undated', () => {
  assert.equal(
    isAnnualInstanceToHandle({ operational_target_date: '2026-05-31', status: 'open', submitted_on: null }),
    true,
  );
  assert.equal(
    isAnnualInstanceToHandle({ operational_target_date: null, status: 'open', submitted_on: null }),
    false,
  );
  assert.equal(
    isAnnualInstanceToHandle({ operational_target_date: '2026-05-31', status: 'open', submitted_on: '2026-04-01' }),
    false,
  );
  assert.equal(
    isAnnualInstanceToHandle({ operational_target_date: '2026-05-31', status: 'completed', submitted_on: null }),
    false,
  );
  assert.equal(
    isCapitalInstanceToHandle({ operational_target_date: '2026-03-01', status: 'open', submitted_on: null }),
    true,
  );
  assert.equal(
    isCapitalInstanceToHandle({ operational_target_date: '2026-03-01', status: 'completed', submitted_on: null }),
    false,
  );
});

test('days remaining: today is 0 and overdue is negative', () => {
  assert.equal(daysRemainingUntilDue({ dueDate: '2026-12-05', todayYmd: '2026-12-05' }), 0);
  assert.equal(daysRemainingUntilDue({ dueDate: '2026-12-08', todayYmd: '2026-12-05' }), 3);
  assert.equal(daysRemainingUntilDue({ dueDate: '2026-12-01', todayYmd: '2026-12-05' }), -4);
});

test('backend sorts nearest due dates first, then name', () => {
  const rows = [
    { row_id: '2', client_name: 'בית', due_date: '2026-12-01' },
    { row_id: '1', client_name: 'אלון', due_date: '2026-12-01' },
    { row_id: '3', client_name: 'גיא', due_date: '2026-11-30' },
  ].map((row) => ({
    ...row,
    client_id: row.row_id,
    tax_id: '1',
    due_date_display: row.due_date,
    days_remaining: 0,
    days_remaining_display: '0',
    overdue: false,
    missing_documents: { kind: 'none' as const, text: '', names: [] },
  })) as HandleReportRow[];
  assert.deepEqual(
    sortHandleReportRows(rows).map((row) => row.row_id),
    ['3', '1', '2'],
  );
});

test('missing documents: unknown vs none vs list, ignoring not-applicable', () => {
  assert.equal(presentMissingDocuments({ lang: 'ru', persistedCount: 0, missingNames: [], allComplete: false }).kind, 'unknown');
  assert.equal(presentMissingDocuments({ lang: 'en', persistedCount: 2, missingNames: [], allComplete: true }).text, 'No missing documents');
  assert.equal(
    presentMissingDocuments({ lang: 'he', persistedCount: 2, missingNames: ['טופס 106'], allComplete: false }).text,
    'טופס 106',
  );
  assert.equal(annualChecklistRowStatus(true, 'file'), 'completed');
  assert.equal(annualChecklistRowStatus(true, null), 'checked_only');
  assert.equal(annualChecklistRowStatus(false, 'file'), 'attached_only');
  assert.equal(annualChecklistRowStatus(false, null), 'missing');
});

test('submitted work-year membership uses stored filing tab only', () => {
  assert.equal(
    belongsToWorkYear({ filingPeriodKey: '2026-11', workYearPeriodKeys: ['2026-01', '2026-11'] }),
    true,
  );
  assert.equal(
    belongsToWorkYear({ filingPeriodKey: '2025-11', workYearPeriodKeys: ['2026-01', '2026-11'] }),
    false,
  );
  assert.equal(belongsToWorkYear({ filingPeriodKey: null, workYearPeriodKeys: ['2026-01'] }), false);
  const sorted = sortSubmittedReportRows([
    {
      row_id: 'b',
      client_id: '1',
      identity_display: 'ב',
      submitted_on_display: '01/11/2026',
      tax_year_display: '2025',
      filing_tab_display: '11.26',
      filing_tab_known: true,
    },
    {
      row_id: 'a',
      client_id: '1',
      identity_display: 'א',
      submitted_on_display: '01/11/2026',
      tax_year_display: '2024',
      filing_tab_display: '11.26',
      filing_tab_known: true,
    },
  ]);
  assert.deepEqual(sorted.map((row) => row.row_id), ['a', 'b']);
});

test('report type parse and localized chrome do not invent filings', () => {
  assert.equal(parsePrintableReportType('annual_to_handle'), 'annual_to_handle');
  assert.equal(parsePrintableReportType('nope'), null);
  assert.equal(printableReportCopy('ru', 'reports'), 'Отчёты');
  assert.match(routesSource, /Cache-Control/);
  assert.doesNotMatch(reportService, /localStorage|sessionStorage/);
  assert.doesNotMatch(reportService, /from\('audit_log'\)\.insert/);
});
