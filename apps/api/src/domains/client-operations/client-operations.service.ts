import { supabaseAdmin } from '../../db/client.js';
import { recordRequestOperationMeta } from '../../shared/request-timing.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import {
  isSupabaseMissingColumnError,
  isSupabaseMissingRpcError,
  isSupabaseMissingTableError,
  PUBLIC_DATABASE_ERROR_MESSAGE,
} from '../../shared/supabase-errors.js';
import { businessYmd, parseIsoDateOnly } from '../../shared/business-time.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import {
  buildNotesCellDisplayHe,
  listOperationalNoteTypes,
  loadNotesAggregatesByClient,
  type NotesCellTooltip,
} from './client-operations-notes.service.js';
import {
  computeNationalInsuranceDeductionsRegistryDisplayHe,
  getClientTaxSettings,
  syncVatPaturForOsekPaturBusinessType,
  type ClientTaxSettingsResponse,
} from './client-tax-settings.service.js';
import {
  buildTaxTabWorkspaceReadModel,
  type TaxTabWorkspaceResponse,
} from './client-tax-tab-read-model.service.js';
import { getClientBusinessProfileSection, type ClientBusinessProfileSectionResponse } from './client-business-profile.service.js';
import { getAccountingSettingsTabReadModel, type AccountingTabResponse } from './client-accounting-tab.service.js';
import {
  getFeesTabReadModel,
  type FeesPriceChartViewMode,
  type FeesTabResponse,
} from './client-fees-tab.service.js';
import { getPayrollTabReadModel, type PayrollTabResponse } from './client-payroll-tab.service.js';
import {
  getAnnualTabReadModel,
  primeAnnualCapitalShare,
  type AnnualTabReadShare,
  type AnnualTabResponse,
} from './client-annual-report-tab.service.js';
import { getClientDocumentsTabReadModel, type ClientDocumentsTabResponse } from './client-documents-tab.service.js';
import { loadClientOperationsFilingEvidenceByClient } from './client-operations-filing-evidence.service.js';
import { loadTaxObligationPaymentFactsForClients } from '../accounting-base/accounting-base-tax-obligation-payment.service.js';
import {
  loadCaseWorkspaceFactsRpc,
  runCaseWorkspaceFacts,
} from './client-operations-tab-facts.rpc.js';
import { loadCaseAuxFactsRpc } from './client-operations-case-aux-facts.rpc.js';
import {
  getClientHistoryTabReadModel,
  type ClientHistoryOpenSectionOptions,
  type ClientHistoryTabResponse,
} from './client-history-tab.service.js';
import {
  getClientObligationsTabReadModel,
  getClientTasksTabReadModel,
} from './client-obligations-tasks-core.service.js';
import { formatNationalInsuranceRegistryDisplayHe } from './national-insurance-registry.js';
import {
  buildClientNeedingSetup,
  buildClientsNeedingSetupAggregate,
  clientReportingSetupGaps,
  type ClientOperationsClientNeedingSetup,
  type ClientOperationsClientsNeedingSetup,
} from './client-operations-reporting-setup-gaps.pure.js';
import { computeVatRegistryColumnDisplayHe } from './vat-divuach.js';
import {
  loadVatHandlingRevisionsForClients,
  vatHandlingForClientPeriod,
} from './client-operations-vat-handling.service.js';
import { VAT_EXTERNAL_TITLE_KEY, mapVatStoredToUiFrequency } from './client-operations-vat-handling.pure.js';
import { vatDueDisplayHeFromCalendarDueMap } from './client-operations-reporting-due.pure.js';
import {
  applyRegistryQueryToRows,
  buildCustomColumnsCapability,
  buildClientOperationsToolbarCapabilities,
  buildRegistryRowCells,
  buildRegistryRowCellLabelKeys,
  CLIENT_OPERATIONS_REGISTRY_COLUMNS,
  clampClientOperationsCustomColumnWidth,
  formatAssignedFileEmployeesDisplay,
  formatIncomeTaxAdvanceRegistryFrequencyDisplayHe,
  planClientOperationsUserSlotKeysToCreate,
  resolvePcnRegistryCell,
  type ClientOperationsRegistryColumn,
  type PcnRegistryCell,
  type ClientOperationsToolbarCapability,
  type RegistryQueryInput,
} from './client-operations-registry-presentation.pure.js';
import {
  buildUserColumnsPeriodAggregateExtras,
  loadActiveCustomColumnsExtended,
  loadPeriodCustomColumnValues,
  projectPeriodCustomColumnValues,
} from './client-operations-user-columns-periods.service.js';
import { mergeUserCustomCellsIntoRowPeriodAware } from './client-operations-user-columns-periods.pure.js';
import {
  buildClientOperationsRowWorkPresentation,
  disableWorkCellWhenInactive,
  nextOfficeInactivityIntervals,
  normalizeClientOfficeWorkStatus,
  officeInactivityIntervalsEqual,
  officeWorkCommandPeriodKey,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import {
  applyIncomeTaxDeductionsFileClosureCell,
  applyNiDeductionsFileClosureCell,
  deductionFileClosedForPeriod,
  isDeductionFileKind,
  filterDerivedNiDeductions126CyclesForClosure,
  latestActiveDeductionFilePeriodKey,
  niDeductions126RemainsAfterFileClosure,
  resolvePayrollApplicabilityWithDeductionFileClosure,
} from './client-operations-deduction-file-closure.pure.js';
import {
  deductionFileClosureForClient,
  loadDeductionFileClosureIntervals,
  type DeductionFileClosureByClient,
} from './client-operations-deduction-file-closure.service.js';
import { resolveOutstandingNiDeductions126Cycles } from './client-operations-ni-deductions-126.pure.js';
import {
  buildManualStatusCapabilitiesForRow,
  countMaterialOperationalSquares,
  countNiDeductionsOperationalSquares,
  loadManualCellStatusesForPeriod,
  manualStatusPaintModesForAggregate,
} from './client-operations-cell-manual-status.service.js';
import { mergeSelectedPeriodIntoAvailablePeriods, isClientOperationsManualStatusPaintableColumnKey } from './client-operations-cell-manual-status.pure.js';
import { loadClientOperationsCellPresentationsForUser } from './client-operations-cell-presentation.service.js';
import {
  loadClientOperationsUserSheetLayoutForUser,
  loadOrganizationClientsAddedGeneration,
} from './client-operations-user-sheet-layout.service.js';
import {
  listKnownOperationalPeriodKeys,
  loadPeriodApplicabilitySnapshots,
  loadPeriodMaterialFacts,
  loadIncomeTaxDeductionsPeriodReported,
  loadPayrollPeriodWorkflowState,
  resolveRegistryOperationalPeriodKey,
} from './client-operations-operational-period.service.js';
import {
  buildClientOperationsWorkYearChrome,
  previousIncompletePeriodKeys,
  yearTabPeriodKeysForSelectedPeriod,
  type ClientOperationsWorkYearChrome,
} from './client-operations-work-year.pure.js';
import { loadOfficeWorkStartPeriodKey } from './client-operations-work-year.service.js';
import {
  buildAvailablePeriodSheets,
  buildHistoricalSheetColumns,
  buildWorkStartDataProtection,
  emptyHistoricalSheetAggregate,
  resolveClientOperationsPeriodSheetKind,
  type ClientOperationsHistoricalSheetAggregate,
  type ClientOperationsPeriodSheetChrome,
  type ClientOperationsPeriodSheetKind,
  type ClientOperationsWorkStartDataProtection,
} from './client-operations-historical-sheet.pure.js';
import {
  listProtectedWorkingPeriodKeys,
  loadClientOperationsHistoricalSheet,
} from './client-operations-historical-sheet.service.js';
import {
  buildAvailableOperationalPeriods,
  buildIncomeTaxDeductionsRegistryCell,
  buildMaterialCells,
  clientExistsInOperationalPeriod,
  mapOperationalPeriodKeyToPayrollPeriodKey,
  resolveDefaultOperationalPeriodKey,
  resolveIncomeTaxAdvanceMaterialForPeriod,
  resolveMaterialBroughtForPeriod,
  resolvePayrollMaterialForPeriod,
  resolveRegistryObligationSemantics,
  type RegistryObligationSemantics,
  shouldIncludeArchivedClientInOperationalPeriodRegistry,
  shouldEmitOperationalPeriodRegistryRow,
  type IncomeTaxDeductionsRegistryCell,
  type MaterialCells,
  type ObligationCheckboxCell,
} from './client-operations-operational-period.pure.js';
import {
  formatOperationalDateDisplayHe,
  resolveAnnualReportTaxYearForOperationalPeriod,
  type AnnualReportOperationalDateCell,
  type CapitalDeclarationOperationalDateCell,
} from './client-operations-annual-capital-operational.pure.js';
import {
  loadAnnualDateRevisionsForClients,
  loadAnnualReportYearInstancesForClients,
  loadAnnualSubmissionFactsForClients,
  loadAnnualSubmissionFilesForSubmissions,
  loadCapitalDeclarationKpiInstances,
  loadCapitalDeclarationInstancesForClients,
  projectAnnualReportCells,
  projectCapitalDeclarationCells,
} from './client-operations-annual-capital-operational.service.js';
import {
  buildManualRowsPeriodSetupForAggregate,
  loadManualRowValuesBySlotColumnForRegistryAggregate,
} from './client-operations-manual-rows.service.js';
import { loadUserPeriodDataCopySourcePeriods } from './client-operations-user-period-data-copy.service.js';
import {
  ensureMutatedClientsInRegistryRows,
  spliceClientRowIntoRegistryMaterialization,
} from './client-operations-registry-incremental.pure.js';
import {
  liveRowsAreWarm,
  loadClientOperationsRegistryLiveRows,
  replaceClientOperationsRegistryLiveRows,
  upsertClientOperationsRegistryLiveRow,
} from './client-operations-registry-live-rows.service.js';
import {
  manualRowWorkspaceKeyForScope,
  manualWorkspaceCacheKey,
  materializeClientOperationsManualRows,
  type ClientOperationsManualRegistryRow,
  type ClientOperationsManualWorkspaceKey,
} from './client-operations-manual-rows.pure.js';
import {
  applyClientOperationsRegistryBusinessFilters,
  buildClientOperationsRegistryFiltersContract,
  buildClientOperationsRegistryRowFilterFacets,
  isAnyClientOperationsBusinessFilterActive,
  normalizeClientOperationsRegistryBusinessFilterQuery,
  overlayClientOperationsRegistryFilterActive,
  type ClientOperationsRegistryFiltersContract,
  type ClientOperationsRegistryRowFilterFacets,
} from './client-operations-registry-filters.pure.js';
import { logAggregatePayloadBreakdown } from '../../shared/aggregate-payload-metrics.js';
import { recordRequestStageTimings } from '../../shared/request-timing.js';
import { logClientOperationsTiming } from './client-operations-command-timing.js';
import {
  enterAuthorizedClient,
  isCurrentAuthorizedClient,
} from './client-operations-authorized-client.js';
import {
  assertUserIsActiveHandlerEligible,
  listActiveHandlerEligibleMembers,
  loadMemberDisplayNamesByUserIds,
} from '../memberships/organization-membership-access.js';
import {
  assertCanAccessClientFromContext,
  canManageClientHandlerAssignment,
  resolveOrganizationClientAccessScopeFromContext,
  roleHasOfficeAdministration,
  roleHasOfficeClientAccess,
  type OrganizationClientAccessScope,
} from './organization-client-access.js';
import {
  resolveClientOperationsWorkspaceScopeFromContext,
  workspaceAggregateContract,
} from './client-operations-workspace.service.js';
import {
  buildNiDeductionsRegistryCellForClient,
  loadEarliestNiDeductionsApplicablePeriodKeysForClients,
  loadNiDeductions126CycleFactsForClients,
  loadNiDeductionsPeriodFlagsForClients,
  type NiDeductionsRegistryCell,
} from './client-operations-ni-deductions-registry.service.js';
import {
  attachReportingPresentationToRegistryRow,
  buildPreviousPeriodFactsFromLoad,
  loadClientOperationsReportingDashboardInputs,
  outstandingPaymentPeriodFactsFromLoad,
  resolveReportingCalendarDueByKey,
  type ReportingDashboardLoad,
} from './client-operations-reporting-dashboard.service.js';
import { loadSelfEmployedNiMonthSettings } from './client-operations-self-employed-ni-month.service.js';
import { loadClientOperationsRegistryFactsRpc } from './client-operations-registry-facts.rpc.js';
import { loadClientSecureIntakeRegistryUnread } from './client-secure-document-intake.service.js';
import { loadClientOperationsRegistryChromeFactsRpc } from './client-operations-registry-chrome-facts.rpc.js';
import {
  defaultWorkspaceScopeKind,
  normalizeRequestedWorkspaceScopeKind,
} from './client-operations-workspace.pure.js';
import { resolveOrganizationActiveRuleset } from '../country-pack/organization-country.service.js';
import {
  buildAnnualKpiRowInputs,
  buildAnnualKpiTaxYearContract,
  buildReportingDashboard,
  clientCountsTowardAnnualKpi,
  emptyReportingKpiClientFacts,
  isClientOperationsReportingFilterId,
  resolveAnnualReportKpiFact,
  resolveCapitalDeclarationKpiFact,
  resolveSelectedAnnualKpiTaxYear,
  type AnnualKpiPopulationSeed,
  type ClientOperationsReportingDashboard,
  type ClientOperationsSelfEmployedNiOperations,
  type ClientOperationsReportingPreviousPeriods,
  type ClientOperationsReportingRowPresentation,
  type PaymentsOutstandingPeriodFact,
} from './client-operations-reporting-dashboard.pure.js';

export type ClientOperationsRegistryRow = {
  client_id: string;
  client_name: string | null;
  /** Canonical `clients.created_at` — used only for period-aware registry order. */
  created_at?: string | null;
  /** Core `clients.status`. Inactive is not archive. */
  office_status?: 'active' | 'inactive' | 'pending';
  row_work_state?: 'active' | 'inactive';
  work_cells_enabled?: boolean;
  folder_enabled?: boolean;
  unread_intake_batches?: number;
  row_tone?: 'active' | 'inactive';
  tax_id: string | null;
  business_type: string | null;
  payroll_flag: boolean | null;
  material_brought_flag: boolean | null;
  period_applicability?: {
    vat_applicable: boolean;
    payroll_applicable: boolean;
    income_tax_advance_applicable: boolean;
    income_tax_deductions_applicable: boolean;
    national_insurance_applicable: boolean;
    national_insurance_deductions_applicable: boolean;
    row_visible: boolean;
  };
  material_brought_cell?: ObligationCheckboxCell;
  material_cells?: MaterialCells;
  annual_report_cell?: AnnualReportOperationalDateCell;
  capital_declaration_cell?: CapitalDeclarationOperationalDateCell;
  /** Backend-ready ב״ל ניכויים cell (102/100 monthly + 126 cycle). */
  national_insurance_deductions_cell?: NiDeductionsRegistryCell;
  /** Backend-ready מ״ה ניכויים cell (configured / due / disabled / completion). */
  income_tax_deductions_cell?: IncomeTaxDeductionsRegistryCell;
  /** Canonical vat_due_type === 'pcn' → "PCN"; otherwise empty string (not dash). */
  pcn_display?: string;
  /** Configured PCN follows periodic מע״מ applicability; unconfigured stays empty. */
  pcn_cell?: PcnRegistryCell;
  vat_status: string | null;
  income_tax_advance_status: string | null;
  national_insurance_status: string | null;
  national_insurance_deductions_status: string | null;
  income_tax_deductions_status: string | null;
  assigned_handler_user_id: string | null;
  /** Server-built type label for הערות column. */
  notes_cell_text_he: string | null;
  notes_cell_label_key?: string | null;
  notes_cell_tooltip?: NotesCellTooltip | null;
  operational_notes_count: number;
  vat_due_registry_display_he: string | null;
  /** Ready-to-render cell text by column key (excludes folder action). */
  cells: Record<string, string>;
  /** Translation keys for system enum/token cells. User-entered cells are omitted. */
  cell_label_keys?: Record<string, string>;
  /** Backend-owned manual paint status per paintable column key. */
  manual_cell_statuses?: Record<
    string,
    {
      status: 'ready' | 'sent_for_approval' | 'completed' | null;
      presentation_token: 'ready' | 'sent_for_approval' | 'completed' | null;
      allowed_statuses: Array<'ready' | 'sent_for_approval' | 'completed' | 'clear'>;
      operational_square_count: number;
    }
  >;
  /** Backend-owned row filter facets (business matching). */
  filter_facets?: ClientOperationsRegistryRowFilterFacets;
  /** Backend-owned statutory reporting presentation for the selected period. */
  reporting?: ClientOperationsReportingRowPresentation;
  assigned_employees?: {
    display: string | null;
    names: string[];
    additional_count: number;
  };
  national_insurance_operations?: ClientOperationsSelfEmployedNiOperations;
  /** Client-scoped annual / capital KPI facts — not obligation canonical_id. */
  reporting_kpi?: {
    annual_required: boolean;
    annual_submitted: boolean;
    capital_required: boolean;
    capital_submitted: boolean;
  };
};

export type ClientOperationsRegistryResponse = {
  title_he: string;
  period: {
    selected_period_key: string;
    default_period_key: string;
    available_periods: string[];
    available_period_sheets: ClientOperationsPeriodSheetChrome[];
    selected_sheet_kind: ClientOperationsPeriodSheetKind;
    work_start_data_protection: ClientOperationsWorkStartDataProtection | null;
    work_year: ClientOperationsWorkYearChrome;
  };
  /** Historical Excel aggregate for months before office work-start. Null on working periods. */
  historical_sheet: ClientOperationsHistoricalSheetAggregate | null;
  /**
   * Periods with meaningful user-entered custom-column / manual-row values.
   * Dedicated to `העתק מידע מחודש` — independent of sheet-tab `available_periods`.
   */
  user_period_data_copy_source_periods: string[];
  rows: ClientOperationsRegistryRow[];
  /** Exactly five backend-owned manual spreadsheet slots (after real clients; no Core client_id). */
  manual_rows: ClientOperationsManualRegistryRow[];
  columns: ClientOperationsRegistryColumn[];
  note_types: Array<{
    code: string;
    label_he: string;
    sort_order: number;
    allows_reminder: boolean;
  }>;
  toolbar_capabilities: ClientOperationsToolbarCapability[];
  custom_columns_capability: {
    max: number;
    current: number;
    can_create: boolean;
    /** True when all 10 user_slot_* columns already exist — skip ensure command. */
    user_slots_ready?: boolean;
  };
  /** Period setup dialog truth — null when not needed or viewer. */
  user_column_period_setup?: {
    needed: boolean;
    operational_period_key: string;
    eligible_columns: Array<{ column_id: string; label: string; key: string; preselected: boolean }>;
  } | null;
  /**
   * Manual rows first-touch — null when viewer or already initialized.
   * Init is a named command (never a hidden aggregate GET write).
   */
  manual_rows_period_setup?: {
    needed: boolean;
    operational_period_key: string;
  } | null;
  /** CASE B legacy baseline requirement (editors only). */
  columns_needing_legacy_baseline?: Array<{
    column_id: string;
    label: string;
    key: string;
    available_baseline_periods: string[];
  }>;
  /**
   * Personal decorative cell formatting for the current user + selected period.
   * Keys are `${stableRowId}::${columnKey}`. Not shared business status.
   */
  /** Personal hidden column keys for the current user (not period-scoped). */
  user_hidden_column_keys?: string[];
  /** Personal system column widths in px. Custom column width_px stays org-owned. */
  user_system_column_widths?: Record<string, number>;
  user_cell_formatting?: Record<
    string,
    {
      align?: 'right' | 'center' | 'left';
      wrap?: boolean;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      color?: string;
      fill?: string;
      fontSize?: number;
      numberFormat?: 'general' | 'number' | 'currency' | 'percent' | 'date';
    }
  >;
  /** Excel paint-mode tools (backend labels/tokens; FE is render-only). */
  manual_status_paint_modes?: Array<{
    id: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
    label_he: string;
    presentation_token: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
  }>;
  /** Backend-owned filter bar contract (definitions + active + options). */
  filters?: ClientOperationsRegistryFiltersContract;
  /**
   * Stage 4 workspace projection metadata (viewer ≠ subject).
   * Frontend renders selector from allowed_scopes only — no role auth.
   */
  workspace?: {
    scope_kind: 'OFFICE' | 'MY' | 'STAFF';
    viewer_user_id: string;
    workspace_subject_user_id: string | null;
    access_scope_key: string;
    label_he: string;
    allowed_scopes: Array<{
      scope_kind: 'OFFICE' | 'MY' | 'STAFF';
      subject_user_id: string | null;
      label_he: string;
      role_code: string | null;
    }>;
    available_workspace_subjects: Array<{
      user_id: string;
      display_name: string;
      role_code: string;
    }>;
    selector_visible: boolean;
    selector_options: Array<{
      scope_kind: 'OFFICE' | 'MY' | 'STAFF';
      subject_user_id: string | null;
      label_he: string;
      role_code: string | null;
    }>;
    show_handler: boolean;
  };
  query: {
    q: string | null;
    sort_by: string | null;
    sort_dir: 'asc' | 'desc' | null;
    operational_period_key: string;
    filter_operational_reporting: string | null;
    filter_material: string | null;
    filter_payroll: string | null;
    filter_reporting_type: string | null;
    filter_business_type: string | null;
    filter_handler: string | null;
    filter_reporting_kpi: string | null;
    annual_kpi_tax_year: number | null;
    workspace_scope: string | null;
    workspace_subject_user_id: string | null;
  };
  allowed_actions: string[];
  /** Backend-owned reporting KPI / previous-period / sort contract. */
  reporting_dashboard?: ClientOperationsReportingDashboard;
  /**
   * TEMPORARY_COUNTRY_PACK_PENDING — clients missing required tax/reporting
   * setup for fail-closed obligation determination. Not optional empty fields.
   */
  clients_needing_setup?: ClientOperationsClientsNeedingSetup;
};

export type { ClientOperationsRegistryColumn, ClientOperationsToolbarCapability, RegistryQueryInput };

export type ClientOperationsCaseResponse = {
  client: {
    id: string;
    client_name: string | null;
    tax_id: string | null;
    status: string | null;
    started_at: string | null;
    business_opened_on: string | null;
    ended_at: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    notes: string | null;
  };
  primary_contact: {
    full_name: string | null;
    email: string | null;
    phone: string | null;
    title: string | null;
  } | null;
  /** Confirmed/accepted users list (invited by email and joined) for מטפל בתיק dropdown. */
  handler_user_options: Array<{
    user_id: string;
    email: string;
    display_name: string;
  }>;
  profile: {
    business_type: string | null;
    payroll_flag: boolean | null;
    material_brought_flag: boolean | null;
    vat_status: string | null;
    income_tax_advance_status: string | null;
    national_insurance_status: string | null;
    national_insurance_deductions_status: string | null;
    income_tax_deductions_status: string | null;
    assigned_handler_user_id: string | null;
    assigned_handler_user_full_name: string | null;
    notes_summary: string | null;
    salary_data_received_flag: boolean | null;
    income_data_received_flag: boolean | null;
  };
  /** מיסים tab — backend-driven settings + UI hints for incomplete sections. */
  tax_settings: ClientTaxSettingsResponse;
  /** מיסים — workspace display aggregate (sections, rows, edit commands); same truth as `tax_settings`. */
  tax_tab: TaxTabWorkspaceResponse;
  /** הגדרות הנה״ח tab — פרופיל עסקי (backend-driven metadata + values) */
  accounting: ClientBusinessProfileSectionResponse;
  /** הגדרות הנה״ח — כרטיסיות סיכום (הכנסות / הוצאות / מסמכים / רכבים); null אם אין הרשאת צפייה בלשונית. */
  accounting_settings_tab: AccountingTabResponse | null;
  /** שכ״ט — מודל נתונים מלא שרת בלבד; null בלי הרשאת צפייה. */
  fees_tab: FeesTabResponse | null;
  /** שכר — מודל נתונים מלא שרת בלבד; null בלי הרשאת צפייה. */
  payroll_tab: PayrollTabResponse | null;
  /** דוח שנתי — אגרגט מלא; null בלי הרשאת צפייה. */
  annual_tab: AnnualTabResponse | null;
  /** הצהרת הון — אגרגט מלא (אותו read-model shape כמו דוח שנתי); null בלי הרשאת צפייה. */
  capital_declaration_tab: AnnualTabResponse | null;
  /** מסמכי לקוח — workspace תיקיות; null בלי הרשאת צפייה. */
  client_documents_tab: ClientDocumentsTabResponse | null;
  /** היסטוריה — read model מעל audit_log; null בלי הרשאת צפייה. */
  client_history_tab: ClientHistoryTabResponse | null;
  /** התחייבויות — read model backend-only; null בלי הרשאה. */
  client_obligations_tab: Awaited<ReturnType<typeof getClientObligationsTabReadModel>> | null;
  /** משימות — read model backend-only; null בלי הרשאה. */
  client_tasks_tab: Awaited<ReturnType<typeof getClientTasksTabReadModel>> | null;
  /** DocFlow tab visibility from org module activation — not a hidden frontend GET. */
  docflow_tab: { visible: boolean };
};

const PROFILE_SELECT = [
  'client_id',
  'business_type',
  'payroll_flag',
  'material_brought_flag',
  'vat_status',
  'income_tax_advance_status',
  'national_insurance_status',
  'national_insurance_deductions_status',
  'income_tax_deductions_status',
  'assigned_handler_user_id',
  'notes_summary',
  'salary_data_received_flag',
  'income_data_received_flag',
].join(',');

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

function buildRegistryAllowedActions(ctx: RequestContext): string[] {
  const permissions = ctx.membership?.permissions ?? [];
  const actions: string[] = ['open_client_folder', 'open_notes'];
  if (permissions.includes('client_operations.view')) {
    actions.push('view_registry');
  }
  if (permissions.includes('client_operations.edit')) {
    actions.push('client_operations.edit');
    actions.push('open_client_operations_work_year');
    actions.push('set_client_operations_office_work_start');
    actions.push('complete_client_operations_incomplete_work_years');
    actions.push('save_client_operations_historical_sheet');
    actions.push('undo_client_operations_historical_sheet');
    if (roleHasOfficeAdministration(ctx.membership?.roleCode)) {
      actions.push('confirm_client_operations_legacy_work_start');
    }
  }
  // Core create_client — same gate as POST /organizations/:id/clients. CO UI opens the
  // existing workspace modal; it does not invent a second create command.
  if (roleHasOfficeAdministration(ctx.membership?.roleCode) && permissions.includes('clients:write')) {
    actions.push('create_core_client');
  }
  return actions;
}

/** Registry columns = system columns + period-visible custom columns (same shape for empty and populated orgs). */
function buildRegistryColumnsForAggregate(input: {
  visibleCustomColumns: Array<{
    id: string;
    key: string;
    label: string;
    data_type: 'text' | 'number' | 'date' | 'boolean';
    width_px?: number;
    auto_extend_to_future: boolean;
    auto_extend_from_period_key: string | null;
    legacy_baseline_period_key: string | null;
  }>;
  canEdit: boolean;
  visibilityByColumn: Map<string, string[]>;
  columnsNeedingLegacyBaseline: ClientOperationsRegistryResponse['columns_needing_legacy_baseline'];
}): ClientOperationsRegistryColumn[] {
  const needingLegacy = new Set((input.columnsNeedingLegacyBaseline ?? []).map((c) => c.column_id));
  return [
    ...CLIENT_OPERATIONS_REGISTRY_COLUMNS,
    ...input.visibleCustomColumns.map((column) => ({
      key: column.key,
      label: column.label,
      cell_kind: 'custom' as const,
      value_field: null,
      data_type: column.data_type,
      custom_column_id: column.id,
      default_width_px: clampClientOperationsCustomColumnWidth(column.width_px),
      visible: true,
      system: false,
      editable: true,
      freeze_default: false,
      align: 'right' as const,
      settings_available: input.canEdit,
      auto_extend_to_future: column.auto_extend_to_future,
      auto_extend_from_period_key: column.auto_extend_from_period_key,
      visible_period_keys: input.visibilityByColumn.get(column.id) ?? [],
      legacy_baseline_required: needingLegacy.has(column.id),
      legacy_baseline_period_key: column.legacy_baseline_period_key,
    })),
  ];
}

/**
 * Canonical PRE-SEARCH state of the registry aggregate for one
 * (org, period, default period, editor capability, business filters) tuple.
 *
 * No `q` / sort applied here — `listClientOperationsRegistry` runs the EXISTING
 * `applyRegistryQueryToRows` + `materializeClientOperationsManualRows(searchQ)` on top of it
 * per request. Live materialization only — no frontend/backend aggregate cache.
 */
export type ClientOperationsRegistryPreSearchMaterialization = {
  period: ClientOperationsRegistryResponse['period'];
  historical_sheet: ClientOperationsHistoricalSheetAggregate | null;
  protected_working_period_keys?: string[];
  /** All opened/known operational keys across years — previous-incomplete, not year tabs. */
  known_period_keys: string[];
  /** Org-scoped periods with meaningful user-entered custom/manual values (copy menu). */
  user_period_data_copy_source_periods: string[];
  /** Rows after tenant scoping, period membership and business-filter facets; before search/sort. */
  built_rows: ClientOperationsRegistryRow[];
  columns: ClientOperationsRegistryColumn[];
  note_types: ClientOperationsRegistryResponse['note_types'];
  filters: ClientOperationsRegistryFiltersContract;
  toolbar_capabilities: ClientOperationsRegistryResponse['toolbar_capabilities'];
  custom_columns_capability: ClientOperationsRegistryResponse['custom_columns_capability'];
  user_column_period_setup: ClientOperationsRegistryResponse['user_column_period_setup'];
  manual_rows_period_setup: ClientOperationsRegistryResponse['manual_rows_period_setup'];
  columns_needing_legacy_baseline: ClientOperationsRegistryResponse['columns_needing_legacy_baseline'];
  /** Pre-search manual-row values (`slot:columnKey` → text); null when a business filter hides manual rows. */
  manual_row_values_by_slot_column: Map<string, string> | null;
  reporting_previous_periods: ClientOperationsReportingPreviousPeriods;
  reporting_outstanding_payment_periods: PaymentsOutstandingPeriodFact[];
  /** Chrome reused on single-client rematerialize — never a second source of truth. */
  handler_display_by_user_id?: Map<string, string | null>;
  visible_custom_columns?: Awaited<ReturnType<typeof loadActiveCustomColumnsExtended>>;
  stage_timings: Record<string, number>;
  materialized_at_ms: number;
  clients_needing_setup?: ClientOperationsClientNeedingSetup[];
  annual_kpi_seeds?: AnnualKpiPopulationSeed[];
  annual_kpi_submitted_pairs?: Array<{ client_id: string; tax_year: number }>;
  annual_kpi_population_complete?: boolean;
};

function decorateRegistryPeriod(input: {
  selectedPeriodKey: string;
  defaultPeriodKey: string;
  availablePeriods: string[];
  workYear: ClientOperationsWorkYearChrome;
  workStartPeriodKey: string | null;
  protectedWorkingPeriodKeys: readonly string[];
}): ClientOperationsRegistryResponse['period'] {
  const sheets = buildAvailablePeriodSheets({
    periodKeys: input.availablePeriods,
    workStartPeriodKey: input.workStartPeriodKey,
    protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
  });
  const selected_sheet_kind =
    sheets.find((sheet) => sheet.operational_period_key === input.selectedPeriodKey)?.sheet_kind ??
    resolveClientOperationsPeriodSheetKind({
      periodKey: input.selectedPeriodKey,
      workStartPeriodKey: input.workStartPeriodKey,
      protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
    });
  return {
    selected_period_key: input.selectedPeriodKey,
    default_period_key: input.defaultPeriodKey,
    available_periods: input.availablePeriods,
    available_period_sheets: sheets,
    selected_sheet_kind,
    work_start_data_protection: buildWorkStartDataProtection({
      workStartPeriodKey: input.workStartPeriodKey,
      protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
    }),
    work_year: input.workYear,
  };
}

async function loadHandlerDisplayNamesByUserIds(
  _orgId: string,
  userIds: string[],
): Promise<Map<string, string>> {
  // Attribution display for current/historical handlers — includes revoked users.
  return loadMemberDisplayNamesByUserIds(userIds);
}

/** Org handler options for the מטפל בתיק filter dropdown (stable user_id + display_name). */
async function loadOrgHandlerFilterOptions(
  orgId: string,
): Promise<Array<{ user_id: string; display_name: string }>> {
  const members = await listActiveHandlerEligibleMembers(orgId);
  return members.map((m) => ({ user_id: m.user_id, display_name: m.display_name }));
}

function registryQueryEcho(
  query: RegistryQueryInput,
  selectedPeriodKey: string,
): ClientOperationsRegistryResponse['query'] {
  const q = (query.q ?? '').trim() || null;
  const sort_by = query.sort_by?.trim() || 'priority';
  const sort_dir = query.sort_dir === 'desc' || query.sort_dir === 'asc' ? query.sort_dir : null;
  const active = normalizeClientOperationsRegistryBusinessFilterQuery(query);
  const kpi = query.filter_reporting_kpi?.trim() || null;
  return {
    q,
    sort_by,
    sort_dir,
    operational_period_key: selectedPeriodKey,
    filter_operational_reporting:
      active.operational_reporting === 'all' ? null : active.operational_reporting,
    filter_material: active.material === 'all' ? null : active.material,
    filter_payroll: active.payroll === 'all' ? null : active.payroll,
    filter_reporting_type: active.reporting_type === 'all' ? null : active.reporting_type,
    filter_business_type: active.business_type === 'all' ? null : active.business_type,
    filter_handler: active.handler === 'all' ? null : active.handler,
    filter_reporting_kpi: isClientOperationsReportingFilterId(kpi) ? kpi : null,
    annual_kpi_tax_year: resolveSelectedAnnualKpiTaxYear({ requested: query.annual_kpi_tax_year }),
    workspace_scope: query.workspace_scope?.trim() || null,
    workspace_subject_user_id: query.workspace_subject_user_id?.trim() || null,
  };
}

async function loadGrantedFileAssigneesByClient(
  organizationId: string,
  clientIds: readonly string[] | null,
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (clientIds && !clientIds.length) return map;
  let query = supabaseAdmin
    .from('organization_member_client_grants')
    .select('client_id, user_id')
    .eq('organization_id', organizationId);
  if (clientIds) query = query.in('client_id', [...clientIds]);
  const { data, error } = await query;
  if (error) throw new Error(error.message ?? 'Failed to load client file assignments');
  for (const row of data ?? []) {
    const clientId = String((row as { client_id?: string }).client_id ?? '').trim();
    const userId = String((row as { user_id?: string }).user_id ?? '').trim();
    if (!clientId || !userId) continue;
    const list = map.get(clientId) ?? [];
    if (!list.includes(userId)) list.push(userId);
    map.set(clientId, list);
  }
  return map;
}

export async function listClientOperationsRegistry(
  ctx: RequestContext,
  query: RegistryQueryInput = {},
  options?: { mutatedClientId?: string | null },
): Promise<ClientOperationsRegistryResponse> {
  const aggregateStartMs = Date.now();
  const mutatedClientId = String(options?.mutatedClientId ?? '').trim() || null;

  // Tenant + RBAC + Stage 3 ACL + Stage 4 workspace before live materialization.
  const orgId = assertOrg(ctx);
  const selectedPeriodKey = resolveRegistryOperationalPeriodKey(query.operational_period_key);
  const defaultPeriodKey = resolveDefaultOperationalPeriodKey();
  const annualKpiTaxYear = resolveSelectedAnnualKpiTaxYear({ requested: query.annual_kpi_tax_year });
  const annualKpiYearContract = buildAnnualKpiTaxYearContract();
  const payrollPeriodKey = mapOperationalPeriodKeyToPayrollPeriodKey(selectedPeriodKey);
  const requestedKind =
    normalizeRequestedWorkspaceScopeKind(query.workspace_scope) ??
    defaultWorkspaceScopeKind(ctx.membership?.roleCode);
  const officeScope = roleHasOfficeClientAccess(ctx.membership?.roleCode);
  const officeWideEarly = officeScope && requestedKind === 'OFFICE';
  let earlyManualWorkspace: ReturnType<typeof manualRowWorkspaceKeyForScope> | null = null;
  try {
    if (officeWideEarly) {
      earlyManualWorkspace = manualRowWorkspaceKeyForScope({
        scopeKind: 'OFFICE',
        workspaceSubjectUserId: null,
      });
    } else if (requestedKind === 'MY') {
      earlyManualWorkspace = manualRowWorkspaceKeyForScope({
        scopeKind: 'MY',
        workspaceSubjectUserId: ctx.user.id,
      });
    }
  } catch {
    earlyManualWorkspace = null;
  }

  // Org ruleset, chrome, and office-wide registry facts do not need workspace subjects.
  // Start them with the workspace ACL read so month-switch does not wait for the selector.
  const reportingRulesetPromise = resolveOrganizationActiveRuleset(orgId, businessYmd(new Date()));
  reportingRulesetPromise.catch(() => undefined);
  const chromePromise = earlyManualWorkspace
    ? loadClientOperationsRegistryChromeFactsRpc({
        organizationId: orgId,
        userId: ctx.user.id,
        periodKey: selectedPeriodKey,
        workspace: earlyManualWorkspace,
        officeScope,
      })
    : Promise.resolve(null);
  chromePromise.catch(() => undefined);
  const earlyRegistryFactsPromise =
    officeWideEarly && !mutatedClientId
      ? loadClientOperationsRegistryFactsRpc({
          organizationId: orgId,
          periodKey: selectedPeriodKey,
          payrollPeriodKey,
          clientIds: null,
        })
      : null;
  earlyRegistryFactsPromise?.catch(() => undefined);
  const earlyLiveRowsPromise =
    mutatedClientId && officeWideEarly && earlyManualWorkspace
      ? loadClientOperationsRegistryLiveRows<ClientOperationsRegistryRow>({
          organizationId: orgId,
          periodKey: selectedPeriodKey,
          workspaceKey: manualWorkspaceCacheKey(earlyManualWorkspace),
        })
      : Promise.resolve(null);
  earlyLiveRowsPromise.catch(() => undefined);

  const { workspace, materializationAccess } = await resolveClientOperationsWorkspaceScopeFromContext(ctx, {
    workspace_scope: query.workspace_scope,
    workspace_subject_user_id: query.workspace_subject_user_id,
  });
  const manualWorkspace = manualRowWorkspaceKeyForScope({
    scopeKind: workspace.scope_kind,
    workspaceSubjectUserId: workspace.workspace_subject_user_id,
  });
  const chromeForWorkspace =
    earlyManualWorkspace &&
    earlyManualWorkspace.workspace_kind === manualWorkspace.workspace_kind &&
    earlyManualWorkspace.subject_user_id === manualWorkspace.subject_user_id
      ? chromePromise
      : loadClientOperationsRegistryChromeFactsRpc({
          organizationId: orgId,
          userId: ctx.user.id,
          periodKey: selectedPeriodKey,
          workspace: manualWorkspace,
          officeScope,
        });
  const personalFormattingPromise = chromeForWorkspace.then((chrome) => {
    if (chrome) {
      return [chrome.cellFormatting, chrome.sheetLayout, chrome.clientsAddedGeneration] as const;
    }
    return Promise.all([
      loadClientOperationsCellPresentationsForUser({
        organizationId: orgId,
        userId: ctx.user.id,
        operationalPeriodKey: selectedPeriodKey,
      }),
      loadClientOperationsUserSheetLayoutForUser({
        organizationId: orgId,
        userId: ctx.user.id,
      }),
      loadOrganizationClientsAddedGeneration(orgId),
    ]);
  });
  personalFormattingPromise.catch(() => undefined);
  const canEditRegistry =
    ctx.membership?.permissions?.includes('client_operations.edit') === true;
  const filterActive = normalizeClientOperationsRegistryBusinessFilterQuery(query);
  const anyBusinessFilter = isAnyClientOperationsBusinessFilterActive(filterActive);

  // Live PRE-SEARCH materialization. Auth / org / RBAC / Stage 3 ACL / Stage 4
  // workspace already resolved above. Process-local snapshots are not truth.
  // After a single-client command, rebuild that client from DB and splice into
  // tenant-scoped Postgres live rows (per-client upsert, shared across instances).
  const workspaceLiveKey = manualWorkspaceCacheKey(manualWorkspace);
  const liveForMutation = mutatedClientId
    ? await (earlyManualWorkspace &&
      earlyManualWorkspace.workspace_kind === manualWorkspace.workspace_kind &&
      earlyManualWorkspace.subject_user_id === manualWorkspace.subject_user_id
        ? earlyLiveRowsPromise
        : loadClientOperationsRegistryLiveRows<ClientOperationsRegistryRow>({
            organizationId: orgId,
            periodKey: selectedPeriodKey,
            workspaceKey: workspaceLiveKey,
          }))
    : null;

  let materialization: ClientOperationsRegistryPreSearchMaterialization;
  let usedLiveIncremental = false;
  if (mutatedClientId && liveRowsAreWarm(liveForMutation)) {
    const authorized = materializationAccess.authorized_client_ids;
    const authorizedSet = authorized === null ? null : new Set(authorized);
    const liveRows =
      authorizedSet === null
        ? liveForMutation.rows
        : liveForMutation.rows.filter((row) => authorizedSet.has(row.client_id));
    if (authorized && authorized.length === 0) {
      materialization = await buildClientOperationsRegistryPreSearchMaterialization({
        orgId,
        accessScope: materializationAccess,
        manualWorkspace,
        selectedPeriodKey,
        defaultPeriodKey,
        canEditRegistry,
        filterActive,
        anyBusinessFilter,
        viewerUserId: ctx.user.id,
        viewerOfficeScope: officeScope,
        preloadedChrome: chromeForWorkspace,
        preloadedRegistryFacts: null,
        preloadedRuleset: reportingRulesetPromise,
        annualKpiTaxYear,
      });
    } else {
      const rebuilt = await buildClientOperationsRegistryPreSearchMaterialization({
        orgId,
        accessScope: materializationAccess,
        manualWorkspace,
        selectedPeriodKey,
        defaultPeriodKey,
        canEditRegistry,
        filterActive,
        anyBusinessFilter,
        onlyClientIds: [mutatedClientId],
        viewerUserId: ctx.user.id,
        viewerOfficeScope: officeScope,
        preloadedChrome: chromeForWorkspace,
        preloadedRegistryFacts: null,
        preloadedRuleset: reportingRulesetPromise,
        annualKpiTaxYear,
      });
      const spliced = spliceClientRowIntoRegistryMaterialization(
        {
          built_rows: liveRows,
          clients_needing_setup: liveForMutation.clients_needing_setup,
          materialized_at_ms: Date.now(),
          stage_timings: { live_load: 1 },
        },
        rebuilt,
        mutatedClientId,
      );
      materialization = {
        ...rebuilt,
        built_rows: spliced.built_rows,
        clients_needing_setup: spliced.clients_needing_setup,
        reporting_previous_periods:
          (liveForMutation.previous_periods as typeof rebuilt.reporting_previous_periods) ??
          rebuilt.reporting_previous_periods,
        reporting_outstanding_payment_periods:
          (liveForMutation.outstanding_payment_periods as typeof rebuilt.reporting_outstanding_payment_periods) ??
          rebuilt.reporting_outstanding_payment_periods,
        stage_timings: {
          ...rebuilt.stage_timings,
          ...spliced.stage_timings,
          live_incremental: 1,
        },
      };
      usedLiveIncremental = true;
      const nextRow = rebuilt.built_rows.find((row) => row.client_id === mutatedClientId) ?? null;
      const nextGap = (rebuilt.clients_needing_setup ?? []).find(
        (client) => client.client_id === mutatedClientId,
      );
      await upsertClientOperationsRegistryLiveRow({
        organizationId: orgId,
        periodKey: selectedPeriodKey,
        workspaceKey: workspaceLiveKey,
        clientId: mutatedClientId,
        row: nextRow,
        setupGap: nextGap ?? null,
        observedAt: liveForMutation.as_of,
      });
    }
  } else {
    materialization = await buildClientOperationsRegistryPreSearchMaterialization({
      orgId,
      accessScope: materializationAccess,
      manualWorkspace,
      selectedPeriodKey,
      defaultPeriodKey,
      canEditRegistry,
      filterActive,
      anyBusinessFilter,
      viewerUserId: ctx.user.id,
      viewerOfficeScope: officeScope,
      preloadedChrome: chromeForWorkspace,
      preloadedRegistryFacts:
        officeWideEarly && workspace.scope_kind === 'OFFICE' && !mutatedClientId
          ? earlyRegistryFactsPromise
          : null,
      preloadedRuleset: reportingRulesetPromise,
      annualKpiTaxYear,
    });
  }
  // GET is read-only. Persist live rows only after a command refresh so
  // concurrent per-client upserts are not clobbered by a hidden GET write.
  // Cold replace is snapshot-CAS: rows upserted after live load are kept.
  if (!usedLiveIncremental && mutatedClientId) {
    await replaceClientOperationsRegistryLiveRows({
      organizationId: orgId,
      periodKey: selectedPeriodKey,
      workspaceKey: workspaceLiveKey,
      rows: materialization.built_rows,
      clientsNeedingSetup: materialization.clients_needing_setup,
      previousPeriods: materialization.reporting_previous_periods,
      outstandingPaymentPeriods: materialization.reporting_outstanding_payment_periods,
      snapshotAt: liveForMutation?.as_of ?? null,
    });
  }

  // Request-scoped search / sort / business filters on canonical pre-search rows.
  const searchMs = Date.now();
  const q = (query.q ?? '').trim() || null;
  const sort_by = query.sort_by?.trim() || 'priority';
  const sort_dir = query.sort_dir === 'desc' || query.sort_dir === 'asc' ? query.sort_dir : null;
  const filter_reporting_kpi = isClientOperationsReportingFilterId(query.filter_reporting_kpi)
    ? query.filter_reporting_kpi
    : null;
  const filteredCanonicalRows = applyClientOperationsRegistryBusinessFilters(
    materialization.built_rows,
    filterActive,
  );
  const rows = ensureMutatedClientsInRegistryRows(
    applyRegistryQueryToRows(filteredCanonicalRows, {
      q,
      sort_by,
      sort_dir,
      filter_reporting_kpi,
      operational_period_key: selectedPeriodKey,
    }),
    filteredCanonicalRows,
    mutatedClientId ? [mutatedClientId] : [],
  );
  const isHistoricalSheet = materialization.period.selected_sheet_kind === 'historical';
  recordRequestOperationMeta({ historical: isHistoricalSheet, write: false });
  let annualKpiSeeds = materialization.annual_kpi_seeds ?? [];
  let annualKpiSubmittedPairs = materialization.annual_kpi_submitted_pairs ?? [];
  if (!isHistoricalSheet && materialization.annual_kpi_population_complete !== true) {
    const loadedAnnualKpi = await loadAnnualKpiPopulationInputs({
      orgId,
      authorizedClientIds: materializationAccess.authorized_client_ids,
      selectedPeriodKey,
    });
    annualKpiSeeds = loadedAnnualKpi.seeds;
    annualKpiSubmittedPairs = loadedAnnualKpi.submittedPairs;
  }
  const annualKpiSubmittedIds = new Set(
    annualKpiSubmittedPairs
      .filter((row) => row.tax_year === annualKpiTaxYear)
      .map((row) => row.client_id),
  );
  let annualKpiRows = buildAnnualKpiRowInputs({
    taxYear: annualKpiTaxYear,
    seeds: annualKpiSeeds,
    submittedClientIds: annualKpiSubmittedIds,
  });
  if (anyBusinessFilter) {
    const allowed = new Set(filteredCanonicalRows.map((row) => row.client_id));
    annualKpiRows = annualKpiRows.filter((row) => allowed.has(String(row.client_id ?? '')));
  }
  const reporting_dashboard = isHistoricalSheet
    ? buildReportingDashboard({
        rows: [],
        previous_periods: { incomplete_count: 0, overdue_count: 0, periods: [] },
        sort_by,
        kpi_filter: null,
        selected_period_key: selectedPeriodKey,
        outstanding_period_facts: [],
        annual_rows: [],
        annual_tax_year: annualKpiTaxYear,
        annual_tax_year_options: annualKpiYearContract.available_tax_years,
        annual_tax_year_default: annualKpiYearContract.default_tax_year,
      })
    : buildReportingDashboard({
        rows: filteredCanonicalRows,
        previous_periods: materialization.reporting_previous_periods,
        sort_by,
        kpi_filter: filter_reporting_kpi,
        selected_period_key: selectedPeriodKey,
        outstanding_period_facts: materialization.reporting_outstanding_payment_periods ?? [],
        annual_rows: annualKpiRows,
        annual_tax_year: annualKpiTaxYear,
        annual_tax_year_options: annualKpiYearContract.available_tax_years,
        annual_tax_year_default: annualKpiYearContract.default_tax_year,
      });
  // Manual rows: same pipeline as buildManualRowsForRegistryAggregate — values loaded pre-search,
  // `materializeClientOperationsManualRows` applies searchQ per request.
  const manual_rows =
    isHistoricalSheet || anyBusinessFilter
      ? []
      : materializeClientOperationsManualRows({
          columnKeys: materialization.columns.map((c) => c.key),
          valuesBySlotColumn: materialization.manual_row_values_by_slot_column ?? new Map(),
          searchQ: q,
        });
  const searchAndSortMs = Date.now() - searchMs;

  // Personal formatting is request-scoped (user + period) and never shared across users.
  const [user_cell_formatting, userSheetLayout, clientsAddedGeneration] = await personalFormattingPromise;

  const response: ClientOperationsRegistryResponse = {
    title_he: 'תפעול לקוחות',
    period: {
      ...materialization.period,
      work_year: materialization.period.work_year
        ? {
            ...materialization.period.work_year,
            can_confirm_legacy_work_start: roleHasOfficeAdministration(ctx.membership?.roleCode),
          }
        : materialization.period.work_year,
    },
    historical_sheet: isHistoricalSheet
      ? materialization.historical_sheet ??
        emptyHistoricalSheetAggregate({
          operationalPeriodKey: selectedPeriodKey,
          canEdit: canEditRegistry,
        })
      : null,
    user_period_data_copy_source_periods: materialization.user_period_data_copy_source_periods,
    rows: isHistoricalSheet ? [] : rows,
    manual_rows,
    columns: materialization.columns,
    note_types: materialization.note_types,
    toolbar_capabilities: materialization.toolbar_capabilities,
    custom_columns_capability: materialization.custom_columns_capability,
    user_column_period_setup: materialization.user_column_period_setup,
    manual_rows_period_setup: materialization.manual_rows_period_setup,
    columns_needing_legacy_baseline: materialization.columns_needing_legacy_baseline,
    manual_status_paint_modes: manualStatusPaintModesForAggregate(),
    filters: overlayClientOperationsRegistryFilterActive(materialization.filters, filterActive),
    workspace: workspaceAggregateContract(workspace),
    query: registryQueryEcho(
      {
        ...query,
        workspace_scope:
          workspace.scope_kind === 'OFFICE'
            ? 'office'
            : workspace.scope_kind === 'MY'
              ? 'my'
              : 'staff',
        workspace_subject_user_id: workspace.workspace_subject_user_id,
      },
      selectedPeriodKey,
    ),
    allowed_actions: buildRegistryAllowedActions(ctx),
    reporting_dashboard,
    user_cell_formatting,
    user_hidden_column_keys: userSheetLayout.hidden_column_keys,
    user_system_column_widths: userSheetLayout.system_column_widths,
    clients_needing_setup: buildClientsNeedingSetupAggregate(
      materialization.clients_needing_setup ?? [],
      clientsAddedGeneration,
      userSheetLayout.setup_warning_dismissed_clients_added_token,
    ),
  };
  const stage_timings = {
    ...materialization.stage_timings,
    search_sort_manual_rows: searchAndSortMs,
  };
  recordRequestStageTimings({ ...stage_timings, aggregate: Date.now() - aggregateStartMs });
  logClientOperationsTiming({
    event: 'client_operations_registry_aggregate',
    duration_ms: Date.now() - aggregateStartMs,
    stage_timings,
    organization_id: orgId,
    http_status: 200,
  });
  logAggregatePayloadBreakdown(
    'client_operations_registry_aggregate',
    response as unknown as Record<string, unknown>,
    {
      organization_id: orgId,
      duration_ms: Date.now() - aggregateStartMs,
      stage_timings,
    },
  );
  return response;
}

/**
 * Command refresh: full live aggregate. Auth / RBAC / Stage 3 ACL run inside the list.
 * `mutatedClientId` rebuilds that client from DB and upserts the tenant-scoped
 * Postgres live row. Other rows come from live rows, not a process snapshot.
 * KPI is built by the same `buildReportingDashboard` path as GET.
 */
export async function refreshClientOperationsRegistryAfterMutation(
  ctx: RequestContext,
  query: RegistryQueryInput,
  options?: { mutatedClientId?: string | null },
): Promise<ClientOperationsRegistryResponse> {
  return listClientOperationsRegistry(ctx, query, {
    mutatedClientId: options?.mutatedClientId ?? null,
  });
}

/**
 * Expensive PRE-SEARCH aggregate build (tenant-scoped, period-resolved, business-filtered rows).
 * Pure read of business truth; never applies `q` / sort. Called directly by commands / other read
 * models, and by GET /registry (live, no materialization cache).
 */
async function buildClientOperationsRegistryPreSearchMaterialization(input: {
  orgId: string;
  accessScope: OrganizationClientAccessScope;
  manualWorkspace: ClientOperationsManualWorkspaceKey;
  selectedPeriodKey: string;
  defaultPeriodKey: string;
  canEditRegistry: boolean;
  filterActive: ReturnType<typeof normalizeClientOperationsRegistryBusinessFilterQuery>;
  anyBusinessFilter: boolean;
  onlyClientIds?: string[];
  reuseSharedFrom?: ClientOperationsRegistryPreSearchMaterialization | null;
  viewerUserId?: string;
  viewerOfficeScope?: boolean;
  preloadedChrome?: ReturnType<typeof loadClientOperationsRegistryChromeFactsRpc> | Promise<null>;
  preloadedRegistryFacts?: ReturnType<typeof loadClientOperationsRegistryFactsRpc> | null;
  preloadedRuleset?: ReturnType<typeof resolveOrganizationActiveRuleset> | null;
  annualKpiTaxYear: number;
}): Promise<ClientOperationsRegistryPreSearchMaterialization> {
  const {
    orgId,
    accessScope,
    manualWorkspace,
    selectedPeriodKey,
    defaultPeriodKey,
    canEditRegistry,
    filterActive,
    anyBusinessFilter,
    onlyClientIds,
    reuseSharedFrom,
    viewerUserId,
    viewerOfficeScope,
    preloadedChrome,
    preloadedRegistryFacts,
    preloadedRuleset,
    annualKpiTaxYear,
  } = input;
  const stageTimings: Record<string, number> = {};
  const markStage = (name: string, startedMs: number) => {
    stageTimings[name] = Date.now() - startedMs;
  };

  type RegistryClientRow = {
    id: string;
    display_name: string | null;
    tax_id: string | null;
    created_at: string | null;
    is_archived: boolean;
    status?: string | null;
    ended_at?: string | null;
    business_opened_on?: string | null;
  };

  // Assigned-only scope: empty authorized set ⇒ empty client rows (no org-wide leak).
  const assignedOnlyIds =
    accessScope.authorized_client_ids === null ? null : accessScope.authorized_client_ids;
  const emptyAssignedScope = Boolean(assignedOnlyIds && assignedOnlyIds.length === 0);

  // Pure read: user-slot / period-setup initialization is ONLY via named commands.
  //
  // PERFORMANCE: every read below depends only on (org, workspace/access scope, selected period) — all
  // known BEFORE any read returns — so they are all started at once. Authorization (workspace + ACL)
  // is already resolved by the caller before this function runs; nothing here widens that scope.
  // Only genuine data dependencies stay sequential:
  //   boot → custom-column extras (needs the custom columns + known periods)
  //   clients → phase 1 facet inputs → snapshots → facets → phase 2 presentation loads
  // The two chains run concurrently and are joined (`sharedInputs`) right before the facet build.
  const timed = <T,>(stage: string, startedMs: number, promise: PromiseLike<T>): Promise<T> =>
    Promise.resolve(promise).then((value) => {
      markStage(stage, startedMs);
      return value;
    });
  // A rejected input that is awaited later must never surface as an unhandled rejection first.
  const settled = <T,>(promise: Promise<T>): Promise<T> => {
    promise.catch(() => undefined);
    return promise;
  };

  const bootMs = Date.now();
  const reuseChrome = reuseSharedFrom
    ? {
        noteTypes: reuseSharedFrom.note_types,
        period: {
          ...reuseSharedFrom.period,
          selected_period_key: selectedPeriodKey,
          default_period_key: defaultPeriodKey,
          work_year:
            reuseSharedFrom.period.work_year ??
            buildClientOperationsWorkYearChrome({
              knownPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
              selectedPeriodKey,
              defaultPeriodKey,
              workStartPeriodKey: null,
              persistedPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
            }),
        },
        historicalSheet: reuseSharedFrom.historical_sheet,
        protectedWorkingPeriodKeys: reuseSharedFrom.protected_working_period_keys ?? [],
        knownPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
        userPeriodDataCopySourcePeriods: reuseSharedFrom.user_period_data_copy_source_periods,
        filtersContract: reuseSharedFrom.filters,
        handlerDisplayByUserId: reuseSharedFrom.handler_display_by_user_id ?? new Map<string, string | null>(),
        userColumnsPeriodExtras: {
          visibleColumns: reuseSharedFrom.visible_custom_columns ?? [],
          visibilityByColumn: new Map(),
          user_column_period_setup: reuseSharedFrom.user_column_period_setup,
          columns_needing_legacy_baseline: reuseSharedFrom.columns_needing_legacy_baseline,
        },
        visibleCustomColumns: reuseSharedFrom.visible_custom_columns ?? [],
        customColumnsCapability: reuseSharedFrom.custom_columns_capability,
        toolbarCapabilities: reuseSharedFrom.toolbar_capabilities,
        columns: reuseSharedFrom.columns,
        manualRowsPeriodSetup: reuseSharedFrom.manual_rows_period_setup,
        manualRowValuesBySlotColumn: reuseSharedFrom.manual_row_values_by_slot_column ?? null,
      }
    : null;
  if (reuseChrome) markStage('shared_reused_from_peek', bootMs);
  const chromeFactsPromise = reuseChrome
    ? Promise.resolve(null)
    : settled(
        timed(
          'registry_chrome_rpc',
          bootMs,
          preloadedChrome ??
            loadClientOperationsRegistryChromeFactsRpc({
              organizationId: orgId,
              userId: viewerUserId ?? '',
              periodKey: selectedPeriodKey,
              workspace: manualWorkspace,
              officeScope: viewerOfficeScope === true,
            }),
        ),
      );
  const bootFallback = () =>
    Promise.all([
      listOperationalNoteTypes(),
      loadActiveCustomColumnsExtended(orgId),
      listKnownOperationalPeriodKeys(orgId),
      loadUserPeriodDataCopySourcePeriods(orgId, manualWorkspace),
      loadOrgHandlerFilterOptions(orgId),
    ]);
  const bootPromise = reuseChrome
    ? Promise.resolve([
        { types: reuseChrome.noteTypes },
        reuseChrome.visibleCustomColumns,
        reuseChrome.period.available_periods,
        reuseChrome.userPeriodDataCopySourcePeriods,
        [] as Array<{ user_id: string; display_name: string }>,
      ] as const)
    : settled(
    timed(
      'boot_note_types_columns_periods_handlers',
      bootMs,
      chromeFactsPromise.then((chrome) => {
        if (chrome) {
          return [
            { types: chrome.noteTypes },
            chrome.customColumns,
            chrome.knownPeriodKeys,
            chrome.copySourcePeriods,
            chrome.handlerFilterOptions,
          ] as const;
        }
        return bootFallback();
      }),
    ),
  );
  const userColumnsExtrasPromise = reuseChrome
    ? Promise.resolve(reuseChrome.userColumnsPeriodExtras)
    : settled(
    timed(
      'user_columns_period_extras',
      bootMs,
      chromeFactsPromise.then((chrome) =>
        chrome
          ? buildUserColumnsPeriodAggregateExtras({
              organizationId: orgId,
              columns: chrome.customColumns,
              selectedPeriodKey,
              availablePeriods: chrome.knownPeriodKeys,
              canEdit: canEditRegistry,
              preloadedUserColumnFacts: chrome.userColumnFacts,
            })
          : bootPromise.then(([, customColumnsExtended, availablePeriods]) =>
              buildUserColumnsPeriodAggregateExtras({
                organizationId: orgId,
                columns: customColumnsExtended,
                selectedPeriodKey,
                availablePeriods,
                canEdit: canEditRegistry,
              }),
            ),
      ),
    ),
  );
  const manualRowsPeriodSetupPromise = reuseChrome
    ? Promise.resolve(reuseChrome.manualRowsPeriodSetup)
    : settled(
    timed(
      'manual_rows_period_setup',
      bootMs,
      chromeFactsPromise.then((chrome) => {
        if (chrome) {
          if (!canEditRegistry || chrome.manualRowsSetupComplete) return null;
          return { needed: true, operational_period_key: selectedPeriodKey };
        }
        return buildManualRowsPeriodSetupForAggregate({
          organizationId: orgId,
          operationalPeriodKey: selectedPeriodKey,
          canEdit: canEditRegistry,
          workspace: manualWorkspace,
        });
      }),
    ),
  );
  // Manual cells belong only to the resolved workspace subject. Five slots are still materialized.
  const manualRowValuesPromise = reuseChrome
    ? Promise.resolve(reuseChrome.manualRowValuesBySlotColumn)
    : settled(
    timed(
      'manual_row_values',
      bootMs,
      chromeFactsPromise.then((chrome) =>
        chrome
          ? chrome.manualRowValuesBySlotColumn
          : loadManualRowValuesBySlotColumnForRegistryAggregate({
              organizationId: orgId,
              operationalPeriodKey: selectedPeriodKey,
              workspace: manualWorkspace,
            }),
      ),
    ),
  );

  const officeWorkStartPromise = reuseChrome
    ? Promise.resolve(reuseChrome.period.work_year?.work_start_period_key ?? null)
    : settled(
        timed(
          'office_work_start',
          bootMs,
          chromeFactsPromise.then((chrome) =>
            chrome ? chrome.workStartPeriodKey : loadOfficeWorkStartPeriodKey(orgId),
          ),
        ),
      );
  const protectedWorkingKeysPromise = reuseChrome
    ? Promise.resolve(reuseChrome.protectedWorkingPeriodKeys)
    : settled(
        timed(
          'protected_working_periods',
          bootMs,
          chromeFactsPromise.then((chrome) =>
            chrome ? chrome.protectedWorkingPeriodKeys : listProtectedWorkingPeriodKeys(orgId),
          ),
        ),
      );
  const payrollPeriodKey = mapOperationalPeriodKeyToPayrollPeriodKey(selectedPeriodKey);
  const incrementalIds = (onlyClientIds ?? []).map((id) => String(id ?? '').trim()).filter(Boolean);
  let scopedClientIds: string[] | null = assignedOnlyIds;
  if (incrementalIds.length) {
    const only = new Set(incrementalIds);
    scopedClientIds = assignedOnlyIds ? assignedOnlyIds.filter((id) => only.has(id)) : incrementalIds;
  }
  const officeWidePhase1 = assignedOnlyIds === null && incrementalIds.length === 0;
  const phase1EarlyIds = scopedClientIds && scopedClientIds.length ? scopedClientIds : null;
  const registryFactsPromise =
    emptyAssignedScope || (scopedClientIds && scopedClientIds.length === 0)
      ? Promise.resolve(null)
      : settled(
          timed(
            'registry_facts_rpc_start',
            bootMs,
            preloadedRegistryFacts ??
              loadClientOperationsRegistryFactsRpc({
                organizationId: orgId,
                periodKey: selectedPeriodKey,
                payrollPeriodKey,
                clientIds: officeWidePhase1 ? null : phase1EarlyIds,
              }),
          ),
        );
  const intakeUnreadPromise = settled(
    timed(
      'intake_registry_unread',
      bootMs,
      viewerUserId
        ? loadClientSecureIntakeRegistryUnread(orgId, viewerUserId)
        : Promise.resolve(new Map<string, number>()),
    ),
  );
  const reportingRulesetPromise = settled(
    timed(
      'organization_active_ruleset',
      bootMs,
      preloadedRuleset ?? resolveOrganizationActiveRuleset(orgId, businessYmd(new Date())),
    ),
  );

  const sharedInputsPromise = reuseChrome
    ? Promise.resolve(reuseChrome)
    : settled(
    (async () => {
      const [
        [noteTypesResult, customColumns, persistedPeriodKeys, userPeriodDataCopySourcePeriods, handlerFilterOptions],
        userColumnsPeriodExtras,
        manualRowsPeriodSetup,
        manualRowValuesBySlotColumn,
        workStartPeriodKey,
        protectedWorkingPeriodKeys,
      ] = await Promise.all([
        bootPromise,
        userColumnsExtrasPromise,
        manualRowsPeriodSetupPromise,
        manualRowValuesPromise,
        officeWorkStartPromise,
        protectedWorkingKeysPromise,
      ]);
      const noteTypes = noteTypesResult.types;
      const workYearDraft = buildClientOperationsWorkYearChrome({
        knownPeriodKeys: persistedPeriodKeys,
        persistedPeriodKeys,
        selectedPeriodKey,
        defaultPeriodKey,
        workStartPeriodKey,
      });
      const knownPeriodKeys = workYearDraft.needs_work_start
        ? persistedPeriodKeys
        : buildAvailableOperationalPeriods({
            default_period_key: defaultPeriodKey,
            known_period_keys: persistedPeriodKeys,
          });
      const work_year = buildClientOperationsWorkYearChrome({
        knownPeriodKeys,
        persistedPeriodKeys,
        selectedPeriodKey,
        defaultPeriodKey,
        workStartPeriodKey,
      });
      const availablePeriods = work_year.needs_work_start
        ? []
        : yearTabPeriodKeysForSelectedPeriod({
            knownPeriodKeys,
            selectedPeriodKey,
          });
      const period = decorateRegistryPeriod({
        selectedPeriodKey,
        defaultPeriodKey,
        availablePeriods,
        workYear: work_year,
        workStartPeriodKey,
        protectedWorkingPeriodKeys,
      });
      const historicalSheet =
        period.selected_sheet_kind === 'historical'
          ? await loadClientOperationsHistoricalSheet({
              organizationId: orgId,
              operationalPeriodKey: selectedPeriodKey,
              canEdit: canEditRegistry,
            })
          : null;
      // Static definitions are cheap; handler options already loaded once for this request.
      const filtersContract = buildClientOperationsRegistryFiltersContract({
        active: filterActive,
        handlerOptions: handlerFilterOptions,
      });
      // Reuse org handler options for row display names — no second membership round-trip.
      const handlerDisplayByUserId = new Map(
        handlerFilterOptions.map((h) => [h.user_id, h.display_name] as const),
      );
      const visibleCustomColumns = userColumnsPeriodExtras.visibleColumns;
      const customColumnsCapability = buildCustomColumnsCapability({
        current: customColumns.length,
        canEdit: canEditRegistry,
        userSlotsReady:
          planClientOperationsUserSlotKeysToCreate(customColumns.map((c) => c.key)).length === 0,
      });
      const toolbarCapabilities = buildClientOperationsToolbarCapabilities({
        can_create_custom_column: customColumnsCapability.can_create,
        can_create_reason_he:
          customColumnsCapability.current >= customColumnsCapability.max
            ? 'הגעת למגבלת 10 עמודות מותאמות אישית'
            : null,
      });
      const workingColumns = buildRegistryColumnsForAggregate({
        visibleCustomColumns,
        canEdit: canEditRegistry,
        visibilityByColumn: userColumnsPeriodExtras.visibilityByColumn,
        columnsNeedingLegacyBaseline: userColumnsPeriodExtras.columns_needing_legacy_baseline,
      });
      const columns =
        period.selected_sheet_kind === 'historical'
          ? buildHistoricalSheetColumns().map((column) => ({
              key: column.key,
              label: column.label,
              label_key: column.label_key,
              cell_kind: 'text' as const,
              value_field: null,
              visible: column.visible,
              system: true,
              editable: true,
              freeze_default: column.freeze_default,
              align: column.align,
              default_width_px: column.default_width_px,
            }))
          : workingColumns;
      return {
        noteTypes,
        period,
        historicalSheet,
        protectedWorkingPeriodKeys,
        knownPeriodKeys,
        userPeriodDataCopySourcePeriods,
        filtersContract,
        handlerDisplayByUserId,
        userColumnsPeriodExtras,
        visibleCustomColumns,
        customColumnsCapability,
        toolbarCapabilities,
        columns,
        manualRowsPeriodSetup:
          period.selected_sheet_kind === 'historical' ? null : manualRowsPeriodSetup,
        manualRowValuesBySlotColumn:
          period.selected_sheet_kind === 'historical' ? null : manualRowValuesBySlotColumn,
      };
    })(),
  );

  const emptyPreviousPeriods: ClientOperationsReportingPreviousPeriods = {
    incomplete_count: 0,
    overdue_count: 0,
    periods: [],
  };
  const finishMaterialization = (
    shared: Awaited<typeof sharedInputsPromise>,
    builtRows: ClientOperationsRegistryRow[],
    reportingPreviousPeriods: ClientOperationsReportingPreviousPeriods = emptyPreviousPeriods,
    reportingOutstandingPaymentPeriods: PaymentsOutstandingPeriodFact[] = [],
    clientsNeedingSetup: ClientOperationsClientNeedingSetup[] = [],
  ): ClientOperationsRegistryPreSearchMaterialization => ({
    period: shared.period,
    historical_sheet: shared.historicalSheet ?? null,
    protected_working_period_keys: shared.protectedWorkingPeriodKeys ?? [],
    known_period_keys: shared.knownPeriodKeys,
    user_period_data_copy_source_periods: shared.userPeriodDataCopySourcePeriods,
    built_rows: builtRows,
    columns: shared.columns,
    note_types: shared.noteTypes,
    filters: shared.filtersContract,
    toolbar_capabilities: shared.toolbarCapabilities,
    custom_columns_capability: shared.customColumnsCapability,
    user_column_period_setup: shared.userColumnsPeriodExtras.user_column_period_setup,
    manual_rows_period_setup: shared.manualRowsPeriodSetup,
    columns_needing_legacy_baseline: shared.userColumnsPeriodExtras.columns_needing_legacy_baseline,
    manual_row_values_by_slot_column: shared.manualRowValuesBySlotColumn,
    reporting_previous_periods: reportingPreviousPeriods,
    reporting_outstanding_payment_periods: reportingOutstandingPaymentPeriods,
    handler_display_by_user_id: shared.handlerDisplayByUserId,
    visible_custom_columns: shared.visibleCustomColumns,
    stage_timings: stageTimings,
    materialized_at_ms: Date.now(),
    clients_needing_setup: clientsNeedingSetup,
  });

  const workStartPeriodKeyForKind = await officeWorkStartPromise;
  const maybeHistorical =
    resolveClientOperationsPeriodSheetKind({
      periodKey: selectedPeriodKey,
      workStartPeriodKey: workStartPeriodKeyForKind,
      protectedWorkingPeriodKeys: [],
    }) === 'historical';
  if (maybeHistorical) {
    const protectedWorkingPeriodKeysForKind = await protectedWorkingKeysPromise;
    if (
      resolveClientOperationsPeriodSheetKind({
        periodKey: selectedPeriodKey,
        workStartPeriodKey: workStartPeriodKeyForKind,
        protectedWorkingPeriodKeys: protectedWorkingPeriodKeysForKind,
      }) === 'historical'
    ) {
      const shared = await sharedInputsPromise;
      markStage('historical_sheet_skip_clients', bootMs);
      return finishMaterialization(shared, []);
    }
  }
  if (emptyAssignedScope) {
    const shared = await sharedInputsPromise;
    markStage('assigned_scope_empty', bootMs);
    return finishMaterialization(shared, []);
  }

  const setupMs = Date.now();
  if (scopedClientIds && scopedClientIds.length === 0) {
    return finishMaterialization(await sharedInputsPromise, []);
  }
  let activeClientsQuery = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id, created_at, is_archived, status, ended_at, business_opened_on')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .order('display_name', { ascending: true });
  if (scopedClientIds) {
    activeClientsQuery = activeClientsQuery.in('id', scopedClientIds);
  }
  const annualReportTaxYear = resolveAnnualReportTaxYearForOperationalPeriod(selectedPeriodKey);
  // Country Pack calendar only needs known periods + work start + protected keys — not user-column extras.
  const reportingCalendarBundleP = (async () => {
    if (reuseChrome) {
      const previousPeriodKeys = previousIncompletePeriodKeys({
        knownPeriodKeys: reuseChrome.knownPeriodKeys,
        selectedPeriodKey,
        workStartPeriodKey: reuseChrome.period.work_year?.work_start_period_key ?? null,
        protectedWorkingPeriodKeys: reuseChrome.protectedWorkingPeriodKeys,
      });
      const calendarDueByKey = await resolveReportingCalendarDueByKey({
        organizationId: orgId,
        selectedPeriodKey,
        previousPeriodKeys,
        preloadedRuleset: await reportingRulesetPromise,
      });
      return { previousPeriodKeys, calendarDueByKey };
    }
    const [[, , persistedPeriodKeys], workStartPeriodKey, protectedWorkingPeriodKeys, preloadedRuleset] =
      await Promise.all([
        bootPromise,
        officeWorkStartPromise,
        protectedWorkingKeysPromise,
        reportingRulesetPromise,
      ]);
    const workYearDraft = buildClientOperationsWorkYearChrome({
      knownPeriodKeys: persistedPeriodKeys,
      persistedPeriodKeys,
      selectedPeriodKey,
      defaultPeriodKey,
      workStartPeriodKey,
    });
    const knownPeriodKeys = workYearDraft.needs_work_start
      ? persistedPeriodKeys
      : buildAvailableOperationalPeriods({
          default_period_key: defaultPeriodKey,
          known_period_keys: persistedPeriodKeys,
        });
    const previousPeriodKeys = previousIncompletePeriodKeys({
      knownPeriodKeys,
      selectedPeriodKey,
      workStartPeriodKey,
      protectedWorkingPeriodKeys,
    });
    const calendarDueByKey = await resolveReportingCalendarDueByKey({
      organizationId: orgId,
      selectedPeriodKey,
      previousPeriodKeys,
      preloadedRuleset,
    });
    return { previousPeriodKeys, calendarDueByKey };
  })();
  const rpcFacts = await registryFactsPromise;
  if (rpcFacts) markStage('registry_facts_rpc', setupMs);
  else markStage('registry_facts_rpc_fallback', setupMs);
  const intakeUnreadByClient = await intakeUnreadPromise;
  const paymentFactsEarlyP =
    rpcFacts && rpcFacts.clients.length
      ? loadTaxObligationPaymentFactsForClients({
          organizationId: orgId,
          clientIds: rpcFacts.clients.map((c) => c.id),
        })
      : null;
  const startPhase1FacetInputs = (clientIds: string[] | null) => {
    let profilesQuery = supabaseAdmin
      .from('client_operational_profiles')
      .select(PROFILE_SELECT)
      .eq('organization_id', orgId);
    let taxQuery = supabaseAdmin
      .from('client_tax_settings')
      .select(
        'client_id, vat_due_type, vat_frequency, vat_type, income_tax_advance_enabled, income_tax_advance_frequency, income_tax_advance_handling, national_insurance_type, national_insurance_monthly_amount, national_insurance_standing_order_until, national_insurance_deductions_file_number, income_tax_deductions_enabled, income_tax_deductions_file_number, income_tax_deductions_frequency, income_tax_deductions_handling',
      )
      .eq('organization_id', orgId);
    if (clientIds) {
      profilesQuery = profilesQuery.in('client_id', clientIds);
      taxQuery = taxQuery.in('client_id', clientIds);
    }
    return Promise.all([
      profilesQuery,
      taxQuery,
      loadPeriodApplicabilitySnapshots({
        organizationId: orgId,
        operationalPeriodKey: selectedPeriodKey,
        clientIds,
      }),
      loadPeriodMaterialFacts({
        organizationId: orgId,
        operationalPeriodKey: selectedPeriodKey,
        clientIds,
      }),
      loadPayrollPeriodWorkflowState({
        organizationId: orgId,
        payrollPeriodKey,
        clientIds,
      }),
      loadManualCellStatusesForPeriod({
        organizationId: orgId,
        operationalPeriodKey: selectedPeriodKey,
        clientIds,
      }),
      loadGrantedFileAssigneesByClient(orgId, clientIds),
    ]);
  };
  const phase1EarlyPromise =
    rpcFacts || !(officeWidePhase1 || phase1EarlyIds)
      ? null
      : startPhase1FacetInputs(phase1EarlyIds);
  const niMonthSettingsEarlyPromise =
    rpcFacts || !(officeWidePhase1 || phase1EarlyIds)
      ? null
      : loadSelfEmployedNiMonthSettings({
          organizationId: orgId,
          clientIds: phase1EarlyIds,
          throughPeriodKey: selectedPeriodKey,
        });
  const activeClients = rpcFacts
    ? rpcFacts.clients
    : ((await timed('active_clients', setupMs, activeClientsQuery)).data as RegistryClientRow[] | null);

  const activeSafe = ((activeClients ?? []) as RegistryClientRow[]).filter((c) =>
    shouldIncludeArchivedClientInOperationalPeriodRegistry({
      is_current_or_default_period: selectedPeriodKey === defaultPeriodKey,
      is_archived: Boolean(c.is_archived),
      has_frozen_period_membership: false,
    }),
  );
  // Active registry is live non-archived clients only. Frozen period membership stays in the
  // database for history and does not re-attach archived clients to current or previous months.
  let safeClients: RegistryClientRow[] = activeSafe;

  // Created-after-period protection.
  safeClients = safeClients.filter((c) =>
    clientExistsInOperationalPeriod({
      client_created_at: c.created_at,
      operational_period_key: selectedPeriodKey,
    }),
  );

  if (safeClients.length === 0) {
    // Empty-client org still exposes five backend-owned manual slots (values may be empty),
    // unless a business filter is active (manual rows cannot match client business filters).
    return finishMaterialization(
      await sharedInputsPromise,
      [],
      emptyPreviousPeriods,
      [],
      [],
    );
  }

  const clientIds = safeClients.map((c) => c.id);
  const annualKpiClientIds = activeSafe.map((c) => c.id);
  const officeStatusFactsPromise =
    rpcFacts?.hasOfficeStatusColumns
      ? Promise.resolve(null)
      : rpcFacts
        ? timed(
            'office_status_facts',
            setupMs,
            loadClientOfficeStatusFacts(orgId, annualKpiClientIds),
          )
        : Promise.resolve(null);
  const officeInactivityPromise =
    rpcFacts && Array.isArray(rpcFacts.officeInactivityRows)
      ? Promise.resolve(null)
      : timed(
          'office_inactivity_intervals',
          setupMs,
          loadClientOfficeInactivityIntervals(orgId, annualKpiClientIds),
        );
  const businessOpenedOnPromise = activeSafe.some((c) => c.business_opened_on === undefined)
    ? timed('business_opened_on', setupMs, loadBusinessOpenedOnByClient(orgId, annualKpiClientIds))
    : Promise.resolve(new Map<string, string | null>());
  const deductionFileClosurePromise =
    rpcFacts && Array.isArray(rpcFacts.deductionFileClosureRows)
      ? Promise.resolve(null)
      : timed(
          'deduction_file_closure_intervals',
          setupMs,
          loadDeductionFileClosureIntervals({ organizationId: orgId, clientIds }),
        );
  const niMonthSettingsPromise = rpcFacts
    ? Promise.resolve(rpcFacts.niMonthSettingsByClient)
    : (niMonthSettingsEarlyPromise
    ?? loadSelfEmployedNiMonthSettings({
      organizationId: orgId,
      clientIds,
      throughPeriodKey: selectedPeriodKey,
    }));

  // Phase 1 — set-based inputs required to compute row filter facets (all clients).
  const phase1Ms = Date.now();
  const [
    { data: profiles },
    { data: taxSettingsRows },
    existingSnapshots,
    materialFacts,
    payrollWorkflowByClient,
    manualStatusesByClientColumn,
    grantedAssigneesByClient,
  ] = rpcFacts
    ? [
        { data: rpcFacts.profiles },
        { data: rpcFacts.taxSettingsRows },
        rpcFacts.snapshots,
        rpcFacts.materialFacts,
        rpcFacts.payrollWorkflowByClient,
        rpcFacts.manualStatusesByClientColumn,
        rpcFacts.grantedAssigneesByClient,
      ]
    : phase1EarlyPromise
    ? await phase1EarlyPromise
    : await startPhase1FacetInputs(clientIds);
  markStage('phase1_facet_inputs', phase1Ms);
  const profilesByClientId = new Map<string, Record<string, unknown>>();
  for (const p of (profiles ?? []) as unknown as Array<{ client_id: string }>) {
    profilesByClientId.set(p.client_id, p as Record<string, unknown>);
  }

  const taxByClient = new Map<
    string,
    {
      vat_due_type: string | null;
      vat_frequency: string | null;
      vat_type: string | null;
      income_tax_advance_enabled: boolean;
      income_tax_advance_frequency: string | null;
      income_tax_advance_handling: string | null;
      national_insurance_type: string | null;
      national_insurance_monthly_amount: number | null;
      national_insurance_standing_order_until: string | null;
      national_insurance_deductions_file_number: string | null;
      income_tax_deductions_enabled: boolean;
      income_tax_deductions_file_number: string | null;
      income_tax_deductions_frequency: string | null;
      income_tax_deductions_handling: string | null;
    }
  >();
  for (const t of (taxSettingsRows ?? []) as Array<{
    client_id: string;
    vat_due_type: string | null;
    vat_frequency: string | null;
    vat_type: string | null;
    income_tax_advance_enabled: boolean | null;
    income_tax_advance_frequency: string | null;
    income_tax_advance_handling?: string | null;
    national_insurance_type: string | null;
    national_insurance_monthly_amount: number | null;
    national_insurance_standing_order_until: string | null;
    national_insurance_deductions_file_number: string | null;
    income_tax_deductions_enabled: boolean | null;
    income_tax_deductions_file_number: string | null;
    income_tax_deductions_frequency: string | null;
    income_tax_deductions_handling?: string | null;
  }>) {
    taxByClient.set(t.client_id, {
      vat_due_type: t.vat_due_type,
      vat_frequency: t.vat_frequency,
      vat_type: t.vat_type,
      income_tax_advance_enabled: Boolean(t.income_tax_advance_enabled),
      income_tax_advance_frequency: t.income_tax_advance_frequency,
      income_tax_advance_handling: t.income_tax_advance_handling ?? null,
      national_insurance_type: t.national_insurance_type,
      national_insurance_monthly_amount: t.national_insurance_monthly_amount,
      national_insurance_standing_order_until: t.national_insurance_standing_order_until,
      national_insurance_deductions_file_number: t.national_insurance_deductions_file_number,
      income_tax_deductions_enabled: Boolean(t.income_tax_deductions_enabled),
      income_tax_deductions_file_number: t.income_tax_deductions_file_number,
      income_tax_deductions_frequency: t.income_tax_deductions_frequency,
      income_tax_deductions_handling: t.income_tax_deductions_handling ?? null,
    });
  }
  if (rpcFacts && taxByClient.size && !rpcFacts.hasIncomeTaxAdvanceHandling) {
    const { data: handlingRows, error: handlingError } = await supabaseAdmin
      .from('client_tax_settings')
      .select('client_id, income_tax_advance_handling')
      .eq('organization_id', orgId)
      .in('client_id', [...taxByClient.keys()]);
    if (!handlingError) {
      for (const row of (handlingRows ?? []) as Array<{
        client_id: string;
        income_tax_advance_handling: string | null;
      }>) {
        const existing = taxByClient.get(row.client_id);
        if (!existing) continue;
        existing.income_tax_advance_handling =
          row.income_tax_advance_handling ?? existing.income_tax_advance_handling;
      }
    }
  }

  const vatHandlingByClient = await loadVatHandlingRevisionsForClients(orgId, [...taxByClient.keys()]);

  const niMonthSettingsByClient = await niMonthSettingsPromise;

  // GET is read-only: existing snapshots only. Never invent historical applicability for archived clients — membership only via frozen snapshot/material.
  const snapshots = existingSnapshots;

  // Join the boot / custom-column chain that ran concurrently with clients → phase 1 → snapshots.
  const sharedInputs = await sharedInputsPromise;
  const { period, visibleCustomColumns, handlerDisplayByUserId } = sharedInputs;
  const customColumnKeys = new Set(visibleCustomColumns.map((c) => c.key));
  const paintableColumnKeys = [
    ...CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((c) => c.key).filter((key) =>
      isClientOperationsManualStatusPaintableColumnKey(key),
    ),
    ...visibleCustomColumns.map((c) => c.key),
  ];
  if (!period.work_year.needs_work_start) {
    period.available_periods = mergeSelectedPeriodIntoAvailablePeriods({
      availablePeriods: period.available_periods,
      selectedPeriodKey,
    });
  }

  // Early membership + filter facets (before expensive presentation loads).
  // Registry membership != cell applicability — shouldEmitOperationalPeriodRegistryRow owns row visibility.
  const deductionFileClosureByClient: DeductionFileClosureByClient =
    rpcFacts && Array.isArray(rpcFacts.deductionFileClosureRows)
      ? (() => {
          const byId: DeductionFileClosureByClient = new Map();
          for (const row of rpcFacts.deductionFileClosureRows) {
            if (!isDeductionFileKind(row.file_kind)) continue;
            const current = byId.get(row.client_id) ?? {
              income_tax_deductions: [],
              national_insurance_deductions: [],
            };
            current[row.file_kind].push({
              from_period_key: row.from_period_key,
              to_period_key: row.to_period_key,
            });
            byId.set(row.client_id, current);
          }
          return byId;
        })()
      : ((await deductionFileClosurePromise) ?? new Map());
  const facetBuildMs = Date.now();
  type FacetSeed = {
    client: (typeof safeClients)[number];
    filter_facets: ClientOperationsRegistryRowFilterFacets;
    hasPayroll: boolean;
    vatApplicable: boolean;
    advanceDue: boolean;
    niConfigured: boolean;
    niDeductionsConfigured: boolean;
    incomeTaxDeductionsDue: boolean;
    incomeTaxDeductionsConfigured: boolean;
    materialBroughtCell: ReturnType<typeof resolveMaterialBroughtForPeriod>;
    incomeTaxAdvanceCell: ReturnType<typeof resolveIncomeTaxAdvanceMaterialForPeriod>;
    payrollCell: ReturnType<typeof resolvePayrollMaterialForPeriod>;
    obligation: RegistryObligationSemantics;
  };
  const facetSeeds: FacetSeed[] = [];
  const clientsNeedingSetup: ClientOperationsClientNeedingSetup[] = [];
  for (const c of safeClients) {
    const setupProfile = profilesByClientId.get(c.id);
    const setupTax = taxByClient.get(c.id);
    const setupGap = clientReportingSetupGaps({
      business_type: (setupProfile?.business_type as string | null) ?? null,
      vat_type: setupTax?.vat_type ?? null,
      vat_frequency: setupTax?.vat_frequency ?? null,
      vat_due_type: setupTax?.vat_due_type ?? null,
      vat_handling: vatHandlingForClientPeriod(vatHandlingByClient, c.id, selectedPeriodKey),
      income_tax_advance_enabled: setupTax?.income_tax_advance_enabled ?? null,
      income_tax_advance_frequency: setupTax?.income_tax_advance_frequency ?? null,
      income_tax_advance_handling: setupTax?.income_tax_advance_handling ?? null,
      income_tax_advance_profile_status: (setupProfile?.income_tax_advance_status as string | null) ?? null,
      national_insurance_type: setupTax?.national_insurance_type ?? null,
    });
    if (setupGap.missing.length > 0) {
      clientsNeedingSetup.push(
        buildClientNeedingSetup({
          client_id: c.id,
          display_name: c.display_name,
          gap: setupGap,
        }),
      );
    }
    const snapshot = snapshots.get(c.id);
    const hasMaterialMembership = materialFacts.has(c.id);
    if (
      !shouldEmitOperationalPeriodRegistryRow({
        is_archived: Boolean(c.is_archived),
        has_applicability_snapshot: Boolean(snapshot),
        has_material_fact: hasMaterialMembership,
        snapshot_row_visible: snapshot?.row_visible ?? null,
      })
    ) {
      continue;
    }
    const p = profilesByClientId.get(c.id);
    const tax = taxByClient.get(c.id);
    // Current/open period: live tax is canonical (empty pre-setup snapshot must not shadow).
    // Later months and unpinned historical periods use the same live tax.
    // Only a historical period with pinned inputs keeps frozen configuration.
    // Due is recomputed from that source's frequency — never snapshot.*_applicable.
    const obligation = resolveRegistryObligationSemantics({
      periodKey: selectedPeriodKey,
      openPeriodKey: defaultPeriodKey,
      vatHandling: vatHandlingForClientPeriod(vatHandlingByClient, c.id, selectedPeriodKey),
      business_type: (p?.business_type as string | null) ?? null,
      live: {
        vat_type: tax?.vat_type ?? null,
        vat_frequency: tax?.vat_frequency ?? null,
        payroll_flag: (p?.payroll_flag as boolean | null) ?? null,
        income_tax_advance_enabled: tax?.income_tax_advance_enabled ?? null,
        income_tax_advance_frequency: tax?.income_tax_advance_frequency ?? null,
        income_tax_advance_handling: tax?.income_tax_advance_handling ?? null,
        income_tax_deductions_enabled: tax?.income_tax_deductions_enabled ?? null,
        income_tax_deductions_file_number: tax?.income_tax_deductions_file_number ?? null,
        income_tax_deductions_frequency: tax?.income_tax_deductions_frequency ?? null,
        income_tax_deductions_handling: tax?.income_tax_deductions_handling ?? null,
        national_insurance_type: tax?.national_insurance_type ?? null,
        national_insurance_monthly_amount: tax?.national_insurance_monthly_amount ?? null,
        national_insurance_deductions_file_number:
          tax?.national_insurance_deductions_file_number ?? null,
      },
      snapshot,
    });
    const itdClosed = deductionFileClosedForPeriod(
      selectedPeriodKey,
      deductionFileClosureForClient(deductionFileClosureByClient, c.id, 'income_tax_deductions'),
    );
    const niDedClosed = deductionFileClosedForPeriod(
      selectedPeriodKey,
      deductionFileClosureForClient(
        deductionFileClosureByClient,
        c.id,
        'national_insurance_deductions',
      ),
    );
    const vatConfigured = obligation.vat.configured;
    const vatDue = obligation.vat.due;
    const vatApplicable = vatDue;
    const hasPayroll = resolvePayrollApplicabilityWithDeductionFileClosure({
      income_tax_deductions_file_number: tax?.income_tax_deductions_file_number ?? null,
      national_insurance_deductions_file_number:
        tax?.national_insurance_deductions_file_number ?? null,
      incomeTaxDeductionsClosed: itdClosed,
      nationalInsuranceDeductionsClosed: niDedClosed,
    });
    const payrollConfigured = hasPayroll;
    const advanceConfigured = obligation.income_tax_advance.configured;
    const advanceDue = obligation.income_tax_advance.due;
    const niConfigured = obligation.national_insurance.configured;
    const niDeductionsConfigured = obligation.national_insurance_deductions.configured;
    const periodFact = materialFacts.get(c.id);
    const periodicVat = obligation.vat.vat_type !== 'patur';
    const materialBroughtCell = resolveMaterialBroughtForPeriod({
      period_fact: periodFact?.material_brought,
      has_period_fact: materialFacts.has(c.id),
      legacy_profile_flag: (p?.material_brought_flag as boolean | null) ?? null,
      operational_period_key: selectedPeriodKey,
      default_period_key: defaultPeriodKey,
      vat_configured: periodicVat && vatConfigured,
      vat_due: periodicVat && vatDue,
      handling: obligation.vat.handling,
    });
    const incomeTaxAdvanceCell = resolveIncomeTaxAdvanceMaterialForPeriod({
      period_fact: periodFact?.income_tax_advance_material_brought,
      has_period_fact: materialFacts.has(c.id),
      legacy_profile_flag: null,
      operational_period_key: selectedPeriodKey,
      default_period_key: defaultPeriodKey,
      advance_configured: advanceConfigured,
      advance_due: advanceDue,
      handling: obligation.income_tax_advance.handling,
    });
    const payrollCell = resolvePayrollMaterialForPeriod({
      payroll_configured: payrollConfigured,
      payroll_due: hasPayroll,
      salary_data_received: payrollWorkflowByClient.get(c.id)?.salary_data_received,
    });
    const incomeTaxDeductionsDue = obligation.income_tax_deductions.due && !itdClosed;
    const incomeTaxDeductionsConfigured = obligation.income_tax_deductions.configured && !itdClosed;
    const material_cells = buildMaterialCells({
      vat: materialBroughtCell,
      income_tax_advance: incomeTaxAdvanceCell,
      payroll: payrollCell,
    });
    const period_applicability = {
      vat_applicable: vatApplicable,
      payroll_applicable: hasPayroll,
      income_tax_advance_applicable: advanceDue,
      income_tax_advance_handling: obligation.income_tax_advance.handling,
      income_tax_deductions_applicable: incomeTaxDeductionsDue,
      national_insurance_applicable: niConfigured,
      national_insurance_deductions_applicable: niDeductionsConfigured && !niDedClosed,
      row_visible: snapshot?.row_visible ?? true,
    };
    const manual_cell_statuses = buildManualStatusCapabilitiesForRow({
      clientId: c.id,
      columnKeys: paintableColumnKeys,
      customColumnKeys,
      statuses: manualStatusesByClientColumn,
      materialSquareCount: countMaterialOperationalSquares({
        vatApplicable: materialBroughtCell.configured,
        incomeTaxAdvanceApplicable: incomeTaxAdvanceCell.configured,
        payrollApplicable: payrollCell.configured,
      }),
      niDeductionsSquareCount: 0,
      incomeTaxDeductionsSquareCount: incomeTaxDeductionsConfigured ? 1 : 0,
    });
    const advanceEnabledForFacet = obligation.income_tax_advance.enabled;
    const advanceFrequencyForFacet = obligation.income_tax_advance.frequency;
    const vatTypeForFacet = obligation.vat.vat_type;
    const vatFrequencyForFacet = obligation.vat.vat_frequency;
    const itdFrequencyForFacet = obligation.income_tax_deductions.frequency;
    const filter_facets = buildClientOperationsRegistryRowFilterFacets({
      period_applicability,
      manual_cell_statuses,
      material_cells,
      payroll_applicable: hasPayroll,
      business_type: (p?.business_type as string | null) ?? null,
      assigned_handler_user_id: (p?.assigned_handler_user_id as string | null) ?? null,
      income_tax_advance_profile_status: (p?.income_tax_advance_status as string | null) ?? null,
      income_tax_advance_enabled: advanceEnabledForFacet,
      income_tax_advance_frequency: advanceFrequencyForFacet,
      vat_type: vatTypeForFacet,
      vat_frequency: vatFrequencyForFacet,
      income_tax_deductions_configured: incomeTaxDeductionsConfigured,
      income_tax_deductions_frequency: itdFrequencyForFacet,
    });
    facetSeeds.push({
      client: c,
      filter_facets,
      hasPayroll,
      vatApplicable,
      advanceDue,
      niConfigured,
      niDeductionsConfigured,
      incomeTaxDeductionsDue,
      incomeTaxDeductionsConfigured,
      materialBroughtCell,
      incomeTaxAdvanceCell,
      payrollCell,
      obligation,
    });
  }
  markStage('facet_build_and_early_filter', facetBuildMs);

  const matchingClientIds = facetSeeds.map((s) => s.client.id);
  const matchingIdSet = new Set(matchingClientIds);
  const niDeductionsConfiguredClientIds = facetSeeds
    .filter((s) => s.niDeductionsConfigured)
    .map((s) => s.client.id);
  const previousPeriodKeys = previousIncompletePeriodKeys({
    knownPeriodKeys: sharedInputs.knownPeriodKeys,
    selectedPeriodKey,
    workStartPeriodKey: sharedInputs.period.work_year.work_start_period_key,
    protectedWorkingPeriodKeys: sharedInputs.protectedWorkingPeriodKeys,
  });
  const presentationFromRpc = Boolean(rpcFacts?.hasPresentationFacts);
  const paymentFactsP =
    paymentFactsEarlyP ??
    (presentationFromRpc && matchingClientIds.length
      ? loadTaxObligationPaymentFactsForClients({
          organizationId: orgId,
          clientIds: matchingClientIds,
        })
      : null);
  const dateRevisionsP =
    presentationFromRpc && matchingClientIds.length && rpcFacts
      ? loadAnnualDateRevisionsForClients({
          organizationId: orgId,
          clientIds: matchingClientIds,
          instanceIds: [...rpcFacts.annualYearInstancesByClient.entries()]
            .filter(([clientId]) => matchingIdSet.has(clientId))
            .flatMap(([, rows]) => rows.map((row) => row.id)),
          preloadedTableRows: rpcFacts.dateRevisions,
        })
      : null;

  // Phase 2 — presentation bags from RPC 239/244 when present; otherwise existing set-based loaders.
  const phase2Ms = Date.now();
  let notesByClient: Awaited<ReturnType<typeof loadNotesAggregatesByClient>>;
  let customValuesByClientAndColumn: Awaited<ReturnType<typeof loadPeriodCustomColumnValues>>;
  let incomeTaxDeductionsReportedByClient: Awaited<ReturnType<typeof loadIncomeTaxDeductionsPeriodReported>>;
  let annualReportInstancesByClient: Awaited<ReturnType<typeof loadAnnualReportYearInstancesForClients>>;
  let capitalInstancesByClient: Awaited<ReturnType<typeof loadCapitalDeclarationInstancesForClients>>;
  let niDeductionsPeriodFlagsByClient: Awaited<ReturnType<typeof loadNiDeductionsPeriodFlagsForClients>>;
  let niDeductions126FactsByClient: Awaited<ReturnType<typeof loadNiDeductions126CycleFactsForClients>>;
  let earliestNiDeductionsApplicableByClient: Awaited<
    ReturnType<typeof loadEarliestNiDeductionsApplicablePeriodKeysForClients>
  >;
  let reportingDashboardLoad: ReportingDashboardLoad;
  let capitalKpiInstances: Awaited<ReturnType<typeof loadCapitalDeclarationKpiInstances>>;
  let annualAndCapitalSubmissionFacts: Awaited<ReturnType<typeof loadAnnualSubmissionFactsForClients>>;
  let filingEvidenceByClient: Awaited<ReturnType<typeof loadClientOperationsFilingEvidenceByClient>>;
  let submissionFileMapFromRpc: Awaited<ReturnType<typeof loadAnnualSubmissionFilesForSubmissions>> | null =
    null;

  if (!matchingClientIds.length) {
    notesByClient = new Map();
    customValuesByClientAndColumn = new Map();
    incomeTaxDeductionsReportedByClient = new Map();
    annualReportInstancesByClient = new Map();
    capitalInstancesByClient = new Map();
    niDeductionsPeriodFlagsByClient = new Map();
    niDeductions126FactsByClient = new Map();
    earliestNiDeductionsApplicableByClient = new Map();
    capitalKpiInstances = [];
    annualAndCapitalSubmissionFacts = annualKpiClientIds.length
      ? await loadAnnualSubmissionFactsForClients({
          organizationId: orgId,
          clientIds: annualKpiClientIds,
        })
      : [];
    filingEvidenceByClient = new Map();
    reportingDashboardLoad = await loadClientOperationsReportingDashboardInputs({
      organizationId: orgId,
      clientIds: [],
      selectedPeriodKey,
      previousPeriodKeys: [],
      knownWorkingPeriodKeys: sharedInputs.knownPeriodKeys,
    });
  } else if (presentationFromRpc && rpcFacts) {
    notesByClient = rpcFacts.hasNoteTypeCodes
      ? rpcFacts.notesByClient
      : await loadNotesAggregatesByClient(orgId, matchingClientIds);
    customValuesByClientAndColumn = projectPeriodCustomColumnValues({
      selectedPeriodKey,
      clientIds: matchingClientIds,
      columns: visibleCustomColumns,
      rows: rpcFacts.customColumnPeriodValueRows,
    });
    incomeTaxDeductionsReportedByClient = new Map();
    for (const row of rpcFacts.itdPeriodRows) {
      if (row.period_key !== selectedPeriodKey || !matchingIdSet.has(row.client_id)) continue;
      incomeTaxDeductionsReportedByClient.set(row.client_id, row.reported);
    }
    annualReportInstancesByClient = new Map();
    for (const [clientId, rows] of rpcFacts.annualYearInstancesByClient) {
      if (!matchingIdSet.has(clientId)) continue;
      const filtered = rows.filter((row) => row.tax_year === annualReportTaxYear || row.status === 'open');
      if (filtered.length) annualReportInstancesByClient.set(clientId, filtered);
    }
    capitalInstancesByClient = new Map();
    for (const [clientId, rows] of rpcFacts.capitalInstancesByClient) {
      if (!matchingIdSet.has(clientId)) continue;
      capitalInstancesByClient.set(clientId, rows);
    }
    niDeductionsPeriodFlagsByClient = new Map();
    for (const row of rpcFacts.niPeriodRows) {
      if (row.period_key !== selectedPeriodKey || !matchingIdSet.has(row.client_id)) continue;
      niDeductionsPeriodFlagsByClient.set(row.client_id, {
        reported_102: row.reported_102,
        reported_100: row.reported_100,
        paid: row.paid,
        payroll_in_progress: row.payroll_in_progress,
        reminder_suppressed: row.reminder_suppressed,
        not_relevant: row.not_relevant,
        auto_reminder_last_shown_at: row.auto_reminder_last_shown_at,
        all_completed_at: row.all_completed_at,
      });
    }
    niDeductions126FactsByClient = new Map();
    for (const clientId of niDeductionsConfiguredClientIds) {
      const cycles = rpcFacts.ni126ByClient.get(clientId);
      if (cycles?.length) niDeductions126FactsByClient.set(clientId, cycles);
    }
    earliestNiDeductionsApplicableByClient = new Map();
    const niDeductionsConfiguredClientIdSet = new Set(niDeductionsConfiguredClientIds);
    for (const row of rpcFacts.snapshotsHistory) {
      if (!niDeductionsConfiguredClientIdSet.has(row.client_id)) continue;
      if (!row.national_insurance_deductions_applicable) continue;
      const key = String(row.operational_period_key ?? '').trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) continue;
      const existing = earliestNiDeductionsApplicableByClient.get(row.client_id);
      if (!existing || key < existing) earliestNiDeductionsApplicableByClient.set(row.client_id, key);
    }
    capitalKpiInstances = [];
    for (const [clientId, rows] of capitalInstancesByClient) {
      for (const row of rows) {
        capitalKpiInstances.push({
          client_id: clientId,
          status: row.status,
          operational_target_date: row.operational_target_date,
        });
      }
    }
    annualAndCapitalSubmissionFacts = rpcFacts.annualSubmissions;
    filingEvidenceByClient = rpcFacts.filingEvidenceByClient;
    submissionFileMapFromRpc = rpcFacts.submissionFileMap;
    const [calendarDueByKey, paymentFactsByClient] = await Promise.all([
      reportingCalendarBundleP.then((bundle) => bundle.calendarDueByKey),
      paymentFactsP ?? Promise.resolve(new Map()),
    ]);
    reportingDashboardLoad = await loadClientOperationsReportingDashboardInputs({
      organizationId: orgId,
      clientIds: matchingClientIds,
      selectedPeriodKey,
      previousPeriodKeys,
      knownWorkingPeriodKeys: sharedInputs.knownPeriodKeys,
      preloaded: {
        obligationRows: rpcFacts.obligationRows,
        previousSnapshots: rpcFacts.snapshotsHistory,
        itdRows: rpcFacts.itdPeriodRows,
        niRows: rpcFacts.niPeriodRows,
        calendarDueByKey,
        paymentFactsByClient,
      },
    });
  } else {
    [
      notesByClient,
      customValuesByClientAndColumn,
      incomeTaxDeductionsReportedByClient,
      annualReportInstancesByClient,
      capitalInstancesByClient,
      niDeductionsPeriodFlagsByClient,
      niDeductions126FactsByClient,
      earliestNiDeductionsApplicableByClient,
      reportingDashboardLoad,
      capitalKpiInstances,
      annualAndCapitalSubmissionFacts,
      filingEvidenceByClient,
    ] = await Promise.all([
      loadNotesAggregatesByClient(orgId, matchingClientIds),
      loadPeriodCustomColumnValues(
        orgId,
        selectedPeriodKey,
        matchingClientIds,
        visibleCustomColumns,
      ),
      loadIncomeTaxDeductionsPeriodReported({
        organizationId: orgId,
        operationalPeriodKey: selectedPeriodKey,
        clientIds: matchingClientIds,
      }),
      loadAnnualReportYearInstancesForClients({
        organizationId: orgId,
        clientIds: matchingClientIds,
        taxYear: annualReportTaxYear,
      }),
      loadCapitalDeclarationInstancesForClients({
        organizationId: orgId,
        clientIds: matchingClientIds,
      }),
      loadNiDeductionsPeriodFlagsForClients({
        organizationId: orgId,
        clientIds: matchingClientIds,
        operationalPeriodKey: selectedPeriodKey,
      }),
      loadNiDeductions126CycleFactsForClients({
        organizationId: orgId,
        clientIds: niDeductionsConfiguredClientIds,
      }),
      loadEarliestNiDeductionsApplicablePeriodKeysForClients({
        organizationId: orgId,
        clientIds: niDeductionsConfiguredClientIds,
      }),
      reportingCalendarBundleP.then((bundle) =>
        loadClientOperationsReportingDashboardInputs({
          organizationId: orgId,
          clientIds: matchingClientIds,
          selectedPeriodKey,
          previousPeriodKeys,
          knownWorkingPeriodKeys: sharedInputs.knownPeriodKeys,
          preloaded: { calendarDueByKey: bundle.calendarDueByKey },
        }),
      ),
      loadCapitalDeclarationKpiInstances({
        organizationId: orgId,
        clientIds: matchingClientIds,
      }),
      loadAnnualSubmissionFactsForClients({
        organizationId: orgId,
        clientIds: annualKpiClientIds.length ? annualKpiClientIds : matchingClientIds,
      }),
      loadClientOperationsFilingEvidenceByClient({
        organizationId: orgId,
        clientIds: matchingClientIds,
      }),
    ]);
  }
  markStage('phase2_presentation_loads', phase2Ms);
  const annualSubmissionFacts = annualAndCapitalSubmissionFacts.filter(
    (row) => row.tab_scope !== 'capital_declaration',
  );
  const capitalSubmissionFacts = annualAndCapitalSubmissionFacts.filter(
    (row) => row.tab_scope === 'capital_declaration',
  );
  const vatDueMs = Date.now();
  const vatDueDisplayByClient = new Map<string, string | null>();
  for (const [clientId, tax] of taxByClient) {
    vatDueDisplayByClient.set(
      clientId,
      vatDueDisplayHeFromCalendarDueMap({
        selectedPeriodKey,
        vat_type: tax.vat_type,
        vat_due_type: tax.vat_due_type,
        vat_frequency: tax.vat_frequency,
        calendarDueByKey: reportingDashboardLoad.calendarDueByKey,
      }),
    );
  }
  markStage('vat_due_display', vatDueMs);

  const annualSubmissionsByClientId = new Map<string, typeof annualSubmissionFacts>();
  const annualSubmissionsByClient = new Set<string>();
  const annualKpiSubmittedByClient = new Set<string>();
  const annualKpiSubmittedPairs: Array<{ client_id: string; tax_year: number }> = [];
  for (const row of annualSubmissionFacts) {
    const list = annualSubmissionsByClientId.get(row.client_id) ?? [];
    list.push(row);
    annualSubmissionsByClientId.set(row.client_id, list);
    if (row.tax_year === annualReportTaxYear && row.submitted_on) {
      annualSubmissionsByClient.add(row.client_id);
    }
    if (row.submitted_on) {
      annualKpiSubmittedPairs.push({ client_id: row.client_id, tax_year: row.tax_year });
      if (row.tax_year === annualKpiTaxYear) annualKpiSubmittedByClient.add(row.client_id);
    }
  }
  const capitalSubmittedOnByInstanceId = new Map<string, string>();
  const capitalFilingConfirmedAtByInstanceId = new Map<string, string>();
  const capitalFiledPeriodByInstanceId = new Map<string, string>();
  const capitalSubmissionIdByInstanceId = new Map<string, string>();
  for (const row of capitalSubmissionFacts) {
    if (!row.capital_declaration_instance_id) continue;
    if (row.submitted_on && !capitalSubmittedOnByInstanceId.has(row.capital_declaration_instance_id)) {
      capitalSubmittedOnByInstanceId.set(row.capital_declaration_instance_id, row.submitted_on);
      capitalSubmissionIdByInstanceId.set(row.capital_declaration_instance_id, row.id);
    }
    if (row.created_at && !capitalFilingConfirmedAtByInstanceId.has(row.capital_declaration_instance_id)) {
      capitalFilingConfirmedAtByInstanceId.set(row.capital_declaration_instance_id, row.created_at);
    }
    if (
      row.filed_in_operational_period_key &&
      !capitalFiledPeriodByInstanceId.has(row.capital_declaration_instance_id)
    ) {
      capitalFiledPeriodByInstanceId.set(
        row.capital_declaration_instance_id,
        row.filed_in_operational_period_key,
      );
    }
  }
  const [dateRevisionsByInstanceId, submissionFileMap] = await Promise.all([
    dateRevisionsP ??
      (matchingClientIds.length
        ? loadAnnualDateRevisionsForClients({
            organizationId: orgId,
            clientIds: matchingClientIds,
            instanceIds: [...annualReportInstancesByClient.values()].flatMap((rows) =>
              rows.map((row) => row.id),
            ),
          })
        : Promise.resolve(new Map())),
    submissionFileMapFromRpc
      ? Promise.resolve(submissionFileMapFromRpc)
      : loadAnnualSubmissionFilesForSubmissions({
      organizationId: orgId,
      submissionIds: [
        ...annualSubmissionFacts.map((row) => row.id),
        ...capitalSubmissionFacts.map((row) => row.id),
      ],
    }),
  ]);
  const capitalFilesByInstanceId = new Map<string, NonNullable<ReturnType<typeof submissionFileMap.get>>>();
  for (const [instanceId, submissionId] of capitalSubmissionIdByInstanceId) {
    capitalFilesByInstanceId.set(instanceId, submissionFileMap.get(submissionId) ?? []);
  }
  const annualReportCells = projectAnnualReportCells({
    clientIds: matchingClientIds,
    taxYear: annualReportTaxYear,
    operationalPeriodKey: selectedPeriodKey,
    instancesByClientId: annualReportInstancesByClient,
    canEdit: canEditRegistry,
    submissionsByClientId: annualSubmissionsByClientId,
    filesBySubmissionId: submissionFileMap,
    dateRevisionsByInstanceId,
  });
  const capitalDeclarationCells = projectCapitalDeclarationCells({
    clientIds: matchingClientIds,
    operationalPeriodKey: selectedPeriodKey,
    instancesByClientId: capitalInstancesByClient,
    canEdit: canEditRegistry,
    submittedOnByInstanceId: capitalSubmittedOnByInstanceId,
    filingConfirmedAtByInstanceId: capitalFilingConfirmedAtByInstanceId,
    filedPeriodKeyByInstanceId: capitalFiledPeriodByInstanceId,
    filesByInstanceId: capitalFilesByInstanceId,
  });
  const capitalOpenByClient = new Map<string, { operational_target_date: string | null; status: string }>();
  const capitalCompletedByClient = new Map<
    string,
    Array<{ operational_target_date: string | null; status: string }>
  >();
  for (const inst of capitalKpiInstances) {
    if (inst.status === 'open') {
      capitalOpenByClient.set(inst.client_id, inst);
    } else if (inst.status === 'completed') {
      const list = capitalCompletedByClient.get(inst.client_id) ?? [];
      list.push(inst);
      capitalCompletedByClient.set(inst.client_id, list);
    }
  }

  const presentationMs = Date.now();
  const businessOpenedOnByClient = await businessOpenedOnPromise;
  const officeStatusById =
    rpcFacts?.hasOfficeStatusColumns
      ? new Map(
          rpcFacts.clients.map((c) => [
            c.id,
            { status: c.status ?? null, ended_at: c.ended_at ?? null } satisfies ClientOfficeStatusFact,
          ]),
        )
      : ((await officeStatusFactsPromise) ?? new Map<string, ClientOfficeStatusFact>());
  const officeInactivityById =
    rpcFacts && Array.isArray(rpcFacts.officeInactivityRows)
      ? (() => {
          const byId = new Map<string, OfficeInactivityInterval[]>();
          for (const row of rpcFacts.officeInactivityRows) {
            const list = byId.get(row.client_id) ?? [];
            list.push({ from_period_key: row.from_period_key, to_period_key: row.to_period_key });
            byId.set(row.client_id, list);
          }
          return byId;
        })()
      : ((await officeInactivityPromise) ?? new Map<string, OfficeInactivityInterval[]>());
  const builtRows: ClientOperationsRegistryRow[] = facetSeeds.flatMap((seed) => {
    const c = seed.client;
    const officeStatus = officeStatusById.get(c.id);
    const inactivityIntervals = officeInactivityById.get(c.id) ?? [];
    if (!matchingIdSet.has(c.id)) return [];
    const snapshot = snapshots.get(c.id);
    const p = profilesByClientId.get(c.id);
    const noteAgg = buildNotesCellDisplayHe(notesByClient.get(c.id) ?? [], selectedPeriodKey);
    const tax = taxByClient.get(c.id);
    const bt = (p?.business_type as string | null) ?? null;
    const vatTypeForDisplay = seed.obligation.vat.vat_type;
    const vatFrequencyForDisplay = seed.obligation.vat.vat_frequency;
    const vat_due_registry_display_he = tax
      ? vatDueDisplayByClient.get(c.id) ?? null
      : null;
    const vatFromTax = computeVatRegistryColumnDisplayHe(
      bt,
      vatTypeForDisplay,
      vatFrequencyForDisplay,
    );
    const niFromTax = tax
      ? formatNationalInsuranceRegistryDisplayHe(tax.national_insurance_type, tax.national_insurance_monthly_amount)
      : null;
    const incomeDedProfile = (p?.income_tax_deductions_status as string | null) ?? null;
    const niDedFromTax =
      tax != null
        ? computeNationalInsuranceDeductionsRegistryDisplayHe(
            {
              income_tax_deductions_enabled: tax.income_tax_deductions_enabled,
              income_tax_deductions_file_number: tax.income_tax_deductions_file_number,
              income_tax_deductions_frequency: tax.income_tax_deductions_frequency,
              income_tax_deductions_handling: tax.income_tax_deductions_handling,
            },
            incomeDedProfile
          )
        : computeNationalInsuranceDeductionsRegistryDisplayHe(null, incomeDedProfile);
    const {
      hasPayroll,
      vatApplicable,
      advanceDue,
      niConfigured,
      niDeductionsConfigured,
      materialBroughtCell,
      incomeTaxAdvanceCell,
      payrollCell,
    } = seed;
    const material_brought_flag = materialBroughtCell.applicable ? materialBroughtCell.value : null;
    const payroll_flag: boolean | null = hasPayroll ? true : null;
    const annual_report_cell = annualReportCells.get(c.id) ?? {
      applicable: true,
      editable: canEditRegistry,
      tax_year: annualReportTaxYear,
      instance_id: null,
      operational_target_date: null,
      visible_date: null,
      filing: {
        square_chrome: 'empty',
        tab_tax_year: annualReportTaxYear,
        filed_for_tab_tax_year: false,
        tab_submitted_on: null,
        can_open_modal: canEditRegistry,
        other_year_confirm_required_code: 'ANNUAL_OTHER_TAX_YEAR_CONFIRM_REQUIRED',
        modal: {
          title_key: 'clientOperations.registry.reporting.annualCapital.annualTitle',
          confirm_key: 'clientOperations.registry.reporting.annualCapital.filedAction',
          cancel_key: 'clientOperations.registry.reporting.filing.cancel',
          client_label_key: 'clientOperations.registry.reporting.filing.client',
          tax_year_label_key: 'clientOperations.annual.taxYear',
          filed_on_label_key: 'clientOperations.registry.reporting.filing.filedOn',
          form_1301_label_key: 'clientOperations.registry.reporting.annualCapital.form1301',
          additional_files_label_key: 'clientOperations.registry.reporting.annualCapital.additionalFiles',
          tax_year: annualReportTaxYear,
          tax_year_options: [{ tax_year: annualReportTaxYear, is_tab_year: true, already_filed: false, submitted_on: null }],
          submitted_on: null,
          files: [],
        },
      },
    };
    const capital_declaration_cell = capitalDeclarationCells.get(c.id) ?? {
      applicable: true,
      editable: canEditRegistry,
      instance_id: null,
      tax_year: null,
      operational_target_date: null,
      visible_date: null,
      sequence_no: null,
      instance_status: null,
      assignment_state: 'unassigned' as const,
      allowed_actions: {
        can_set_date: canEditRegistry,
        can_open_modal: canEditRegistry,
        can_file: canEditRegistry,
        can_open_new: false,
      },
      can_open: false,
      filing: {
        square_chrome: 'empty',
        square_visible: true,
        instance_id: null,
        sequence_no: null,
        filed: false,
        submitted_on: null,
        operational_target_date: null,
        can_open_modal: canEditRegistry,
        modal: {
          title_key: 'clientOperations.registry.reporting.annualCapital.capitalTitle',
          confirm_key: 'clientOperations.registry.reporting.annualCapital.filedAction',
          cancel_key: 'clientOperations.registry.reporting.filing.cancel',
          client_label_key: 'clientOperations.registry.reporting.filing.client',
          due_date_label_key: 'clientOperations.registry.reporting.annualCapital.dueDate',
          filed_on_label_key: 'clientOperations.registry.reporting.filing.filedOn',
          files_label_key: 'clientOperations.registry.reporting.annualCapital.additionalFiles',
          instance_id: null,
          sequence_no: null,
          operational_target_date: null,
          submitted_on: null,
          files: [],
        },
      },
    };
    // NI deductions: configured (= file) is due every month when configured (no separate cadence).
    const niDedClosureIntervals = deductionFileClosureForClient(
      deductionFileClosureByClient,
      c.id,
      'national_insurance_deductions',
    );
    const niDedClosedThisPeriod = deductionFileClosedForPeriod(
      selectedPeriodKey,
      niDedClosureIntervals,
    );
    let national_insurance_deductions_cell = buildNiDeductionsRegistryCellForClient({
      configured: niDeductionsConfigured,
      due: niDeductionsConfigured && !niDedClosedThisPeriod,
      periodFlags: niDeductionsPeriodFlagsByClient.get(c.id),
      cycleFacts: niDeductions126FactsByClient.get(c.id),
      operationalPeriodKey: selectedPeriodKey,
      earliestApplicablePeriodKey: earliestNiDeductionsApplicableByClient.get(c.id) ?? null,
    });
    if (niDedClosedThisPeriod && niDeductionsConfigured) {
      const outstanding126 = filterDerivedNiDeductions126CyclesForClosure(
        resolveOutstandingNiDeductions126Cycles({
          operationalPeriodKey: selectedPeriodKey,
          storedFacts: niDeductions126FactsByClient.get(c.id) ?? [],
          earliestApplicablePeriodKey: earliestNiDeductionsApplicableByClient.get(c.id) ?? null,
        }),
        niDedClosureIntervals,
      );
      const keep126 = niDeductions126RemainsAfterFileClosure({
        filePresent: niDeductionsConfigured,
        closedThisPeriod: true,
        periodKey: selectedPeriodKey,
        lastActivePeriodKey: latestActiveDeductionFilePeriodKey(
          selectedPeriodKey,
          niDedClosureIntervals,
        ),
        outstanding126Count: outstanding126.length,
      });
      national_insurance_deductions_cell = applyNiDeductionsFileClosureCell({
        cell: national_insurance_deductions_cell,
        closedThisPeriod: true,
        keep126,
        outstanding126Count: outstanding126.length,
      });
    }
    const income_tax_deductions_cell = applyIncomeTaxDeductionsFileClosureCell(
      buildIncomeTaxDeductionsRegistryCell({
        configured: seed.incomeTaxDeductionsConfigured,
        due: seed.incomeTaxDeductionsDue,
        completed: incomeTaxDeductionsReportedByClient.get(c.id) ?? false,
        handling: seed.obligation.income_tax_deductions.handling,
      }),
      deductionFileClosedForPeriod(
        selectedPeriodKey,
        deductionFileClosureForClient(
          deductionFileClosureByClient,
          c.id,
          'income_tax_deductions',
        ),
      ),
    );
    const pcn_cell = resolvePcnRegistryCell({
      vat_due_type: tax?.vat_due_type ?? null,
      vat_applicable: vatApplicable,
    });
    const pcn_display = pcn_cell.display;
    const vat_status = vatFromTax ?? (p?.vat_status as string | null) ?? null;
    const income_tax_advance_status = formatIncomeTaxAdvanceRegistryFrequencyDisplayHe({
      enabled: seed.obligation.income_tax_advance.enabled,
      frequency: seed.obligation.income_tax_advance.frequency,
      handling: seed.obligation.income_tax_advance.handling,
    });
    const workPresentation = buildClientOperationsRowWorkPresentation(
      officeStatus?.status ?? (c as { status?: string | null }).status,
      {
        ended_at: officeStatus?.ended_at ?? (c as { ended_at?: string | null }).ended_at ?? null,
        operationalPeriodKey: selectedPeriodKey,
        intervals: inactivityIntervals,
      },
    );
    const national_insurance_status = niFromTax ?? (p?.national_insurance_status as string | null) ?? null;
    const national_insurance_deductions_status =
      niDedFromTax ?? (p?.national_insurance_deductions_status as string | null) ?? null;
    const income_tax_deductions_status = (p?.income_tax_deductions_status as string | null) ?? null;
    const assigned_handler_user_id = (p?.assigned_handler_user_id as string | null) ?? null;
    const material_cells = buildMaterialCells({
      vat: materialBroughtCell,
      income_tax_advance: incomeTaxAdvanceCell,
      payroll: payrollCell,
    });
    const manual_cell_statuses = buildManualStatusCapabilitiesForRow({
      clientId: c.id,
      columnKeys: paintableColumnKeys,
      customColumnKeys,
      statuses: manualStatusesByClientColumn,
      materialSquareCount: countMaterialOperationalSquares({
        vatApplicable: materialBroughtCell.configured,
        incomeTaxAdvanceApplicable: incomeTaxAdvanceCell.configured,
        payrollApplicable: payrollCell.configured,
      }),
      niDeductionsSquareCount: countNiDeductionsOperationalSquares({
        applicable: Boolean(national_insurance_deductions_cell.configured),
        form102Applicable: Boolean(
          national_insurance_deductions_cell.items?.['102']?.configured ??
            national_insurance_deductions_cell.items?.['102']?.applicable,
        ),
        form100Applicable: Boolean(
          national_insurance_deductions_cell.items?.['100']?.configured ??
            national_insurance_deductions_cell.items?.['100']?.applicable,
        ),
        form126Applicable: Boolean(
          national_insurance_deductions_cell.items?.['126']?.configured ??
            national_insurance_deductions_cell.items?.['126']?.applicable,
        ),
      }),
      incomeTaxDeductionsSquareCount: income_tax_deductions_cell.configured ? 1 : 0,
    });
    const base = {
      client_id: c.id,
      client_name: c.display_name,
      created_at: c.created_at ?? null,
      office_status: workPresentation.office_status,
      row_work_state: workPresentation.row_work_state,
      work_cells_enabled: workPresentation.work_cells_enabled,
      folder_enabled: workPresentation.folder_enabled,
      row_tone: workPresentation.row_tone,
      tax_id: c.tax_id,
      business_type: bt,
      payroll_flag,
      material_brought_flag,
      period_applicability: {
        vat_applicable: vatApplicable,
        payroll_applicable: hasPayroll,
        income_tax_advance_applicable: advanceDue,
        income_tax_advance_handling: seed.obligation.income_tax_advance.handling,
        income_tax_deductions_applicable: seed.incomeTaxDeductionsDue,
        national_insurance_applicable: niConfigured,
        national_insurance_deductions_applicable:
          Boolean(national_insurance_deductions_cell.applicable) && !niDedClosedThisPeriod,
        row_visible: snapshot?.row_visible ?? true,
      },
      material_brought_cell: materialBroughtCell,
      material_cells,
      annual_report_cell,
      capital_declaration_cell,
      national_insurance_deductions_cell,
      income_tax_deductions_cell,
      pcn_display,
      pcn_cell,
      vat_status,
      income_tax_advance_status,
      national_insurance_status,
      national_insurance_deductions_status,
      income_tax_deductions_status,
      assigned_handler_user_id,
      notes_cell_text_he: noteAgg.cell_text_he,
      notes_cell_label_key: noteAgg.cell_label_key,
      notes_cell_tooltip: noteAgg.tooltip,
      operational_notes_count: noteAgg.count,
      vat_due_registry_display_he,
    };
    const mergedRow = mergeUserCustomCellsIntoRowPeriodAware({
      ...base,
      cells: buildRegistryRowCells({
        ...base,
        annual_report_display_he: formatOperationalDateDisplayHe(
          annual_report_cell.visible_date ?? annual_report_cell.operational_target_date,
        ),
        capital_declaration_display_he: formatOperationalDateDisplayHe(
          capital_declaration_cell.visible_date ?? capital_declaration_cell.operational_target_date,
        ),
        assigned_handler_display_he: formatAssignedFileEmployeesDisplay({
          handlerUserId: assigned_handler_user_id,
          handlerName: assigned_handler_user_id
            ? (handlerDisplayByUserId.get(assigned_handler_user_id) ?? null)
            : null,
          grantedUserIds: grantedAssigneesByClient.get(c.id) ?? [],
          nameByUserId: handlerDisplayByUserId,
        }).display,
      }),
      manual_cell_statuses,
      filter_facets: seed.filter_facets,
    }, visibleCustomColumns, customValuesByClientAndColumn);
    const assignedEmployees = formatAssignedFileEmployeesDisplay({
      handlerUserId: assigned_handler_user_id,
      handlerName: assigned_handler_user_id
        ? (handlerDisplayByUserId.get(assigned_handler_user_id) ?? null)
        : null,
      grantedUserIds: grantedAssigneesByClient.get(c.id) ?? [],
      nameByUserId: handlerDisplayByUserId,
    });
    const workEnabled = workPresentation.work_cells_enabled;
    const labeled = {
      ...mergedRow,
      unread_intake_batches: intakeUnreadByClient.get(c.id) ?? 0,
      cells: { ...mergedRow.cells, handler: assignedEmployees.display ?? '—' },
      assigned_employees: assignedEmployees,
      cell_label_keys: {
        ...buildRegistryRowCellLabelKeys(mergedRow.cells),
        ...(noteAgg.cell_label_key ? { notes: noteAgg.cell_label_key } : {}),
        ...(seed.obligation.income_tax_advance.handling === 'external'
          ? { income_tax_advance: 'clientOperations.incomeTaxAdvancesExternalHandling' }
          : {}),
        ...(seed.obligation.vat.handling === 'external' ? { vat: VAT_EXTERNAL_TITLE_KEY } : {}),
      },
      material_cells: mergedRow.material_cells
        ? {
            vat: disableWorkCellWhenInactive(mergedRow.material_cells.vat, workEnabled),
            income_tax_advance: disableWorkCellWhenInactive(
              mergedRow.material_cells.income_tax_advance,
              workEnabled,
            ),
            payroll: disableWorkCellWhenInactive(mergedRow.material_cells.payroll, workEnabled),
          }
        : mergedRow.material_cells,
      material_brought_cell: mergedRow.material_brought_cell
        ? disableWorkCellWhenInactive(mergedRow.material_brought_cell, workEnabled)
        : mergedRow.material_brought_cell,
      annual_report_cell: disableWorkCellWhenInactive(annual_report_cell, workEnabled),
      capital_declaration_cell: disableWorkCellWhenInactive(capital_declaration_cell, workEnabled),
      national_insurance_deductions_cell: disableWorkCellWhenInactive(
        national_insurance_deductions_cell,
        workEnabled,
      ),
      income_tax_deductions_cell: disableWorkCellWhenInactive(income_tax_deductions_cell, workEnabled),
    };
    return [
      attachReportingPresentationToRegistryRow({
        row: labeled,
        tax: tax
          ? {
              vat_type: tax.vat_type,
              vat_due_type: tax.vat_due_type,
              vat_frequency: tax.vat_frequency,
              income_tax_advance_enabled: tax.income_tax_advance_enabled,
              income_tax_advance_handling: tax.income_tax_advance_handling,
            }
          : null,
        facts: reportingDashboardLoad.factsByClient.get(c.id) ?? [],
        paymentFacts: reportingDashboardLoad.paymentFactsByClient.get(c.id) ?? [],
        calendarDueByKey: reportingDashboardLoad.calendarDueByKey,
        selectedPeriodKey,
        today: reportingDashboardLoad.today,
        payrollWorkflow: payrollWorkflowByClient.get(c.id) ?? null,
        niApplicable: niConfigured,
        niStandingOrderUntil: tax?.national_insurance_standing_order_until ?? null,
        niMonthSettings: niMonthSettingsByClient.get(c.id) ?? [],
        evidenceRows: filingEvidenceByClient.get(c.id) ?? [],
        reportingKpi: (() => {
          if (workPresentation.work_cells_enabled === false) return emptyReportingKpiClientFacts();
          const countsTowardAnnual = clientCountsTowardAnnualKpi({
            taxYear: annualKpiTaxYear,
            office_inactive: false,
            created_at: c.created_at,
            business_opened_on:
              c.business_opened_on ?? businessOpenedOnByClient.get(c.id) ?? null,
          });
          const annual = resolveAnnualReportKpiFact({
            hasSubmissionForTaxYear: annualKpiSubmittedByClient.has(c.id),
            countsTowardAnnualKpi: countsTowardAnnual,
          });
          const capital = resolveCapitalDeclarationKpiFact({
            open: capitalOpenByClient.get(c.id) ?? null,
            datedCompleted: capitalCompletedByClient.get(c.id) ?? [],
          });
          return {
            annual_required: annual.required,
            annual_submitted: annual.submitted,
            capital_required: capital.required,
            capital_submitted: capital.submitted,
          };
        })(),
      }),
    ];
  });
  markStage('presentation_row_build', presentationMs);

  const reportingPreviousPeriods = buildPreviousPeriodFactsFromLoad({
    selectedPeriodKey,
    openPeriodKey: defaultPeriodKey,
    previousPeriodKeys,
    load: reportingDashboardLoad as ReportingDashboardLoad,
    today: reportingDashboardLoad.today,
    taxByClient: new Map(
      [...taxByClient.entries()].map(([clientId, tax]) => [
        clientId,
        {
          vat_type: tax.vat_type,
          vat_due_type: tax.vat_due_type,
          vat_frequency: tax.vat_frequency,
          income_tax_advance_enabled: tax.income_tax_advance_enabled,
          income_tax_advance_handling: tax.income_tax_advance_handling,
          income_tax_deductions_handling: tax.income_tax_deductions_handling,
        },
      ]),
    ),
    officeByClient: new Map(
      [...new Set([...officeStatusById.keys(), ...officeInactivityById.keys()])].map((clientId) => {
        const office = officeStatusById.get(clientId);
        return [
          clientId,
          {
            status: office?.status ?? null,
            ended_at: office?.ended_at ?? null,
            intervals: officeInactivityById.get(clientId) ?? [],
          },
        ];
      }),
    ),
    deductionFileClosureByClient,
    vatHandlingByClient,
  });
  const annualKpiSeeds: AnnualKpiPopulationSeed[] = activeSafe.map((c) => {
    const office = officeStatusById.get(c.id);
    const work = buildClientOperationsRowWorkPresentation(office?.status ?? c.status, {
      ended_at: office?.ended_at ?? c.ended_at ?? null,
      operationalPeriodKey: selectedPeriodKey,
      intervals: officeInactivityById.get(c.id) ?? [],
    });
    return {
      client_id: c.id,
      created_at: c.created_at,
      business_opened_on: c.business_opened_on ?? businessOpenedOnByClient.get(c.id) ?? null,
      is_archived: Boolean(c.is_archived),
      office_inactive: work.work_cells_enabled === false,
    };
  });
  const finished = finishMaterialization(
    sharedInputs,
    builtRows,
    reportingPreviousPeriods,
    outstandingPaymentPeriodFactsFromLoad(reportingDashboardLoad as ReportingDashboardLoad),
    clientsNeedingSetup,
  );
  return {
    ...finished,
    annual_kpi_seeds: annualKpiSeeds,
    annual_kpi_submitted_pairs: annualKpiSubmittedPairs,
    annual_kpi_population_complete: incrementalIds.length === 0,
  };
}

