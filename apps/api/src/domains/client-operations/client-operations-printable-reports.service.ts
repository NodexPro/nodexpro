/**
 * Client Operations printable-report aggregate.
 * One selected report = one GET. Does not load the registry sheet or Case Workspace.
 */
import { businessYmd } from '../../shared/business-time.js';
import { badRequest, forbidden } from '../../shared/errors.js';
import { logClientOperationsTiming } from './client-operations-command-timing.js';
import type { RequestContext } from '../../shared/context.js';
import {
  annualReadinessFromCounts,
  computeCapitalDocumentRowPresentation,
  mergeRequiredCatalogRows,
  workingDocumentRowsForTaxYear,
} from './client-annual-report-tab.pure.js';
import {
  ANNUAL_SYSTEM_DOCUMENT_TEMPLATES,
  CAPITAL_DECLARATION_SYSTEM_DOCUMENT_TEMPLATES,
} from './client-annual-report-tab.service.js';
import { formatOperationalDateDisplayHe } from './client-operations-annual-capital-operational.pure.js';
import { resolveRegistryOperationalPeriodKey } from './client-operations-operational-period.service.js';
import {
  listCalendarYearPeriodKeys,
  workYearFromOperationalPeriodKey,
} from './client-operations-work-year.pure.js';
import { resolveClientOperationsWorkspaceScopeFromContext } from './client-operations-workspace.service.js';
import {
  annualChecklistRowStatus,
  belongsToWorkYear,
  buildHandleReportRow,
  filingTabBySubmissionId,
  formatPrintableReportPeriodTab,
  identityDisplay,
  isAnnualInstanceToHandle,
  isCapitalInstanceToHandle,
  parsePrintableReportType,
  presentMissingDocuments,
  printableReportCopy,
  printableReportLang,
  sortHandleReportRows,
  sortSubmittedReportRows,
  submittedOnByAnnualKey,
  submittedOnByCapitalInstance,
  type HandleReportRow,
  type MissingDocumentsPresentation,
  type PrintableReportDocumentRow,
  type PrintableReportLang,
  type PrintableReportType,
  type SubmittedReportRow,
} from './client-operations-printable-reports.pure.js';
import { loadClientOperationsPrintableReportFacts } from './client-operations-printable-reports.rpc.js';

export type ClientOperationsPrintableReportAggregate = {
  report_type: PrintableReportType;
  working_year: number;
  period_key: string;
  locale: PrintableReportLang;
  dir: 'rtl' | 'ltr';
  organization: { display_name: string };
  generated_on: string;
  generated_on_display: string;
  title: string;
  working_year_label: string;
  generated_on_label: string;
  records_label: string;
  empty_text: string;
  print_label: string;
  save_pdf_label: string;
  close_label: string;
  limitations: Array<{ code: string; message: string }>;
  allowed_actions: { print: true; save_pdf: true };
  layout: 'handle_table' | 'split_submitted';
  handle: {
    columns: Array<{ key: string; label: string }>;
    rows: HandleReportRow[];
    row_count: number;
  } | null;
  submitted: {
    annual: {
      title: string;
      columns: Array<{ key: string; label: string }>;
      rows: SubmittedReportRow[];
      row_count: number;
    };
    capital: {
      title: string;
      columns: Array<{ key: string; label: string }>;
      rows: SubmittedReportRow[];
      row_count: number;
    };
    row_count: number;
  } | null;
};

