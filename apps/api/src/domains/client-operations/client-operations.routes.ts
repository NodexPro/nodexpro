import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireOrg } from '../../middleware/requireOrg.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireModuleActive } from '../../middleware/requireModuleActive.js';
import { requireAuthorizedClientParam } from '../../middleware/requireAuthorizedClient.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError } from '../../shared/errors.js';
import {
  listClientOperationsRegistry,
  getClientOperationsCase,
} from './client-operations.service.js';
import { getClientOperationsPrintableReport } from './client-operations-printable-reports.service.js';
import { searchClientOperationsRegistryClients } from './client-operations-registry-client-search.service.js';
import { getClientOperationsClientQuickProfile } from './client-operations-client-quick-profile.service.js';
import { logClientOperationsTiming, runCommandThenRefreshedCase } from './client-operations-command-timing.js';
import {
  executeClientOperationsRegistryCommand,
  type ClientOperationsRegistryCommandBody,
} from './client-operations-registry-custom-columns.service.js';
import {
  executeBulkAssignClientHandlerCommand,
  executeClientOperationsProfileCommand,
  executeClientOperationsTaxSettingsCommand,
} from './client-operations-commands.service.js';
import {
  executeClientOperationsTodoCommand,
  getClientOperationsTodoArchive,
  getClientOperationsTodoBoard,
  searchClientOperationsTodoClientOptions,
  type ClientOperationsTodoCommandBody,
} from './client-operations-todo.service.js';
import {
  executeClientHistoryTabCommand,
  exportClientHistoryReport,
  type ClientHistoryExportBody,
  type ClientHistoryTabCommandBody,
} from './client-history-tab.service.js';
import {
  listOperationalNoteTypes,
  listOperationalNotes,
  createOperationalNote,
  updateOperationalNote,
  deleteOperationalNote,
  getDueReminders,
} from './client-operations-notes.service.js';
import {
  getClientTaxSettings,
  revealClientPaymentSecret,
  type PaymentSecretKind,
} from './client-tax-settings.service.js';
import { executeTaxTabCommand } from './client-tax-commands.service.js';
import { executeAccountingCommand } from './client-accounting-commands.service.js';
import {
  requestPaymentCardAccessCode,
  verifyPaymentCardAccessCode,
  type PaymentContext,
} from './payment-card-access.service.js';
import {
  replaceClientAccountingVehicles,
  updateClientAccountingGeneral,
} from './client-accounting.service.js';
import { saveClientBusinessProfileSection } from './client-business-profile.service.js';
import {
  addExpenseManagementCustomFieldApi,
  evaluateAccountingModalFieldVisibility,
  getAccountingBlockModal,
  getAccountingSettingsTab,
  normalizeAccountingBlockDraft,
  removeExpenseManagementCustomFieldApi,
  revealAccountingSoftwareSecret,
  saveAccountingBlock,
} from './client-accounting-tab.service.js';
import {
  createVehicleFleetItem,
  deleteVehicleFleetItem,
  evaluateVehicleItemModalVisibility,
  getVehicleFleetFileOpenUrl,
  getVehicleFleetItemModal,
  updateVehicleFleetItem,
  uploadVehicleFleetDocument,
} from './client-vehicle-fleet.service.js';
import { executeFeesTabCommand, parseFeesPriceChartView, type FeesTabCommandBody } from './client-fees-tab.service.js';
import { executePayrollTabCommand, type PayrollTabCommandBody } from './client-payroll-tab.service.js';
import {
  executeAnnualTabCommand,
  getAnnualReportDocumentFileOpenUrl,
  uploadAnnualReportDocument,
  type AnnualTabScope,
  type AnnualTabCommandBody,
} from './client-annual-report-tab.service.js';
import { annualCommandMayRetryAfterVersionConflict } from './client-annual-report-tab.pure.js';
import {
  executeClientDocumentsTabCommand,
  getClientDocumentFileOpenUrl,
  uploadClientWorkspaceDocument,
  type ClientDocumentsTabCommandBody,
} from './client-documents-tab.service.js';
import {
  executeClientObligationsCommand,
  executeClientTasksCommand,
  type ClientObligationsCommandBody,
  type ClientTasksCommandBody,
} from './client-obligations-tasks-core.service.js';