/** אופציות קריאה לאגרגט תיק — לא משנות נתונים ב-DB */
export type ClientOperationsCaseReadOptions = {
  feesPriceChartView?: FeesPriceChartViewMode;
  /**
   * After `executeClientDocumentsTabCommand`, default folders were already ensured — skip a duplicate DB round-trip
   * inside `getClientDocumentsTabReadModel` when rebuilding the full case.
   */
  skipEnsureClientDocumentFolders?: boolean;
  /** Non-persistent detail state for history tab (set only via `history/commands`). */
  historyOpenSection?: ClientHistoryOpenSectionOptions | null;
  /** Selected Client Operations tab — drives תיק ניכויים לא פעיל checkboxes. */
  operationalPeriodKey?: string | null;
};

export async function getClientOperationsCase(
  ctx: RequestContext,
  clientId: string,
  options?: ClientOperationsCaseReadOptions
): Promise<ClientOperationsCaseResponse> {
  const caseStarted = Date.now();
  const stage_timings: Record<string, number> = {};
  const timed = async <T,>(name: string, promise: Promise<T>): Promise<T> => {
    const started = Date.now();
    try {
      return await promise;
    } finally {
      stage_timings[name] = Date.now() - started;
    }
  };
  const orgId = assertOrg(ctx);
  if (isCurrentAuthorizedClient(orgId, clientId)) {
    stage_timings.acl = 0;
  } else {
    await timed('acl', assertCanAccessClientFromContext(ctx, clientId));
    enterAuthorizedClient(orgId, clientId);
  }

  const chartView: FeesPriceChartViewMode = options?.feesPriceChartView ?? 'last_15';
  const historyOpen = options?.historyOpenSection ?? null;
  // GET case is strictly read-only: no recompute, no folder/profile seeding.
  // Recompute stays on named commands and the night pass. Command refresh
  // also uses this read path so it cannot mutate again.
  // Core client row, handler options, and every tab start together — none of the tab
  // readers need the first_db result to query (they filter by org+client themselves).
  const fallbackFirstDb = () =>
    Promise.all([
      supabaseAdmin
        .from('clients')
        .select('id, display_name, tax_id, status, email, phone, address, city, notes, treatment_started_on, business_opened_on, ended_at')
        .eq('organization_id', orgId)
        .eq('id', clientId)
        .single(),
      supabaseAdmin
        .from('client_contacts')
        .select('full_name, email, phone, title')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('is_primary', true)
        .maybeSingle(),
      supabaseAdmin
        .from('client_operational_profiles')
        .select(PROFILE_SELECT)
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .maybeSingle(),
    ]);
  // Independent of workspace ALS: ACL already passed; these loaders do not peek bags.
  const historyP = timed('tab_history', getClientHistoryTabReadModel(ctx, clientId, historyOpen));
  const handlersEligibleP = timed('handlers_eligible', listActiveHandlerEligibleMembers(orgId));
  const auxFactsP = timed('case_aux_facts', loadCaseAuxFactsRpc(orgId, clientId));
  const docflowP = timed('module_docflow', orgHasActiveModule(orgId, 'docflow'));
  const annualShare: AnnualTabReadShare = {};
  primeAnnualCapitalShare(orgId, clientId, annualShare);
  const workspaceFactsP = timed('case_workspace_facts', loadCaseWorkspaceFactsRpc(orgId, clientId));
  const workspaceFacts = await workspaceFactsP;
  if (workspaceFacts === null) throw forbidden('Client not found');
  return runCaseWorkspaceFacts(orgId, clientId, workspaceFacts, async () => {
  // Tab loaders must start inside ALS so peekCaseWorkspaceFacts hits the 245 bags
  // (otherwise each tab re-fires its own RPC — up to 11 extra round-trips).
  const taxSettingsP = timed('tab_tax_settings', getClientTaxSettings(ctx, clientId));
  const vatHandlingP = timed('vat_handling_revisions', loadVatHandlingRevisionsForClients(orgId, [clientId]));
  const businessProfileP = timed('tab_business_profile', getClientBusinessProfileSection(ctx, clientId));
  const accountingP = timed('tab_accounting', getAccountingSettingsTabReadModel(ctx, clientId, { readOnly: true }));
  const feesP = timed('tab_fees', getFeesTabReadModel(ctx, clientId, chartView, { readOnly: true }));
  const payrollP = timed('tab_payroll', getPayrollTabReadModel(ctx, clientId, { readOnly: true }));
  const annualP = timed('tab_annual', getAnnualTabReadModel(ctx, clientId, undefined, { readOnly: true, skipClientCheck: true, share: annualShare }));
  const capitalP = timed(
    'tab_capital',
    getAnnualTabReadModel(ctx, clientId, 'capital_declaration', { readOnly: true, skipClientCheck: true, share: annualShare }),
  );
  const documentsP = timed(
    'tab_documents',
    getClientDocumentsTabReadModel(ctx, clientId, {
      readOnly: true,
      skipEnsureDefaultFolders: true,
    }),
  );
  const obligationsP = timed('tab_obligations', getClientObligationsTabReadModel(ctx, clientId));
  const tasksP = timed('tab_tasks', getClientTasksTabReadModel(ctx, clientId));
  type CaseClientRow = {
    id: string;
    display_name?: string | null;
    tax_id?: string | null;
    status?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    city?: string | null;
    notes?: string | null;
    treatment_started_on?: string | null;
    business_opened_on?: string | null;
    ended_at?: string | null;
  };
  type FirstDbResult = [
    { data: CaseClientRow | null; error: { code?: string; message?: string } | null },
    { data: Record<string, unknown> | null; error: unknown },
    { data: Record<string, unknown> | null; error: unknown },
  ];
  const firstDbP = timed(
    'first_db_client_contact_profile',
    (workspaceFacts?.client
      ? Promise.resolve([
          { data: workspaceFacts.client, error: null },
          { data: workspaceFacts.primaryContact, error: null },
          { data: workspaceFacts.profile, error: null },
        ])
      : fallbackFirstDb()) as Promise<FirstDbResult>,
  );
  const handlerNamesP = Promise.all([firstDbP, auxFactsP, handlersEligibleP]).then(
    ([, aux, eligible]) => {
      const handlerId =
        aux?.assignedHandler?.user_id ??
        (workspaceFacts?.profile?.assigned_handler_user_id as string | null | undefined) ??
        null;
      if (!handlerId) return new Map<string, string>();
      if (aux?.assignedHandler?.user_id === handlerId && aux.assignedHandler.full_name) {
        return new Map([[handlerId, aux.assignedHandler.full_name]]);
      }
      const eligibleName = eligible.find((m) => m.user_id === handlerId)?.display_name;
      return eligibleName ? new Map([[handlerId, eligibleName]]) : new Map<string, string>();
    },
  );
  const [
    [{ data: client, error: clientErr }, { data: primaryContact }, { data: profile }],
    handlerDisplayMap,
    handlerEligible,
    [
      tax_settings,
      vatHandlingRevisions,
      accounting,
      accounting_settings_tab,
      fees_tab,
      payroll_tab,
      annual_tab,
      capital_declaration_tab,
      client_documents_tab,
      client_history_tab,
      docflowVisible,
    ],
    client_obligations_tab,
    client_tasks_tab,
  ] = await Promise.all([
    firstDbP,
    handlerNamesP,
    handlersEligibleP,
    Promise.all([
      taxSettingsP,
      vatHandlingP,
      businessProfileP,
      accountingP,
      feesP,
      payrollP,
      annualP,
      capitalP,
      documentsP,
      historyP,
      docflowP,
    ]),
    obligationsP,
    tasksP,
  ]);

  if (clientErr) {
    if (clientErr.code === 'PGRST116' || !client) throw forbidden('Client not found');
    const errMsg = 'message' in clientErr ? String((clientErr as { message?: string }).message ?? '') : '';
    throw new AppError(500, errMsg || 'clients query failed', 'SUPABASE_ERROR');
  }
  if (!client) throw forbidden('Client not found');

  const handlerId = (profile as { assigned_handler_user_id?: string | null } | null)?.assigned_handler_user_id ?? null;
  const assignedHandlerFullName = handlerId ? handlerDisplayMap.get(handlerId) ?? null : null;

  const handler_user_options: Array<{ user_id: string; email: string; display_name: string }> = handlerEligible.map(
    (m) => ({
      user_id: m.user_id,
      email: m.email,
      display_name: m.display_name,
    }),
  );
  recordRequestStageTimings({ ...stage_timings, aggregate: Date.now() - caseStarted });
  logClientOperationsTiming({
    event: 'client_operations_case_aggregate',
    duration_ms: Date.now() - caseStarted,
    stage_timings,
    organization_id: orgId,
  });

  const asNullableString = (value: unknown): string | null =>
    value == null || value === '' ? null : String(value);
  const taxTabPeriodKey =
    typeof options?.operationalPeriodKey === 'string' && options.operationalPeriodKey.trim()
      ? options.operationalPeriodKey.trim()
      : resolveDefaultOperationalPeriodKey();
  const auxFacts = await auxFactsP;
  const deductionFileClosureByClient = auxFacts
    ? auxFacts.deductionFileClosureByClient
    : await loadDeductionFileClosureIntervals({
        organizationId: orgId,
        clientIds: [clientId],
      });
  const taxTabClosure = {
    operationalPeriodKey: taxTabPeriodKey,
    incomeTaxDeductionsFileInactive: deductionFileClosedForPeriod(
      taxTabPeriodKey,
      deductionFileClosureForClient(
        deductionFileClosureByClient,
        clientId,
        'income_tax_deductions',
      ),
    ),
    nationalInsuranceDeductionsFileInactive: deductionFileClosedForPeriod(
      taxTabPeriodKey,
      deductionFileClosureForClient(
        deductionFileClosureByClient,
        clientId,
        'national_insurance_deductions',
      ),
    ),
  };
  const casePeriodKey =
    String(options?.operationalPeriodKey ?? '').trim() || resolveDefaultOperationalPeriodKey();
  const vatHandling = vatHandlingForClientPeriod(vatHandlingRevisions, clientId, casePeriodKey);
  const vatLegalFrequency = tax_settings.settings.vat_frequency;
  const taxSettingsForPeriod = {
    ...tax_settings,
    settings: {
      ...tax_settings.settings,
      vat_frequency: mapVatStoredToUiFrequency({
        frequency: vatLegalFrequency,
        handling: vatHandling,
      }),
    },
  };
  return {
    client: {
      id: String(client.id),
      client_name: client.display_name ?? null,
      tax_id: client.tax_id ?? null,
      status: client.status ?? null,
      started_at: (client as { treatment_started_on?: string | null }).treatment_started_on ?? null,
      business_opened_on: (client as { business_opened_on?: string | null }).business_opened_on ?? null,
      ended_at: client.ended_at ?? null,
      email: client.email ?? null,
      phone: client.phone ?? null,
      address: client.address ?? null,
      city: client.city ?? null,
      notes: client.notes ?? null,
    },
    primary_contact: primaryContact
      ? {
          full_name: asNullableString(primaryContact.full_name),
          email: asNullableString(primaryContact.email),
          phone: asNullableString(primaryContact.phone),
          title: asNullableString(primaryContact.title),
        }
      : null,
    handler_user_options,
    profile: (() => {
      const p = profile as {
        business_type?: string | null;
        payroll_flag?: boolean | null;
        material_brought_flag?: boolean | null;
        vat_status?: string | null;
        income_tax_advance_status?: string | null;
        national_insurance_status?: string | null;
        national_insurance_deductions_status?: string | null;
        income_tax_deductions_status?: string | null;
        assigned_handler_user_id?: string | null;
        notes_summary?: string | null;
        salary_data_received_flag?: boolean | null;
        income_data_received_flag?: boolean | null;
      } | null;
      return {
        business_type: p?.business_type ?? null,
        payroll_flag: p?.payroll_flag ?? null,
        material_brought_flag: p?.material_brought_flag ?? null,
        vat_status: p?.vat_status ?? null,
        income_tax_advance_status: p?.income_tax_advance_status ?? null,
        national_insurance_status: p?.national_insurance_status ?? null,
        national_insurance_deductions_status: p?.national_insurance_deductions_status ?? null,
        income_tax_deductions_status: p?.income_tax_deductions_status ?? null,
        assigned_handler_user_id: p?.assigned_handler_user_id ?? null,
        assigned_handler_user_full_name: assignedHandlerFullName,
        notes_summary: p?.notes_summary ?? null,
        salary_data_received_flag: p?.salary_data_received_flag ?? null,
        income_data_received_flag: p?.income_data_received_flag ?? null,
      };
    })(),
    tax_settings: taxSettingsForPeriod,
    tax_tab: buildTaxTabWorkspaceReadModel(taxSettingsForPeriod, taxTabClosure, {
      handling: vatHandling,
      legal_frequency: vatLegalFrequency,
    }),
    accounting,
    accounting_settings_tab,
    fees_tab,
    payroll_tab,
    annual_tab,
    capital_declaration_tab,
    client_documents_tab,
    client_history_tab,
    client_obligations_tab,
    client_tasks_tab,
    docflow_tab: { visible: docflowVisible },
  };
  });
}