function missingFromDocumentRows(input: {
  lang: PrintableReportLang;
  rows: PrintableReportDocumentRow[];
  scope: 'annual_report' | 'capital_declaration';
  taxYear: number | null;
}): MissingDocumentsPresentation {
  const scoped = input.rows.filter((row) => row.tab_scope === input.scope);
  const yearFiltered =
    input.scope === 'annual_report' && input.taxYear != null
      ? workingDocumentRowsForTaxYear(scoped, {
          yearColumnSupported: true,
          workingTaxYear: input.taxYear,
          tabScope: 'annual_report',
        })
      : scoped;
  const persistedCount = yearFiltered.length;
  const templates =
    input.scope === 'capital_declaration'
      ? CAPITAL_DECLARATION_SYSTEM_DOCUMENT_TEMPLATES
      : ANNUAL_SYSTEM_DOCUMENT_TEMPLATES;
  type Merged = {
    system_key: string | null;
    source_type: string;
    required: boolean;
    document_name_he: string;
    status: string;
  };
  const persisted: Merged[] = yearFiltered.map((row) => ({
    system_key: row.system_key,
    source_type: row.source_type,
    required: row.required !== false,
    document_name_he: row.document_name_he,
    status:
      input.scope === 'capital_declaration'
        ? computeCapitalDocumentRowPresentation(row.received, row.file_asset_id).status
        : annualChecklistRowStatus(row.received, row.file_asset_id),
  }));
  const merged = mergeRequiredCatalogRows({
    templates,
    persisted,
    projectMissing: (systemKey) => {
      const template = templates.find((item) => item.system_key === systemKey);
      return {
        system_key: systemKey,
        source_type: 'system',
        required: true,
        document_name_he: template?.document_name_he ?? systemKey,
        status: 'missing',
      };
    },
  });
  const checklist = merged.filter((row) => row.required !== false);
  const source = checklist.length ? checklist : merged;
  const missingNames = source
    .filter((row) => row.status !== 'completed')
    .map((row) => row.document_name_he);
  const readiness = annualReadinessFromCounts({
    total: source.length,
    completed: source.filter((row) => row.status === 'completed').length,
  });
  return presentMissingDocuments({
    lang: input.lang,
    persistedCount,
    missingNames,
    allComplete: readiness.all_complete,
  });
}