const MODULE_CODE = 'client-operations';

const router = Router();

router.use((req, res, next) => {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

const withView = [requirePermission('client_operations.view')];
const withEdit = [requirePermission('client_operations.edit')];
const withRegistryCommand = [requirePermission('client_operations.view', 'client_operations.edit')];
const withBusinessProfileEdit = [requirePermission('business_profile.edit', 'client_operations.edit')];
const withAccountingTabView = [requirePermission('accounting_settings_tab.view', 'client_operations.view')];
const withAccountingBlockEdit = [
  requirePermission(
    'accounting_settings_expenses.edit',
    'accounting_settings_income.edit',
    'accounting_settings_expense_management.edit',
    'accounting_settings_documents.edit',
    'accounting_settings_vehicles.edit',
    'business_profile.edit',
    'client_operations.edit'
  ),
];

const withFeesEdit = [requirePermission('fees_tab.edit', 'client_operations.edit')];
const withPayrollEdit = [requirePermission('payroll_tab.edit', 'client_operations.edit')];
const withAnnualView = [requirePermission('annual_report_tab.view', 'client_operations.view')];
const withAnnualEdit = [requirePermission('annual_report_tab.edit', 'client_operations.edit')];
function parseAnnualTabScope(v: unknown): AnnualTabScope {
  return v === 'capital_declaration' ? 'capital_declaration' : 'annual_report';
}
const withClientDocumentsView = [requirePermission('client_documents_tab.view', 'client_operations.view')];
const withClientDocumentsEdit = [requirePermission('client_documents_tab.edit', 'client_operations.edit')];

/** Canonical client ACL for every `:clientId` route — before handler / case load. */
router.param('clientId', (req, res, next) => {
  void requireAuthorizedClientParam('clientId')(req, res, next);
});

router.get('/registry', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const qRaw = typeof req.query.q === 'string' ? req.query.q : null;
    const sortByRaw = typeof req.query.sort_by === 'string' ? req.query.sort_by : null;
    const sortDirRaw = typeof req.query.sort_dir === 'string' ? req.query.sort_dir : null;
    const operationalPeriodKeyRaw =
      typeof req.query.operational_period_key === 'string' ? req.query.operational_period_key : null;
    const filterOperationalReportingRaw =
      typeof req.query.filter_operational_reporting === 'string'
        ? req.query.filter_operational_reporting
        : null;
    const filterMaterialRaw =
      typeof req.query.filter_material === 'string' ? req.query.filter_material : null;
    const filterPayrollRaw =
      typeof req.query.filter_payroll === 'string' ? req.query.filter_payroll : null;
    const filterReportingTypeRaw =
      typeof req.query.filter_reporting_type === 'string' ? req.query.filter_reporting_type : null;
    const filterBusinessTypeRaw =
      typeof req.query.filter_business_type === 'string' ? req.query.filter_business_type : null;
    const filterHandlerRaw =
      typeof req.query.filter_handler === 'string' ? req.query.filter_handler : null;
    const filterReportingKpiRaw =
      typeof req.query.filter_reporting_kpi === 'string' ? req.query.filter_reporting_kpi : null;
    const annualKpiTaxYearRaw =
      typeof req.query.annual_kpi_tax_year === 'string' ? req.query.annual_kpi_tax_year : null;
    const workspaceScopeRaw =
      typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null;
    const workspaceSubjectUserIdRaw =
      typeof req.query.workspace_subject_user_id === 'string'
        ? req.query.workspace_subject_user_id
        : null;
    const sort_dir =
      sortDirRaw === 'asc' || sortDirRaw === 'desc' ? (sortDirRaw as 'asc' | 'desc') : null;
    const result = await listClientOperationsRegistry(
      ctx,
      {
        q: qRaw,
        sort_by: sortByRaw,
        sort_dir,
        operational_period_key: operationalPeriodKeyRaw,
        filter_operational_reporting: filterOperationalReportingRaw,
        filter_material: filterMaterialRaw,
        filter_payroll: filterPayrollRaw,
        filter_reporting_type: filterReportingTypeRaw,
        filter_business_type: filterBusinessTypeRaw,
        filter_handler: filterHandlerRaw,
        filter_reporting_kpi: filterReportingKpiRaw,
        annual_kpi_tax_year: annualKpiTaxYearRaw,
        workspace_scope: workspaceScopeRaw,
        workspace_subject_user_id: workspaceSubjectUserIdRaw,
      },
    );
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/registry/printable-report', ...withView, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const ctx = req.context as RequestContext;
    const result = await getClientOperationsPrintableReport(ctx, {
      report_type: typeof req.query.report_type === 'string' ? req.query.report_type : null,
      operational_period_key:
        typeof req.query.operational_period_key === 'string' ? req.query.operational_period_key : null,
      workspace_scope: typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null,
      workspace_subject_user_id:
        typeof req.query.workspace_subject_user_id === 'string'
          ? req.query.workspace_subject_user_id
          : null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/registry/client-search', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const result = await searchClientOperationsRegistryClients(ctx, {
      q: typeof req.query.q === 'string' ? req.query.q : null,
      workspace_scope: typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null,
      workspace_subject_user_id:
        typeof req.query.workspace_subject_user_id === 'string'
          ? req.query.workspace_subject_user_id
          : null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.post('/registry/commands', ...withRegistryCommand, async (req, res, next) => {
  const started = Date.now();
  const body = (req.body ?? {}) as ClientOperationsRegistryCommandBody;
  const command = typeof body.command === 'string' ? body.command : 'unknown';
  try {
    const ctx = req.context as RequestContext;
    const out = await executeClientOperationsRegistryCommand(ctx, body);
    logClientOperationsTiming({
      event: 'registry_named_command',
      command,
      duration_ms: Date.now() - started,
      organization_id: ctx.organizationId ?? null,
      http_status: 200,
    });
    return res.json(out);
  } catch (e) {
    const ctx = req.context as RequestContext | undefined;
    logClientOperationsTiming({
      event: 'registry_named_command',
      command,
      duration_ms: Date.now() - started,
      organization_id: ctx?.organizationId ?? null,
      result: 'failure',
      http_status: (e as { status?: number } | undefined)?.status ?? 500,
    });
    next(e);
  }
});

// ── Stage 5A — Client Operations ToDo (board / archive / commands) ──────────
router.get('/todo/board', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const result = await getClientOperationsTodoBoard(ctx, {
      page: typeof req.query.page === 'string' ? req.query.page : null,
      q: typeof req.query.q === 'string' ? req.query.q : null,
      workspace_scope: typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null,
      workspace_subject_user_id:
        typeof req.query.workspace_subject_user_id === 'string'
          ? req.query.workspace_subject_user_id
          : null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/todo/archive', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const result = await getClientOperationsTodoArchive(ctx, {
      page: typeof req.query.page === 'string' ? req.query.page : null,
      q: typeof req.query.q === 'string' ? req.query.q : null,
      filter_priority:
        typeof req.query.filter_priority === 'string' ? req.query.filter_priority : null,
      workspace_scope: typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null,
      workspace_subject_user_id:
        typeof req.query.workspace_subject_user_id === 'string'
          ? req.query.workspace_subject_user_id
          : null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/todo/client-options', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const result = await searchClientOperationsTodoClientOptions(ctx, {
      q: typeof req.query.q === 'string' ? req.query.q : null,
      limit: typeof req.query.limit === 'string' ? req.query.limit : null,
      workspace_scope: typeof req.query.workspace_scope === 'string' ? req.query.workspace_scope : null,
      workspace_subject_user_id:
        typeof req.query.workspace_subject_user_id === 'string'
          ? req.query.workspace_subject_user_id
          : null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.post('/todo/commands', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const out = await executeClientOperationsTodoCommand(
      ctx,
      (req.body ?? {}) as ClientOperationsTodoCommandBody,
    );
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/note-types', ...withView, async (req, res, next) => {
  try {
    const result = await listOperationalNoteTypes();
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/reminders/due', ...withView, async (req, res, next) => {
  const started = Date.now();
  try {
    const ctx = req.context as RequestContext;
    const result = await getDueReminders(ctx);
    logClientOperationsTiming({
      event: 'due_reminders',
      duration_ms: Date.now() - started,
      organization_id: ctx.organizationId ?? null,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const feesPv = parseFeesPriceChartView((req.query as { fees_price_chart_view?: unknown }).fees_price_chart_view);
    const operationalPeriodKeyRaw = (req.query as { operational_period_key?: unknown }).operational_period_key;
    const operationalPeriodKey =
      typeof operationalPeriodKeyRaw === 'string' && operationalPeriodKeyRaw.trim()
        ? operationalPeriodKeyRaw.trim()
        : null;
    const result = await getClientOperationsCase(ctx, clientId, {
      feesPriceChartView: feesPv,
      operationalPeriodKey,
    });
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

/** Compact client-name Quick Profile — READ-ONLY aggregate (not the full client case). */
router.get('/clients/:clientId/quick-profile', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const result = await getClientOperationsClientQuickProfile(ctx, clientId);
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/history/commands', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as ClientHistoryTabCommandBody;
    const feesPv = parseFeesPriceChartView((req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view);
    const out = await runCommandThenRefreshedCase({
      event: 'history_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executeClientHistoryTabCommand(ctx, clientId, body),
      refresh: (historyOpenSection) =>
        getClientOperationsCase(ctx, clientId, {
          feesPriceChartView: feesPv,
          historyOpenSection: historyOpenSection ?? null,
        }),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/history/export', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as ClientHistoryExportBody;
    const out = await exportClientHistoryReport(ctx, clientId, body);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${out.dispositionFilename}"`);
    return res.status(200).send(out.body);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/profile/commands/update_client_office_status', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await executeClientOperationsProfileCommand(
      ctx,
      clientId,
      'update_client_office_status',
      req.body ?? {},
    );
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/profile/commands/update_profile', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await executeClientOperationsProfileCommand(ctx, clientId, 'update_profile', req.body ?? {});
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/profile/commands/assign_client_handler', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await executeClientOperationsProfileCommand(ctx, clientId, 'assign_client_handler', req.body ?? {});
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/registry/commands/bulk_assign_client_handler', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const out = await executeBulkAssignClientHandlerCommand(ctx, req.body ?? {});
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/fees/commands', ...withFeesEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as FeesTabCommandBody;
    const feesPv = parseFeesPriceChartView(body.fees_price_chart_view);
    const out = await runCommandThenRefreshedCase({
      event: 'fees_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executeFeesTabCommand(ctx, clientId, body),
      refresh: () => getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv }),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/payroll/commands', ...withPayrollEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as PayrollTabCommandBody;
    const out = await runCommandThenRefreshedCase({
      event: 'payroll_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executePayrollTabCommand(ctx, clientId, body),
      refresh: () => getClientOperationsCase(ctx, clientId),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/annual/commands', ...withAnnualEdit, async (req, res, next) => {
  const started = Date.now();
  const body = (req.body ?? {}) as AnnualTabCommandBody;
  const command = typeof body.type === 'string' ? body.type : 'unknown';
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const feesPv = parseFeesPriceChartView((req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view);
    const writeMs = Date.now();
    const result = await executeAnnualTabCommand(ctx, clientId, body);
    const afterWrite = Date.now();
    if (result.directUploadBegin) {
      logClientOperationsTiming({
        event: 'annual_command_direct_upload_begin',
        command,
        duration_ms: Date.now() - started,
        stage_timings: {
          named_command_ms: afterWrite - writeMs,
        },
        organization_id: ctx.organizationId ?? null,
        http_status: 200,
      });
      return res.json(result.directUploadBegin);
    }
    const workEngineSync = result.workEngineSync ?? Promise.resolve();
    const [out] = result.awaitWorkEngine
      ? await Promise.all([
          getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv }),
          workEngineSync,
        ])
      : [await getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv })];
    if (!result.awaitWorkEngine) void workEngineSync;
    logClientOperationsTiming({
      event: 'annual_command_with_refreshed_case',
      command,
      duration_ms: Date.now() - started,
      stage_timings: {
        named_command_ms: afterWrite - writeMs,
        refreshed_case_ms: Date.now() - afterWrite,
        await_work_engine: result.awaitWorkEngine ? 1 : 0,
      },
      organization_id: ctx.organizationId ?? null,
      http_status: 200,
    });
    return res.json(out);
  } catch (e) {
    const ctx = req.context as RequestContext | undefined;
    logClientOperationsTiming({
      event: 'annual_command_with_refreshed_case',
      command,
      duration_ms: Date.now() - started,
      organization_id: ctx?.organizationId ?? null,
      result: 'failure',
      http_status: (e as { status?: number } | undefined)?.status ?? 500,
    });
    if (
      e instanceof AppError &&
      e.statusCode === 409 &&
      (e.code === 'CONFLICT' || e.code === 'VERSION_CONFLICT') &&
      ctx
    ) {
      const clientId = String(req.params.clientId ?? '');
      if (clientId) {
        try {
          const feesPv = parseFeesPriceChartView(
            (req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view,
          );
          const refreshed = await getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv });
          e.details = {
            ...(e.details ?? {}),
            case: refreshed,
            can_retry: annualCommandMayRetryAfterVersionConflict(command),
          };
        } catch {
          /* keep original 409 if refresh fails */
        }
      }
    }
    next(e);
  }
});

router.post('/clients/:clientId/annual/upload', ...withAnnualEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const orgId = ctx.organizationId!;
    const out = await uploadAnnualReportDocument(ctx, orgId, clientId, (req.body ?? {}) as Record<string, unknown>);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/annual/files/:fileAssetId/open', ...withAnnualView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const fileAssetId = String(req.params.fileAssetId ?? '');
    if (!clientId || !fileAssetId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and fileAssetId required' });
    }
    const orgId = ctx.organizationId!;
    const scope = parseAnnualTabScope((req.query as { tab_scope?: unknown } | undefined)?.tab_scope);
    const out = await getAnnualReportDocumentFileOpenUrl(ctx, orgId, clientId, fileAssetId, scope);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/documents/commands', ...withClientDocumentsEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as ClientDocumentsTabCommandBody;
    const feesPv = parseFeesPriceChartView((req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view);
    const out = await runCommandThenRefreshedCase({
      event: 'documents_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executeClientDocumentsTabCommand(ctx, clientId, body),
      refresh: () =>
        getClientOperationsCase(ctx, clientId, {
          feesPriceChartView: feesPv,
          skipEnsureClientDocumentFolders: true,
        }),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/obligations/commands', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as ClientObligationsCommandBody;
    const feesPv = parseFeesPriceChartView((req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view);
    const out = await runCommandThenRefreshedCase({
      event: 'obligations_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executeClientObligationsCommand(ctx, clientId, body),
      refresh: () => getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv }),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/tasks/commands', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as ClientTasksCommandBody;
    const feesPv = parseFeesPriceChartView((req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view);
    const out = await runCommandThenRefreshedCase({
      event: 'tasks_command',
      command: typeof body.type === 'string' ? body.type : 'unknown',
      organizationId: ctx.organizationId ?? null,
      write: () => executeClientTasksCommand(ctx, clientId, body),
      refresh: () => getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv }),
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/documents/upload', ...withClientDocumentsEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const orgId = ctx.organizationId!;
    const out = await uploadClientWorkspaceDocument(ctx, orgId, clientId, (req.body ?? {}) as Record<string, unknown>);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/documents/files/:fileAssetId/open', ...withClientDocumentsView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const fileAssetId = String(req.params.fileAssetId ?? '');
    if (!clientId || !fileAssetId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and fileAssetId required' });
    }
    const orgId = ctx.organizationId!;
    const out = await getClientDocumentFileOpenUrl(ctx, orgId, clientId, fileAssetId);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/tax-settings', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await getClientTaxSettings(ctx, clientId);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/tax-settings/commands/update_tax_settings', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await executeClientOperationsTaxSettingsCommand(
      ctx,
      clientId,
      'update_tax_settings',
      req.body ?? {},
      { fees_price_chart_view: (req.body as { fees_price_chart_view?: unknown })?.fees_price_chart_view }
    );
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/**
 * Tax tab write path (NodexPro): one command per action → updateClientTaxSettings(partial) → full client case.
 */
router.post('/clients/:clientId/tax/commands', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as {
      type?: string;
      payload?: Record<string, unknown>;
      fees_price_chart_view?: unknown;
      registry_query?: unknown;
    };
    const out = await executeTaxTabCommand(ctx, clientId, body);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** הגדרות הנה״ח — פקודות (NodexPro): domain save → full client case. */
router.post('/clients/:clientId/accounting/commands', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as {
      type?: string;
      payload?: Record<string, unknown>;
      fees_price_chart_view?: unknown;
    };
    const out = await executeAccountingCommand(ctx, clientId, body);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting/general/commands/update_accounting_general', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await updateClientAccountingGeneral(ctx, clientId, req.body ?? {});
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting/vehicles/commands/replace_accounting_vehicles', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const body = (req.body ?? {}) as { vehicles?: unknown };
    const out = await replaceClientAccountingVehicles(ctx, clientId, {
      vehicles: Array.isArray(body.vehicles) ? body.vehicles : [],
    });
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** @deprecated Legacy bypass: does not return full refreshed case. Prefer POST /accounting/commands with type save_accounting_business_profile. */
router.post('/clients/:clientId/accounting/business-profile/commands/save_business_profile', ...withBusinessProfileEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await saveClientBusinessProfileSection(ctx, clientId, req.body ?? ({} as any));
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/accounting-settings/tab', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await getAccountingSettingsTab(ctx, clientId);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** Per-vehicle create/edit modal schema (read model). ?vehicle_id=uuid omit for new vehicle */
router.get('/clients/:clientId/accounting-settings/vehicle-fleet/item-modal', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const q = req.query.vehicle_id;
    const vehicleId =
      typeof q === 'string' && /^[0-9a-f-]{36}$/i.test(q) ? q : null;
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const orgId = ctx.organizationId!;
    const p = ctx.membership?.permissions ?? [];
    const canEdit = p.includes('accounting_settings_vehicles.edit') || p.includes('client_operations.edit');
    const out = await getVehicleFleetItemModal(ctx, orgId, clientId, vehicleId, canEdit);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting-settings/vehicle-fleet/item-modal-visibility', ...withAccountingTabView, async (req, res, next) => {
  try {
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await evaluateVehicleItemModalVisibility((req.body ?? {}) as Record<string, unknown>);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting-settings/vehicle-fleet/items', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    await createVehicleFleetItem(ctx, clientId, (req.body ?? {}) as Record<string, unknown>);
    const tab = await getAccountingSettingsTab(ctx, clientId);
    return res.status(201).json(tab);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting-settings/vehicle-fleet/items/:vehicleId/commands/update_vehicle_fleet_item', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const vehicleId = String(req.params.vehicleId ?? '');
    if (!clientId || !vehicleId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and vehicleId required' });
    }
    await updateVehicleFleetItem(ctx, clientId, vehicleId, (req.body ?? {}) as Record<string, unknown>);
    const tab = await getAccountingSettingsTab(ctx, clientId);
    return res.json(tab);
  } catch (e) {
    next(e);
  }
});

router.delete('/clients/:clientId/accounting-settings/vehicle-fleet/items/:vehicleId', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const vehicleId = String(req.params.vehicleId ?? '');
    if (!clientId || !vehicleId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and vehicleId required' });
    }
    await deleteVehicleFleetItem(ctx, clientId, vehicleId, (req.body ?? {}) as Record<string, unknown>);
    const tab = await getAccountingSettingsTab(ctx, clientId);
    return res.json(tab);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/accounting-settings/blocks/:blockKey/modal', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const blockKey = String(req.params.blockKey ?? '');
    if (!clientId || !blockKey) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and blockKey required' });
    }
    if (!['expenses', 'income', 'expense_management', 'documents', 'vehicles'].includes(blockKey)) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'invalid blockKey' });
    }
    const out = await getAccountingBlockModal(ctx, clientId, blockKey as any);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** Field visibility map from current draft (server-owned). */
router.post('/clients/:clientId/accounting-settings/blocks/:blockKey/modal-visibility', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const blockKey = String(req.params.blockKey ?? '');
    if (!clientId || !blockKey) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and blockKey required' });
    }
    if (!['expenses', 'income', 'expense_management', 'documents', 'vehicles'].includes(blockKey)) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'invalid blockKey' });
    }
    const out = await evaluateAccountingModalFieldVisibility(
      ctx,
      clientId,
      blockKey as any,
      (req.body ?? {}) as Record<string, unknown>
    );
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** Apply server-owned rules to in-modal draft (toggle defaults, cleared fields). expenses | income only. */
router.post('/clients/:clientId/accounting-settings/blocks/:blockKey/normalize-draft', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const blockKey = String(req.params.blockKey ?? '');
    if (!clientId || !blockKey) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and blockKey required' });
    }
    if (blockKey !== 'expenses' && blockKey !== 'income') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'normalize-draft only for expenses or income' });
    }
    const out = await normalizeAccountingBlockDraft(ctx, clientId, blockKey as any, (req.body ?? {}) as Record<string, unknown>);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/accounting-settings/blocks/:blockKey/commands/save_block', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const blockKey = String(req.params.blockKey ?? '');
    if (!clientId || !blockKey) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and blockKey required' });
    }
    if (!['expenses', 'income', 'expense_management', 'documents', 'vehicles'].includes(blockKey)) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'invalid blockKey' });
    }
    const out = await saveAccountingBlock(ctx, clientId, blockKey as any, (req.body ?? {}) as Record<string, unknown>);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post(
  '/clients/:clientId/accounting-settings/blocks/expense_management/custom-fields',
  ...withAccountingBlockEdit,
  async (req, res, next) => {
    try {
      const ctx = req.context as RequestContext;
      const clientId = String(req.params.clientId ?? '');
      if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
      const out = await addExpenseManagementCustomFieldApi(ctx, clientId, (req.body ?? {}) as Record<string, unknown>);
      return res.json(out);
    } catch (e) {
      next(e);
    }
  }
);

router.delete(
  '/clients/:clientId/accounting-settings/blocks/expense_management/custom-fields/:fieldId',
  ...withAccountingBlockEdit,
  async (req, res, next) => {
    try {
      const ctx = req.context as RequestContext;
      const clientId = String(req.params.clientId ?? '');
      const fieldId = String(req.params.fieldId ?? '');
      if (!clientId || !fieldId) {
        return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and fieldId required' });
      }
      const out = await removeExpenseManagementCustomFieldApi(ctx, clientId, fieldId);
      return res.json(out);
    } catch (e) {
      next(e);
    }
  }
);

router.post('/clients/:clientId/accounting-settings/vehicle-fleet/upload', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const orgId = ctx.organizationId!;
    const uploaded = await uploadVehicleFleetDocument(ctx, orgId, clientId, (req.body ?? {}) as any);
    const feesPv = parseFeesPriceChartView((req.query as { fees_price_chart_view?: unknown }).fees_price_chart_view);
    const client_operations_case = await getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv });
    return res.json({ ...uploaded, client_operations_case });
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/accounting-settings/vehicle-fleet/files/:fileAssetId/open', ...withAccountingTabView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const fileAssetId = String(req.params.fileAssetId ?? '');
    if (!clientId || !fileAssetId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and fileAssetId required' });
    }
    const orgId = ctx.organizationId!;
    const out = await getVehicleFleetFileOpenUrl(ctx, orgId, clientId, fileAssetId);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

/** One third-party software secret. Never returned from aggregates or modal GET. */
router.post('/clients/:clientId/accounting-settings/reveal-software-secret', ...withAccountingBlockEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const fieldKey = String((req.body as { field_key?: unknown })?.field_key ?? '').trim();
    if (!fieldKey) return res.status(400).json({ code: 'BAD_REQUEST', message: 'field_key required' });
    res.setHeader('Cache-Control', 'no-store');
    const payload = await revealAccountingSoftwareSecret(ctx, clientId, fieldKey);
    return res.json(payload);
  } catch (e) {
    next(e);
  }
});

/** Single-field reveal for secure copy — never returns full card + CVV in one response */
router.post('/clients/:clientId/tax-settings/reveal-payment-secret', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const type = (req.body as { type?: unknown })?.type;
    const secretKind = (req.body as { secret_kind?: unknown })?.secret_kind;
    if (type !== 'vat' && type !== 'income_tax') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'type must be vat or income_tax' });
    }
    const allowed = new Set<PaymentSecretKind>(['card_number', 'expiry']);
    if (typeof secretKind !== 'string' || !allowed.has(secretKind as PaymentSecretKind)) {
      return res.status(400).json({
        code: 'BAD_REQUEST',
        message: 'secret_kind must be card_number or expiry (CVV is never stored)',
      });
    }
    const payload = await revealClientPaymentSecret(ctx, clientId, type, secretKind as PaymentSecretKind);
    return res.json(payload);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/tax-settings/payment-card/request-code', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const t = (req.body as { type?: unknown })?.type;
    if (t !== 'vat' && t !== 'income_tax') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'type must be vat or income_tax' });
    }
    const out = await requestPaymentCardAccessCode(ctx, clientId, t as PaymentContext);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/tax-settings/payment-card/verify-code', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const t = (req.body as { type?: unknown })?.type;
    const challengeId = (req.body as { challenge_id?: unknown })?.challenge_id;
    const code = (req.body as { code?: unknown })?.code;
    if (t !== 'vat' && t !== 'income_tax') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'type must be vat or income_tax' });
    }
    if (typeof challengeId !== 'string' || !challengeId.trim()) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'challenge_id required' });
    }
    if (typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'code required' });
    }
    const out = await verifyPaymentCardAccessCode(ctx, clientId, challengeId.trim(), code.trim(), t as PaymentContext);
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get('/clients/:clientId/operational-notes', ...withView, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const result = await listOperationalNotes(ctx, clientId);
    return res.json(result);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/operational-notes/commands/create_note', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await createOperationalNote(ctx, clientId, req.body ?? {});
    if ('conflict' in out && out.conflict) {
      return res.status(409).json({
        code: 'REMINDER_CONFLICT',
        ui: out.ui,
        conflicts: out.conflicts,
      });
    }
    return res.status(201).json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/operational-notes', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId required' });
    const out = await createOperationalNote(ctx, clientId, req.body ?? {});
    if ('conflict' in out && out.conflict) {
      return res.status(409).json({
        code: 'REMINDER_CONFLICT',
        ui: out.ui,
        conflicts: out.conflicts,
      });
    }
    return res.status(201).json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/operational-notes/:noteId/commands/update_note', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const noteId = String(req.params.noteId ?? '');
    if (!clientId || !noteId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and noteId required' });
    const out = await updateOperationalNote(ctx, clientId, noteId, req.body ?? {});
    if ('conflict' in out && out.conflict) {
      return res.status(409).json({
        code: 'REMINDER_CONFLICT',
        ui: out.ui,
        conflicts: out.conflicts,
      });
    }
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

router.post('/clients/:clientId/operational-notes/:noteId/commands/delete_note', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const noteId = String(req.params.noteId ?? '');
    if (!clientId || !noteId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and noteId required' });
    const out = await deleteOperationalNote(ctx, clientId, noteId, req.body ?? {});
    return res.status(200).json(out);
  } catch (e) {
    next(e);
  }
});

router.delete('/clients/:clientId/operational-notes/:noteId', ...withEdit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const clientId = String(req.params.clientId ?? '');
    const noteId = String(req.params.noteId ?? '');
    if (!clientId || !noteId) return res.status(400).json({ code: 'BAD_REQUEST', message: 'clientId and noteId required' });
    const out = await deleteOperationalNote(ctx, clientId, noteId, req.body ?? {});
    return res.status(200).json(out);
  } catch (e) {
    next(e);
  }
});

export const clientOperationsModuleRouter = Router();
clientOperationsModuleRouter.use(authMiddleware, requireOrg, requireModuleActive(MODULE_CODE), router);