const MODULE_ID_TTL_MS = 30_000;
const moduleIdByCodeCache = new Map<string, { id: string; expiresAtMs: number }>();

async function orgHasActiveModule(orgId: string, moduleCode: string): Promise<boolean> {
  const cached = moduleIdByCodeCache.get(moduleCode);
  let moduleId = cached && cached.expiresAtMs > Date.now() ? cached.id : '';
  if (!moduleId) {
    const { data: mod } = await supabaseAdmin
      .from('modules')
      .select('id')
      .eq('code', moduleCode)
      .maybeSingle();
    moduleId = typeof (mod as { id?: unknown } | null)?.id === 'string' ? (mod as { id: string }).id : '';
    if (moduleId) moduleIdByCodeCache.set(moduleCode, { id: moduleId, expiresAtMs: Date.now() + MODULE_ID_TTL_MS });
  }
  if (!moduleId) return false;
  const { data: row } = await supabaseAdmin
    .from('organization_modules')
    .select('id')
    .eq('organization_id', orgId)
    .eq('module_id', moduleId)
    .eq('status', 'active')
    .maybeSingle();
  return Boolean(row);
}

type UpdateClientOperationsClientProfileRequest = {
  client_name: string;
  government_id: string;
  business_type: string;
  status: string;
  contact_person?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  assigned_handler_user_id?: string | null;
  ended_at?: string | null; // expects YYYY-MM-DD or null
  treatment_started_on?: string | null; // YYYY-MM-DD; never created_at
  business_opened_on?: string | null; // YYYY-MM-DD; null until confirmed
};

