import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualCatalogRowRequired,
  annualDocumentSummaryCounts,
  annualReadinessFromCounts,
  OPTIONAL_ANNUAL_SYSTEM_KEYS,
  annualTabViewTaxYears,
  buildAnnualCatalogRowId,
  buildAnnualFilingYearBoard,
  buildAnnualOlderTaxYearOptions,
  buildAnnualYearPresentationFlags,
  buildCapitalHistoryEntries,
  buildCapitalWorkingControlState,
  CAPITAL_OFFICE_COLLECTION_WARNING_DAYS,
  checklistFileIdsForFilingYear,
  annualCommandMayRetryAfterVersionConflict,
  annualDocumentRowBadgeClass,
  computeCapitalDocumentRowPresentation,
  fileTypeLabelFromMeta,
  mergeRequiredCatalogRows,
  parseAnnualCatalogRowId,
  provenYearScopedChecklistFiles,
  resolveCurrentAnnualTaxYear,
  resolveWorkingTaxYear,
  uniqueLinkedFileIds,
  workingDocumentRowsForTaxYear,
} from '../../src/domains/client-operations/client-annual-report-tab.pure.js';
import { buildAnnualYearFolders } from '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.js';
import { reportingKindAffectsRowTone } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const serviceSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-annual-report-tab.service.ts'),
  'utf8',
);
const operationalSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts'),
  'utf8',
);
const migration217 = readFileSync(
  join(dir, '../../../../supabase/migrations/217_client_annual_document_tax_year.sql'),
  'utf8',
);

test('שודר for 2025 sets filing status הוגש for 2025 only; 2026 stays לא הוגש', () => {
  const board = buildAnnualFilingYearBoard({
    currentTaxYear: 2026,
    workingTaxYear: 2026,
    canEdit: true,
    submissions: [{ tax_year: 2025, submitted_on: '2026-04-10' }],
  });
  assert.deepEqual(
    board.map((row) => ({ year: row.tax_year, code: row.filing_status.code, filed: row.filed })),
    [
      { year: 2026, code: 'not_filed', filed: false },
      { year: 2025, code: 'filed', filed: true },
      { year: 2024, code: 'not_filed', filed: false },
    ],
  );
  assert.equal(board[0]?.filing_status.label_key, 'clientOperations.annual.notFiledStatus');
  assert.equal(board[1]?.filing_status.label_key, 'clientOperations.annual.filedStatus');
  assert.equal(board[1]?.submitted_on, '2026-04-10');
  assert.equal(board[0]?.is_working, true);
  assert.equal(board[1]?.is_working, false);
});

test('year list is backend-owned from current tax year, not hardcoded 2024/2025/2026', () => {
  assert.equal(resolveCurrentAnnualTaxYear(new Date('2027-02-01T00:00:00.000Z')), 2027);
  const board = buildAnnualFilingYearBoard({
    currentTaxYear: 2027,
    workingTaxYear: 2027,
    canEdit: false,
    submissions: [{ tax_year: 2025, submitted_on: '2026-04-10' }],
  });
  assert.deepEqual(
    board.map((row) => row.tax_year),
    [2027, 2026, 2025],
  );
  assert.equal(board[2]?.filed, true);
  assert.equal(board[0]?.can_select_working, false);
});

test('rolling board follows 2026 → 2027 → 2028 without frontend year lists', () => {
  assert.equal(resolveCurrentAnnualTaxYear(new Date('2026-06-15T00:00:00.000Z')), 2026);
  assert.equal(resolveCurrentAnnualTaxYear(new Date('2027-01-01T00:00:00.000Z')), 2027);
  assert.equal(resolveCurrentAnnualTaxYear(new Date('2028-12-31T23:59:59.000Z')), 2028);
  assert.deepEqual(
    buildAnnualFilingYearBoard({
      currentTaxYear: 2026,
      workingTaxYear: 2026,
      canEdit: true,
      submissions: [],
    }).map((row) => row.tax_year),
    [2026, 2025, 2024],
  );
  assert.deepEqual(
    buildAnnualFilingYearBoard({
      currentTaxYear: 2027,
      workingTaxYear: 2027,
      canEdit: true,
      submissions: [],
    }).map((row) => row.tax_year),
    [2027, 2026, 2025],
  );
  assert.deepEqual(
    buildAnnualFilingYearBoard({
      currentTaxYear: 2028,
      workingTaxYear: 2028,
      canEdit: true,
      submissions: [],
    }).map((row) => row.tax_year),
    [2028, 2027, 2026],
  );
});

