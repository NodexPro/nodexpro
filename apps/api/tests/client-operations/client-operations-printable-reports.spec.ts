import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualChecklistRowStatus,
  belongsToWorkYear,
  daysRemainingUntilDue,
  filingPeriodForSubmission,
  indexFilingPeriods,
  isAnnualInstanceToHandle,
  isCapitalInstanceToHandle,
  parsePrintableReportType,
  presentDaysRemaining,
  presentMissingDocuments,
  printableReportCopy,
  sortHandleReportRows,
  sortSubmittedReportRows,
  type HandleReportRow,
} from '../../src/domains/client-operations/client-operations-printable-reports.pure.js';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration249 = readFileSync(
  join(repoRoot, 'supabase/migrations/249_client_operations_printable_report_facts.sql'),
  'utf8',
);
const migration250 = readFileSync(
  join(repoRoot, 'supabase/migrations/250_client_operations_printable_report_facts.sql'),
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

test('249 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('249_client_operations_printable_report_facts.sql', migration249);
});

test('249 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('249_client_operations_printable_report_facts.sql', migration249);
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
    days_remaining_tone: 'today' as const,
    overdue: false,
    missing_documents: { kind: 'none' as const, text: '', names: [] },
  })) as HandleReportRow[];
  assert.deepEqual(
    sortHandleReportRows(rows).map((row) => row.row_id),
    ['3', '1', '2'],
  );
});

test('missing documents: unknown vs none vs list, ignoring not-applicable', () => {
  assert.equal(presentMissingDocuments({ lang: 'ru', checklistCount: 0, missingNames: [], allComplete: false }).kind, 'unknown');
  assert.equal(presentMissingDocuments({ lang: 'en', checklistCount: 2, missingNames: [], allComplete: true }).text, 'No missing documents');
  const listed = presentMissingDocuments({
    lang: 'he',
    checklistCount: 2,
    missingNames: ['טופס 106, כולל נספח'],
    allComplete: false,
  });
  assert.equal(listed.kind, 'list');
  assert.deepEqual(listed.names, ['טופס 106, כולל נספח']);
  assert.equal(
    presentMissingDocuments({ lang: 'he', checklistCount: 12, missingNames: ['העתק הצהרת הון קודמת'], allComplete: false }).kind,
    'list',
  );
  assert.equal(annualChecklistRowStatus(true, 'file'), 'completed');
  assert.equal(annualChecklistRowStatus(true, null), 'checked_only');
  assert.equal(annualChecklistRowStatus(false, 'file'), 'attached_only');
  assert.equal(annualChecklistRowStatus(false, null), 'missing');
});

test('overdue copy is localized and never a negative number', () => {
  assert.equal(presentDaysRemaining({ lang: 'he', days: -108 }).days_remaining_display, 'באיחור 108 ימים');
  assert.equal(presentDaysRemaining({ lang: 'he', days: -108 }).overdue, true);
  assert.equal(presentDaysRemaining({ lang: 'en', days: -95 }).days_remaining_display, 'Overdue by 95 days');
  assert.equal(presentDaysRemaining({ lang: 'ru', days: -37 }).days_remaining_display, 'Просрочено на 37 дн.');
  assert.equal(presentDaysRemaining({ lang: 'he', days: 0 }).days_remaining_display, 'היום');
  assert.equal(presentDaysRemaining({ lang: 'en', days: 0 }).days_remaining_display, 'Today');
  assert.equal(presentDaysRemaining({ lang: 'ru', days: 0 }).days_remaining_display, 'Сегодня');
  assert.equal(presentDaysRemaining({ lang: 'he', days: 25 }).days_remaining_display, '25 ימים');
  assert.equal(presentDaysRemaining({ lang: 'en', days: 75 }).days_remaining_display, '75 days');
  assert.equal(presentDaysRemaining({ lang: 'ru', days: 25 }).days_remaining_display, '25 дн.');
  assert.doesNotMatch(presentDaysRemaining({ lang: 'he', days: -108 }).days_remaining_display, /-/);
});