const ALLOWED_BUSINESS_TYPES = new Set(['עוסק פטור', 'עוסק מורשה', 'שותפות', 'חברה', 'תאגיד', 'אחר']);
const ALLOWED_CLIENT_STATUSES = new Set(['active', 'inactive', 'pending']);

function normalizeOptionalString(v: unknown): string | null {
  if (v === undefined) return null;
  if (v === null) return null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s === '' ? null : s;
}

/** Empty incoming contact must not wipe a stored clients.email / clients.phone value. */
function coalesceContactField(incoming: unknown, existing: string | null | undefined): string | null {
  if (incoming === undefined) return existing ?? null;
  const n = normalizeOptionalString(incoming);
  if (!n) return existing ?? null;
  return n;
}

function parseAddressCombined(addressText: string): { street: string | null; city: string | null } {
  const trimmed = addressText.trim();
  if (!trimmed) return { street: null, city: null };

  // UI uses ` · ` between address and city.
  const partsByMiddleDot = trimmed.split(' · ').map((p) => p.trim()).filter(Boolean);
  if (partsByMiddleDot.length >= 2) {
    const city = partsByMiddleDot[partsByMiddleDot.length - 1] ?? null;
    const street = partsByMiddleDot.slice(0, -1).join(' · ') || null;
    return { street, city };
  }

  // Fallback: split on middle dot with optional spaces.
  const partsByDot = trimmed.split(/\s*·\s*/g).map((p) => p.trim()).filter(Boolean);
  if (partsByDot.length >= 2) {
    const city = partsByDot[partsByDot.length - 1] ?? null;
    const street = partsByDot.slice(0, -1).join(' · ') || null;
    return { street, city };
  }

  return { street: trimmed, city: null };
}