test('older tax year outside the last three remains selectable for a late annual filing', () => {
  const older = buildAnnualOlderTaxYearOptions({
    currentTaxYear: 2026,
    workingTaxYear: 2023,
    canEdit: true,
    boardYears: [2026, 2025, 2024],
    knownYears: [{ tax_year: 2023, submitted_on: null }],
  });
  assert.equal(older.some((row) => row.tax_year === 2026), false);
  assert.equal(older.some((row) => row.tax_year === 2024), false);
  const late = older.find((row) => row.tax_year === 2023);
  assert.equal(late?.can_select, true);
  assert.equal(late?.is_working, true);
  assert.equal(late?.filed, false);
  assert.deepEqual(
    annualTabViewTaxYears({
      boardYears: [2026, 2025, 2024],
      olderYears: older.map((row) => row.tax_year),
      workingTaxYear: 2023,
    }).slice(0, 4),
    [2026, 2025, 2024, 2023],
  );
});

test('checklist + filing files of 2025 live in one folder; re-file does not duplicate the folder', () => {
  const folders = buildAnnualYearFolders({
    submissions: [
      {
        submission_id: 's-2025-a',
        tax_year: 2025,
        submitted_on: '2026-04-10',
        files: [
          {
            file_asset_id: 'check-1',
            file_name: '106.pdf',
            source_kind: 'checklist',
            source_kind_label_key: 'clientOperations.registry.reporting.annualCapital.checklistFile',
            can_open: true,
          },
        ],
      },
      {
        submission_id: 's-2025-b',
        tax_year: 2025,
        submitted_on: '2026-04-11',
        files: [
          {
            file_asset_id: 'form-1',
            file_name: '1301.pdf',
            source_kind: 'form_1301',
            source_kind_label_key: 'clientOperations.registry.reporting.annualCapital.form1301',
            can_open: true,
          },
          {
            file_asset_id: 'check-1',
            file_name: '106.pdf',
            source_kind: 'checklist',
            source_kind_label_key: 'clientOperations.registry.reporting.annualCapital.checklistFile',
            can_open: true,
          },
        ],
      },
    ],
  });
  assert.equal(folders.length, 1);
  assert.equal(folders[0]?.folder_key, '2025');
  assert.deepEqual(
    folders[0]?.files.map((file) => file.file_asset_id),
    ['check-1', 'form-1'],
  );
});

test('2025 files stay out of the 2026 working set; unscoped archive rows are not invented into a year', () => {
  const rows = [
    { id: 'legacy', tax_year: null, file_asset_id: 'legacy-file' },
    { id: 'y2025', tax_year: 2025, file_asset_id: 'file-2025' },
    { id: 'y2026', tax_year: 2026, file_asset_id: null },
  ];
  const working2026 = workingDocumentRowsForTaxYear(rows, {
    yearColumnSupported: true,
    workingTaxYear: 2026,
    tabScope: 'annual_report',
  });
  assert.deepEqual(
    working2026.map((row) => row.id),
    ['y2026'],
  );
  const filing2025 = checklistFileIdsForFilingYear(rows, {
    yearColumnSupported: true,
    taxYear: 2025,
    tabScope: 'annual_report',
  });
  assert.deepEqual(filing2025, ['file-2025']);
  assert.deepEqual(
    checklistFileIdsForFilingYear(rows, {
      yearColumnSupported: true,
      taxYear: 0,
      tabScope: 'annual_report',
    }),
    [],
  );
  assert.deepEqual(provenYearScopedChecklistFiles(rows, 0).map((row) => row.id), []);
  assert.deepEqual(
    provenYearScopedChecklistFiles(rows, 2025).map((row) => row.id),
    ['y2025'],
  );
  const legacyAll = workingDocumentRowsForTaxYear(rows, {
    yearColumnSupported: false,
    workingTaxYear: 2026,
    tabScope: 'annual_report',
  });
  assert.equal(legacyAll.length, 3);
});