test('filing month uses stored provenance, including capital instance entity id', () => {
  const index = indexFilingPeriods({
    events: [
      {
        entity_id: 'instance-1',
        action: 'client_operations.capital_declaration.filed',
        operational_period_key: '2026-10',
        client_id: 'c1',
        tax_year: null,
        instance_id: 'instance-1',
        submission_id: 'sub-1',
      },
      {
        entity_id: 'sub-annual',
        action: 'client_operations.annual_report.filed',
        operational_period_key: '2026-11',
        client_id: 'c2',
        tax_year: '2025',
        instance_id: null,
        submission_id: 'sub-annual',
      },
    ],
    submissions: [
      {
        id: 'sub-2',
        client_id: 'c3',
        tax_year: 2025,
        submitted_on: '2026-12-01',
        tab_scope: 'annual_report',
        capital_declaration_instance_id: null,
        filed_in_operational_period_key: '2026-12',
      },
    ],
  });
  assert.equal(
    filingPeriodForSubmission(index, {
      id: 'sub-1',
      client_id: 'c1',
      tax_year: null,
      submitted_on: '2026-10-02',
      tab_scope: 'capital_declaration',
      capital_declaration_instance_id: 'instance-1',
    }),
    '2026-10',
  );
  assert.equal(
    filingPeriodForSubmission(index, {
      id: 'sub-annual',
      client_id: 'c2',
      tax_year: 2025,
      submitted_on: '2026-11-02',
      tab_scope: 'annual_report',
      capital_declaration_instance_id: null,
    }),
    '2026-11',
  );
  assert.equal(
    filingPeriodForSubmission(index, {
      id: 'sub-2',
      client_id: 'c3',
      tax_year: 2025,
      submitted_on: '2026-12-01',
      tab_scope: 'annual_report',
      capital_declaration_instance_id: null,
      filed_in_operational_period_key: '2026-12',
    }),
    '2026-12',
  );
  assert.equal(
    filingPeriodForSubmission(index, {
      id: 'old',
      client_id: 'c9',
      tax_year: 2024,
      submitted_on: '2025-05-01',
      tab_scope: 'annual_report',
      capital_declaration_instance_id: null,
    }),
    null,
  );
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
  assert.equal(printableReportCopy('he', 'filing_tab'), 'חודש');
  assert.equal(printableReportCopy('en', 'filing_tab'), 'Month');
  assert.equal(printableReportCopy('ru', 'filing_tab'), 'Месяц');
  assert.match(routesSource, /Cache-Control/);
  assert.doesNotMatch(reportService, /localStorage|sessionStorage/);
  assert.doesNotMatch(reportService, /from\('audit_log'\)\.insert/);
});

test('250 adds scoped facts, date revisions, and filing-month provenance without rewriting 244-249', () => {
  assert.match(migration250, /filed_in_operational_period_key/);
  assert.match(migration250, /p_report_type text default null/);
  assert.match(migration250, /date_revisions/);
  assert.match(migration250, /drop function if exists public\.client_operations_printable_report_facts\(uuid, uuid\[\]\)/);
  assert.match(migration250, /grant execute on function public\.client_operations_printable_report_facts[\s\S]*to service_role/);
  assert.doesNotMatch(migration250, /grant execute[\s\S]*to authenticated/);
  assert.doesNotMatch(migration250, /create or replace function public\.client_operations_registry_facts/);
  assert.doesNotMatch(migration250, /submitted_on::text|created_at::text.*filed_in/);
  assert.match(migration249, /client_operations_printable_report_facts/);
  assert.match(reportService, /resolveAnnualOperationalDateForPeriod/);
  assert.match(reportService, /selectCoveringAnnualInstanceForPeriod/);
  assert.match(reportService, /mergeRequiredCatalogRows/);
  assert.doesNotMatch(reportService, /persistedCount/);
  assert.match(reportService, /p_report_type|reportType/);
  const fileService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts'),
    'utf8',
  );
  assert.match(fileService, /stampFiledInOperationalPeriodKey/);
  assert.match(fileService, /filed_in_operational_period_key/);
});

test('250 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('250_client_operations_printable_report_facts.sql', migration250);
});

test('250 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('250_client_operations_printable_report_facts.sql', migration250);
});