type ClientOfficeStatusFact = {
  status: string | null;
  ended_at: string | null;
};

async function loadClientOfficeInactivityIntervals(
  orgId: string,
  clientIds: string[],
): Promise<Map<string, OfficeInactivityInterval[]>> {
  const byId = new Map<string, OfficeInactivityInterval[]>();
  if (clientIds.length === 0) return byId;
  const { data, error } = await supabaseAdmin
    .from('client_operations_office_inactivity_periods')
    .select('client_id, from_period_key, to_period_key')
    .eq('organization_id', orgId)
    .in('client_id', clientIds);
  if (error) {
    if (!isSupabaseMissingTableError(error, 'client_operations_office_inactivity_periods')) {
      console.error('[client-operations] office inactivity load failed', error.message);
    }
    return byId;
  }
  for (const row of data ?? []) {
    const clientId = String((row as { client_id?: string }).client_id ?? '');
    const from = String((row as { from_period_key?: string }).from_period_key ?? '');
    if (!clientId || !from) continue;
    const list = byId.get(clientId) ?? [];
    list.push({
      from_period_key: from,
      to_period_key: (row as { to_period_key?: string | null }).to_period_key ?? null,
    });
    byId.set(clientId, list);
  }
  return byId;
}

const APPLY_CLIENT_OPERATIONS_OFFICE_STATUS_RPC = 'apply_client_operations_office_status';