test('archive documents are not deleted by year isolation; capital stays unscoped', () => {
  const rows = [
    { id: 'y2025', tax_year: 2025, file_asset_id: 'file-2025' },
    { id: 'y2024', tax_year: 2024, file_asset_id: 'file-2024' },
  ];
  const working = workingDocumentRowsForTaxYear(rows, {
    yearColumnSupported: true,
    workingTaxYear: 2026,
    tabScope: 'annual_report',
  });
  assert.equal(working.length, 0);
  assert.equal(rows.length, 2);
  const capital = workingDocumentRowsForTaxYear(rows, {
    yearColumnSupported: true,
    workingTaxYear: 2026,
    tabScope: 'capital_declaration',
  });
  assert.equal(capital.length, 2);
});

test('annual KPI for the selected reporting period is not owned by the annual tab year board', () => {
  assert.equal(reportingKindAffectsRowTone('annual'), false);
  assert.equal(resolveWorkingTaxYear({ profileWorkingTaxYear: null, currentTaxYear: 2026 }), 2026);
  assert.equal(resolveWorkingTaxYear({ profileWorkingTaxYear: 2025, currentTaxYear: 2026 }), 2025);
});

test('linked file presentation stays backend-owned and unique by asset id', () => {
  assert.equal(fileTypeLabelFromMeta({ file_name: 'form-1301.pdf', mime_type: 'image/png' }), 'PDF');
  assert.equal(fileTypeLabelFromMeta({ file_name: null, mime_type: 'application/pdf' }), 'PDF');
  const unique = uniqueLinkedFileIds([
    { file_asset_id: 'a' },
    { file_asset_id: 'a' },
    { file_asset_id: 'b' },
  ]);
  assert.deepEqual(
    unique.map((row) => row.file_asset_id),
    ['a', 'b'],
  );
});

test('filed 2025 hides working checklist and missing-as-problem; 2026 not filed keeps checklist', () => {
  const filed = buildAnnualYearPresentationFlags({
    tax_year: 2025,
    filed: true,
    submitted_on: '2026-04-10',
    canEdit: true,
  });
  assert.equal(filed?.filing_tone, 'green');
  assert.equal(filed?.show_working_checklist, false);
  assert.equal(filed?.show_documents_year_heading, false);
  assert.equal(filed?.show_missing_as_active_problem, false);
  assert.equal(filed?.show_filed_confirmation, true);
  assert.equal(filed?.archive_folder_key, '2025');
  const open = buildAnnualYearPresentationFlags({
    tax_year: 2026,
    filed: false,
    submitted_on: null,
    canEdit: true,
  });
  assert.equal(open?.filing_tone, 'yellow');
  assert.equal(open?.show_working_checklist, true);
  assert.equal(open?.show_documents_year_heading, true);
  assert.equal(open?.documents_year_heading_label_key, 'clientOperations.annual.documentsForTaxYear');
  assert.equal(open?.show_missing_as_active_problem, true);
  assert.equal(open?.show_filed_confirmation, false);
  assert.equal(buildAnnualYearPresentationFlags({ tax_year: 0, filed: false, submitted_on: null, canEdit: true }), null);
});