export async function getClientOperationsPrintableReport(
  ctx: RequestContext,
  query: {
    report_type?: string | null;
    operational_period_key?: string | null;
    workspace_scope?: string | null;
    workspace_subject_user_id?: string | null;
  },
): Promise<ClientOperationsPrintableReportAggregate> {
  const started = Date.now();
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  const reportType = parsePrintableReportType(query.report_type);
  if (!reportType) throw badRequest('report_type is required');
  const periodKey = resolveRegistryOperationalPeriodKey(query.operational_period_key);
  const workYear = workYearFromOperationalPeriodKey(periodKey);
  if (workYear == null) throw badRequest('operational_period_key must be YYYY-MM');
  const lang = printableReportLang(ctx.user.uiLanguage);
  const copy = (key: string) => printableReportCopy(lang, key);
  const todayYmd = businessYmd(new Date());
  const { materializationAccess } = await resolveClientOperationsWorkspaceScopeFromContext(ctx, {
    workspace_scope: query.workspace_scope,
    workspace_subject_user_id: query.workspace_subject_user_id,
  });
  const assignedOnlyIds = materializationAccess.authorized_client_ids;
  const facts = await loadClientOperationsPrintableReportFacts({
    organizationId: orgId,
    clientIds: assignedOnlyIds,
  });
  const knownYears = new Set(
    facts.knownPeriodKeys
      .map((key) => workYearFromOperationalPeriodKey(key))
      .filter((year): year is number => year != null),
  );
  const startYear = workYearFromOperationalPeriodKey(facts.workStartPeriodKey ?? '');
  if (startYear != null && workYear < startYear && !knownYears.has(workYear)) {
    throw badRequest('Working year is outside the allowed office range');
  }
  const clientById = new Map(facts.clients.map((client) => [client.id, client]));
  const authorized = assignedOnlyIds ? new Set(assignedOnlyIds) : null;
  const visibleClient = (clientId: string) =>
    clientById.has(clientId) && (!authorized || authorized.has(clientId));
  const annualFiled = submittedOnByAnnualKey(facts.submissions);
  const capitalFiled = submittedOnByCapitalInstance(facts.submissions);
  const filingTabs = filingTabBySubmissionId(facts.filingTabEvents);
  const workYearPeriodKeys = listCalendarYearPeriodKeys(workYear);
  const documentsByClient = new Map<string, PrintableReportDocumentRow[]>();
  for (const row of facts.documentRows) {
    if (!visibleClient(row.client_id)) continue;
    const list = documentsByClient.get(row.client_id) ?? [];
    list.push(row);
    documentsByClient.set(row.client_id, list);
  }

  const handleColumns = [
    { key: 'client_name', label: copy('client_name') },
    { key: 'tax_id', label: copy('tax_id') },
    { key: 'due_date', label: copy('due_date') },
    { key: 'days_remaining', label: copy('days_remaining') },
    { key: 'missing_documents', label: copy('missing_documents') },
  ];
  const limitations: Array<{ code: string; message: string }> = [];
  let handleRows: HandleReportRow[] = [];
  let submittedAnnual: SubmittedReportRow[] = [];
  let submittedCapital: SubmittedReportRow[] = [];
  let omittedUnplaced = 0;

  if (reportType === 'annual_to_handle') {
    for (const instance of facts.annualYearInstances) {
      if (!visibleClient(instance.client_id)) continue;
      const client = clientById.get(instance.client_id);
      if (!client) continue;
      const filed = annualFiled.get(`${instance.client_id}:${instance.tax_year}`);
      if (
        !isAnnualInstanceToHandle({
          operational_target_date: instance.operational_target_date,
          status: instance.status,
          submitted_on: filed?.submitted_on ?? null,
        })
      ) {
        continue;
      }
      handleRows.push(
        buildHandleReportRow({
          lang,
          rowId: `annual:${instance.id}`,
          client,
          dueDate: instance.operational_target_date as string,
          todayYmd,
          missing: missingFromDocumentRows({
            lang,
            rows: documentsByClient.get(instance.client_id) ?? [],
            scope: 'annual_report',
            taxYear: instance.tax_year,
          }),
        }),
      );
    }
    handleRows = sortHandleReportRows(handleRows);
  } else if (reportType === 'capital_to_handle') {
    for (const instance of facts.capitalInstances) {
      if (!visibleClient(instance.client_id)) continue;
      const client = clientById.get(instance.client_id);
      if (!client) continue;
      const filed = capitalFiled.get(instance.id);
      if (
        !isCapitalInstanceToHandle({
          operational_target_date: instance.operational_target_date,
          status: instance.status,
          submitted_on: filed?.submitted_on ?? null,
        })
      ) {
        continue;
      }
      handleRows.push(
        buildHandleReportRow({
          lang,
          rowId: `capital:${instance.id}`,
          client,
          dueDate: instance.operational_target_date as string,
          todayYmd,
          missing: missingFromDocumentRows({
            lang,
            rows: documentsByClient.get(instance.client_id) ?? [],
            scope: 'capital_declaration',
            taxYear: null,
          }),
        }),
      );
    }
    handleRows = sortHandleReportRows(handleRows);
  } else {
    const seenAnnual = new Set<string>();
    const seenCapital = new Set<string>();
    for (const submission of facts.submissions) {
      if (!visibleClient(submission.client_id)) continue;
      const client = clientById.get(submission.client_id);
      if (!client) continue;
      const submittedOn = submission.submitted_on;
      if (!submittedOn) continue;
      const filingPeriod = filingTabs.get(submission.id) ?? null;
      const inStoredTab = belongsToWorkYear({ filingPeriodKey: filingPeriod, workYearPeriodKeys });
      const submittedYear = Number(String(submittedOn).slice(0, 4));
      const unknownTabInCalendarYear = !filingPeriod && submittedYear === workYear;
      if (!inStoredTab && !unknownTabInCalendarYear) {
        if (!filingPeriod) omittedUnplaced += 1;
        continue;
      }
      const filingTabDisplay = formatPrintableReportPeriodTab(filingPeriod);
      const identity = identityDisplay(client);
      if (submission.tab_scope === 'capital_declaration') {
        const instanceId = submission.capital_declaration_instance_id || submission.id;
        const rowId = `capital-filed:${instanceId}`;
        if (seenCapital.has(rowId)) continue;
        seenCapital.add(rowId);
        submittedCapital.push({
          row_id: rowId,
          client_id: client.id,
          identity_display: identity,
          submitted_on_display: formatOperationalDateDisplayHe(submittedOn),
          tax_year_display: null,
          filing_tab_display: filingTabDisplay || copy('no_data'),
          filing_tab_known: Boolean(filingTabDisplay),
        });
      } else {
        const taxYear = submission.tax_year;
        if (!Number.isInteger(taxYear)) continue;
        const rowId = `annual-filed:${client.id}:${taxYear}`;
        if (seenAnnual.has(rowId)) continue;
        seenAnnual.add(rowId);
        submittedAnnual.push({
          row_id: rowId,
          client_id: client.id,
          identity_display: identity,
          submitted_on_display: formatOperationalDateDisplayHe(submittedOn),
          tax_year_display: String(taxYear),
          filing_tab_display: filingTabDisplay || copy('no_data'),
          filing_tab_known: Boolean(filingTabDisplay),
        });
      }
    }
    submittedAnnual = sortSubmittedReportRows(submittedAnnual);
    submittedCapital = sortSubmittedReportRows(submittedCapital);
    if (omittedUnplaced > 0 || submittedAnnual.some((row) => !row.filing_tab_known) || submittedCapital.some((row) => !row.filing_tab_known)) {
      limitations.push({
        code: 'FILING_TAB_NOT_STORED',
        message: copy('limitation_filing_tab'),
      });
    }
  }

  const layout = reportType === 'submitted' ? 'split_submitted' : 'handle_table';
  const rowCount =
    reportType === 'submitted' ? submittedAnnual.length + submittedCapital.length : handleRows.length;
  logClientOperationsTiming({
    event: 'client_operations_printable_report_aggregate',
    duration_ms: Date.now() - started,
    organization_id: orgId,
    http_status: 200,
  });
  return {
    report_type: reportType,
    working_year: workYear,
    period_key: periodKey,
    locale: lang,
    dir: lang === 'he' ? 'rtl' : 'ltr',
    organization: { display_name: facts.organizationName.trim() },
    generated_on: todayYmd,
    generated_on_display: formatOperationalDateDisplayHe(todayYmd),
    title: copy(reportType),
    working_year_label: `${copy('working_year')} ${workYear}`,
    generated_on_label: `${copy('generated_on')} ${formatOperationalDateDisplayHe(todayYmd)}`,
    records_label: `${rowCount} ${copy('records')}`,
    empty_text: copy('empty'),
    print_label: copy('print'),
    save_pdf_label: copy('save_pdf'),
    close_label: copy('close'),
    limitations,
    allowed_actions: { print: true, save_pdf: true },
    layout,
    handle:
      layout === 'handle_table'
        ? { columns: handleColumns, rows: handleRows, row_count: handleRows.length }
        : null,
    submitted:
      layout === 'split_submitted'
        ? {
            annual: {
              title: copy('annual_submitted'),
              columns: [
                { key: 'identity', label: copy('identity') },
                { key: 'filed_on_tax_year', label: copy('filed_on_tax_year') },
                { key: 'filing_tab', label: copy('filing_tab') },
              ],
              rows: submittedAnnual,
              row_count: submittedAnnual.length,
            },
            capital: {
              title: copy('capital_submitted'),
              columns: [
                { key: 'identity', label: copy('identity') },
                { key: 'filed_on', label: copy('filed_on') },
                { key: 'filing_tab', label: copy('filing_tab') },
              ],
              rows: submittedCapital,
              row_count: submittedCapital.length,
            },
            row_count: submittedAnnual.length + submittedCapital.length,
          }
        : null,
  };
}