function mapOfficeStatusRpcError(error: { message?: string; code?: string }): never {
  const message = error.message || 'Failed to update office status';
  if (error.code === '42501' || /not an active member/i.test(message)) {
    throw forbidden('Office status write was rejected by tenant checks');
  }
  if (
    error.code === '22023' ||
    error.code === '23505' ||
    error.code === '23P01' ||
    /invalid|required|not found|only one open|overlap/i.test(message)
  ) {
    throw badRequest(message);
  }
  throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'CLIENT_OFFICE_STATUS_UPDATE_FAILED');
}

async function applyClientOperationsOfficeStatusAtomic(params: {
  organizationId: string;
  clientId: string;
  actorUserId: string;
  status: string;
  endedAt: string | null;
  writeEndedAt: boolean;
  intervals: OfficeInactivityInterval[];
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc(APPLY_CLIENT_OPERATIONS_OFFICE_STATUS_RPC, {
    p_organization_id: params.organizationId,
    p_actor_user_id: params.actorUserId,
    p_client_id: params.clientId,
    p_status: params.status,
    p_ended_at: params.endedAt,
    p_write_ended_at: params.writeEndedAt,
    p_intervals: params.intervals,
  });
  if (!error) return;
  if (isSupabaseMissingRpcError(error, APPLY_CLIENT_OPERATIONS_OFFICE_STATUS_RPC)) {
    throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'CLIENT_OFFICE_STATUS_RPC_UNAVAILABLE');
  }
  mapOfficeStatusRpcError(error);
}