test('GET capital tab loads existing instance folders without seeding a profile', () => {
  assert.match(serviceSrc, /loadCapitalRequirementFoldersForClient/);
  assert.match(serviceSrc, /loadSharedCapitalFolders/);
  assert.match(serviceSrc, /buildCapitalFallbackReadModel\(canEditEarly, folders\)/);
  assert.match(serviceSrc, /Does not seed a profile or create instances/);
  assert.match(serviceSrc, /client_capital_declaration_instances/);
  const readOnlyIdx = serviceSrc.indexOf('if (options?.readOnly)');
  const throwIdx = serviceSrc.indexOf("throw annualDbError('annual profile read failed'", readOnlyIdx);
  const readOnlyBlock = serviceSrc.slice(readOnlyIdx, throwIdx > readOnlyIdx ? throwIdx : readOnlyIdx + 800);
  assert.match(readOnlyBlock, /loadSharedCapitalFolders/);
  assert.match(readOnlyBlock, /buildAnnualFallbackReadModel/);
  assert.doesNotMatch(readOnlyBlock, /ensureProfile\(/);
  assert.doesNotMatch(readOnlyBlock, /ensureSystemDocumentRows\(/);
  assert.match(serviceSrc, /if \(!options\?\.readOnly\) \{[\s\S]*ensureProfile\(/);
});

test('empty checklist is missing documents, never 100% ready; catalog projects without GET insert', () => {
  assert.deepEqual(annualReadinessFromCounts({ total: 0, completed: 0 }), {
    completion_percent: 0,
    all_complete: false,
  });
  assert.equal(annualReadinessFromCounts({ total: 12, completed: 12 }).all_complete, true);
  const catalogId = buildAnnualCatalogRowId({
    scope: 'annual_report',
    systemKey: 'form_106_owner_all_jobs',
    taxYear: 2026,
  });
  assert.equal(catalogId, 'catalog:annual:2026:form_106_owner_all_jobs');
  assert.deepEqual(parseAnnualCatalogRowId(catalogId), {
    scope: 'annual_report',
    systemKey: 'form_106_owner_all_jobs',
    taxYear: 2026,
  });
  const merged = mergeRequiredCatalogRows({
    templates: [{ system_key: 'bank_accounts_balances' }, { system_key: 'cash' }],
    persisted: [
      { system_key: 'cash', source_type: 'system', label: 'persisted' },
      { system_key: null, source_type: 'custom', label: 'extra' },
    ],
    projectMissing: (systemKey) => ({ system_key: systemKey, source_type: 'system', label: `missing:${systemKey}` }),
  });
  assert.deepEqual(
    merged.map((row) => row.label),
    ['missing:bank_accounts_balances', 'persisted', 'extra'],
  );
  assert.match(serviceSrc, /mergeScopeCatalogRows/);
  assert.match(serviceSrc, /GET is read-only: catalog rows are projected, never inserted/);
  const getFn = serviceSrc.slice(
    serviceSrc.indexOf('export async function getAnnualTabReadModel'),
    serviceSrc.indexOf('async function fetchDocumentRow'),
  );
  assert.doesNotMatch(getFn, /ensureSystemDocumentRows\(/);
  assert.doesNotMatch(serviceSrc, /total_required === 0 \? 100/);
  assert.match(serviceSrc, /resolveWritableAnnualDocumentRowId/);
});

test('annual tab service keeps Core → Commands → Aggregate: named command, refreshed truth, tenant/RBAC/audit/i18n', () => {
  assert.match(serviceSrc, /select_annual_working_tax_year/);
  assert.match(serviceSrc, /parseAnnualWorkingTaxYear\(payload.tax_year\)/);
  assert.doesNotMatch(serviceSrc, /filing_years\.some/);
  assert.match(serviceSrc, /filing_years/);
  assert.match(serviceSrc, /older_tax_years/);
  assert.match(serviceSrc, /year_views/);
  assert.match(serviceSrc, /working_tax_year/);
  assert.match(serviceSrc, /if \(!options\?\.readOnly\) \{/);
  assert.match(serviceSrc, /document_readiness/);
  assert.match(serviceSrc, /export async function getAnnualTabReadModel/);
  const commandFn = serviceSrc.slice(serviceSrc.indexOf('export async function executeAnnualTabCommand'));
  assert.doesNotMatch(commandFn, /getAnnualTabReadModel\(ctx, clientId, scope\)/);
  assert.match(commandFn, /applyAnnualDocumentCommandAtomic/);
  assert.doesNotMatch(commandFn, /invalidateClientOperationsRegistryMaterializationCache/);
  assert.match(commandFn, /logClientOperationsTiming/);
  assert.match(serviceSrc, /annual_report_tab\.view/);
  assert.match(serviceSrc, /annual_report_tab\.edit/);
  assert.match(serviceSrc, /AUDIT_ACTIONS\.CLIENT_ANNUAL_REPORT_UPDATED/);
  assert.match(serviceSrc, /eq\('organization_id', orgId\)/);
  assert.match(serviceSrc, /clientOperations\.annual\.filedStatus/);
  assert.match(serviceSrc, /clientOperations\.annual\.notFiledStatus/);
  assert.match(serviceSrc, /TEMPORARY_COUNTRY_PACK_PENDING/);
  assert.match(operationalSrc, /checklistFileIdsForFilingYear/);
  assert.match(operationalSrc, /tabScope: 'annual_report',\s*taxYear,/);
  assert.doesNotMatch(operationalSrc, /select\(yearColumnSupported \?/);
  assert.match(migration217, /tax_year/);
  assert.match(migration217, /working_tax_year/);
  assert.match(migration217, /NOT backfilled/i);
  assert.doesNotMatch(serviceSrc, /latestFiled/);
});

function capitalRow(status: string, required = true) {
  return { status, document_name_he: status, required };
}

test('capital working control: no assigned date has no overdue/urgency/readiness and keeps the document list', () => {
  const none = buildCapitalWorkingControlState({
    assignedDueDate: null,
    todayYmd: '2026-04-01',
    rows: [capitalRow('missing'), capitalRow('missing')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(none.phase, 'unassigned');
  assert.equal(none.status.code, 'unassigned');
  assert.equal(none.visibility.show_deadline, false);
  assert.equal(none.visibility.show_document_readiness, false);
  assert.equal(none.visibility.show_missing_as_active_problem, false);
  assert.equal(none.visibility.show_working_status, false);
  assert.equal(none.visibility.show_legacy_capital_folders, false);
  assert.equal(none.visibility.show_documents, true);
  assert.equal(none.assigned_due_date, null);
  assert.equal(none.actual_submitted_on, null);
});

test('capital working control uses assigned due date, 30-day office warning, overdue, ready, and empty catalog', () => {
  assert.equal(CAPITAL_OFFICE_COLLECTION_WARNING_DAYS, 30);
  const collect = buildCapitalWorkingControlState({
    assignedDueDate: '2026-06-01',
    todayYmd: '2026-04-01',
    rows: [capitalRow('missing'), capitalRow('completed')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(collect.status.code, 'collect_docs');
  assert.equal(collect.status.color, 'yellow');
  assert.equal(collect.visibility.show_working_status, true);
  assert.equal(collect.assigned_due_date, '2026-06-01');
  assert.equal(collect.deadline_info.due_date, '2026-06-01');

  const approaching = buildCapitalWorkingControlState({
    assignedDueDate: '2026-05-01',
    todayYmd: '2026-04-01',
    rows: [capitalRow('missing')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(approaching.status.code, 'approaching');
  assert.equal(approaching.status.color, 'red');
  assert.equal(approaching.deadline_info.days_left, 30);

  const stillCollect = buildCapitalWorkingControlState({
    assignedDueDate: '2026-05-02',
    todayYmd: '2026-04-01',
    rows: [capitalRow('missing')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(stillCollect.status.code, 'collect_docs');
  assert.equal(stillCollect.deadline_info.days_left, 31);

  const overdue = buildCapitalWorkingControlState({
    assignedDueDate: '2026-03-31',
    todayYmd: '2026-04-01',
    rows: [capitalRow('completed')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(overdue.status.code, 'overdue');
  assert.equal(overdue.status.color, 'red');
  assert.equal(overdue.deadline_info.is_overdue, true);

  const ready = buildCapitalWorkingControlState({
    assignedDueDate: '2026-06-01',
    todayYmd: '2026-04-01',
    rows: [capitalRow('completed'), capitalRow('completed')],
    lastFiledSubmittedOn: null,
  });
  assert.equal(ready.status.code, 'ready');
  assert.equal(ready.status.color, 'neutral');

  const empty = buildCapitalWorkingControlState({
    assignedDueDate: '2026-06-01',
    todayYmd: '2026-04-01',
    rows: [],
    lastFiledSubmittedOn: null,
  });
  assert.equal(empty.status.code, 'collect_docs');
  assert.equal(empty.completion_percent, 0);
  assert.notEqual(empty.status.code, 'ready');
});

test('capital שודר stops working control and keeps actual submitted_on separate from assigned due date', () => {
  const filed = buildCapitalWorkingControlState({
    assignedDueDate: null,
    todayYmd: '2026-04-01',
    rows: [capitalRow('missing')],
    lastFiledSubmittedOn: '2026-03-15',
  });
  assert.equal(filed.phase, 'filed_idle');
  assert.equal(filed.status.code, 'filed_idle');
  assert.equal(filed.visibility.show_missing_as_active_problem, false);
  assert.equal(filed.visibility.show_working_status, false);
  assert.equal(filed.visibility.show_filed_confirmation, false);
  assert.equal(filed.visibility.show_deadline, false);
  assert.equal(filed.actual_submitted_on, '2026-03-15');
  assert.equal(filed.assigned_due_date, null);
  assert.equal(filed.filed_confirmation?.submitted_on, '2026-03-15');
});

test('capital document rows keep received confirmation separate from attach', () => {
  const missing = computeCapitalDocumentRowPresentation(false, null);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.status_label_he, 'חסר');
  assert.equal(missing.row_style, 'missing');
  const attached = computeCapitalDocumentRowPresentation(false, 'file-1');
  assert.equal(attached.status, 'attached_only');
  assert.equal(attached.receipt_mark, 'none');
  assert.equal(attached.row_style, 'neutral');
  assert.equal(attached.receipt_hint_key, 'clientOperations.annual.fileAttachedNotMarked');
  assert.match(attached.status_label_he, /לא סומן כהתקבל/);
  const idleMissing = computeCapitalDocumentRowPresentation(false, null, false);
  assert.equal(idleMissing.show_missing_badge, false);
  assert.equal(idleMissing.row_style, 'neutral');
  const activeMissing = computeCapitalDocumentRowPresentation(false, null, true);
  assert.equal(activeMissing.show_missing_badge, true);
  const received = computeCapitalDocumentRowPresentation(true, 'file-1');
  assert.equal(received.status, 'completed');
  assert.equal(received.status_label_he, 'התקבל');
  assert.equal(received.receipt_mark, 'cyan_check');
  const checkedOnly = computeCapitalDocumentRowPresentation(true, null);
  assert.equal(checkedOnly.status, 'checked_only');
  assert.equal(checkedOnly.receipt_mark, 'cyan_check');
  assert.equal(
    annualDocumentRowBadgeClass({ tab_scope: 'annual_report', status: 'completed' }),
    'nx-annual-status-badge nx-annual-status-done',
  );
  assert.equal(
    annualDocumentRowBadgeClass({ tab_scope: 'annual_report', status: 'missing' }),
    'nx-annual-status-badge nx-annual-status-missing',
  );
  assert.equal(
    annualDocumentRowBadgeClass({
      tab_scope: 'capital_declaration',
      status: 'completed',
      receipt_mark: 'cyan_check',
    }),
    'nx-annual-status-badge nx-annual-status-received',
  );
  assert.equal(
    annualDocumentRowBadgeClass({
      tab_scope: 'capital_declaration',
      status: 'missing',
      show_missing_badge: true,
    }),
    'nx-annual-status-badge nx-annual-status-missing',
  );
});

test('annual version-conflict retry eligibility lives on the backend', () => {
  assert.equal(annualCommandMayRetryAfterVersionConflict('attach_annual_document_file'), true);
  assert.equal(annualCommandMayRetryAfterVersionConflict('select_annual_working_tax_year'), true);
  assert.equal(annualCommandMayRetryAfterVersionConflict('add_annual_submission_date'), false);
  assert.equal(annualCommandMayRetryAfterVersionConflict('add_annual_document_row'), false);
  assert.equal(annualCommandMayRetryAfterVersionConflict('copy_previous_capital_declaration'), false);
  assert.equal(annualCommandMayRetryAfterVersionConflict('remove_annual_submission_date'), false);
  const routesSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  const annualRoute = routesSrc.slice(
    routesSrc.indexOf("router.post('/clients/:clientId/annual/commands'"),
    routesSrc.indexOf("router.post('/clients/:clientId/annual/upload'"),
  );
  assert.match(annualRoute, /can_retry: annualCommandMayRetryAfterVersionConflict\(command\)/);
  assert.match(annualRoute, /case: refreshed/);
  assert.match(annualRoute, /statusCode === 409/);
});

test('capital tab does not use May 31 as due date; attach keeps version control', () => {
  assert.match(serviceSrc, /buildCapitalWorkingControlState/);
  assert.match(serviceSrc, /operational_target_date/);
  assert.match(serviceSrc, /assigned_due_date/);
  assert.match(serviceSrc, /actual_submitted_on/);
  assert.match(serviceSrc, /maybeSingle\(\)/);
  assert.doesNotMatch(serviceSrc, /buildAnnualControlState\(rows, new Date\(\)\)/);
  const capitalControlIdx = serviceSrc.indexOf('function capitalWorkingControlFromFolders');
  const may31Idx = serviceSrc.indexOf('05-31');
  assert.ok(capitalControlIdx > 0);
  assert.ok(may31Idx > 0);
  assert.match(serviceSrc, /assertExpectedVersion/);
  assert.doesNotMatch(serviceSrc, /expected_version:\s*null/);
  assert.match(serviceSrc, /set_capital_declaration_operational_target_date/);
  assert.match(serviceSrc, /capital_workspace/);
  assert.match(serviceSrc, /show_legacy_capital_folders/);
});

test('capital history uses filed instances and real sequence numbers, not assigned due dates', () => {
  const entries = buildCapitalHistoryEntries([
    {
      folder_key: 'open',
      filed: false,
      sequence_no: 2,
      submitted_on: null,
    },
    {
      folder_key: 'first',
      filed: true,
      sequence_no: 1,
      submitted_on: '2026-01-15',
    },
    {
      folder_key: 'second',
      filed: true,
      sequence_no: 2,
      submitted_on: '2026-04-02',
    },
  ]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.sequence_no, 1);
  assert.equal(entries[0]?.submitted_on, '2026-01-15');
  assert.equal(entries[1]?.sequence_no, 2);
  assert.equal(entries[1]?.submitted_on, '2026-04-02');
});

test('annual attached-not-received hint is backend-owned and commands log safe durations', () => {
  assert.match(serviceSrc, /receipt_hint_key: 'clientOperations.annual.fileAttachedNotMarked'/);
  assert.match(serviceSrc, /row_style: 'neutral'/);
  const timingSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-command-timing.ts'),
    'utf8',
  );
  assert.match(timingSrc, /\[client-operations-timing\]/);
  assert.doesNotMatch(timingSrc, /file_name|file_base64|document_name/);
  const routesSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  assert.match(routesSrc, /annual_command_with_refreshed_case/);
  assert.match(routesSrc, /registry_named_command/);
  assert.match(routesSrc, /named_command_ms/);
  assert.match(routesSrc, /refreshed_case_ms/);
});

test('annual document commands keep expected_version, unlink without storage delete, and reuse client-files signed PUT', () => {
  assert.match(serviceSrc, /begin_annual_document_direct_upload/);
  assert.match(serviceSrc, /complete_annual_document_direct_upload/);
  assert.match(serviceSrc, /createSignedUploadUrl/);
  assert.match(serviceSrc, /client-files/);
  assert.match(serviceSrc, /requireGuardedUpload/);
  assert.match(serviceSrc, /runExclusiveByKey/);
  assert.match(serviceSrc, /document_upload_sessions/);
  assert.match(serviceSrc, /canCompleteDocumentUploadSession/);
  assert.match(serviceSrc, /upload_session_id is required/);
  assert.match(serviceSrc, /upsert: false/);
  assert.match(serviceSrc, /Boolean\(row\.received\) === received/);
  assert.match(serviceSrc, /\.not\('file_asset_id', 'is', null\)/);
  const removeCase = serviceSrc.slice(
    serviceSrc.indexOf("case 'remove_annual_document_file'"),
    serviceSrc.indexOf("case 'begin_annual_document_direct_upload'"),
  );
  assert.match(removeCase, /file_asset_id: null/);
  assert.match(removeCase, /require_existing_file: true/);
  assert.doesNotMatch(removeCase, /storage\.from\(BUCKET\)\.remove/);
  assert.match(serviceSrc, /assertExpectedVersion/);
  assert.match(serviceSrc, /cmd === 'begin_annual_document_direct_upload'/);
  assert.doesNotMatch(serviceSrc, /expected_version:\s*null/);
  const completeIdx = serviceSrc.indexOf('function completeAnnualDocumentDirectUpload');
  const removeOrphanIdx = serviceSrc.indexOf('.remove([storageKey])', completeIdx);
  assert.ok(completeIdx > 0 && removeOrphanIdx > completeIdx);
  assert.match(serviceSrc, /if \(!registered\) \{/);
});

test('annual catalog adds nine optional document keys without duplicating existing system rows', () => {
  const keys = [
    'income_expense_receipts_copies',
    'form_161_severance_retiree',
    'employee_income_certs_il_abroad',
    'mortgage_life_insurance_cert',
    'donations',
    'vehicle_insurance_and_license',
    'frontier_development_residence_cert',
    'personal_status_change_notice',
    'oleh_disability_alimony_first_degree_family_incapacity',
  ];
  for (const key of keys) {
    assert.match(serviceSrc, new RegExp(`system_key: '${key}'`));
    assert.match(serviceSrc, new RegExp(`system_key: '${key}'[\\s\\S]{0,400}required: false`));
  }
  assert.match(serviceSrc, /תיק עם העתקי קבלות\/חשבוניות מס בגין הכנסות והעתקי חשבוניות מס בגין הוצאות/);
  assert.match(serviceSrc, /לפורש\/ת מעבודה – טופס 161 בדבר פיצויים/);
  assert.match(serviceSrc, /עולה חדש, נכות, תשלום מזונות, זכאות לתואר ראשון אקדמאי, בני משפחה נטולי יכולת/);
  assert.match(serviceSrc, /requiredRows = rows\.filter\(\(r\) => r\.required !== false\)/);
  assert.match(serviceSrc, /assertExpectedVersionLoaded/);
  assert.match(serviceSrc, /t\.required !== false/);
  assert.match(serviceSrc, /annualDocumentSummaryCounts/);
  assert.match(serviceSrc, /annualCatalogRowRequired/);
  assert.match(serviceSrc, /onlyRequired: true/);
  assert.match(serviceSrc, /onlySystemKey: catalog\.systemKey/);
  assert.equal(OPTIONAL_ANNUAL_SYSTEM_KEYS.length, 9);
  for (const key of keys) {
    assert.equal(annualCatalogRowRequired({ source_type: 'system', system_key: key, persisted_required: true }), false);
  }
  const summary = annualDocumentSummaryCounts([
    ...Array.from({ length: 15 }, (_, i) => ({
      required: true,
      received: false,
      status: 'missing',
      system_key: `required_${i}`,
    })),
    ...keys.map((system_key) => ({
      required: annualCatalogRowRequired({ source_type: 'system', system_key, persisted_required: true }),
      received: false,
      status: 'missing',
      system_key,
    })),
  ]);
  assert.equal(summary.total_count, 24);
  assert.equal(summary.received_count, 0);
  assert.equal(summary.unreceived_count, 24);
  assert.equal(summary.missing_count, 15);
});

test('PDF client document list merges optional catalog rows instead of required-only persisted rows', () => {
  assert.match(serviceSrc, /mergeClientDocumentListCatalogRows/);
  assert.match(serviceSrc, /remapSelectedClientDocumentListRowIds/);
  const generateIdx = serviceSrc.indexOf("case 'generate_client_document_list_pdf'");
  const generateBlock = serviceSrc.slice(generateIdx, generateIdx + 2200);
  assert.match(generateBlock, /ensureSystemDocumentRows\(/);
  assert.doesNotMatch(generateBlock, /onlyRequired:\s*true/);
});

test('client document list generate and send keep OCC assert and skip the trailing version bump', () => {
  const generateFn = serviceSrc.slice(
    serviceSrc.indexOf("case 'generate_client_document_list_pdf'"),
    serviceSrc.indexOf("case 'send_client_document_list_via_docflow'"),
  );
  const emailFn = serviceSrc.slice(
    serviceSrc.indexOf("case 'send_client_document_list_via_email'"),
    serviceSrc.indexOf("case 'select_annual_working_tax_year'"),
  );
  const inclusionFn = serviceSrc.slice(
    serviceSrc.indexOf("case 'set_annual_document_client_list_inclusion'"),
    serviceSrc.indexOf("case 'generate_client_document_list_pdf'"),
  );
  assert.match(generateFn, /skipVersionBump = true/);
  assert.match(generateFn, /tabScope: scope/);
  assert.match(emailFn, /skipVersionBump = true/);
  assert.doesNotMatch(inclusionFn, /skipVersionBump = true/);
  assert.match(inclusionFn, /include_in_client_list/);
  const preSwitch = serviceSrc.slice(
    serviceSrc.indexOf('let skipVersionBump'),
    serviceSrc.indexOf('switch (cmd)'),
  );
  assert.match(preSwitch, /assertExpectedVersionLoaded/);
  assert.doesNotMatch(preSwitch, /generate_client_document_list_pdf/);
  const persist = serviceSrc.slice(serviceSrc.indexOf('if (!skipVersionBump)'));
  assert.match(persist, /applyAnnualDocumentCommandAtomic/);
});