async function loadBusinessOpenedOnByClient(
  orgId: string,
  clientIds: string[],
): Promise<Map<string, string | null>> {
  const byId = new Map<string, string | null>();
  if (!clientIds.length) return byId;
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('id, business_opened_on')
    .eq('organization_id', orgId)
    .in('id', clientIds);
  if (error) {
    if (!isSupabaseMissingColumnError(error, 'business_opened_on')) {
      console.error('[client-operations] business_opened_on load failed', error.message);
    }
    return byId;
  }
  for (const row of data ?? []) {
    const id = String((row as { id?: string }).id ?? '').trim();
    if (!id) continue;
    const raw = (row as { business_opened_on?: string | null }).business_opened_on;
    byId.set(id, raw ? String(raw).slice(0, 10) : null);
  }
  return byId;
}

async function loadAnnualKpiPopulationInputs(input: {
  orgId: string;
  authorizedClientIds: string[] | null;
  selectedPeriodKey: string;
}): Promise<{
  seeds: AnnualKpiPopulationSeed[];
  submittedPairs: Array<{ client_id: string; tax_year: number }>;
}> {
  let query = supabaseAdmin
    .from('clients')
    .select('id, created_at, is_archived, status, ended_at, business_opened_on')
    .eq('organization_id', input.orgId)
    .eq('is_archived', false);
  if (input.authorizedClientIds) {
    if (!input.authorizedClientIds.length) return { seeds: [], submittedPairs: [] };
    query = query.in('id', input.authorizedClientIds);
  }
  const { data, error } = await query;
  if (error) {
    if (isSupabaseMissingColumnError(error, 'business_opened_on')) {
      const retry = await supabaseAdmin
        .from('clients')
        .select('id, created_at, is_archived, status, ended_at')
        .eq('organization_id', input.orgId)
        .eq('is_archived', false);
      if (retry.error) throw new AppError(500, retry.error.message, 'SUPABASE_ERROR');
      return loadAnnualKpiPopulationInputsFromClientRows({
        orgId: input.orgId,
        selectedPeriodKey: input.selectedPeriodKey,
        clients: (retry.data ?? []) as Array<{
          id: string;
          created_at: string | null;
          is_archived: boolean;
          status?: string | null;
          ended_at?: string | null;
          business_opened_on?: string | null;
        }>,
      });
    }
    throw new AppError(500, error.message, 'SUPABASE_ERROR');
  }
  return loadAnnualKpiPopulationInputsFromClientRows({
    orgId: input.orgId,
    selectedPeriodKey: input.selectedPeriodKey,
    clients: (data ?? []) as Array<{
      id: string;
      created_at: string | null;
      is_archived: boolean;
      status?: string | null;
      ended_at?: string | null;
      business_opened_on?: string | null;
    }>,
  });
}

async function loadAnnualKpiPopulationInputsFromClientRows(input: {
  orgId: string;
  selectedPeriodKey: string;
  clients: Array<{
    id: string;
    created_at: string | null;
    is_archived: boolean;
    status?: string | null;
    ended_at?: string | null;
    business_opened_on?: string | null;
  }>;
}): Promise<{
  seeds: AnnualKpiPopulationSeed[];
  submittedPairs: Array<{ client_id: string; tax_year: number }>;
}> {
  const clientIds = input.clients.map((row) => row.id);
  const [inactivityById, statusById, submissions] = await Promise.all([
    loadClientOfficeInactivityIntervals(input.orgId, clientIds),
    loadClientOfficeStatusFacts(input.orgId, clientIds),
    loadAnnualSubmissionFactsForClients({
      organizationId: input.orgId,
      clientIds,
    }),
  ]);
  const seeds: AnnualKpiPopulationSeed[] = input.clients.map((row) => {
    const office = statusById.get(row.id);
    const work = buildClientOperationsRowWorkPresentation(office?.status ?? row.status, {
      ended_at: office?.ended_at ?? row.ended_at ?? null,
      operationalPeriodKey: input.selectedPeriodKey,
      intervals: inactivityById.get(row.id) ?? [],
    });
    return {
      client_id: row.id,
      created_at: row.created_at,
      business_opened_on: row.business_opened_on ? String(row.business_opened_on).slice(0, 10) : null,
      is_archived: Boolean(row.is_archived),
      office_inactive: work.work_cells_enabled === false,
    };
  });
  const submittedPairs: Array<{ client_id: string; tax_year: number }> = [];
  for (const row of submissions) {
    if (row.tab_scope === 'capital_declaration') continue;
    if (!row.submitted_on) continue;
    submittedPairs.push({ client_id: row.client_id, tax_year: row.tax_year });
  }
  return { seeds, submittedPairs };
}

async function loadClientOfficeStatusFacts(
  orgId: string,
  clientIds: string[],
): Promise<Map<string, ClientOfficeStatusFact>> {
  const byId = new Map<string, ClientOfficeStatusFact>();
  if (clientIds.length === 0) return byId;
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('id, status, ended_at')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .in('id', clientIds);
  if (error) {
    console.error('[client-operations] office status facts failed', error.message);
    return byId;
  }
  for (const row of data ?? []) {
    const id = String((row as { id?: string }).id ?? '');
    if (!id) continue;
    byId.set(id, {
      status: (row as { status?: string | null }).status ?? null,
      ended_at: (row as { ended_at?: string | null }).ended_at ?? null,
    });
  }
  return byId;
}

function parseEndedAtDate(dateValue: unknown): string | null {
  if (dateValue === undefined) return null;
  if (dateValue === null) return null;
  if (typeof dateValue !== 'string') return null;
  const s = dateValue.trim();
  if (!s) return null;
  const iso = new Date(`${s}T00:00:00.000Z`).toISOString();
  return iso;
}

function resolveOptionalIsoDateOnly(value: unknown, existing: string | null | undefined, field: string): string | null {
  if (value === undefined) return existing ?? null;
  if (value === null || (typeof value === 'string' && !value.trim())) return null;
  const parsed = parseIsoDateOnly(value);
  if (!parsed) throw badRequest(`Invalid ${field}`);
  return parsed;
}

/**
 * Save only the "פרטי לקוח" first-tab fields (clients + client_operational_profiles + primary client contact).
 * Backend owns all validations and uniqueness rules.
 * Security: assigned_handler_user_id is NOT writable here for Staff — use assign_client_handler.
 */
export async function updateClientOperationsClientProfile(
  ctx: RequestContext,
  clientId: string,
  body: UpdateClientOperationsClientProfileRequest
): Promise<void> {
  const orgId = assertOrg(ctx);
  if (!isCurrentAuthorizedClient(orgId, clientId)) {
    await assertCanAccessClientFromContext(ctx, clientId);
    enterAuthorizedClient(orgId, clientId);
  }

  const clientName = String(body.client_name ?? '').trim();
  const taxId = String(body.government_id ?? '').trim();
  const businessType = String(body.business_type ?? '').trim();
  const status = String(body.status ?? '').trim();

  if (!clientName) throw badRequest('שם לקוח is required');
  if (!taxId) throw badRequest('ת.ז / ח.פ is required');
  if (!businessType) throw badRequest('סוג עסק is required');
  if (!ALLOWED_BUSINESS_TYPES.has(businessType)) throw badRequest('Invalid business type');
  if (!status || !ALLOWED_CLIENT_STATUSES.has(status)) throw badRequest('Invalid client status');

  const [{ data: existingClient }, { data: existingProfile }] = await Promise.all([
    supabaseAdmin
      .from('clients')
      .select('id, display_name, tax_id, status, email, phone, address, city, ended_at, treatment_started_on, business_opened_on')
      .eq('organization_id', orgId)
      .eq('id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operational_profiles')
      .select('assigned_handler_user_id, business_type')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
  ]);

  if (!existingClient) throw forbidden('Client not found');

  // Enforce uniqueness of tax_id (government_id) within org.
  if (taxId !== existingClient.tax_id) {
    const { data: dup } = await supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', orgId)
      .eq('tax_id', taxId)
      .maybeSingle();
    if (dup) throw conflict('A client with this tax ID (HP) already exists');
  }

  const phone = coalesceContactField(body.phone, existingClient.phone);
  const email = coalesceContactField(body.email, existingClient.email);

  const newPhone = phone?.trim() ?? null;
  const newEmail = email?.trim() ?? null;
  if (!newPhone && !newEmail) {
    throw badRequest('Client must have at least one contact method: phone or email.');
  }

  const endedAt = body.ended_at !== undefined ? parseEndedAtDate(body.ended_at) : (existingClient.ended_at ?? null);
  const treatmentStartedOn = resolveOptionalIsoDateOnly(
    body.treatment_started_on,
    (existingClient as { treatment_started_on?: string | null }).treatment_started_on ?? null,
    'treatment_started_on',
  );

  // Privilege escalation guard: Staff/Viewer cannot change responsible handler via update_profile.
  const previousHandler = (existingProfile?.assigned_handler_user_id as string | null) ?? null;
  let assigned_handler_user_id = previousHandler;
  if (body.assigned_handler_user_id !== undefined) {
    const requested = body.assigned_handler_user_id ? String(body.assigned_handler_user_id) : null;
    if (requested !== previousHandler) {
      if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
        throw forbidden(
          'Only Owner or Admin may change assigned handler',
          'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN',
        );
      }
      if (requested) await assertUserIsActiveHandlerEligible(orgId, requested);
      const { assertNoIncompatibleActiveTodosForHandlerChange } = await import(
        './client-operations-todo.service.js'
      );
      await assertNoIncompatibleActiveTodosForHandlerChange({
        organizationId: orgId,
        clientId,
        afterHandlerUserId: requested,
      });
      assigned_handler_user_id = requested;
    }
  }

  const addressCombined = body.address !== undefined ? body.address : null;
  const combined =
    addressCombined !== undefined && addressCombined !== null
      ? String(addressCombined)
      : [existingClient.address, existingClient.city].filter(Boolean).join(' · ');
  const parsedAddress = parseAddressCombined(combined || '');

  // 1) Update clients table fields.
  const { data: updatedClient, error: updateClientError } = await supabaseAdmin
    .from('clients')
    .update({
      updated_at: new Date().toISOString(),
      display_name: clientName,
      tax_id: taxId,
      status,
      email: newEmail,
      phone: newPhone,
      address: parsedAddress.street,
      city: parsedAddress.city,
      ended_at: endedAt,
      treatment_started_on: treatmentStartedOn,
    })
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .select()
    .maybeSingle();

  if (updateClientError || !updatedClient) {
    console.error('[client-operations] profile update failed', updateClientError?.message ?? 'unknown');
    throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'CLIENT_PROFILE_UPDATE_FAILED');
  }

  // 2) Update module profile: business type + assigned handler.
  // Primary contact id is independent of the profile upsert — start that read now.
  const primaryContactRead = supabaseAdmin
    .from('client_contacts')
    .select('id, full_name')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('is_primary', true)
    .maybeSingle();
  await supabaseAdmin.from('client_operational_profiles').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      business_type: businessType,
      assigned_handler_user_id: assigned_handler_user_id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,client_id' }
  );

  await syncVatPaturForOsekPaturBusinessType(ctx, clientId, businessType);

  // 3) Update primary contact full_name (and optionally phone/email for display consistency).
  const { data: primaryContact } = await primaryContactRead;

  if (body.contact_person !== undefined) {
    const contactFullName = normalizeOptionalString(body.contact_person);
    // Allow profile save when contact name is blank; keep existing primary contact name unchanged.
    if (contactFullName) {
      if (primaryContact) {
        await supabaseAdmin
          .from('client_contacts')
          .update({
            full_name: contactFullName,
            email: newEmail,
            phone: newPhone,
            updated_at: new Date().toISOString(),
          })
          .eq('id', primaryContact.id)
          .eq('organization_id', orgId);
      } else {
        await supabaseAdmin.from('client_contacts').insert({
          organization_id: orgId,
          client_id: clientId,
          full_name: contactFullName,
          email: newEmail,
          phone: newPhone,
          title: null,
          is_primary: true,
          status: 'active',
          created_by: ctx.user.id,
        });
      }
    }
  }

  const changes: Record<string, { before: unknown; after: unknown }> = {};
  if (String(existingClient.display_name ?? '').trim() !== clientName) {
    changes.display_name = { before: existingClient.display_name, after: clientName };
  }
  if (String(existingClient.tax_id ?? '').trim() !== taxId) {
    changes.tax_id = { before: existingClient.tax_id, after: taxId };
  }
  if (String(existingClient.status ?? '').trim() !== status) {
    changes.status = { before: existingClient.status, after: status };
  }
  if ((existingClient.email ?? null) !== newEmail) changes.email = { before: existingClient.email, after: newEmail };
  if ((existingClient.phone ?? null) !== newPhone) changes.phone = { before: existingClient.phone, after: newPhone };
  if ((existingClient.ended_at ?? null) !== endedAt) changes.ended_at = { before: existingClient.ended_at, after: endedAt };
  const prevTreatment = (existingClient as { treatment_started_on?: string | null }).treatment_started_on ?? null;
  if ((prevTreatment ?? null) !== treatmentStartedOn) {
    changes.treatment_started_on = { before: prevTreatment, after: treatmentStartedOn };
  }
  if ((existingClient.address ?? null) !== parsedAddress.street || (existingClient.city ?? null) !== parsedAddress.city) {
    changes.address = { before: { street: existingClient.address, city: existingClient.city }, after: parsedAddress };
  }
  const prevBt = (existingProfile as { business_type?: string | null } | null)?.business_type ?? null;
  if (prevBt !== businessType) changes.business_type = { before: prevBt, after: businessType };
  if ((existingProfile?.assigned_handler_user_id ?? null) !== assigned_handler_user_id) {
    changes.assigned_handler_user_id = {
      before: existingProfile?.assigned_handler_user_id ?? null,
      after: assigned_handler_user_id,
    };
  }
  if (body.contact_person !== undefined) {
    const contactFullName = normalizeOptionalString(body.contact_person);
    const prevName = primaryContact?.full_name ?? null;
    if (contactFullName !== prevName) {
      changes.primary_contact_full_name = { before: prevName, after: contactFullName };
    }
  }

  if (Object.keys(changes).length > 0) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_operations_workspace_profile',
      entityId: clientId,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_WORKSPACE_PROFILE_UPDATED,
      payload: { client_id: clientId, changes },
    });
  }
}

/**
 * Named command: change existing-client office status without profile completeness
 * (business_type / phone / email). Does not invent or clear ended_at.
 * Optional ended_at is written only when the caller provided a date.
 */
export async function updateClientOperationsClientOfficeStatus(
  ctx: RequestContext,
  clientId: string,
  body: { status: string; ended_at?: string | null },
): Promise<void> {
  const orgId = assertOrg(ctx);
  if (!isCurrentAuthorizedClient(orgId, clientId)) {
    await assertCanAccessClientFromContext(ctx, clientId);
    enterAuthorizedClient(orgId, clientId);
  }

  const status = String(body.status ?? '').trim();
  if (!status || !ALLOWED_CLIENT_STATUSES.has(status)) throw badRequest('Invalid client status');

  const { data: existingClient, error: existingError } = await supabaseAdmin
    .from('clients')
    .select('id, status, ended_at, is_archived')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (existingError || !existingClient) throw forbidden('Client not found');
  if ((existingClient as { is_archived?: boolean }).is_archived) throw forbidden('Client not found');

  const existingEndedAt = (existingClient as { ended_at?: string | null }).ended_at ?? null;
  const nextEndedAt =
    body.ended_at !== undefined && body.ended_at !== null && String(body.ended_at).trim() !== ''
      ? parseEndedAtDate(body.ended_at)
      : existingEndedAt;
  const writeEndedAt = nextEndedAt !== existingEndedAt;
  const previousStatus = normalizeClientOfficeWorkStatus(
    (existingClient as { status?: string | null }).status,
  );
  const commandPeriodKey = officeWorkCommandPeriodKey(new Date());
  const existingIntervals = (await loadClientOfficeInactivityIntervals(orgId, [clientId])).get(clientId) ?? [];
  const nextIntervals = nextOfficeInactivityIntervals({
    previousStatus,
    nextStatus: status,
    existingIntervals,
    commandPeriodKey,
    ended_at: nextEndedAt,
  });
  if (
    previousStatus === status &&
    !writeEndedAt &&
    officeInactivityIntervalsEqual(existingIntervals, nextIntervals)
  ) {
    return;
  }

  await applyClientOperationsOfficeStatusAtomic({
    organizationId: orgId,
    clientId,
    actorUserId: ctx.user.id,
    status,
    endedAt: nextEndedAt,
    writeEndedAt,
    intervals: nextIntervals,
  });

  const changes: Record<string, { before: unknown; after: unknown }> = {};
  if (previousStatus !== status) {
    changes.status = { before: (existingClient as { status?: string | null }).status, after: status };
  }
  if (writeEndedAt) {
    changes.ended_at = { before: existingEndedAt, after: nextEndedAt };
  }
  if (!officeInactivityIntervalsEqual(existingIntervals, nextIntervals)) {
    changes.inactivity_periods = { before: existingIntervals, after: nextIntervals };
  }
  if (Object.keys(changes).length === 0) return;

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_client_office_status',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CLIENT_OFFICE_STATUS_UPDATED,
    payload: { client_id: clientId, command_period_key: commandPeriodKey, changes },
  });
}

async function upsertAssignedHandler(params: {
  organizationId: string;
  clientId: string;
  assignedHandlerUserId: string | null;
}): Promise<{ before: string | null; after: string | null }> {
  const { data: existing } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('assigned_handler_user_id, business_type')
    .eq('organization_id', params.organizationId)
    .eq('client_id', params.clientId)
    .maybeSingle();
  const before = (existing as { assigned_handler_user_id?: string | null } | null)?.assigned_handler_user_id ?? null;
  const after = params.assignedHandlerUserId;
  if (before === after) return { before, after };

  const now = new Date().toISOString();
  if (existing) {
    const { error } = await supabaseAdmin
      .from('client_operational_profiles')
      .update({ assigned_handler_user_id: after, updated_at: now })
      .eq('organization_id', params.organizationId)
      .eq('client_id', params.clientId);
    if (error) throw new AppError(500, error.message || 'Failed to update handler', 'SUPABASE_ERROR');
  } else {
    const { error } = await supabaseAdmin.from('client_operational_profiles').insert({
      organization_id: params.organizationId,
      client_id: params.clientId,
      assigned_handler_user_id: after,
      business_type: null,
      created_at: now,
      updated_at: now,
    });
    if (error) throw new AppError(500, error.message || 'Failed to create profile for handler', 'SUPABASE_ERROR');
  }
  return { before, after };
}

/**
 * Named security-sensitive command: assign / reassign / unassign responsible handler.
 * Owner/Admin only. Updates responsibility only — does not grant or remove visibility.
 */
export async function assignClientHandler(
  ctx: RequestContext,
  params: { client_id: string; assigned_handler_user_id: string | null },
): Promise<ClientOperationsCaseResponse> {
  const orgId = assertOrg(ctx);
  if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
    throw forbidden('Only Owner or Admin may assign client handlers', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
  }
  const clientId = String(params.client_id ?? '').trim();
  if (!clientId) throw badRequest('client_id required');

  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (!client) throw forbidden('Client not found');

  const handlerId =
    params.assigned_handler_user_id == null || String(params.assigned_handler_user_id).trim() === ''
      ? null
      : String(params.assigned_handler_user_id).trim();
  if (handlerId) await assertUserIsActiveHandlerEligible(orgId, handlerId);

  // Peek current handler to know if change is needed; block before write when ToDos conflict.
  const { data: existingProfile } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('assigned_handler_user_id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  const before =
    (existingProfile as { assigned_handler_user_id?: string | null } | null)?.assigned_handler_user_id ??
    null;
  if (before !== handlerId) {
    const { assertNoIncompatibleActiveTodosForHandlerChange } = await import(
      './client-operations-todo.service.js'
    );
    await assertNoIncompatibleActiveTodosForHandlerChange({
      organizationId: orgId,
      clientId,
      afterHandlerUserId: handlerId,
    });
  }

  const { before: beforeWritten, after } = await upsertAssignedHandler({
    organizationId: orgId,
    clientId,
    assignedHandlerUserId: handlerId,
  });

  if (beforeWritten !== after) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_operational_profile',
      entityId: clientId,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CLIENT_HANDLER_ASSIGNED,
      payload: {
        client_id: clientId,
        before_handler_user_id: beforeWritten,
        after_handler_user_id: after,
      },
    });
  }

  return getClientOperationsCase(ctx, clientId);
}

/**
 * Named Owner/Admin bulk assignment. Validates all clients, applies handler, one audit event.
 */
export async function bulkAssignClientHandler(
  ctx: RequestContext,
  params: { client_ids: string[]; assigned_handler_user_id: string | null },
): Promise<{
  organization_id: string;
  assigned_handler_user_id: string | null;
  updated_client_ids: string[];
  unchanged_client_ids: string[];
}> {
  const orgId = assertOrg(ctx);
  if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
    throw forbidden('Only Owner or Admin may assign client handlers', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
  }

  const rawIds = Array.isArray(params.client_ids) ? params.client_ids : [];
  const clientIds = [...new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (!clientIds.length) throw badRequest('client_ids required');
  if (clientIds.length > 500) throw badRequest('client_ids exceeds maximum of 500');

  const handlerId =
    params.assigned_handler_user_id == null || String(params.assigned_handler_user_id).trim() === ''
      ? null
      : String(params.assigned_handler_user_id).trim();
  if (handlerId) await assertUserIsActiveHandlerEligible(orgId, handlerId);

  const { data: owned } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .in('id', clientIds);
  const ownedIds = new Set((owned ?? []).map((r) => String((r as { id: string }).id)));
  if (ownedIds.size !== clientIds.length) {
    throw forbidden('One or more clients were not found in this organization');
  }

  const { assertNoIncompatibleActiveTodosForHandlerChangeBulk } = await import(
    './client-operations-todo.service.js'
  );
  await assertNoIncompatibleActiveTodosForHandlerChangeBulk({
    organizationId: orgId,
    clientIds,
    afterHandlerUserId: handlerId,
  });

  const { data: existingProfiles, error: profileReadError } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('client_id, assigned_handler_user_id')
    .eq('organization_id', orgId)
    .in('client_id', clientIds);
  if (profileReadError) {
    throw new AppError(500, profileReadError.message || 'Failed to load handlers', 'SUPABASE_ERROR');
  }
  const beforeByClient = new Map<string, string | null>();
  for (const row of existingProfiles ?? []) {
    beforeByClient.set(
      String((row as { client_id: string }).client_id),
      (row as { assigned_handler_user_id?: string | null }).assigned_handler_user_id ?? null,
    );
  }

  const updated: string[] = [];
  const unchanged: string[] = [];
  const details: Array<{ client_id: string; before: string | null; after: string | null }> = [];
  const toUpdate: string[] = [];
  const toInsert: string[] = [];
  for (const clientId of clientIds) {
    const before = beforeByClient.has(clientId) ? beforeByClient.get(clientId) ?? null : null;
    const after = handlerId;
    details.push({ client_id: clientId, before, after });
    if (before === after && beforeByClient.has(clientId)) {
      unchanged.push(clientId);
      continue;
    }
    updated.push(clientId);
    if (beforeByClient.has(clientId)) toUpdate.push(clientId);
    else toInsert.push(clientId);
  }
  const now = new Date().toISOString();
  const toWrite = [...toUpdate, ...toInsert];
  const auditPayload = {
    assigned_handler_user_id: handlerId,
    updated_client_ids: updated,
    unchanged_client_ids: unchanged,
    changes: details.filter((d) => d.before !== d.after),
  };
  const { error: handlerAuditRpcError } = await supabaseAdmin.rpc(
    'assign_client_operations_handlers_with_audit',
    {
      p_organization_id: orgId,
      p_actor_user_id: ctx.user.id,
      p_handler_user_id: handlerId,
      p_write_client_ids: toWrite,
      p_updated_client_ids: updated,
      p_unchanged_client_ids: unchanged,
      p_changes: auditPayload.changes,
      p_now: now,
    },
  );
  if (handlerAuditRpcError) {
    if (!isSupabaseMissingRpcError(handlerAuditRpcError, 'assign_client_operations_handlers_with_audit')) {
      throw new AppError(500, handlerAuditRpcError.message || 'Failed to save handlers', 'SUPABASE_ERROR');
    }
    if (toWrite.length) {
      const { error } = await supabaseAdmin.from('client_operational_profiles').upsert(
        toWrite.map((clientId) => ({
          organization_id: orgId,
          client_id: clientId,
          assigned_handler_user_id: handlerId,
          updated_at: now,
        })),
        { onConflict: 'organization_id,client_id', ignoreDuplicates: false, defaultToNull: false },
      );
      if (error) throw new AppError(500, error.message || 'Failed to save handlers', 'SUPABASE_ERROR');
    }
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_operational_profile',
      entityId: orgId,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CLIENT_HANDLER_BULK_ASSIGNED,
      payload: auditPayload,
    });
  }

  return {
    organization_id: orgId,
    assigned_handler_user_id: handlerId,
    updated_client_ids: updated,
    unchanged_client_ids: unchanged,
  };
}

