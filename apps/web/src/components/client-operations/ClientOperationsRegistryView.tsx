import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { apiJson, ApiError, userFacingApiMessage } from '../../api/client';
import { localizeClientOperationsRegistryCommandError } from '../../lib/client-operations-registry-command-error.pure';
import {
  buildFilingActionCommandBody,
  canStartFilingAction,
  filingActionDisabledReasonKey,
  filingAggregateConfirmsAction,
  filingModalActionEnabled,
  filingCellPresentationClass,
  selfEmployedNiAggregateConfirmsMethod,
  selfEmployedNiShouldPersistSelection,
} from '../../lib/client-operations-filing-result.pure';
import {
  beginOptimisticCheckbox,
  canStartOptimisticCheckboxCommand,
  checkboxOptimisticMarkKey,
  dropOptimisticCheckboxesForOtherPeriod,
  resolveOptimisticCheckboxChecked,
  revertOptimisticCheckbox,
  shouldClearOptimisticCheckboxAfterSuccess,
  type OptimisticCheckboxEntry,
} from '../../lib/client-operations-checkbox-optimistic.pure';
import { localizeSystemLabel } from '../../lib/co-display-label.pure';
import { registryIncomeTaxAdvanceShowsExternalSquare } from '../../lib/client-operations-ita-external-cell.pure';
import { registryVatShowsExternalSquare } from '../../lib/client-operations-vat-external-cell.pure';
import {
  clientOperationsRegistryRowWashClass,
  isClientOperationsOfficeInactiveRow,
} from '../../lib/client-operations-office-inactive-row.pure';
import {
  buildClientOperationsSearchIndex,
} from '../../lib/client-operations-search-suggestions.pure';
import { ClientOperationsRegistrySearchField } from './ClientOperationsRegistrySearchField';
import {
  isClientOperationsFormulaBarColumn,
  isClientOperationsFormulaBarEditable,
} from '../../lib/client-operations-formula-bar.pure';
import { useAuth } from '../../contexts/AuthContext';
import { useSmartArchive } from '../smart-archive/SmartArchiveHost';
import { useI18n } from '../../i18n/I18nProvider';
import {
  beginExclusiveSubmit,
  buildCreateClientCommandPayload,
  endExclusiveSubmit,
  firstInvalidCreateClientFocusField,
  mapCreateClientCommandError,
  officeTodayYmd,
  validateCreateClientDraft,
  type CreateClientField,
} from '../../pages/client-create-form.pure';
import { canonicalCreatedClientId } from '../../pages/client-create-navigation.pure';
import { AccountRequiredMark } from '../glass/AccountRequiredMark';
import { useClientOperationsHeaderSearchSlot, useClientOperationsHeaderWorkspaceSlot } from './ClientOperationsHeaderSearchSlot';
import { encodeClientOperationsWorkspaceOptionValue } from '../../lib/client-operations-workspace-url.pure';
import { ClientOperationsMultiSelectFilter } from './ClientOperationsMultiSelectFilter';
import {
  ClientOperationsAnnualCapitalFilingModal,
  type AnnualCapitalFilingModalState,
} from './ClientOperationsAnnualCapitalFilingModal';
import {
  displayedPendingIsoDate,
  pendingFilingDateStateKey,
  formatOperationalDateLabel,
  nextAnnualCapitalPendingKind,
} from '../../lib/client-operations-filing-date-field.pure';
import {
  orgClients,
  moduleClientOperationsPrintableReport,
  moduleClientOperationsCase,
  moduleClientOperationsClientQuickProfile,
  moduleClientOperationsAnnualFileOpen,
} from '../../api/endpoints';
import {
  ClientOperationsClientQuickProfilePopover,
  type ClientOperationsClientQuickProfileAggregate,
} from './ClientOperationsClientQuickProfilePopover';
import {
  CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_DEFAULT,
  CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND,
  clampClientOperationsColumnWidth,
  clampClientOperationsCustomColumnWidth,
  omitClientOperationsCustomColumnKeys,
} from '../../lib/client-operations-column-widths.pure';
import {
  buildClientOperationsCellPresentationCommandCells,
  CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND,
  hydrateClientOperationsUserCellFormatting,
  type ClientOperationsStoredCellPresentation,
} from '../../lib/client-operations-cell-presentation.pure';
import {
  CLIENT_OPERATIONS_USER_HIDDEN_COLUMNS_COMMAND,
  sanitizeClientOperationsHiddenColumnKeys,
} from '../../lib/client-operations-hidden-columns.pure';
import {
  clientOperationsPresentationCellKey,
  isClientOperationsFormatEligibleColumn,
  reconcileActiveCellAfterColumnVisibility,
  reconcileActiveCellAfterRowsChange,
  shouldClearActiveCellOnPeriodChange,
  type ClientOperationsActiveCell,
} from '../../lib/client-operations-active-cell.pure';
import {
  CLIENT_OPERATIONS_DEFAULT_TEXT_COLOR,
  clientOperationsTextColorPaletteRows,
} from '../../lib/client-operations-text-color-palette.pure';
import { resolveRegistryCellTextColor } from '../../lib/client-operations-registry-text-color.pure';
import {
  placeAnnualKpiYearMenu,
  type AnnualKpiYearMenuPlacement,
} from '../../lib/client-operations-quick-profile-placement.pure';
import {
  CLIENT_OPERATIONS_FONT_SIZES,
  CLIENT_OPERATIONS_DEFAULT_FONT_SIZE,
} from '../../lib/client-operations-font-size.pure';
import {
  CLIENT_OPERATIONS_FILL_WHITE,
  clientOperationsFillPaletteGroups,
  normalizeClientOperationsFill,
} from '../../lib/client-operations-fill-palette.pure';
import {
  applyFormatSelectionGesture,
  clientOperationsCellAllowsDecorativeFill,
  clientOperationsSelectionFrameClass,
  clientOperationsSelectionFrameEdges,
  clientOperationsSelectionGesture,
  formatDragExceededThreshold,
  formatDragHoldsPrimaryButton,
  isClientOperationsFormatRangeCell,
  listClientOperationsFormatSelectionKeys,
  scrollDeltaForPointerNearEdge,
  shouldSuppressFormatSelectionClick,
  tableSelectionRange,
  toggleCellInFormatSelection,
  type ClientOperationsFormatRange,
  type ClientOperationsSelectionGesture,
} from '../../lib/client-operations-format-selection.pure';
import {
  computeClientOperationsColumnResizeDelta,
  CLIENT_OPERATIONS_RESIZE_HANDLE_EDGE,
  sumClientOperationsSpreadsheetColumnWidths,
  type ClientOperationsResizeHandleEdge,
} from '../../lib/client-operations-column-resize.pure';
import {
  listClientOperationsExcelEditableCells,
  nextClientOperationsExcelEditableCell,
} from '../../lib/client-operations-excel-nav.pure';
import {
  toggleClientOperationsHiddenColumn,
  isClientOperationsMandatoryVisibleColumn,
} from '../../lib/client-operations-column-visibility.pure';
import {
  selectPrintableColumnKeys,
  selectPrintableManualRows,
  formatClientOperationsPeriodHeading,
  type ClientOperationsPrintColumn,
  type ClientOperationsPrintRow,
} from '../../lib/client-operations-print.pure';
import {
  CLIENT_OPERATIONS_REPORTS_MENU_WIDTH,
  placeClientOperationsToolbarMenu,
} from '../../lib/client-operations-toolbar-menu-placement.pure';
import {
  buildClientOperationsPrintableReportLoadingHtml,
  buildClientOperationsPrintableReportPreviewHtml,
  type ClientOperationsPrintableReportAggregate,
} from '../../lib/client-operations-printable-report-preview.pure';
import {
  completeCustomCellSaveFailure,
  completeCustomCellSaveSuccess,
  customCellSaveKey,
  getCustomCellSlot,
  isCustomCellInFlight,
  manualDraftOverlayKey,
  notesDraftOverlayKey,
  reconcileManualRowsWithDirtyDrafts,
  rememberCustomCellDraft,
  resolvePendingNotesCellText,
  shouldApplyCellSaveAggregate,
  shouldCacheCellSaveAggregate,
  shouldWriteManualDraftOverlay,
  tryStartCustomCellSave,
  type CustomCellSaveIdentity,
  type CustomCellSaveSlot,
  type CustomCellSaveStart,
} from '../../lib/client-operations-custom-cell-save.pure';
import {
  completeManualStatusPaintFailure,
  completeManualStatusPaintSuccess,
  rememberManualStatusPaintIntent,
  tryStartManualStatusPaint,
  type ManualStatusPaintIntent,
  type ManualStatusPaintSlot,
  type ManualStatusPaintStart,
} from '../../lib/client-operations-manual-status-paint.pure';
import {
  clearManualStatusOverlays,
  manualStatusPaintKey,
  reconcileManualStatusRows,
  setManualStatusOverlay,
  type ManualStatusOverlay,
} from '../../lib/client-operations-manual-status-reconcile.pure';
import {
  clearClientOperationsUndoStack,
  popClientOperationsUndoEntry,
  pushClientOperationsUndoEntry,
  type CoUndoEntry,
} from '../../lib/client-operations-undo-stack.pure';
import { formatCustomExcelCellDisplay } from '../../lib/client-operations-custom-cell-display.pure';
import {
  buildCopyUserPeriodDataCommandBody,
  sourcePeriodsForUserPeriodDataCopy,
  targetPeriodHasConflictingUserEnteredData,
  type UserPeriodDataCopyMode,
} from '../../lib/client-operations-user-period-data-copy.pure';
import { formatClientOperationsOperationalPeriodTabLabel } from '../../lib/client-operations-operational-period-label.pure';
import { PageHeader } from '../../templates/template-1/components/PageHeader';
import { SectionCard } from '../../templates/template-1/components/SectionCard';
import { useClientOperationsModalSave } from './useClientOperationsModalSave';
import { ClientOperationsModalSaveChrome } from './ClientOperationsModalSaveChrome';
import {
  ClientWorkspaceModal,
  buildPlaceholderClientCaseFromRegistryRow,
  type ClientOperationsCaseResponse,
} from '../ClientWorkspacePanel';
import '../../styles/nx-modal.css';
import '../../styles/nx-client-operations-spreadsheet.css';
import '../../styles/nx-client-operations-todo.css';
import '../../styles/nx-glass-surface.css';
import '../../styles/nx-clients.css';
import '../../styles/nx-client-create-deep-ocean-glass.css';
import {
  ClientOperationsPeriodSheetTabs,
  type ClientOperationsPeriodSheetChrome,
  type ClientOperationsPeriodSheetKind,
  type ClientOperationsWorkYearChrome,
} from './ClientOperationsPeriodSheetTabs';
import { ClientOperationsHistoricalSheetGrid } from './ClientOperationsHistoricalSheetGrid';
import type { ClientOperationsHistoricalSheetAggregate } from '../../lib/client-operations-historical-sheet.pure';
import { ClientOperationsTodoBoardModal } from './ClientOperationsTodoBoardModal';

export type ClientOperationsMaterialCell = {
  /** Obligation exists in tax settings (independent of filing month). */
  configured?: boolean;
  /** Due / interactive in the selected period. */
  due?: boolean;
  /** Interactive this period (= configured && due). */
  applicable: boolean;
  editable?: boolean;
  completed: boolean | null;
  value: boolean | null;
  handling?: 'office' | 'external';
  title_key?: string | null;
};

export type ClientOperationsMaterialCells = {
  vat: ClientOperationsMaterialCell;
  income_tax_advance: ClientOperationsMaterialCell;
  payroll: ClientOperationsMaterialCell;
};

export type ClientOperationsAnnualCapitalLinkedFile = {
  file_asset_id: string;
  file_name: string | null;
  source_kind: 'form_1301' | 'additional' | 'checklist';
  source_kind_label_key: string;
  can_open: boolean;
};

export type ClientOperationsAnnualReportFiling = {
  square_chrome: 'empty' | 'filed';
  tab_tax_year: number;
  filed_for_tab_tax_year: boolean;
  tab_submitted_on: string | null;
  can_open_modal: boolean;
  other_year_confirm_required_code: 'ANNUAL_OTHER_TAX_YEAR_CONFIRM_REQUIRED';
  modal: {
    title_key: string;
    confirm_key: string;
    cancel_key: string;
    client_label_key: string;
    tax_year_label_key: string;
    filed_on_label_key: string;
    form_1301_label_key: string;
    additional_files_label_key: string;
    tax_year: number;
    tax_year_options: Array<{
      tax_year: number;
      is_tab_year: boolean;
      already_filed: boolean;
      submitted_on: string | null;
    }>;
    submitted_on: string | null;
    files: ClientOperationsAnnualCapitalLinkedFile[];
  };
};

export type ClientOperationsCapitalDeclarationAllowedActions = {
  can_set_date: boolean;
  can_open_modal: boolean;
  can_file: boolean;
  can_open_new: boolean;
};

export type ClientOperationsCapitalDeclarationFiling = {
  square_chrome: 'empty' | 'filed';
  square_visible?: boolean;
  instance_id: string | null;
  sequence_no: number | null;
  filed: boolean;
  submitted_on: string | null;
  operational_target_date: string | null;
  can_open_modal: boolean;
  modal: {
    title_key: string;
    confirm_key: string;
    cancel_key: string;
    client_label_key: string;
    due_date_label_key: string;
    filed_on_label_key: string;
    files_label_key: string;
    instance_id: string | null;
    sequence_no: number | null;
    operational_target_date: string | null;
    submitted_on: string | null;
    files: ClientOperationsAnnualCapitalLinkedFile[];
  };
};

export type ClientOperationsAnnualReportCell = {
  applicable: boolean;
  editable: boolean;
  tax_year: number | null;
  instance_id: string | null;
  operational_target_date: string | null;
  visible_date?: string | null;
  filing?: ClientOperationsAnnualReportFiling;
};

export type ClientOperationsCapitalDeclarationCell = {
  applicable: boolean;
  editable: boolean;
  instance_id: string | null;
  tax_year: number | null;
  operational_target_date: string | null;
  visible_date?: string | null;
  sequence_no?: number | null;
  instance_status?: 'open' | 'completed' | null;
  assignment_state?: 'unassigned' | 'assigned' | 'filed' | 'not_applicable';
  allowed_actions?: ClientOperationsCapitalDeclarationAllowedActions;
  can_open: boolean;
  filing?: ClientOperationsCapitalDeclarationFiling;
};

export type ClientOperationsNiDeductionsFormItem = {
  configured?: boolean;
  due?: boolean;
  applicable: boolean;
  editable?: boolean;
  completed: boolean | null;
};

export type ClientOperationsNiDeductions126Item = ClientOperationsNiDeductionsFormItem & {
  outstanding_count: number;
};

export type ClientOperationsNiDeductionsCell = {
  configured?: boolean;
  due?: boolean;
  applicable: boolean;
  items: {
    '102': ClientOperationsNiDeductionsFormItem;
    '100': ClientOperationsNiDeductionsFormItem;
    '126': ClientOperationsNiDeductions126Item;
  };
};

export type ClientOperationsReportingCellPresentation = {
  kind: string;
  column_key: string;
  canonical_id: string;
  tone:
    | 'not_applicable'
    | 'unknown'
    | 'neutral_open'
    | 'warning'
    | 'urgent'
    | 'overdue'
    | 'submitted'
    | 'payment_outstanding'
    | 'payment_unknown';
  tone_label_key: string;
  tooltip_key: string;
  applicable: boolean;
  configured?: boolean;
  submitted: boolean;
  overdue: boolean;
  due_date: string | null;
  days_until_due: number | null;
  obligation_id: string | null;
  can_mark_submitted: boolean;
  can_mark_not_submitted: boolean;
  last_reported_at: string | null;
  submitted_indicator: boolean;
  display_dash: boolean;
  overlay_visible?: boolean;
  display_icon?: 'none' | 'check' | 'bang_overdue' | 'bang_payment' | 'unknown';
  filing_state?: 'not_applicable' | 'unfiled' | 'filed';
  payment_applies?: boolean;
  payment_question_visible?: boolean;
  payment_state?: string;
  payment_due_date?: string | null;
  payment_due_known?: boolean;
  payment_overdue?: boolean;
  payment_provenance?: 'user_attested' | null;
  bank_verified?: false;
  allowed_actions?: Array<'confirm_filing' | 'unfile' | 'update_payment'>;
  payment_modal?: {
    mode: 'file_with_payment' | 'update_payment';
    title_key: string;
    options: Array<{ id: string; label_key: string }>;
    confirm_key: string;
    cancel_key: string;
  } | null;
  filing_detail?: {
    openable: boolean;
    chrome: 'pending' | 'action_required' | 'filed_unpaid' | 'filed_paid' | 'not_applicable';
    declaration_mark?: {
      visible: boolean;
      chrome: 'empty' | 'filed';
      interactive: boolean;
      tooltip_key: string;
    } | null;
    period_key: string;
    period_display: string;
    filing_status_key: string;
    filed_on_display: string | null;
    submission_reference: string | null;
    payment_classification: string | null;
    payment_state: string;
    payment_applies?: boolean;
    can_confirm_filing: boolean;
    can_clear_filing: boolean;
    can_record_payment: boolean;
    can_report: boolean;
    can_report_and_pay: boolean;
    can_mark_paid: boolean;
    report_disabled_reason_key?: string | null;
    report_and_pay_disabled_reason_key?: string | null;
    paid_disabled_reason_key?: string | null;
    material_warning_key?: string | null;
    attachment_notice_key?: string;
    evidence?: Array<{
      document_id: string;
      file_name: string | null;
      evidence_kind: 'filing' | 'payment';
      reporting_period_display: string;
    }>;
    report_key: string;
    report_and_paid_key: string;
    paid_key: string;
    title_key: string;
    client_key: string;
    period_label_key: string;
    frequency_key: string;
    status_key: string;
    confirm_action_key: string;
    filed_on_key: string;
    reference_key: string;
    payment_status_key: string;
    not_recorded_key: string;
    save_key: string;
    cancel_key: string;
  } | null;
  evidence_attachment?: {
    notice_key: string;
    filing_label_key: string;
    period_key: string;
    period_display: string;
    evidence: Array<{
      document_id: string;
      file_name: string | null;
      evidence_kind: 'filing' | 'payment';
      reporting_period_display: string;
    }>;
  };
};

export type SelfEmployedNiHandlingMethod = 'standing_order' | 'client_pays' | 'manual_monthly';

export type ClientOperationsSelfEmployedNiOperations = {
  applicable: boolean;
  openable: boolean;
  period_key: string;
  period_display: string;
  handling_method: SelfEmployedNiHandlingMethod | null;
  handling_method_source: 'explicit' | 'inherited' | 'standing_until' | 'unresolved';
  january_confirmation_required: boolean;
  ni_indicator_alert: boolean;
  handling_options: Array<{
    id: SelfEmployedNiHandlingMethod;
    label_key: string;
    selected: boolean;
  }>;
  standing_order_active: boolean;
  standing_order_status_key: string;
  standing_order_provenance: 'office_recorded';
  bank_verified: false;
  authority_verified: false;
  statutory_deadline: false;
  office_reminder: boolean;
  reminder_day: number;
  action_resolved: boolean;
  action_status_key: string;
  can_set_standing_order: boolean;
  can_set_handling_method: boolean;
  can_confirm_manual_resolution: boolean;
  can_confirm_month_handled: boolean;
  title_key: string;
  client_details_key: string;
  client_key: string;
  month_key: string;
  amount_key: string;
  handling_title_key: string;
  office_note_key: string;
  resolution_key: string;
  confirm_resolution_key: string;
  month_handled_key: string;
  save_key: string;
  cancel_key: string;
};

export type ClientOperationsReportingRowPresentation = {
  row_tone: 'none' | 'neutral' | 'warning' | 'urgent' | 'overdue' | 'payment_outstanding' | 'complete';
  row_tone_label_key: string;
  row_tone_paint_column_keys?: readonly string[];
  priority_rank: number;
  earliest_open_due_date: string | null;
  open_overdue_count: number;
  open_urgent_count: number;
  open_warning_count: number;
  open_neutral_count: number;
  open_payment_outstanding_count?: number;
  applicable_count: number;
  submitted_count: number;
  cells: Record<string, ClientOperationsReportingCellPresentation>;
};

export type ClientOperationsReportingDashboard = {
  kpi_cards: Array<{
    id: string;
    label_key: string;
    submitted_count: number;
    total_count: number;
    remaining_count: number;
    remaining_tone: 'neutral' | 'warning' | 'urgent' | 'overdue';
    value_kind?: 'ratio' | 'count';
    annual_tax_year?: number;
    annual_tax_year_options?: number[];
    annual_tax_year_default?: number;
  }>;
  payments_outstanding_kpi?: {
    id: 'payments_outstanding';
    label_key: string;
    count: number;
    remaining_tone: 'payment_outstanding';
    tooltip_key: string;
    tooltip_periods: Array<{ period_key: string; display_label: string }>;
  };
  previous_periods: {
    incomplete_count: number;
    overdue_count: number;
    periods: Array<{
      period_key: string;
      navigate_period_key: string;
      display_label: string;
      kind: 'month' | 'year';
      incomplete: true;
      overdue: boolean;
    }>;
  };
  sort_options: Array<{ id: string; label_key: string }>;
  active_sort: string;
  active_kpi_filter: string | null;
};

export type ClientOperationsIncomeTaxDeductionsCell = {
  configured: boolean;
  due: boolean;
  applicable: boolean;
  editable: boolean;
  completed: boolean | null;
  value: boolean | null;
  handling?: 'office' | 'external';
  title_key?: string | null;
};

export type ClientOperationsRegistryRow = {
  client_id: string;
  client_name: string | null;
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
  material_brought_cell?: ClientOperationsMaterialCell;
  material_cells?: ClientOperationsMaterialCells;
  annual_report_cell?: ClientOperationsAnnualReportCell;
  capital_declaration_cell?: ClientOperationsCapitalDeclarationCell;
  national_insurance_deductions_cell?: ClientOperationsNiDeductionsCell;
  income_tax_deductions_cell?: ClientOperationsIncomeTaxDeductionsCell;
  pcn_display?: string;
  pcn_cell?: { configured: boolean; applicable: boolean; display: string };
  vat_status: string | null;
  income_tax_advance_status: string | null;
  national_insurance_status: string | null;
  national_insurance_deductions_status: string | null;
  income_tax_deductions_status: string | null;
  assigned_handler_user_id: string | null;
  office_status?: 'active' | 'inactive' | 'pending';
  row_work_state?: 'active' | 'inactive';
  work_cells_enabled?: boolean;
  folder_enabled?: boolean;
  unread_intake_batches?: number;
  row_tone?: 'active' | 'inactive';
  assigned_employees?: {
    display: string | null;
    names: string[];
    additional_count: number;
  };
  national_insurance_operations?: ClientOperationsSelfEmployedNiOperations;
  notes_cell_text_he: string | null;
  notes_cell_label_key?: string | null;
  notes_cell_tooltip?: {
    body: string;
  } | null;
  operational_notes_count: number;
  vat_due_registry_display_he: string | null;
  /** Ready-to-render display by column key (from aggregate). */
  cells?: Record<string, string>;
  cell_label_keys?: Record<string, string>;
  reporting?: ClientOperationsReportingRowPresentation;
  /** Backend-owned manual paint status capabilities per column key. */
  manual_cell_statuses?: Record<
    string,
    {
      status: 'ready' | 'sent_for_approval' | 'completed' | null;
      presentation_token: 'ready' | 'sent_for_approval' | 'completed' | null;
      allowed_statuses: Array<'ready' | 'sent_for_approval' | 'completed' | 'clear'>;
      operational_square_count: number;
    }
  >;
};

/** Backend-owned free-text manual spreadsheet rows (not Core clients). */
export type ClientOperationsManualRegistryRow = {
  row_kind: 'manual';
  row_key: string;
  manual_row_slot: 1 | 2 | 3 | 4 | 5;
  client_id: null;
  client_name: null;
  cells: Record<string, string>;
  cell_presentation: Record<string, { cell_kind: 'folder' | 'manual_text'; editable: boolean }>;
};

export type ClientOperationsNoteTypeRow = {
  code: string;
  label_he: string;
  sort_order: number;
  allows_reminder: boolean;
};

export type ClientOperationsRegistryColumn = {
  key: string;
  label: string;
  label_key?: string;
  cell_kind: 'folder' | 'text' | 'notes' | 'custom' | 'checkbox' | 'operational_date';
  value_field: string | null;
  data_type?: 'text' | 'number' | 'date' | 'boolean';
  custom_column_id?: string;
  default_width_px?: number;
  visible: boolean;
  system: boolean;
  editable: boolean;
  freeze_default: boolean;
  align: 'right' | 'center' | 'left';
  settings_available?: boolean;
  auto_extend_to_future?: boolean;
  auto_extend_from_period_key?: string | null;
  visible_period_keys?: string[];
  legacy_baseline_required?: boolean;
  legacy_baseline_period_key?: string | null;
};

export type ClientOperationsToolbarCapability = {
  id: string;
  label_he: string;
  label_key?: string;
  available: boolean;
  reason_he: string | null;
  reason_key?: string | null;
  group: 'history' | 'query' | 'format' | 'structure' | 'more';
};

type CellPresentation = {
  align?: 'right' | 'center' | 'left';
  wrap?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fill?: string;
  numberFormat?: 'general' | 'number' | 'currency' | 'percent' | 'date';
  /** Explicit font size in px; when unset default rendering applies (no forced 12px). */
  fontSize?: number;
};

type PresentationHistory = {
  presentation: Record<string, CellPresentation>;
};


/** Progressive enhancement: open native date picker when the platform supports it. */
function tryShowNativeDatePicker(input: HTMLInputElement): void {
  if (typeof input.showPicker !== 'function') return;
  try {
    void input.showPicker();
  } catch {
    // NotAllowedError / unsupported — native click / indicator path remains.
  }
}

/** Unified amber client-folder glyph (spreadsheet chrome) — folder shape preserved, colors via CSS. */
function ClientOperationsFolderIcon() {
  return (
    <svg className="nx-co-sheet__folder-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        className="nx-co-sheet__folder-back"
        d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6c.4 0 .8.16 1.06.44L11.6 6.9H19.5A1.5 1.5 0 0 1 21 8.4v9.1a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
      />
      <path
        className="nx-co-sheet__folder-front"
        d="M3.4 10.2h17.2c.9 0 1.5.8 1.3 1.7l-1.2 6a1.5 1.5 0 0 1-1.47 1.2H4.77a1.5 1.5 0 0 1-1.47-1.2l-1.2-6c-.2-.9.4-1.7 1.3-1.7z"
      />
    </svg>
  );
}

function cellKey(clientId: string, colKey: string): string {
  return `${clientId}::${colKey}`;
}

function obligationApplicable(
  row: ClientOperationsRegistryRow,
  columnKey: string,
): boolean | null {
  const a = row.period_applicability;
  if (!a) return null;
  const reportingCell = row.reporting?.cells?.[columnKey];
  if (reportingCell && (columnKey === 'vat' || columnKey === 'income_tax_advance')) {
    if (reportingCell.configured === false) return false;
    return reportingCell.applicable;
  }
  if (columnKey === 'pcn') {
    if (row.pcn_cell?.configured !== true) return null;
    return row.pcn_cell.applicable;
  }
  switch (columnKey) {
    case 'vat':
    case 'vat_due':
      if (row.reporting?.cells?.vat?.applicable === true) return true;
      return a.vat_applicable;
    case 'payroll':
      return a.payroll_applicable;
    case 'income_tax_advance':
      return a.income_tax_advance_applicable;
    case 'income_tax_deductions':
      // Presentation owned by income_tax_deductions_cell (configured/due/disabled).
      return null;
    case 'national_insurance':
      return a.national_insurance_applicable;
    case 'national_insurance_deductions':
      return (
        row.national_insurance_deductions_cell?.applicable ??
        a.national_insurance_deductions_applicable
      );
    case 'material_brought':
      return row.material_brought_cell?.applicable ?? row.material_brought_flag !== null;
    default:
      return null;
  }
}

/** USER/custom Excel cells: empty renders blank (never em-dash / placeholder). */
function displayCustomColumnValue(
  r: ClientOperationsRegistryRow,
  col: ClientOperationsRegistryColumn,
  draft?: string | null,
): string {
  if (draft != null) return formatCustomExcelCellDisplay(draft);
  return formatCustomExcelCellDisplay(r.cells?.[col.key]);
}

function displayForColumn(
  r: ClientOperationsRegistryRow,
  col: ClientOperationsRegistryColumn,
  t?: (key: string) => string,
): string {
  const value = r.cells?.[col.key];
  // PCN: empty string means not PCN (must not coerce to em-dash).
  if (col.key === 'pcn') {
    if (value != null) return String(value);
    return r.pcn_cell?.display ?? r.pcn_display ?? '';
  }
  // User Excel columns must stay blank when empty — system columns keep dash semantics.
  if (col.cell_kind === 'custom') return displayCustomColumnValue(r, col);
  if (col.cell_kind === 'notes') return r.notes_cell_text_he ?? '';
  if (value == null || value === '') return '—';
  if (t) {
    return localizeSystemLabel(t, r.cell_label_keys?.[col.key], value);
  }
  return value;
}

function systemColumnHeaderLabel(
  column: ClientOperationsRegistryColumn,
  t: (key: string) => string,
): string {
  if (!column.system) return column.label;
  return localizeSystemLabel(t, column.label_key, column.label);
}

function reportingPaymentStateLabelKey(state: string | null | undefined): string {
  switch (state) {
    case 'paid_in_full':
      return 'clientOperations.registry.reporting.payment.paidInFull';
    case 'outstanding':
      return 'clientOperations.registry.reporting.payment.outstanding';
    case 'partially_paid':
      return 'clientOperations.registry.reporting.payment.partiallyPaid';
    case 'not_required':
      return 'clientOperations.registry.reporting.payment.notRequired';
    case 'not_applicable':
      return 'clientOperations.registry.reporting.cell.notApplicable';
    default:
      return 'clientOperations.registry.reporting.filing.notRecorded';
  }
}

function ClientOperationsCalendarIcon() {
  return (
    <svg className="nx-co-sheet__date-field-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M3.5 10h17M8 3.5v3M16 3.5v3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function fillI18n(template: string, vars: Record<string, string>): string {
  return Object.entries(vars).reduce((acc, [key, value]) => acc.replaceAll(`{{${key}}}`, value), template);
}

/** Row pitch of the spreadsheet grid (matches the canvas row gradient in nx-client-operations-spreadsheet.css). */
const SHEET_GRID_ROW_PITCH_PX = 31;

export type ClientOperationsRegistryViewProps = {
  rows: ClientOperationsRegistryRow[];
  onRowsChange: (rows: ClientOperationsRegistryRow[]) => void;
  /** Backend-owned manual spreadsheet rows from aggregate (default []). */
  manualRows?: ClientOperationsManualRegistryRow[];
  noteTypes: ClientOperationsNoteTypeRow[];
  loading: boolean;
  /**
   * Period-safe transition: selected tab does not yet match painted aggregate.
   * Toolbar/filters/tabs stay; period-bound rows must not show prior-period content.
   */
  periodContentPending?: boolean;
  /** Quiet search/filter aggregate refresh in flight (page-owned) → compact pending state in the search field. */
  searchPending?: boolean;
  /** Named command in flight — compact indicator only; navigation stays enabled. */
  backgroundSavePending?: boolean;
  /** Aggregate period currently painted (null during transition). */
  renderedAggregatePeriodKey?: string | null;
  error: string;
  canEdit: boolean;
  showPageHeader?: boolean;
  onReloadRegistry?: (options?: { bypassCache?: boolean }) => void;
  /** Spreadsheet chrome only on /m/client-operations; embedded keeps prior Work Engine look. */
  variant?: 'spreadsheet' | 'embedded';
  /** Backend `create_core_client` — Core POST /clients, then this page's workspace modal. */
  canCreateCoreClient?: boolean;
  /** Open the existing folder modal after a create that arrived via registry navigation state. */
  pendingOpenClientId?: string | null;
  pendingOpenTab?: string | null;
  pendingOpenClientSnapshot?: {
    client_name: string | null;
    tax_id: string | null;
    email: string | null;
    phone: string | null;
  } | null;
  onPendingOpenConsumed?: () => void;
  /**
   * Aggregate title (contract kept). The inner sheet title is no longer rendered —
   * the module title lives in the route header (ClientOperationsAppHeader).
   */
  titleHe?: string;
  columns?: ClientOperationsRegistryColumn[];
  toolbarCapabilities?: ClientOperationsToolbarCapability[];
  customColumnsCapability?: { max: number; current: number; can_create: boolean };
  userColumnPeriodSetup?: {
    needed: boolean;
    operational_period_key: string;
    eligible_columns: Array<{ column_id: string; label: string; key: string; preselected: boolean }>;
  } | null;
  columnsNeedingLegacyBaseline?: Array<{
    column_id: string;
    label: string;
    key: string;
    available_baseline_periods: string[];
  }>;
  manualStatusPaintModes?: Array<{
    id: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
    label_he: string;
    label_key?: string;
    presentation_token: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
  }>;
  /** Backend-owned filter bar contract — FE renders only. */
  filters?: {
    definitions: Array<{
      id: string;
      label_he: string;
      label_key?: string;
      width_hint?: 'default' | 'wide' | 'handler';
      selection_mode?: 'single' | 'multi';
      options: Array<{ id: string; label_he: string; label_key?: string; enabled: boolean }>;
    }>;
    active: {
      operational_reporting: string;
      material: string;
      payroll: string;
      reporting_type: string;
      business_type: string;
      handler: string;
    };
    any_business_filter_active: boolean;
    clear_action: { id: string; label_he: string; label_key?: string; available: boolean };
  };
  /** Stage 4 — backend-owned workspace projection (selector from allowed_scopes only). */
  workspace?: {
    scope_kind: 'OFFICE' | 'MY' | 'STAFF';
    viewer_user_id: string;
    workspace_subject_user_id: string | null;
    access_scope_key: string;
    label_he: string;
    label_key?: string;
    allowed_scopes: Array<{
      scope_kind: 'OFFICE' | 'MY' | 'STAFF';
      subject_user_id: string | null;
      label_he: string;
      label_key?: string;
      role_code: string | null;
    }>;
    available_workspace_subjects: Array<{
      user_id: string;
      display_name: string;
      role_code: string;
    }>;
    selector_visible: boolean;
    selector_options?: Array<{
      scope_kind: 'OFFICE' | 'MY' | 'STAFF';
      subject_user_id: string | null;
      label_he: string;
      label_key?: string;
    }>;
    /** Backend presentation flag: assigned-handler column / filter is shown in the office workspace only. */
    show_handler?: boolean;
  } | null;
  onWorkspaceChange?: (optionValue: string) => void;
  query?: {
    q: string | null;
    sort_by: string | null;
    sort_dir: 'asc' | 'desc' | null;
    operational_period_key?: string | null;
    filter_operational_reporting?: string | null;
    filter_material?: string | null;
    filter_payroll?: string | null;
    filter_reporting_type?: string | null;
    filter_business_type?: string | null;
    filter_handler?: string | null;
    filter_reporting_kpi?: string | null;
    annual_kpi_tax_year?: number | string | null;
    workspace_scope?: string | null;
    workspace_subject_user_id?: string | null;
  };
  reportingDashboard?: ClientOperationsReportingDashboard | null;
  onQueryChange?: (
    next: {
      q: string | null;
      sort_by: string | null;
      sort_dir: 'asc' | 'desc' | null;
      filter_operational_reporting?: string | null;
      filter_material?: string | null;
      filter_payroll?: string | null;
      filter_reporting_type?: string | null;
      filter_business_type?: string | null;
      filter_handler?: string | null;
      filter_reporting_kpi?: string | null;
      annual_kpi_tax_year?: number | string | null;
    },
    options?: { quiet?: boolean },
  ) => void;
  onRegistryCommand?: (
    body: Record<string, unknown>,
    options?: { applyAggregate?: boolean; requireApplied?: boolean },
  ) => Promise<unknown>;
  onApplyAggregate?: (aggregate: any) => void;
  /** Bump parent load generation so in-flight quiet GETs cannot wipe newer writes. */
  onInvalidateStaleLoads?: () => void;
  widthScope?: { userId: string; organizationId: string };
  /** Backend-owned personal cell formatting for the painted period. */
  userCellFormatting?: Record<string, ClientOperationsStoredCellPresentation>;
  /** Backend-owned personal hidden columns (not period-scoped). */
  userHiddenColumnKeys?: string[];
  /** Backend-owned personal system column widths. Custom widths stay on columns[].default_width_px. */
  userSystemColumnWidths?: Record<string, number>;
  period?: {
    selected_period_key: string;
    default_period_key: string;
    available_periods: string[];
    available_period_sheets?: ClientOperationsPeriodSheetChrome[];
    selected_sheet_kind?: ClientOperationsPeriodSheetKind;
    work_start_data_protection?: {
      contradiction_period_keys: string[];
      message_key: string;
      banner_visible?: boolean;
    } | null;
    work_year?: ClientOperationsWorkYearChrome;
  } | null;
  historicalSheet?: ClientOperationsHistoricalSheetAggregate | null;
  /** Backend-owned periods with meaningful user-entered custom/manual values (copy menu). */
  userPeriodDataCopySourcePeriods?: string[];
  onPeriodChange?: (operationalPeriodKey: string) => void;
};

export function ClientOperationsRegistryView(props: ClientOperationsRegistryViewProps) {
  const {
    rows,
    onRowsChange,
    manualRows = [],
    loading,
    periodContentPending = false,
    searchPending = false,
    backgroundSavePending = false,
    renderedAggregatePeriodKey = null,
    error,
    canEdit,
    canCreateCoreClient = false,
    pendingOpenClientId = null,
    pendingOpenTab = null,
    pendingOpenClientSnapshot = null,
    onPendingOpenConsumed,
    showPageHeader = true,
    onReloadRegistry,
    variant = 'embedded',
    columns: columnsProp,
    toolbarCapabilities = [],
    customColumnsCapability: _customColumnsCapability,
    userColumnPeriodSetup = null,
    columnsNeedingLegacyBaseline: _columnsNeedingLegacyBaseline = [],
    manualStatusPaintModes = [],
    filters,
    reportingDashboard = null,
    workspace = null,
    onWorkspaceChange,
    query,
    onQueryChange,
    onRegistryCommand,
    onApplyAggregate,
    onInvalidateStaleLoads,
    widthScope,
    userCellFormatting,
    userHiddenColumnKeys,
    userSystemColumnWidths,
    period,
    historicalSheet = null,
    userPeriodDataCopySourcePeriods = [],
    onPeriodChange,
  } = props;
  void searchPending;
  const isHistoricalSheet = period?.selected_sheet_kind === 'historical';
  const historicalFlushRef = useRef<(() => Promise<void>) | null>(null);

  const isSpreadsheet = variant === 'spreadsheet';
  // Presentation only: employees do not see the assigned-handler column / filter (backend truth is untouched).
  const showHandler = workspace?.show_handler !== false;
  const columns = useMemo(() => {
    const all = columnsProp ?? [];
    return showHandler ? all : all.filter((c) => c.key !== 'handler');
  }, [columnsProp, showHandler]);
  /** Route header centre slot (CO route). null → search renders inline in the toolbar. */
  const headerSearchSlot = useClientOperationsHeaderSearchSlot();
  const headerWorkspaceSlot = useClientOperationsHeaderWorkspaceSlot();
  const [todoBoardOpen, setTodoBoardOpen] = useState(false);
  const [annualYearOpen, setAnnualYearOpen] = useState(false);
  const [annualYearMenuPos, setAnnualYearMenuPos] = useState<AnnualKpiYearMenuPlacement | null>(null);
  const annualYearRef = useRef<HTMLSpanElement | null>(null);
  const annualYearMenuRef = useRef<HTMLUListElement | null>(null);
  const [mobileWorkspace, setMobileWorkspace] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');
  const [modalData, setModalData] = useState<ClientOperationsCaseResponse | null>(null);
  const [modalInitialTab, setModalInitialTab] = useState<string | undefined>(undefined);
  const auth = useAuth();
  const { t, lang } = useI18n();
  const smartArchive = useSmartArchive();
  const orgId = auth.status === 'authenticated' ? auth.me.activeOrganizationId : null;
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createInvalidField, setCreateInvalidField] = useState<CreateClientField | null>(null);
  const [createTaxId, setCreateTaxId] = useState('');
  const [createName, setCreateName] = useState('');
  const [createType, setCreateType] = useState('business_customer');
  const [createPhone, setCreatePhone] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createWebsite, setCreateWebsite] = useState('');
  const [createCountry, setCreateCountry] = useState('');
  const [createCity, setCreateCity] = useState('');
  const [createStreet, setCreateStreet] = useState('');
  const [createPostalCode, setCreatePostalCode] = useState('');
  const [createTreatmentStartedOn, setCreateTreatmentStartedOn] = useState(officeTodayYmd);
  const [createBusinessOpenedOn, setCreateBusinessOpenedOn] = useState(officeTodayYmd);
  const createInFlightRef = useRef(false);
  const createTaxIdRef = useRef<HTMLInputElement>(null);
  const createNameRef = useRef<HTMLInputElement>(null);
  const createTypeRef = useRef<HTMLSelectElement>(null);
  const createPhoneRef = useRef<HTMLInputElement>(null);
  const createEmailRef = useRef<HTMLInputElement>(null);
  const [quickProfile, setQuickProfile] = useState<ClientOperationsClientQuickProfileAggregate | null>(
    null
  );
  const [quickProfileAnchor, setQuickProfileAnchor] = useState<HTMLElement | null>(null);
  const [quickProfileClientId, setQuickProfileClientId] = useState<string | null>(null);
  const [quickProfileLoading, setQuickProfileLoading] = useState(false);

  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  /** Presentation-only active cell for formatting toolbar (not persisted). */
  const [focusedCell, setFocusedCell] = useState<ClientOperationsActiveCell | null>(null);
  /** Toolbar presentation choices when no cell is selected (not persisted; not cell truth). */
  const [presentationToolDefaults, setPresentationToolDefaults] = useState<{
    color: string;
    fontSize: number;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    align?: 'right' | 'center' | 'left';
    wrap: boolean;
    fill?: string;
    numberFormat?: CellPresentation['numberFormat'];
  }>(() => ({
    color: CLIENT_OPERATIONS_DEFAULT_TEXT_COLOR,
    fontSize: CLIENT_OPERATIONS_DEFAULT_FONT_SIZE,
    bold: false,
    italic: false,
    underline: false,
    wrap: false,
  }));
  const [searchHitClientId, setSearchHitClientId] = useState<string | null>(null);
  const [formulaBarActive, setFormulaBarActive] = useState(false);
  const formulaBarFocusedRef = useRef(false);
  // Freeze sticky CSS retained; toolbar toggle is hidden — keep pinned columns on by default.
  const freezeOn = true;
  const [bordersOn, setBordersOn] = useState(true);
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(() => new Set());
  const [moreOpen, setMoreOpen] = useState(false);
  const [reportsMenuOpen, setReportsMenuOpen] = useState(false);
  const [reportsBusy, setReportsBusy] = useState(false);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [reportsMenuPos, setReportsMenuPos] = useState({ top: 0, left: 0 });
  const reportsControlRef = useRef<HTMLButtonElement | null>(null);
  const reportsMenuRef = useRef<HTMLDivElement | null>(null);
  const [cellPresentation, setCellPresentation] = useState<Record<string, CellPresentation>>({});
  const [coUndoStack, setCoUndoStack] = useState<CoUndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<PresentationHistory[]>([]);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [colorPaletteOpen, setColorPaletteOpen] = useState(false);
  const [fillPaletteOpen, setFillPaletteOpen] = useState(false);
  const [fontSizeMenuOpen, setFontSizeMenuOpen] = useState(false);
  const [formatRanges, setFormatRanges] = useState<ClientOperationsFormatRange[]>([]);
  const formatDragRef = useRef<{
    active: boolean;
    moved: boolean;
    gesture: ClientOperationsSelectionGesture;
    startX: number;
    startY: number;
  }>({ active: false, moved: false, gesture: 'replace', startX: 0, startY: 0 });
  const formatSuppressClickRef = useRef(false);
  const formatPendingToggleRef = useRef<ClientOperationsActiveCell | null>(null);
  const pendingDatePickerRef = useRef<HTMLInputElement | null>(null);
  const [pendingFilingDates, setPendingFilingDates] = useState<Record<string, string>>({});
  const filingDateGenRef = useRef<Record<string, number>>({});
  const [columnVisibilityOpen, setColumnVisibilityOpen] = useState(false);
  const [isResizingColumn, setIsResizingColumn] = useState(false);
  // Legacy "+ עמודה" dialog kept in code but hidden — 10 user slots via ensure command.
  const [addColumnOpen, setAddColumnOpen] = useState(false);
  const [addColumnLabel, setAddColumnLabel] = useState('');
  const [addColumnDataType, setAddColumnDataType] = useState<'text' | 'number' | 'date' | 'boolean'>('text');
  const [commandError, setCommandError] = useState('');
  const [customCellDirtyEpoch, setCustomCellDirtyEpoch] = useState(0);
  const [pendingMarkKeys, setPendingMarkKeys] = useState<ReadonlySet<string>>(() => new Set());
  const pendingMarkKeysRef = useRef<Set<string>>(new Set());
  const optimisticChecksRef = useRef<Map<string, OptimisticCheckboxEntry>>(new Map());
  const [optimisticChecks, setOptimisticChecks] = useState<ReadonlyMap<string, OptimisticCheckboxEntry>>(
    () => new Map(),
  );
  const [editingHeaderColumnId, setEditingHeaderColumnId] = useState<string | null>(null);
  const [headerDraft, setHeaderDraft] = useState('');
  const [editingCellKey, setEditingCellKey] = useState<string | null>(null);
  const [cellDraft, setCellDraft] = useState('');
  /**
   * Optimistic manual drafts keyed by period::row::col — period-scoped so month A
   * never paints into month B while a late save resolves.
   */
  const [manualDraftOverlay, setManualDraftOverlay] = useState<Record<string, string>>({});
  const [notesDraftOverlay, setNotesDraftOverlay] = useState<Record<string, string>>({});
  const [statusPaintMode, setStatusPaintMode] = useState<
    'ready' | 'sent_for_approval' | 'completed' | 'clear' | null
  >(null);
  /** Centered source-month modal for period copy (right-click entry). */
  const [periodCopySourceOpen, setPeriodCopySourceOpen] = useState(false);
  const [periodCopySelectedSource, setPeriodCopySelectedSource] = useState<string | null>(null);
  const [periodCopyDialog, setPeriodCopyDialog] = useState<null | {
    sourcePeriodKey: string;
    mode: UserPeriodDataCopyMode;
  }>(null);
  const [periodCopyBusy, setPeriodCopyBusy] = useState(false);
  const [periodCopyFeedback, setPeriodCopyFeedback] = useState<string | null>(null);
  const [paymentModal, setPaymentModal] = useState<{
    mode: 'file_with_payment' | 'update_payment';
    row: ClientOperationsRegistryRow;
    columnKey: string;
    obligationId: string;
    canonicalId: string;
    titleKey: string;
    options: Array<{ id: string; label_key: string }>;
    confirmKey: string;
    cancelKey: string;
    selected: string | null;
  } | null>(null);
  const [filingModal, setFilingModal] = useState<{
    row: ClientOperationsRegistryRow;
    columnKey: string;
    operationalPeriodKey: string | null;
  } | null>(null);
  const [filingEvidenceKind, setFilingEvidenceKind] = useState<'filing' | 'payment'>('filing');
  const filingEvidenceInputRef = useRef<HTMLInputElement | null>(null);
  const [filingActionPending, setFilingActionPending] = useState(false);
  const [filingFeedback, setFilingFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const filingActionLockRef = useRef(false);
  const [evidencePending, setEvidencePending] = useState(false);
  const [evidenceFeedback, setEvidenceFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const evidenceLockRef = useRef(false);
  const [niEvidencePrompt, setNiEvidencePrompt] = useState<{
    clientId: string;
    filingTarget: 'national_insurance_deductions' | 'income_tax_deductions';
  } | null>(null);
  const niEvidenceInputRef = useRef<HTMLInputElement | null>(null);
  const [niModal, setNiModal] = useState<{
    row: ClientOperationsRegistryRow;
    handlingMethod: SelfEmployedNiHandlingMethod | null;
    confirmMonthHandled: boolean;
  } | null>(null);
  const [niFeedback, setNiFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [annualCapitalModal, setAnnualCapitalModal] = useState<AnnualCapitalFilingModalState | null>(null);
  const [annualCapitalPending, setAnnualCapitalPending] = useState(false);
  const [annualCapitalFeedback, setAnnualCapitalFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const statusPaintSlotsRef = useRef<Map<string, ManualStatusPaintSlot>>(new Map());
  const statusOverlaysRef = useRef<Map<string, ManualStatusOverlay>>(new Map());
  const statusOverlayGenRef = useRef(0);
  const skipUndoPushRef = useRef(false);
  const presentationWriteSeqRef = useRef(0);
  const presentationWriteInFlightRef = useRef(0);
  const presentationWriteTailRef = useRef(Promise.resolve());
  const layoutWriteInFlightRef = useRef(0);
  const searchScrollClientIdRef = useRef<string | null>(null);
  const searchRequestSeqRef = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const apply = () => {
      setMobileWorkspace(mq.matches);
      if (!mq.matches) {
        setMobileToolsOpen(false);
        setMobileFiltersOpen(false);
      }
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    if (!annualYearOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (annualYearRef.current?.contains(target) || annualYearMenuRef.current?.contains(target)) return;
      setAnnualYearOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAnnualYearOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [annualYearOpen]);

  useLayoutEffect(() => {
    if (!annualYearOpen) {
      setAnnualYearMenuPos(null);
      return;
    }
    const place = () => {
      const trigger = annualYearRef.current;
      const menu = annualYearMenuRef.current;
      if (!trigger || !menu) return;
      const triggerBox = trigger.getBoundingClientRect();
      const menuBox = menu.getBoundingClientRect();
      setAnnualYearMenuPos(
        placeAnnualKpiYearMenu({
          trigger: { left: triggerBox.left, right: triggerBox.right, top: triggerBox.top, bottom: triggerBox.bottom },
          menu: { width: Math.max(menuBox.width, 76), height: Math.max(menuBox.height, 1) },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          rtl: document.documentElement.dir === 'rtl',
        }),
      );
    };
    place();
    const frame = window.requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [annualYearOpen]);

  const viewedCheckboxPeriodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';

  useEffect(() => {
    if (!dropOptimisticCheckboxesForOtherPeriod(optimisticChecksRef.current, viewedCheckboxPeriodKey)) {
      return;
    }
    setOptimisticChecks(new Map(optimisticChecksRef.current));
  }, [viewedCheckboxPeriodKey]);

  const searchIndex = useMemo(() => buildClientOperationsSearchIndex(rows), [rows]);

  useEffect(() => {
    const clientId = searchScrollClientIdRef.current;
    if (!clientId) return;
    const row = document.querySelector(`tr[data-client-id="${CSS.escape(clientId)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    searchScrollClientIdRef.current = null;
  }, [rows]);

  const applyLiveSearch = useCallback(
    (raw: string) => {
      // Explicit confirm or clear only. Typing must not start this read.
      if (!onQueryChange) return;
      const q = raw.trim() || null;
      if ((query?.q ?? null) === q) return;
      const seq = ++searchRequestSeqRef.current;
      onQueryChange(
        {
          q,
          sort_by: query?.sort_by ?? null,
          sort_dir: query?.sort_dir ?? null,
          filter_operational_reporting: query?.filter_operational_reporting ?? null,
          filter_material: query?.filter_material ?? null,
          filter_payroll: query?.filter_payroll ?? null,
          filter_reporting_type: query?.filter_reporting_type ?? null,
          filter_business_type: query?.filter_business_type ?? null,
          filter_handler: query?.filter_handler ?? null,
          filter_reporting_kpi: query?.filter_reporting_kpi ?? null,
          annual_kpi_tax_year: query?.annual_kpi_tax_year ?? null,
        },
        { quiet: true },
      );
      void seq;
    },
    [
      onQueryChange,
      query?.q,
      query?.sort_by,
      query?.sort_dir,
      query?.filter_operational_reporting,
      query?.filter_material,
      query?.filter_payroll,
      query?.filter_reporting_type,
      query?.filter_business_type,
      query?.filter_handler,
      query?.filter_reporting_kpi,
      query?.annual_kpi_tax_year,
    ],
  );

  const FILTER_ID_TO_QUERY_KEY: Record<
    string,
    | 'filter_operational_reporting'
    | 'filter_material'
    | 'filter_payroll'
    | 'filter_reporting_type'
    | 'filter_business_type'
    | 'filter_handler'
  > = {
    operational_reporting: 'filter_operational_reporting',
    material: 'filter_material',
    payroll: 'filter_payroll',
    reporting_type: 'filter_reporting_type',
    business_type: 'filter_business_type',
    handler: 'filter_handler',
  };

  const applyBusinessFilterChange = useCallback(
    (filterId: string, optionId: string) => {
      if (!onQueryChange) return;
      const key = FILTER_ID_TO_QUERY_KEY[filterId];
      if (!key) return;
      const value = !optionId || optionId === 'all' ? null : optionId;
      onQueryChange(
        {
          q: query?.q ?? null,
          sort_by: query?.sort_by ?? null,
          sort_dir: query?.sort_dir ?? null,
          filter_operational_reporting: query?.filter_operational_reporting ?? null,
          filter_material: query?.filter_material ?? null,
          filter_payroll: query?.filter_payroll ?? null,
          filter_reporting_type: query?.filter_reporting_type ?? null,
          filter_business_type: query?.filter_business_type ?? null,
          filter_handler: query?.filter_handler ?? null,
          filter_reporting_kpi: query?.filter_reporting_kpi ?? null,
          annual_kpi_tax_year: query?.annual_kpi_tax_year ?? null,
          [key]: value,
        },
        { quiet: true },
      );
    },
    [
      onQueryChange,
      query?.q,
      query?.sort_by,
      query?.sort_dir,
      query?.filter_operational_reporting,
      query?.filter_material,
      query?.filter_payroll,
      query?.filter_reporting_type,
      query?.filter_business_type,
      query?.filter_handler,
      query?.filter_reporting_kpi,
      query?.annual_kpi_tax_year,
    ],
  );

  const clearBusinessFilters = useCallback(() => {
    if (!onQueryChange) return;
    onQueryChange(
      {
        q: query?.q ?? null,
        sort_by: query?.sort_by ?? null,
        sort_dir: query?.sort_dir ?? null,
        filter_operational_reporting: null,
        filter_material: null,
        filter_payroll: null,
        filter_reporting_type: null,
        filter_business_type: null,
        filter_handler: null,
        filter_reporting_kpi: query?.filter_reporting_kpi ?? null,
        annual_kpi_tax_year: query?.annual_kpi_tax_year ?? null,
      },
      { quiet: true },
    );
  }, [
    onQueryChange,
    query?.q,
    query?.sort_by,
    query?.sort_dir,
    query?.filter_reporting_kpi,
    query?.annual_kpi_tax_year,
  ]);

  const focusRegistryClient = (clientId: string) => {
    setSelectedRowId(clientId);
    setSearchHitClientId(clientId);
    searchScrollClientIdRef.current = clientId;
    const row = document.querySelector(`tr[data-client-id="${CSS.escape(clientId)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    searchScrollClientIdRef.current = null;
  };

  const customColumnKeySignature = columns
    .filter((column) => column.cell_kind === 'custom')
    .map((column) => column.key)
    .sort()
    .join('|');

  useEffect(() => {
    if (!widthScope?.userId || !widthScope.organizationId) {
      setFocusedCell(null);
      setFormatRanges([]);
      return;
    }
    setFocusedCell(null);
    setFormatRanges([]);
  }, [widthScope?.organizationId, widthScope?.userId]);

  useEffect(() => {
    if (presentationWriteInFlightRef.current > 0) return;
    setCellPresentation(hydrateClientOperationsUserCellFormatting(userCellFormatting ?? {}));
  }, [userCellFormatting]);

  useEffect(() => {
    if (layoutWriteInFlightRef.current > 0) return;
    setHiddenColumns(new Set(sanitizeClientOperationsHiddenColumnKeys(userHiddenColumnKeys ?? [])));
  }, [userHiddenColumnKeys]);

  useEffect(() => {
    if (layoutWriteInFlightRef.current > 0) return;
    const customKeys = customColumnKeySignature ? customColumnKeySignature.split('|') : [];
    setColumnWidths(omitClientOperationsCustomColumnKeys(userSystemColumnWidths ?? {}, customKeys));
  }, [userSystemColumnWidths, customColumnKeySignature]);

  useEffect(() => {
    clearManualStatusOverlays(statusOverlaysRef.current);
    statusPaintSlotsRef.current.clear();
    setCoUndoStack(clearClientOperationsUndoStack());
    setRedoStack([]);
    // Personal sheet layout hydrates from the aggregate; do not wipe to empty.
  }, [widthScope?.organizationId]);

  useEffect(() => {
    setFocusedCell((current) =>
      reconcileActiveCellAfterColumnVisibility({
        active: current,
        hiddenColumnKeys: hiddenColumns,
      }),
    );
  }, [hiddenColumns]);

  useEffect(() => {
    const clientIds = rows.map((r) => r.client_id);
    const manualRowKeys = manualRows.map((r) => r.row_key);
    setFocusedCell((current) =>
      reconcileActiveCellAfterRowsChange({
        active: current,
        clientIds,
        manualRowKeys,
      }),
    );
  }, [rows, manualRows]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setColorPaletteOpen(false);
      setFillPaletteOpen(false);
      setFontSizeMenuOpen(false);
      setColumnVisibilityOpen(false);
      if (focusedCell) {
        setFocusedCell(null);
        setFormatRanges([]);
        setEditingCellKey(null);
      }
      if (fullscreenOpen) setFullscreenOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusedCell, fullscreenOpen]);

  const endFormatPointerGesture = useCallback((openPendingPicker = true) => {
    const drag = formatDragRef.current;
    const pendingPicker = pendingDatePickerRef.current;
    pendingDatePickerRef.current = null;
    if (drag.active && drag.moved) formatSuppressClickRef.current = true;
    if (openPendingPicker && pendingPicker && !drag.moved && drag.gesture === 'replace') {
      tryShowNativeDatePicker(pendingPicker);
    }
    formatDragRef.current = {
      active: false,
      moved: false,
      gesture: 'replace',
      startX: 0,
      startY: 0,
    };
  }, []);

  useEffect(() => {
    // pointerdown.preventDefault() on date inputs suppresses compatibility mouseup.
    // End the gesture on pointerup/pointercancel as well so a native picker cannot
    // leave format-drag armed (hover would then stretch the selection frame).
    const onUp = () => endFormatPointerGesture(true);
    const onAbort = () => endFormatPointerGesture(false);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onAbort, true);
    return () => {
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onAbort, true);
    };
  }, [endFormatPointerGesture]);

  useEffect(() => {
    if (!colorPaletteOpen && !fillPaletteOpen && !fontSizeMenuOpen && !reportsMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const wrap = (target as HTMLElement).closest?.(
        '.nx-co-sheet__color-picker-wrap, .nx-co-sheet__fill-picker-wrap, .nx-co-sheet__font-size-wrap, .nx-co-sheet__reports-wrap, .nx-co-sheet__reports-menu',
      );
      if (wrap) return;
      setColorPaletteOpen(false);
      setFillPaletteOpen(false);
      setFontSizeMenuOpen(false);
      setReportsMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [colorPaletteOpen, fillPaletteOpen, fontSizeMenuOpen, reportsMenuOpen]);

  useLayoutEffect(() => {
    if (!reportsMenuOpen) return;
    const place = () => {
      const el = reportsControlRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setReportsMenuPos(
        placeClientOperationsToolbarMenu({
          anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          popover: {
            width: CLIENT_OPERATIONS_REPORTS_MENU_WIDTH,
            height: reportsMenuRef.current?.offsetHeight || 120,
          },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          dir: lang === 'he' ? 'rtl' : 'ltr',
        }),
      );
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [reportsMenuOpen, lang]);

  useEffect(() => {
    if (!fullscreenOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [fullscreenOpen]);

  const reloadRegistry = useCallback(() => {
    onReloadRegistry?.();
  }, [onReloadRegistry]);

  const closeQuickProfile = useCallback(() => {
    setQuickProfile(null);
    setQuickProfileAnchor(null);
    setQuickProfileClientId(null);
    setQuickProfileLoading(false);
  }, []);

  const openQuickProfile = (r: ClientOperationsRegistryRow, anchorEl: HTMLElement) => {
    const requestedClientId = r.client_id;
    setQuickProfileAnchor(anchorEl);
    setQuickProfileClientId(requestedClientId);
    setQuickProfile(null);
    setQuickProfileLoading(true);
    apiJson<ClientOperationsClientQuickProfileAggregate>(
      moduleClientOperationsClientQuickProfile(requestedClientId)
    )
      .then((res) => {
        setQuickProfileClientId((currentClientId) => {
          if (currentClientId === requestedClientId && res.client_id === requestedClientId) {
            setQuickProfile(res);
            setQuickProfileLoading(false);
          }
          return currentClientId;
        });
      })
      .catch(() => {
        setQuickProfile(null);
        setQuickProfileAnchor(null);
        setQuickProfileClientId(null);
        setQuickProfileLoading(false);
      });
  };

  const openClientModal = (
    r: ClientOperationsRegistryRow & { email?: string | null; phone?: string | null },
    tab?: string | null,
  ) => {
    closeQuickProfile();
    const nextTab = String(tab ?? '').trim();
    setModalInitialTab(nextTab || undefined);
    setModalOpen(true);
    setModalLoading(true);
    setModalError('');
    setModalData(buildPlaceholderClientCaseFromRegistryRow(r));
    apiJson<ClientOperationsCaseResponse>(
      moduleClientOperationsCase(r.client_id, {
        operational_period_key: viewedCheckboxPeriodKey || undefined,
      }),
    )
      .then((res) => setModalData(res))
      .catch((e) => setModalError(userFacingApiMessage(e)))
      .finally(() => setModalLoading(false));
  };

  useEffect(() => {
    const clientId = String(pendingOpenClientId ?? '').trim();
    if (!clientId) return;
    const row = rows.find((r) => r.client_id === clientId);
    openClientModal(
      row ?? {
        client_id: clientId,
        client_name: pendingOpenClientSnapshot?.client_name ?? null,
        tax_id: pendingOpenClientSnapshot?.tax_id ?? null,
        email: pendingOpenClientSnapshot?.email ?? null,
        phone: pendingOpenClientSnapshot?.phone ?? null,
        business_type: null,
        payroll_flag: null,
        material_brought_flag: null,
        vat_status: null,
        income_tax_advance_status: null,
        national_insurance_status: null,
        national_insurance_deductions_status: null,
        income_tax_deductions_status: null,
        assigned_handler_user_id: null,
        vat_due_registry_display_he: null,
        notes_cell_text_he: null,
        notes_cell_label_key: null,
        notes_cell_tooltip: null,
        operational_notes_count: 0,
      },
      pendingOpenTab,
    );
    onPendingOpenConsumed?.();
    // Open once per pending id. rows listed only to prefer a registry placeholder.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- consume navigation state once
  }, [pendingOpenClientId]);

  const resetCreateClientForm = () => {
    setCreateError('');
    setCreateInvalidField(null);
    setCreateTaxId('');
    setCreateName('');
    setCreateType('business_customer');
    setCreatePhone('');
    setCreateEmail('');
    setCreateWebsite('');
    setCreateCountry('');
    setCreateCity('');
    setCreateStreet('');
    setCreatePostalCode('');
    setCreateTreatmentStartedOn(officeTodayYmd());
    setCreateBusinessOpenedOn(officeTodayYmd());
  };

  const focusCreateField = (field: CreateClientField | null) => {
    const target = firstInvalidCreateClientFocusField(field);
    const node =
      target === 'tax_id' ? createTaxIdRef.current
      : target === 'display_name' ? createNameRef.current
      : target === 'client_type' ? createTypeRef.current
      : target === 'phone' ? createPhoneRef.current
      : null;
    node?.focus();
  };

  const submitCreateCoreClient = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (!orgId || !canCreateCoreClient) return;
    if (!beginExclusiveSubmit(createInFlightRef)) return;
    setCreateSubmitting(true);
    setCreateError('');
    setCreateInvalidField(null);
    const draft = {
      tax_id: createTaxId,
      display_name: createName,
      client_type: createType,
      phone: createPhone,
      email: createEmail,
      website: createWebsite,
      country_code: createCountry,
      city: createCity,
      street: createStreet,
      postal_code: createPostalCode,
      treatment_started_on: createTreatmentStartedOn,
      business_opened_on: createBusinessOpenedOn,
    };
    const validation = validateCreateClientDraft(draft);
    if (!validation.ok) {
      setCreateInvalidField(validation.field);
      setCreateError(t(validation.messageKey));
      focusCreateField(validation.field);
      endExclusiveSubmit(createInFlightRef);
      setCreateSubmitting(false);
      return;
    }
    try {
      const created = await apiJson<{ id: string }>(orgClients(orgId), {
        method: 'POST',
        body: JSON.stringify(buildCreateClientCommandPayload(draft)),
      });
      const clientId = canonicalCreatedClientId(created);
      if (!clientId) {
        setCreateError(t('clients.errors.retryable'));
        return;
      }
      const savedPhone = createPhone.trim() || null;
      const savedEmail = createEmail.trim() || null;
      const savedName = createName.trim();
      const savedTaxId = createTaxId.trim();
      setShowCreateClient(false);
      resetCreateClientForm();
      onReloadRegistry?.({ bypassCache: true });
      closeQuickProfile();
      setModalOpen(true);
      setModalLoading(true);
      setModalError('');
      setModalData(
        buildPlaceholderClientCaseFromRegistryRow({
          client_id: clientId,
          client_name: savedName,
          tax_id: savedTaxId,
          email: savedEmail,
          phone: savedPhone,
          business_type: null,
          payroll_flag: null,
          material_brought_flag: null,
          vat_status: null,
          income_tax_advance_status: null,
          national_insurance_status: null,
          national_insurance_deductions_status: null,
          income_tax_deductions_status: null,
          assigned_handler_user_id: null,
          vat_due_registry_display_he: null,
        }),
      );
      apiJson<ClientOperationsCaseResponse>(
        moduleClientOperationsCase(clientId, {
          operational_period_key: viewedCheckboxPeriodKey || undefined,
        }),
      )
        .then((res) => setModalData(res))
        .catch((err) => setModalError(userFacingApiMessage(err)))
        .finally(() => setModalLoading(false));
    } catch (err) {
      const mapped = mapCreateClientCommandError(err);
      setCreateInvalidField(mapped.field);
      setCreateError(t(mapped.messageKey));
      focusCreateField(mapped.field);
    } finally {
      endExclusiveSubmit(createInFlightRef);
      setCreateSubmitting(false);
    }
  };

  const capById = useMemo(() => {
    const m = new Map<string, ClientOperationsToolbarCapability>();
    for (const c of toolbarCapabilities) m.set(c.id, c);
    return m;
  }, [toolbarCapabilities]);

  const visibleColumns = useMemo(
    () => columns.filter((c) => c.visible !== false && !hiddenColumns.has(c.key)),
    [columns, hiddenColumns],
  );

  // Presentation only: empty grid cells below the real/manual rows so the sheet stays one continuous
  // cell grid (vertical + horizontal borders) in every workspace, however few rows the viewer has.
  const [sheetCanvasHeight, setSheetCanvasHeight] = useState(0);
  const sheetCanvasObserverRef = useRef<ResizeObserver | null>(null);
  const sheetCanvasElRef = useRef<HTMLDivElement | null>(null);
  const sheetCanvasRef = useCallback((el: HTMLDivElement | null) => {
    sheetCanvasElRef.current = el;
    sheetCanvasObserverRef.current?.disconnect();
    sheetCanvasObserverRef.current = null;
    if (!el) return;
    setSheetCanvasHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setSheetCanvasHeight(el.clientHeight));
    observer.observe(el);
    sheetCanvasObserverRef.current = observer;
  }, []);

  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      const drag = formatDragRef.current;
      if (!drag.active) return;
      if (!formatDragHoldsPrimaryButton(event.buttons)) {
        endFormatPointerGesture(false);
        return;
      }
      const canvas = sheetCanvasElRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const delta = scrollDeltaForPointerNearEdge({
        clientX: event.clientX,
        clientY: event.clientY,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
      if (delta.x) canvas.scrollLeft += delta.x;
      if (delta.y) canvas.scrollTop += delta.y;
    };
    window.addEventListener('mousemove', onMouseMove);
    return () => window.removeEventListener('mousemove', onMouseMove);
  }, [endFormatPointerGesture]);
  const sheetFillerRowCount = Math.min(
    80,
    Math.max(0, Math.ceil(sheetCanvasHeight / SHEET_GRID_ROW_PITCH_PX) - 1 - rows.length - manualRows.length),
  );

  const persistCellPresentation = (
    next: Record<string, CellPresentation>,
    previous: Record<string, CellPresentation>,
  ) => {
    if (!canEdit || !onRegistryCommand) return;
    const cells = buildClientOperationsCellPresentationCommandCells({ previous, next });
    if (!cells.length) return;
    const operationalPeriodKey =
      period?.selected_period_key || query?.operational_period_key || renderedAggregatePeriodKey;
    if (!operationalPeriodKey) return;
    const seq = ++presentationWriteSeqRef.current;
    onInvalidateStaleLoads?.();
    const run = async () => {
      presentationWriteInFlightRef.current += 1;
      try {
        await onRegistryCommand(
          {
            command: CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND,
            operational_period_key: operationalPeriodKey,
            cells,
          },
          { requireApplied: true },
        );
      } catch (error) {
        if (seq !== presentationWriteSeqRef.current) return;
        setCellPresentation(previous);
        setCommandError(
          error instanceof ApiError
            ? localizeClientOperationsRegistryCommandError(
                { code: error.code, message: error.message },
                t,
                t('clientOperations.saveFormattingFailed'),
              )
            : error instanceof Error
              ? error.message
              : t('clientOperations.saveFormattingFailed'),
        );
      } finally {
        presentationWriteInFlightRef.current = Math.max(0, presentationWriteInFlightRef.current - 1);
      }
    };
    presentationWriteTailRef.current = presentationWriteTailRef.current.then(run, run);
  };

  const persistHiddenColumns = (next: Set<string>) => {
    if (!onRegistryCommand) return;
    const columnKeys = sanitizeClientOperationsHiddenColumnKeys(next);
    layoutWriteInFlightRef.current += 1;
    onInvalidateStaleLoads?.();
    void onRegistryCommand(
      {
        command: CLIENT_OPERATIONS_USER_HIDDEN_COLUMNS_COMMAND,
        column_keys: columnKeys,
      },
      { requireApplied: true },
    )
      .catch((error) => {
        setCommandError(
          error instanceof ApiError
            ? localizeClientOperationsRegistryCommandError(
                { code: error.code, message: error.message },
                t,
                t('clientOperations.saveColumnSettingsFailed'),
              )
            : error instanceof Error
              ? error.message
              : t('clientOperations.saveColumnSettingsFailed'),
        );
      })
      .finally(() => {
        layoutWriteInFlightRef.current = Math.max(0, layoutWriteInFlightRef.current - 1);
      });
  };

  const formatSelectionRowIds = useMemo(
    () => [...rows.map((item) => item.client_id), ...manualRows.map((item) => item.row_key)],
    [manualRows, rows],
  );

  const formatSelectionColumnKeys = useMemo(
    () => visibleColumns.map((column) => column.key),
    [visibleColumns],
  );

  const formatSelectionKeys = useMemo(
    () =>
      listClientOperationsFormatSelectionKeys({
        range: formatRanges[formatRanges.length - 1] ?? null,
        ranges: formatRanges,
        focused: focusedCell,
        rowIds: formatSelectionRowIds,
        columnKeys: formatSelectionColumnKeys,
      }),
    [formatRanges, focusedCell, formatSelectionColumnKeys, formatSelectionRowIds],
  );

  const presentationAllowsDecorativeFill = (pk: string): boolean => {
    const sep = pk.lastIndexOf('::');
    if (sep < 0) return false;
    const identity = pk.slice(0, sep);
    const colKey = pk.slice(sep + 2);
    const column = columns.find((item) => item.key === colKey);
    const clientRow = rows.find((row) => row.client_id === identity);
    if (clientRow) {
      const reporting = clientRow.reporting?.cells?.[colKey];
      return clientOperationsCellAllowsDecorativeFill({
        columnKey: colKey,
        cellKind: column?.cell_kind,
        manualStatusToken: clientRow.manual_cell_statuses?.[colKey]?.presentation_token,
        reportingTone: reporting?.tone,
        filingChrome: reporting?.filing_detail?.chrome,
        systemStatusLocked:
          (colKey === 'annual_report' && clientRow.annual_report_cell?.filing?.square_chrome === 'filed') ||
          (colKey === 'capital_declaration' &&
            clientRow.capital_declaration_cell?.filing?.square_chrome === 'filed'),
      });
    }
    const manualRow = manualRows.find((row) => row.row_key === identity);
    return clientOperationsCellAllowsDecorativeFill({
      columnKey: colKey,
      cellKind: manualRow?.cell_presentation?.[colKey]?.cell_kind ?? column?.cell_kind,
    });
  };

  const selectActiveFormatCell = (
    clientId: string,
    column: Pick<ClientOperationsRegistryColumn, 'key' | 'cell_kind'>,
    options?: { rowKey?: string; gesture?: ClientOperationsSelectionGesture },
  ) => {
    if (
      !isClientOperationsFormatEligibleColumn({
        columnKey: column.key,
        cellKind: column.cell_kind,
      })
    ) {
      return;
    }
    const next: ClientOperationsActiveCell = options?.rowKey
      ? { rowKey: options.rowKey, colKey: column.key }
      : { clientId, colKey: column.key };
    const gesture = options?.gesture ?? 'replace';
    setSelectedRowId(options?.rowKey ?? clientId);
    setFormatRanges((prev) =>
      applyFormatSelectionGesture({
        gesture,
        next,
        ranges: prev,
        focused: focusedCell,
      }),
    );
    setFocusedCell(next);
  };

  const selectAllFormatCells = () => {
    const range = tableSelectionRange({
      clientIds: rows.map((row) => row.client_id),
      manualRowKeys: manualRows.map((row) => row.row_key),
      columnKeys: formatSelectionColumnKeys,
    });
    if (!range) return;
    setFormatRanges([range]);
    setFocusedCell(range.anchor);
  };

  const beginFormatPointerSelection = (
    event: {
      shiftKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
      button: number;
      clientX: number;
      clientY: number;
      target?: EventTarget | null;
      preventDefault: () => void;
    },
    clientId: string,
    column: Pick<ClientOperationsRegistryColumn, 'key' | 'cell_kind'>,
    options?: { rowKey?: string },
  ) => {
    if (statusPaintMode) return false;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.nx-co-sheet__resize-handle, .nx-co-sheet__col-gear')) return false;
    if (
      !isClientOperationsFormatEligibleColumn({
        columnKey: column.key,
        cellKind: column.cell_kind,
      })
    ) {
      return false;
    }
    const gesture = clientOperationsSelectionGesture(event);
    const next: ClientOperationsActiveCell = options?.rowKey
      ? { rowKey: options.rowKey, colKey: column.key }
      : { clientId, colKey: column.key };
    formatPendingToggleRef.current = null;
    if (gesture === 'add') {
      const alreadySelected = formatSelectionKeys.includes(clientOperationsPresentationCellKey(next));
      if (alreadySelected) {
        formatPendingToggleRef.current = next;
        formatDragRef.current = {
          active: event.button === 0,
          moved: false,
          gesture,
          startX: event.clientX,
          startY: event.clientY,
        };
        formatSuppressClickRef.current = true;
        event.preventDefault();
        sheetCanvasElRef.current?.focus({ preventScroll: true });
        return true;
      }
    }
    selectActiveFormatCell(clientId, column, { rowKey: options?.rowKey, gesture });
    formatDragRef.current = {
      active: event.button === 0,
      moved: false,
      gesture,
      startX: event.clientX,
      startY: event.clientY,
    };
    formatSuppressClickRef.current = gesture !== 'replace';
    if (gesture !== 'replace') event.preventDefault();
    sheetCanvasElRef.current?.focus({ preventScroll: true });
    return true;
  };

  const extendFormatPointerSelection = (
    clientId: string,
    column: Pick<ClientOperationsRegistryColumn, 'key' | 'cell_kind'>,
    options?: { rowKey?: string; clientX?: number; clientY?: number; buttons?: number },
  ) => {
    const drag = formatDragRef.current;
    if (!drag.active || statusPaintMode) return;
    if (options?.buttons != null && !formatDragHoldsPrimaryButton(options.buttons)) {
      endFormatPointerGesture(false);
      return;
    }
    if (
      options?.clientX != null &&
      options?.clientY != null &&
      formatDragExceededThreshold({
        startX: drag.startX,
        startY: drag.startY,
        x: options.clientX,
        y: options.clientY,
      })
    ) {
      drag.moved = true;
    }
    if (formatPendingToggleRef.current && drag.moved) {
      const pending = formatPendingToggleRef.current;
      formatPendingToggleRef.current = null;
      selectActiveFormatCell(pending.clientId ?? pending.rowKey ?? clientId, {
        key: pending.colKey,
        cell_kind: column.cell_kind,
      }, {
        rowKey: pending.rowKey,
        gesture: 'add',
      });
    }
    selectActiveFormatCell(clientId, column, {
      rowKey: options?.rowKey,
      gesture: drag.gesture === 'add' && !drag.moved ? 'add' : 'extend',
    });
  };

  const consumeFormatSelectionClick = (event: ReactMouseEvent): boolean => {
    const pendingToggle = formatPendingToggleRef.current;
    formatPendingToggleRef.current = null;
    if (pendingToggle && !formatDragRef.current.moved) {
      const nextRanges = toggleCellInFormatSelection({
        cell: pendingToggle,
        ranges: formatRanges,
        rowIds: formatSelectionRowIds,
        columnKeys: formatSelectionColumnKeys,
      });
      setFormatRanges(nextRanges);
      const keys = listClientOperationsFormatSelectionKeys({
        range: null,
        ranges: nextRanges,
        focused: null,
        rowIds: formatSelectionRowIds,
        columnKeys: formatSelectionColumnKeys,
      });
      if (!keys.includes(clientOperationsPresentationCellKey(pendingToggle))) {
        const last = nextRanges[nextRanges.length - 1];
        setFocusedCell(last?.focus ?? null);
      }
      formatSuppressClickRef.current = false;
      return true;
    }
    const suppress = formatSuppressClickRef.current
      || shouldSuppressFormatSelectionClick({
        dragMoved: formatDragRef.current.moved,
        gesture: clientOperationsSelectionGesture(event),
      });
    formatSuppressClickRef.current = false;
    return suppress;
  };

  /** Keep active cell while clicking formatting toolbar (avoid input blur races). */
  const preserveActiveCellOnToolbarMouseDown = (event: ReactMouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('select, option, input, textarea')) return;
    event.preventDefault();
  };

  const applyPresentation = (patch: Partial<CellPresentation>) => {
    const selectedKeys = formatSelectionKeys.length
      ? formatSelectionKeys
      : focusedCell
        ? [clientOperationsPresentationCellKey(focusedCell)]
        : [];
    if (!selectedKeys.length) return;
    const fillPatch = Object.prototype.hasOwnProperty.call(patch, 'fill');
    const targets = fillPatch
      ? selectedKeys.filter((key) => presentationAllowsDecorativeFill(key))
      : selectedKeys;
    if (!targets.length) return;
    const previous = cellPresentation;
    const next = { ...previous };
    for (const key of targets) {
      const merged: CellPresentation = { ...next[key], ...patch };
      if (fillPatch && !patch.fill) {
        delete merged.fill;
      }
      next[key] = merged;
    }
    if (!skipUndoPushRef.current) {
      setCoUndoStack((history) =>
        pushClientOperationsUndoEntry(history, { kind: 'presentation', previous }),
      );
    }
    setRedoStack([]);
    setCellPresentation(next);
    persistCellPresentation(next, previous);
  };

  /**
   * Cell-specific formatting: apply to active cell when present.
   * With no active cell: update toolbar tool defaults only — no cell mutation, no domain mutation.
   */
  const commitPresentationOrToolDefault = (patch: Partial<CellPresentation>) => {
    setPresentationToolDefaults((prev) => ({
      ...prev,
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
      ...(patch.bold !== undefined ? { bold: patch.bold } : {}),
      ...(patch.italic !== undefined ? { italic: patch.italic } : {}),
      ...(patch.underline !== undefined ? { underline: patch.underline } : {}),
      ...(patch.align !== undefined ? { align: patch.align } : {}),
      ...(patch.wrap !== undefined ? { wrap: patch.wrap } : {}),
      ...(patch.fill !== undefined ? { fill: patch.fill } : {}),
      ...(patch.numberFormat !== undefined ? { numberFormat: patch.numberFormat } : {}),
    }));
    if (!focusedCell && !formatSelectionKeys.length) return;
    applyPresentation(patch);
  };

  const isCap = (id: string) => capById.get(id)?.available === true;
  const capTitle = (id: string) => {
    const c = capById.get(id);
    if (!c) return undefined;
    const label = localizeSystemLabel(t, c.label_key, c.label_he);
    if (c.available) return label;
    const reason = localizeSystemLabel(t, c.reason_key, c.reason_he ?? t('clientOperations.unavailable'));
    return `${label}: ${reason}`;
  };
  const clampWidthForColumn = (col: ClientOperationsRegistryColumn, width: number) =>
    col.cell_kind === 'custom'
      ? clampClientOperationsCustomColumnWidth(width)
      : clampClientOperationsColumnWidth(width);
  const widthForColumn = (col: ClientOperationsRegistryColumn) =>
    clampWidthForColumn(
      col,
      columnWidths[col.key] ??
        col.default_width_px ??
        (col.cell_kind === 'folder'
          ? 44
          : col.cell_kind === 'custom'
            ? CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_DEFAULT
            : 110),
    );
  const persistSystemColumnWidth = (column: ClientOperationsRegistryColumn, width: number) => {
    if (!onRegistryCommand || column.cell_kind === 'custom') return;
    layoutWriteInFlightRef.current += 1;
    onInvalidateStaleLoads?.();
    void onRegistryCommand(
      {
        command: CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND,
        column_key: column.key,
        width_px: width,
      },
      { requireApplied: true },
    )
      .catch((error) => {
        setCommandError(
          error instanceof ApiError
            ? localizeClientOperationsRegistryCommandError(
                { code: error.code, message: error.message },
                t,
                t('clientOperations.resizeColumnFailed'),
              )
            : error instanceof Error
              ? error.message
              : t('clientOperations.resizeColumnFailed'),
        );
      })
      .finally(() => {
        layoutWriteInFlightRef.current = Math.max(0, layoutWriteInFlightRef.current - 1);
      });
  };
  const persistCustomColumnWidth = (column: ClientOperationsRegistryColumn, width: number) => {
    if (!canEdit || !column.custom_column_id || !onRegistryCommand) return;
    void (async () => {
      try {
        await onRegistryCommand({
          command: 'set_client_operations_custom_column_width',
          column_id: column.custom_column_id,
          width_px: width,
        });
      } catch (error) {
        setCommandError(
          error instanceof ApiError
            ? localizeClientOperationsRegistryCommandError(
                { code: error.code, message: error.message },
                t,
                t('clientOperations.resizeColumnFailed'),
              )
            : error instanceof Error
              ? error.message
              : t('clientOperations.resizeColumnFailed'),
        );
      }
    })();
  };
  const saveColumnWidth = (column: ClientOperationsRegistryColumn, width: number) => {
    const next = { ...columnWidths, [column.key]: width };
    setColumnWidths(next);
    if (column.cell_kind === 'custom') persistCustomColumnWidth(column, width);
    else persistSystemColumnWidth(column, width);
  };
  const toggleHiddenColumn = (columnKey: string) => {
    const next = toggleClientOperationsHiddenColumn(hiddenColumns, columnKey);
    setCoUndoStack((history) =>
      pushClientOperationsUndoEntry(history, {
        kind: 'column_visibility',
        previousHiddenKeys: [...hiddenColumns],
      }),
    );
    setHiddenColumns(next);
    persistHiddenColumns(next);
  };

  const beginResize = (
    event: ReactMouseEvent,
    column: ClientOperationsRegistryColumn,
    handleEdge: ClientOperationsResizeHandleEdge = CLIENT_OPERATIONS_RESIZE_HANDLE_EDGE,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthForColumn(column);
    const direction = lang === 'he' ? 'rtl' : 'ltr';
    setIsResizingColumn(true);
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    const onMove = (moveEvent: MouseEvent) => {
      const delta = computeClientOperationsColumnResizeDelta({
        startClientX: startX,
        currentClientX: moveEvent.clientX,
        handleEdge,
        direction,
      });
      setColumnWidths((previous) => ({
        ...previous,
        [column.key]: clampWidthForColumn(column, startWidth + delta),
      }));
    };
    const onUp = (upEvent: MouseEvent) => {
      const delta = computeClientOperationsColumnResizeDelta({
        startClientX: startX,
        currentClientX: upEvent.clientX,
        handleEdge,
        direction,
      });
      const finalWidth = clampWidthForColumn(column, startWidth + delta);
      saveColumnWidth(column, finalWidth);
      if (finalWidth !== startWidth) {
        setCoUndoStack((history) =>
          pushClientOperationsUndoEntry(history, {
            kind: 'column_width',
            columnKey: column.key,
            previousWidth: startWidth,
            nextWidth: finalWidth,
          }),
        );
      }
      setIsResizingColumn(false);
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const undoPresentationOnly = (previous: Record<string, CellPresentation>) => {
    const current = cellPresentation;
    setRedoStack((history) => [...history, { presentation: current }]);
    setCellPresentation(previous);
    persistCellPresentation(previous, current);
  };
  const redoPresentation = () => {
    const next = redoStack.at(-1);
    if (!next) return;
    const current = cellPresentation;
    setCoUndoStack((history) =>
      pushClientOperationsUndoEntry(history, { kind: 'presentation', previous: current }),
    );
    setCellPresentation(next.presentation);
    persistCellPresentation(next.presentation, current);
    setRedoStack((history) => history.slice(0, -1));
  };
  const formatPresentationValue = (value: string, column: ClientOperationsRegistryColumn, presentation?: CellPresentation) => {
    if (column.cell_kind !== 'custom' || !presentation?.numberFormat || presentation.numberFormat === 'general') return value;
    const number = Number(value.replace(/[^\d.-]/g, ''));
    if (presentation.numberFormat === 'date') {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('he-IL').format(date);
    }
    if (!Number.isFinite(number)) return value;
    if (presentation.numberFormat === 'currency') return new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(number);
    if (presentation.numberFormat === 'percent') return new Intl.NumberFormat('he-IL', { style: 'percent' }).format(number);
    return new Intl.NumberFormat('he-IL').format(number);
  };
  const customCellSlotsRef = useRef<Map<string, CustomCellSaveSlot>>(new Map());
  const customCellDebounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const customCellMetaRef = useRef<
    Map<
      string,
      | {
          kind: 'custom';
          clientId: string;
          column: ClientOperationsRegistryColumn;
          identity: CustomCellSaveIdentity;
        }
      | {
          kind: 'manual';
          rowKey: string;
          manualRowSlot: number;
          column: ClientOperationsRegistryColumn;
          identity: CustomCellSaveIdentity;
        }
      | {
          kind: 'notes';
          clientId: string;
          column: ClientOperationsRegistryColumn;
          identity: CustomCellSaveIdentity;
        }
    >
  >(new Map());
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const manualRowsRef = useRef(manualRows);
  manualRowsRef.current = manualRows;
  const viewedPeriodKeyRef = useRef<string | null>(null);
  viewedPeriodKeyRef.current = query?.operational_period_key ?? period?.selected_period_key ?? null;

  useEffect(() => {
    setFilingModal(null);
    setFilingFeedback(null);
    setEvidenceFeedback(null);
  }, [query?.operational_period_key]);

  const applyAggregateReconciled = useCallback(
    (data: unknown) => {
      if (!onApplyAggregate) return;
      const aggregate = data as {
        rows?: ClientOperationsRegistryRow[];
        period?: { selected_period_key?: string };
        query?: { operational_period_key?: string };
      };
      const responsePeriod =
        aggregate?.period?.selected_period_key ??
        aggregate?.query?.operational_period_key ??
        viewedPeriodKeyRef.current ??
        '';
      const incomingRows = Array.isArray(aggregate?.rows) ? aggregate.rows : [];
      const reconciled = reconcileManualStatusRows({
        rows: incomingRows,
        overlays: statusOverlaysRef.current,
        slots: statusPaintSlotsRef.current,
        viewedPeriodKey: String(responsePeriod ?? ''),
      });
      if (reconciled === incomingRows) {
        onApplyAggregate(data);
        return;
      }
      onApplyAggregate({ ...(aggregate as object), rows: reconciled });
    },
    [onApplyAggregate],
  );

  useLayoutEffect(() => {
    const periodKey = viewedPeriodKeyRef.current ?? '';
    const reconciled = reconcileManualStatusRows({
      rows,
      overlays: statusOverlaysRef.current,
      slots: statusPaintSlotsRef.current,
      viewedPeriodKey: periodKey,
    });
    if (reconciled !== rows) onRowsChange(reconciled);
  }, [rows, onRowsChange]);
  const editingCellKeyRef = useRef(editingCellKey);
  editingCellKeyRef.current = editingCellKey;
  const customCellFlightWaitersRef = useRef<Map<string, Array<() => void>>>(new Map());

  const notifyCustomCellFlightSettled = (key: string) => {
    if (isCustomCellInFlight(customCellSlotsRef.current, key)) return;
    const waiters = customCellFlightWaitersRef.current.get(key);
    if (!waiters?.length) return;
    customCellFlightWaitersRef.current.delete(key);
    for (const resolve of waiters) resolve();
  };

  const waitForCustomCellFlight = (key: string): Promise<void> => {
    if (!isCustomCellInFlight(customCellSlotsRef.current, key)) return Promise.resolve();
    return new Promise((resolve) => {
      const list = customCellFlightWaitersRef.current.get(key) ?? [];
      list.push(resolve);
      customCellFlightWaitersRef.current.set(key, list);
    });
  };

  const makeCustomCellIdentity = (
    clientId: string,
    column: ClientOperationsRegistryColumn,
    operationalPeriodKey: string,
  ): CustomCellSaveIdentity | null => {
    const organizationId = widthScope?.organizationId?.trim() ?? '';
    const columnId = column.custom_column_id?.trim() ?? '';
    if (!organizationId || !clientId || !columnId || !operationalPeriodKey) return null;
    return { organizationId, clientId, columnId, operationalPeriodKey };
  };

  const customCellDraftForDisplay = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
  ): string | null => {
    void customCellDirtyEpoch;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeCustomCellIdentity(row.client_id, column, periodKey);
    if (!identity) return null;
    return getCustomCellSlot(customCellSlotsRef.current, customCellSaveKey(identity)).latestDraft;
  };

  /** Slot identity for manual free-text cells — uses row_key (never a fabricated client UUID). */
  const makeManualRowCellIdentity = (
    rowKey: string,
    columnKey: string,
    operationalPeriodKey: string,
  ): CustomCellSaveIdentity | null => {
    const organizationId = widthScope?.organizationId?.trim() ?? '';
    if (!organizationId || !rowKey || !columnKey || !operationalPeriodKey) return null;
    return { organizationId, clientId: rowKey, columnId: columnKey, operationalPeriodKey };
  };

  const makeNotesCellIdentity = (
    clientId: string,
    operationalPeriodKey: string,
  ): CustomCellSaveIdentity | null => {
    const organizationId = widthScope?.organizationId?.trim() ?? '';
    if (!organizationId || !clientId || !operationalPeriodKey) return null;
    return { organizationId, clientId, columnId: 'notes', operationalPeriodKey };
  };

  const notesCellDraftForDisplay = (row: ClientOperationsRegistryRow): string | null => {
    void customCellDirtyEpoch;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const overlayPk = notesDraftOverlayKey(periodKey, row.client_id);
    if (Object.prototype.hasOwnProperty.call(notesDraftOverlay, overlayPk)) {
      return notesDraftOverlay[overlayPk] ?? '';
    }
    const identity = makeNotesCellIdentity(row.client_id, periodKey);
    if (!identity) return null;
    const slot = getCustomCellSlot(customCellSlotsRef.current, customCellSaveKey(identity));
    const pending = resolvePendingNotesCellText({
      serverText: row.notes_cell_text_he ?? '',
      latestDraft: slot.latestDraft,
      sentValue: slot.sentValue,
      inFlight: slot.inFlight,
    });
    if (slot.latestDraft != null || (slot.inFlight && slot.sentValue != null)) return pending;
    return null;
  };

  const serverValueForMeta = (meta: {
    kind?: 'custom' | 'manual' | 'notes';
    clientId?: string;
    rowKey?: string;
    column: ClientOperationsRegistryColumn;
  }): string => {
    if (meta.kind === 'manual' && meta.rowKey) {
      const row = manualRowsRef.current.find((r) => r.row_key === meta.rowKey);
      return formatCustomExcelCellDisplay(row?.cells?.[meta.column.key]);
    }
    const clientId = meta.clientId;
    if (!clientId) return '';
    const row = rowsRef.current.find((r) => r.client_id === clientId);
    if (!row) return '';
    return displayForColumn(row, meta.column, t);
  };

  const clearCustomCellDebounce = (key: string) => {
    const timer = customCellDebounceTimersRef.current.get(key);
    if (timer) {
      clearTimeout(timer);
      customCellDebounceTimersRef.current.delete(key);
    }
  };

  const preserveEditorDraftIfNeeded = (
    key: string,
    meta: {
      kind?: 'custom' | 'manual' | 'notes';
      clientId?: string;
      rowKey?: string;
      column: ClientOperationsRegistryColumn;
    },
  ) => {
    const identity = meta.kind === 'manual' && meta.rowKey ? meta.rowKey : meta.clientId ?? '';
    const pk = cellKey(identity, meta.column.key);
    if (editingCellKeyRef.current !== pk) return;
    const slot = getCustomCellSlot(customCellSlotsRef.current, key);
    if (slot.latestDraft != null) setCellDraft(slot.latestDraft);
  };

  const executeCustomCellSave = async (start: CustomCellSaveStart): Promise<void> => {
    if (!onRegistryCommand) return;
    const meta = customCellMetaRef.current.get(start.key);
    if (!meta) {
      completeCustomCellSaveFailure(customCellSlotsRef.current, start.key);
      return;
    }
    setCommandError('');
    try {
      const previousValue = serverValueForMeta(meta);
      const data =
        meta.kind === 'manual'
          ? ((await onRegistryCommand(
              {
                command: 'set_client_operations_manual_row_cell_value',
                manual_row_slot: meta.manualRowSlot,
                column_key: meta.column.key,
                value: start.value,
                operational_period_key: start.identity.operationalPeriodKey,
              },
              { applyAggregate: false },
            )) as {
              rows?: ClientOperationsRegistryRow[];
              manual_rows?: ClientOperationsManualRegistryRow[];
              period?: { selected_period_key?: string | null };
              query?: { operational_period_key?: string | null };
            })
          : meta.kind === 'notes'
            ? ((await onRegistryCommand(
                {
                  command: 'set_client_operations_notes_cell',
                  client_id: start.identity.clientId,
                  value: start.value,
                  operational_period_key: start.identity.operationalPeriodKey,
                },
                { applyAggregate: false },
              )) as {
                rows?: ClientOperationsRegistryRow[];
                manual_rows?: ClientOperationsManualRegistryRow[];
                period?: { selected_period_key?: string | null };
                query?: { operational_period_key?: string | null };
              })
          : ((await onRegistryCommand(
              {
                command: 'set_client_operations_custom_column_value',
                client_id: start.identity.clientId,
                column_id: start.identity.columnId,
                value: start.value,
                // Period is bound to the dirty cell identity — never the live navigator alone.
                operational_period_key: start.identity.operationalPeriodKey,
              },
              { applyAggregate: false },
            )) as {
              rows?: ClientOperationsRegistryRow[];
              manual_rows?: ClientOperationsManualRegistryRow[];
              period?: { selected_period_key?: string | null };
              query?: { operational_period_key?: string | null };
            });

      if (
        meta.kind !== 'manual' &&
        meta.kind !== 'notes' &&
        !skipUndoPushRef.current &&
        previousValue !== start.value &&
        start.identity.organizationId &&
        start.identity.operationalPeriodKey
      ) {
        setCoUndoStack((history) =>
          pushClientOperationsUndoEntry(history, {
            kind: 'custom_cell',
            organizationId: start.identity.organizationId,
            periodKey: start.identity.operationalPeriodKey,
            clientId: start.identity.clientId,
            columnId: start.identity.columnId,
            columnKey: meta.column.key,
            previousValue,
            newValue: start.value,
          }),
        );
      }

      const responsePeriodKey =
        data?.period?.selected_period_key ?? data?.query?.operational_period_key ?? start.identity.operationalPeriodKey;
      const viewedPeriodKey = viewedPeriodKeyRef.current;
      const serverValueAfter =
        meta.kind === 'manual'
          ? (() => {
              const aggregateManualRow = Array.isArray(data?.manual_rows)
                ? data.manual_rows.find((r) => r.row_key === meta.rowKey)
                : undefined;
              return aggregateManualRow
                ? formatCustomExcelCellDisplay(aggregateManualRow.cells?.[meta.column.key])
                : start.value;
            })()
          : (() => {
              const aggregateRow = Array.isArray(data?.rows)
                ? data.rows.find((r) => r.client_id === start.identity.clientId)
                : undefined;
              return aggregateRow ? displayForColumn(aggregateRow, meta.column, t) : start.value;
            })();

      const { startNext, applyAggregateRecommended } = completeCustomCellSaveSuccess(
        customCellSlotsRef.current,
        start.key,
        start.value,
        serverValueAfter,
      );

      if (meta.kind === 'notes') {
        const overlayPk = notesDraftOverlayKey(start.identity.operationalPeriodKey, start.identity.clientId);
        const slotAfter = getCustomCellSlot(customCellSlotsRef.current, start.key);
        setNotesDraftOverlay((prev) => {
          if (slotAfter.latestDraft != null) {
            if (prev[overlayPk] === slotAfter.latestDraft) return prev;
            return { ...prev, [overlayPk]: slotAfter.latestDraft };
          }
          if (start.value === serverValueAfter) {
            if (!(overlayPk in prev)) return prev;
            const next = { ...prev };
            delete next[overlayPk];
            return next;
          }
          return prev;
        });
      }

      if (meta.kind === 'manual') {
        const writePeriod = start.identity.operationalPeriodKey;
        if (
          shouldWriteManualDraftOverlay({
            writePeriodKey: writePeriod,
            viewedPeriodKey,
          })
        ) {
          const pk = manualDraftOverlayKey(writePeriod, meta.rowKey, meta.column.key);
          const slotAfter = getCustomCellSlot(customCellSlotsRef.current, start.key);
          setManualDraftOverlay((prev) => {
            if (slotAfter.latestDraft == null) {
              if (!(pk in prev)) return prev;
              const next = { ...prev };
              delete next[pk];
              return next;
            }
            if (prev[pk] === slotAfter.latestDraft) return prev;
            return { ...prev, [pk]: slotAfter.latestDraft };
          });
        }
      }

      if (shouldCacheCellSaveAggregate({ applyAggregateRecommended, responsePeriodKey })) {
        if (
          shouldApplyCellSaveAggregate({
            responsePeriodKey,
            viewedPeriodKey,
          })
        ) {
          if (meta.kind === 'manual' && Array.isArray(data?.manual_rows)) {
            const orgId = widthScope?.organizationId?.trim() ?? '';
            const reconciledManual = reconcileManualRowsWithDirtyDrafts({
              manualRows: data.manual_rows,
              slots: customCellSlotsRef.current,
              organizationId: orgId,
              viewedPeriodKey: String(viewedPeriodKey ?? ''),
            });
            applyAggregateReconciled({ ...(data as object), manual_rows: reconciledManual });
          } else {
            applyAggregateReconciled(data);
          }
          preserveEditorDraftIfNeeded(start.key, meta);
        }
        // Off-period command completion is not applied. The viewed period waits for its own aggregate.
      }

      if (startNext) {
        await executeCustomCellSave(startNext);
      } else {
        notifyCustomCellFlightSettled(start.key);
      }
    } catch (error) {
      completeCustomCellSaveFailure(customCellSlotsRef.current, start.key);
      preserveEditorDraftIfNeeded(start.key, meta);
      if (meta.kind === 'notes') {
        const failed = getCustomCellSlot(customCellSlotsRef.current, start.key);
        const keep = failed.latestDraft ?? failed.sentValue ?? start.value;
        const overlayPk = notesDraftOverlayKey(start.identity.operationalPeriodKey, start.identity.clientId);
        setNotesDraftOverlay((prev) => (prev[overlayPk] === keep ? prev : { ...prev, [overlayPk]: keep }));
      }
      notifyCustomCellFlightSettled(start.key);
      setCustomCellDirtyEpoch((epoch) => epoch + 1);
      setCommandError(
        error instanceof ApiError
          ? localizeClientOperationsRegistryCommandError(
              { code: error.code, message: error.message },
              t,
              t('clientOperations.saveValueFailed'),
            )
          : error instanceof Error
            ? error.message
            : t('clientOperations.saveValueFailed'),
      );
    }
  };

  const kickCustomCellSave = async (key: string): Promise<void> => {
    const meta = customCellMetaRef.current.get(key);
    if (!meta) return;
    const start = tryStartCustomCellSave(
      customCellSlotsRef.current,
      meta.identity,
      serverValueForMeta(meta),
    );
    if (!start) return;
    await executeCustomCellSave(start);
  };

  const flushCustomCellKey = async (
    key: string,
    options?: { clearEditingKey?: string | null },
  ): Promise<void> => {
    clearCustomCellDebounce(key);
    const meta = customCellMetaRef.current.get(key);
    if (!meta) return;

    for (let guard = 0; guard < 20; guard += 1) {
      if (isCustomCellInFlight(customCellSlotsRef.current, key)) {
        await waitForCustomCellFlight(key);
        continue;
      }
      const start = tryStartCustomCellSave(
        customCellSlotsRef.current,
        meta.identity,
        serverValueForMeta(meta),
      );
      if (!start) break;
      await executeCustomCellSave(start);
    }

    // Only clear editor if still on the flushed cell (switching cells must not wipe the new editor).
    if (options?.clearEditingKey != null) {
      const slot = getCustomCellSlot(customCellSlotsRef.current, key);
      if (!slot.inFlight && (slot.latestDraft == null || slot.latestDraft === serverValueForMeta(meta))) {
        setEditingCellKey((current) => (current === options.clearEditingKey ? null : current));
      }
    }
  };

  const scheduleCustomCellAutosave = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ) => {
    if (!canEdit || !column.editable || !column.custom_column_id || !onRegistryCommand) return;
    if (row.work_cells_enabled === false) return;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeCustomCellIdentity(row.client_id, column, periodKey);
    if (!identity) return;
    const key = rememberCustomCellDraft(customCellSlotsRef.current, identity, value);
    customCellMetaRef.current.set(key, { kind: 'custom', clientId: row.client_id, column, identity });
    clearCustomCellDebounce(key);
    customCellDebounceTimersRef.current.set(
      key,
      setTimeout(() => {
        customCellDebounceTimersRef.current.delete(key);
        void kickCustomCellSave(key);
      }, 500),
    );
  };

  const commitCustomCellEdit = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ) => {
    if (!canEdit || !column.editable || !column.custom_column_id || !onRegistryCommand) return;
    if (row.work_cells_enabled === false) return;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeCustomCellIdentity(row.client_id, column, periodKey);
    if (!identity) return;
    const key = rememberCustomCellDraft(customCellSlotsRef.current, identity, value);
    customCellMetaRef.current.set(key, { kind: 'custom', clientId: row.client_id, column, identity });
    const pk = cellKey(row.client_id, column.key);
    // Excel UX: leave the cell immediately; persistence continues via single-flight queue.
    setEditingCellKey((current) => (current === pk ? null : current));
    void flushCustomCellKey(key);
  };

  const beginCustomCellEdit = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
  ) => {
    if (!canEdit || !column.editable || !column.custom_column_id) return;
    if (row.work_cells_enabled === false) return;
    if (statusPaintMode) return;
    const pk = cellKey(row.client_id, column.key);
    selectActiveFormatCell(row.client_id, column);
    if (editingCellKeyRef.current === pk) return;
    setEditingCellKey(pk);
    setCellDraft(displayCustomColumnValue(row, column, customCellDraftForDisplay(row, column)));
  };

  const beginNotesCellEdit = (row: ClientOperationsRegistryRow, column: ClientOperationsRegistryColumn) => {
    if (!canEdit || row.work_cells_enabled === false) return;
    if (statusPaintMode) return;
    const pk = cellKey(row.client_id, column.key);
    selectActiveFormatCell(row.client_id, column);
    if (editingCellKeyRef.current === pk) return;
    setEditingCellKey(pk);
    setCellDraft(notesCellDraftForDisplay(row) ?? row.notes_cell_text_he ?? '');
  };

  const rememberNotesCellDraft = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ): string | null => {
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeNotesCellIdentity(row.client_id, periodKey);
    if (!identity) return null;
    const key = rememberCustomCellDraft(customCellSlotsRef.current, identity, value);
    customCellMetaRef.current.set(key, { kind: 'notes', clientId: row.client_id, column, identity });
    const overlayPk = notesDraftOverlayKey(periodKey, row.client_id);
    setNotesDraftOverlay((prev) => (prev[overlayPk] === value ? prev : { ...prev, [overlayPk]: value }));
    setCustomCellDirtyEpoch((epoch) => epoch + 1);
    return key;
  };

  const commitNotesCellEdit = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ) => {
    if (!canEdit || row.work_cells_enabled === false || !onRegistryCommand) return;
    const key = rememberNotesCellDraft(row, column, value);
    const pk = cellKey(row.client_id, column.key);
    setEditingCellKey((current) => (current === pk ? null : current));
    if (!key) return;
    void flushCustomCellKey(key);
  };

  const cancelNotesCellEdit = (row: ClientOperationsRegistryRow, column: ClientOperationsRegistryColumn) => {
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeNotesCellIdentity(row.client_id, periodKey);
    const overlayPk = notesDraftOverlayKey(periodKey, row.client_id);
    if (identity) {
      const key = customCellSaveKey(identity);
      clearCustomCellDebounce(key);
      customCellSlotsRef.current.delete(key);
      customCellMetaRef.current.delete(key);
    }
    setNotesDraftOverlay((prev) => {
      if (!(overlayPk in prev)) return prev;
      const next = { ...prev };
      delete next[overlayPk];
      return next;
    });
    setCellDraft(row.notes_cell_text_he ?? '');
    const pk = cellKey(row.client_id, column.key);
    setEditingCellKey((current) => (current === pk ? null : current));
    setCustomCellDirtyEpoch((epoch) => epoch + 1);
  };

  const scheduleManualRowCellAutosave = (
    row: ClientOperationsManualRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ) => {
    const cellPres = row.cell_presentation?.[column.key];
    if (!canEdit || cellPres?.cell_kind !== 'manual_text' || !cellPres.editable || !onRegistryCommand) return;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeManualRowCellIdentity(row.row_key, column.key, periodKey);
    if (!identity) return;
    const key = rememberCustomCellDraft(customCellSlotsRef.current, identity, value);
    customCellMetaRef.current.set(key, {
      kind: 'manual',
      rowKey: row.row_key,
      manualRowSlot: row.manual_row_slot,
      column,
      identity,
    });
    const pk = manualDraftOverlayKey(periodKey, row.row_key, column.key);
    if (
      shouldWriteManualDraftOverlay({
        writePeriodKey: periodKey,
        viewedPeriodKey: periodKey,
      })
    ) {
      setManualDraftOverlay((prev) => (prev[pk] === value ? prev : { ...prev, [pk]: value }));
    }
    // Manual rows: no debounce — first keystroke starts save immediately (single-flight + coalesce).
    clearCustomCellDebounce(key);
    void kickCustomCellSave(key);
  };

  const commitManualRowCellEdit = (
    row: ClientOperationsManualRegistryRow,
    column: ClientOperationsRegistryColumn,
    value: string,
  ) => {
    const cellPres = row.cell_presentation?.[column.key];
    if (!canEdit || cellPres?.cell_kind !== 'manual_text' || !cellPres.editable || !onRegistryCommand) return;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeManualRowCellIdentity(row.row_key, column.key, periodKey);
    if (!identity) return;
    const key = rememberCustomCellDraft(customCellSlotsRef.current, identity, value);
    customCellMetaRef.current.set(key, {
      kind: 'manual',
      rowKey: row.row_key,
      manualRowSlot: row.manual_row_slot,
      column,
      identity,
    });
    const pk = cellKey(row.row_key, column.key);
    setEditingCellKey((current) => (current === pk ? null : current));
    void flushCustomCellKey(key);
  };

  const beginManualRowCellEdit = (
    row: ClientOperationsManualRegistryRow,
    column: ClientOperationsRegistryColumn,
  ) => {
    const cellPres = row.cell_presentation?.[column.key];
    if (!canEdit || cellPres?.cell_kind !== 'manual_text' || !cellPres.editable) return;
    if (statusPaintMode) return;
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const pk = cellKey(row.row_key, column.key);
    const overlayPk = manualDraftOverlayKey(periodKey, row.row_key, column.key);
    selectActiveFormatCell(row.row_key, column, { rowKey: row.row_key });
    if (editingCellKeyRef.current === pk) return;
    setEditingCellKey(pk);
    const overlay = manualDraftOverlay[overlayPk];
    setCellDraft(
      overlay != null ? overlay : formatCustomExcelCellDisplay(row.cells?.[column.key]),
    );
  };

  const moveExcelEditToNextCell = (current: {
    rowKind: 'client' | 'manual';
    rowId: string;
    columnKey: string;
  }) => {
    const next = nextClientOperationsExcelEditableCell({
      current,
      cells: listClientOperationsExcelEditableCells({
        clientRows: rows,
        manualRows,
        columns: visibleColumns,
      }),
    });
    if (!next) return;
    if (next.rowKind === 'client') {
      const nextRow = rows.find((row) => row.client_id === next.rowId);
      const nextColumn = visibleColumns.find((column) => column.key === next.columnKey);
      if (nextRow && nextColumn) {
        if (nextColumn.cell_kind === 'notes') beginNotesCellEdit(nextRow, nextColumn);
        else beginCustomCellEdit(nextRow, nextColumn);
      }
      return;
    }
    const nextRow = manualRows.find((row) => row.row_key === next.rowId);
    const nextColumn = visibleColumns.find((column) => column.key === next.columnKey);
    if (nextRow && nextColumn) beginManualRowCellEdit(nextRow, nextColumn);
  };

  const cancelManualRowCellEdit = (
    row: ClientOperationsManualRegistryRow,
    column: ClientOperationsRegistryColumn,
  ) => {
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeManualRowCellIdentity(row.row_key, column.key, periodKey);
    const overlayPk = manualDraftOverlayKey(periodKey, row.row_key, column.key);
    if (identity) {
      const key = customCellSaveKey(identity);
      clearCustomCellDebounce(key);
      customCellSlotsRef.current.delete(key);
      customCellMetaRef.current.delete(key);
    }
    setManualDraftOverlay((prev) => {
      if (!(overlayPk in prev)) return prev;
      const next = { ...prev };
      delete next[overlayPk];
      return next;
    });
    setEditingCellKey(null);
  };

  const flushDirtyBeforePeriodChange = (nextPeriodKey: string) => {
    // Kick dirty/in-flight saves for their bound periods; do NOT block tab switch.
    const keys = new Set<string>([
      ...customCellSlotsRef.current.keys(),
      ...customCellDebounceTimersRef.current.keys(),
      ...customCellMetaRef.current.keys(),
    ]);
    for (const key of keys) clearCustomCellDebounce(key);
    for (const key of keys) void flushCustomCellKey(key);
    setEditingCellKey(null);
    setCellDraft('');
    setManualDraftOverlay({});
    if (dropOptimisticCheckboxesForOtherPeriod(optimisticChecksRef.current, nextPeriodKey)) {
      setOptimisticChecks(new Map(optimisticChecksRef.current));
    }
    if (shouldClearActiveCellOnPeriodChange()) {
      setFocusedCell(null);
      setFormatRanges([]);
    }
    const historicalFlush = historicalFlushRef.current;
    if (historicalFlush) void historicalFlush().catch(() => undefined);
    onPeriodChange?.(nextPeriodKey);
  };

  const paintCellManualStatus = (
    row: ClientOperationsRegistryRow,
    columnKey: string,
    options?: { skipUndoPush?: boolean },
  ): boolean => {
    if (!canEdit || !onRegistryCommand || !statusPaintMode) return false;
    if (columnKey === 'folder' || columnKey === 'client_name') return false;
    if (columnKey === 'income_tax_advance' && registryIncomeTaxAdvanceShowsExternalSquare(row)) return false;
    if (columnKey === 'vat' && registryVatShowsExternalSquare(row)) return false;
    const cap = row.manual_cell_statuses?.[columnKey];
    if (!cap) return false;
    const nextStatus: ManualStatusPaintIntent =
      statusPaintMode === 'clear' ? null : statusPaintMode;
    if (statusPaintMode === 'clear' && !cap.allowed_statuses.includes('clear')) return false;
    if (statusPaintMode !== 'clear' && !cap.allowed_statuses.includes(statusPaintMode)) return false;

    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const paintKey = manualStatusPaintKey(row.client_id, columnKey, periodKey);
    const previousCap = { ...cap };
    const previousStatus = (cap.status ?? null) as ManualStatusPaintIntent;
    rememberManualStatusPaintIntent(statusPaintSlotsRef.current, paintKey, nextStatus);
    statusOverlayGenRef.current += 1;
    setManualStatusOverlay(
      statusOverlaysRef.current,
      paintKey,
      nextStatus,
      statusOverlayGenRef.current,
    );
    onInvalidateStaleLoads?.();

    if (!options?.skipUndoPush && !skipUndoPushRef.current && previousStatus !== nextStatus) {
      const organizationId = widthScope?.organizationId?.trim() ?? '';
      if (organizationId && periodKey) {
        setCoUndoStack((history) =>
          pushClientOperationsUndoEntry(history, {
            kind: 'manual_status',
            organizationId,
            periodKey,
            clientId: row.client_id,
            columnKey,
            previousStatus,
            newStatus: nextStatus,
          }),
        );
      }
    }

    // Optimistic local paint from latest rows (presentation only) until aggregate returns.
    onRowsChange(
      rowsRef.current.map((r) => {
        if (r.client_id !== row.client_id) return r;
        const current = r.manual_cell_statuses ?? {};
        const existing = current[columnKey] ?? {
          status: null,
          presentation_token: null,
          allowed_statuses: cap.allowed_statuses,
          operational_square_count: cap.operational_square_count,
        };
        return {
          ...r,
          manual_cell_statuses: {
            ...current,
            [columnKey]: {
              ...existing,
              status: nextStatus,
              presentation_token: nextStatus,
              allowed_statuses:
                nextStatus == null
                  ? existing.allowed_statuses.filter((s) => s !== 'clear')
                  : Array.from(new Set([...existing.allowed_statuses, 'clear' as const])),
            },
          },
        };
      }),
    );

    const executePaint = async (start: ManualStatusPaintStart): Promise<void> => {
      try {
        const data = await onRegistryCommand(
          {
            command: 'set_client_operations_cell_manual_status',
            client_id: row.client_id,
            column_key: columnKey,
            operational_period_key: periodKey || null,
            status: start.status,
          },
          { applyAggregate: false },
        );
        const { startNext, applyAggregateRecommended } = completeManualStatusPaintSuccess(
          statusPaintSlotsRef.current,
          start.key,
          start.status,
        );
        if (applyAggregateRecommended) {
          const viewed = query?.operational_period_key ?? period?.selected_period_key ?? null;
          const responsePeriod =
            (data as { period?: { selected_period_key?: string }; query?: { operational_period_key?: string } })
              ?.period?.selected_period_key ??
            (data as { query?: { operational_period_key?: string } })?.query?.operational_period_key ??
            periodKey;
          if (String(responsePeriod ?? '') === String(viewed ?? '')) {
            onInvalidateStaleLoads?.();
            applyAggregateReconciled(data);
          }
        }
        if (startNext) await executePaint(startNext);
      } catch (error) {
        completeManualStatusPaintFailure(statusPaintSlotsRef.current, start.key);
        // Rollback optimistic paint for this cell.
        setManualStatusOverlay(
          statusOverlaysRef.current,
          paintKey,
          previousStatus,
          ++statusOverlayGenRef.current,
        );
        onRowsChange(
          rowsRef.current.map((r) => {
            if (r.client_id !== row.client_id) return r;
            const current = r.manual_cell_statuses ?? {};
            return {
              ...r,
              manual_cell_statuses: {
                ...current,
                [columnKey]: previousCap,
              },
            };
          }),
        );
        setCommandError(error instanceof Error ? error.message : t('clientOperations.updateStatusFailed'));
        onReloadRegistry?.();
      }
    };

    const start = tryStartManualStatusPaint(statusPaintSlotsRef.current, paintKey);
    if (start) void executePaint(start);
    return true;
  };

  const restoreManualStatusFromUndo = async (entry: Extract<CoUndoEntry, { kind: 'manual_status' }>) => {
    if (!onRegistryCommand) return;
    const paintKey = manualStatusPaintKey(entry.clientId, entry.columnKey, entry.periodKey);
    const restoreStatus = entry.previousStatus;
    rememberManualStatusPaintIntent(statusPaintSlotsRef.current, paintKey, restoreStatus);
    statusOverlayGenRef.current += 1;
    setManualStatusOverlay(
      statusOverlaysRef.current,
      paintKey,
      restoreStatus,
      statusOverlayGenRef.current,
    );
    onInvalidateStaleLoads?.();
    onRowsChange(
      rowsRef.current.map((r) => {
        if (r.client_id !== entry.clientId) return r;
        const current = r.manual_cell_statuses ?? {};
        const existing = current[entry.columnKey] ?? {
          status: null,
          presentation_token: null,
          allowed_statuses: ['ready', 'sent_for_approval', 'completed', 'clear'] as Array<
            'ready' | 'sent_for_approval' | 'completed' | 'clear'
          >,
          operational_square_count: 0,
        };
        return {
          ...r,
          manual_cell_statuses: {
            ...current,
            [entry.columnKey]: {
              ...existing,
              status: restoreStatus,
              presentation_token: restoreStatus,
              allowed_statuses:
                restoreStatus == null
                  ? existing.allowed_statuses.filter((s) => s !== 'clear')
                  : Array.from(new Set([...existing.allowed_statuses, 'clear' as const])),
            },
          },
        };
      }),
    );

    const executePaint = async (start: ManualStatusPaintStart): Promise<void> => {
      try {
        const data = await onRegistryCommand(
          {
            command: 'set_client_operations_cell_manual_status',
            client_id: entry.clientId,
            column_key: entry.columnKey,
            operational_period_key: entry.periodKey || null,
            status: start.status,
          },
          { applyAggregate: false },
        );
        const { startNext, applyAggregateRecommended } = completeManualStatusPaintSuccess(
          statusPaintSlotsRef.current,
          start.key,
          start.status,
        );
        if (applyAggregateRecommended) {
          const viewed = viewedPeriodKeyRef.current;
          const responsePeriod =
            (data as { period?: { selected_period_key?: string }; query?: { operational_period_key?: string } })
              ?.period?.selected_period_key ??
            (data as { query?: { operational_period_key?: string } })?.query?.operational_period_key ??
            entry.periodKey;
          if (String(responsePeriod ?? '') === String(viewed ?? '')) {
            onInvalidateStaleLoads?.();
            applyAggregateReconciled(data);
          }
        }
        if (startNext) await executePaint(startNext);
      } catch (error) {
        completeManualStatusPaintFailure(statusPaintSlotsRef.current, start.key);
        setCommandError(error instanceof Error ? error.message : t('clientOperations.clearStatusFailed'));
        onReloadRegistry?.();
      }
    };

    const start = tryStartManualStatusPaint(statusPaintSlotsRef.current, paintKey);
    if (start) await executePaint(start);
  };

  const restoreCustomCellFromUndo = async (entry: Extract<CoUndoEntry, { kind: 'custom_cell' }>) => {
    if (!onRegistryCommand) return;
    skipUndoPushRef.current = true;
    try {
      const data = await onRegistryCommand({
        command: 'set_client_operations_custom_column_value',
        client_id: entry.clientId,
        column_id: entry.columnId,
        value: entry.previousValue,
        operational_period_key: entry.periodKey,
      });
      const viewed = viewedPeriodKeyRef.current;
      if (String(entry.periodKey) === String(viewed ?? '')) {
        onInvalidateStaleLoads?.();
        applyAggregateReconciled(data);
      }
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : t('clientOperations.clearValueFailed'));
      onReloadRegistry?.();
    } finally {
      skipUndoPushRef.current = false;
    }
  };

  const undoLastAction = () => {
    const { entry, stack } = popClientOperationsUndoEntry(coUndoStack);
    if (!entry) return;
    setCoUndoStack(stack);
    if (entry.kind === 'presentation') {
      undoPresentationOnly(entry.previous as Record<string, CellPresentation>);
      return;
    }
    if (entry.kind === 'manual_status') {
      void restoreManualStatusFromUndo(entry);
      return;
    }
    if (entry.kind === 'custom_cell') {
      void restoreCustomCellFromUndo(entry);
      return;
    }
    if (entry.kind === 'column_visibility') {
      const restored = new Set(entry.previousHiddenKeys);
      setHiddenColumns(restored);
      persistHiddenColumns(restored);
      return;
    }
    if (entry.kind === 'column_width') {
      const restoredWidths = { ...columnWidths, [entry.columnKey]: entry.previousWidth };
      setColumnWidths(restoredWidths);
      const restoredColumn = columns.find((column) => column.key === entry.columnKey);
      if (restoredColumn?.cell_kind === 'custom') {
        persistCustomColumnWidth(restoredColumn, entry.previousWidth);
      } else if (restoredColumn) {
        persistSystemColumnWidth(restoredColumn, entry.previousWidth);
      }
    }
  };

  const handlePrint = () => {
    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? null;
    const printColumns: ClientOperationsPrintColumn[] = visibleColumns
      .filter((c) => c.cell_kind !== 'folder' && c.key !== 'folder')
      .map((c) => ({ key: c.key, label: c.label, cell_kind: c.cell_kind }));
    const printRows: ClientOperationsPrintRow[] = rows.map((r) => ({
      client_id: r.client_id,
      client_name: r.client_name,
      cells: r.cells as Record<string, string | null | undefined>,
      pcn_display: r.pcn_display,
      notes_cell_text_he: r.notes_cell_text_he,
      operational_notes_count: r.operational_notes_count,
      material_brought_flag: r.material_brought_flag,
      material_brought_cell: r.material_brought_cell,
      material_cells: r.material_cells
        ? {
            vat: r.material_cells.vat,
            income_tax_advance: r.material_cells.income_tax_advance,
            payroll: r.material_cells.payroll,
          }
        : undefined,
      national_insurance_deductions_cell: r.national_insurance_deductions_cell,
      income_tax_deductions_cell: r.income_tax_deductions_cell,
      annual_report_cell: r.annual_report_cell,
      capital_declaration_cell: r.capital_declaration_cell,
      manual_cell_statuses: r.manual_cell_statuses,
    }));
    const printableManualRows = selectPrintableManualRows(manualRows);
    const printManualRows: ClientOperationsPrintRow[] = printableManualRows.map((r) => ({
      client_id: r.row_key,
      client_name: r.cells?.client_name ?? null,
      cells: r.cells as Record<string, string | null | undefined>,
    }));
    const printableKeys = selectPrintableColumnKeys({
      columns: printColumns,
      rows: [...printRows, ...printManualRows],
    });
    const printableCols = visibleColumns.filter((c) => printableKeys.includes(c.key));
    const periodHeading =
      formatClientOperationsPeriodHeading(periodKey) || t('clientOperations.periodFallback');

    const tableHeaders = printableCols.map((col) => `<th>${escapeHtml(col.label)}</th>`).join('');
    const clientTableRows = rows
      .map((r) => {
        const cells = printableCols
          .map((col) => {
            const statusToken = r.manual_cell_statuses?.[col.key]?.presentation_token ?? null;
            const statusClass = statusToken ? ` is-manual-status-${statusToken}` : '';
            const value = escapeHtml(displayForColumn(r, col, t));
            return `<td class="${statusClass}">${value}</td>`;
          })
          .join('');
        return `<tr>${cells}</tr>`;
      })
      .join('');
    const manualTableRows = printableManualRows
      .map((r) => {
        const cells = printableCols
          .map((col) => {
            const cellPres = r.cell_presentation?.[col.key];
            const raw =
              cellPres?.cell_kind === 'folder'
                ? ''
                : formatCustomExcelCellDisplay(r.cells?.[col.key]);
            return `<td>${escapeHtml(raw)}</td>`;
          })
          .join('');
        return `<tr data-row-kind="manual">${cells}</tr>`;
      })
      .join('');
    const tableRows = `${clientTableRows}${manualTableRows}`;

    const printDir = lang === 'he' ? 'rtl' : 'ltr';
    const printWin = window.open('', '_blank', 'width=1200,height=850');
    if (!printWin) return;
    printWin.document.write(`<!DOCTYPE html>
<html dir="${printDir}" lang="${lang}">
<head>
<meta charset="UTF-8">
<title>${t('clientOperations.moduleTitle')} — ${periodHeading}</title>
<style>
  @page { size: landscape; margin: 1cm; }
  body { font-family: Arial, sans-serif; font-size: 11px; direction: ${printDir}; margin: 0; }
  h1 { font-size: 13px; font-weight: 700; margin: 0 0 6px; color: #123756; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  th, td { border: 1px solid #ccc; padding: 3px 6px; text-align: right; white-space: nowrap; font-size: 11px; vertical-align: middle; }
  th { background: #f4f6f8; font-weight: 700; color: #123756; }
  .is-manual-status-ready { background: #ffd43b; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .is-manual-status-sent_for_approval { background: #3478e8; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .is-manual-status-completed { background: #35d77a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media print { @page { size: landscape; } }
</style>
</head>
<body>
<h1>${t('clientOperations.moduleTitle')} — ${periodHeading}</h1>
<table>
<thead><tr>${tableHeaders}</tr></thead>
<tbody>${tableRows}</tbody>
</table>
</body>
</html>`);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
      printWin.close();
    }, 400);
  };

  const openPrintableReport = async (
    reportType: 'annual_to_handle' | 'capital_to_handle' | 'submitted',
  ) => {
    if (reportsBusy) return;
    setReportsMenuOpen(false);
    setReportsError(null);
    setReportsBusy(true);
    const printDir = lang === 'he' ? 'rtl' : 'ltr';
    const printWin = window.open('', '_blank', 'width=1200,height=850');
    if (!printWin) {
      setReportsBusy(false);
      return;
    }
    printWin.document.write(
      buildClientOperationsPrintableReportLoadingHtml({
        dir: printDir,
        locale: lang,
        title: t('clientOperations.reports'),
        message: t('clientOperations.reportsOpening'),
      }),
    );
    printWin.document.close();
    try {
      const aggregate = await apiJson<ClientOperationsPrintableReportAggregate>(
        moduleClientOperationsPrintableReport({
          report_type: reportType,
          operational_period_key: query?.operational_period_key ?? period?.selected_period_key ?? null,
          workspace_scope: query?.workspace_scope ?? null,
          workspace_subject_user_id: query?.workspace_subject_user_id ?? null,
        }),
      );
      if (printWin.closed) return;
      printWin.document.open();
      printWin.document.write(buildClientOperationsPrintableReportPreviewHtml(aggregate));
      printWin.document.close();
      printWin.focus();
    } catch (error) {
      if (!printWin.closed) printWin.close();
      setReportsError(userFacingApiMessage(error));
    } finally {
      setReportsBusy(false);
    }
  };

  const cancelCustomCellEdit = (
    row: ClientOperationsRegistryRow,
    column: ClientOperationsRegistryColumn,
  ) => {
    const periodKey = query?.operational_period_key ?? period?.selected_period_key ?? '';
    const identity = makeCustomCellIdentity(row.client_id, column, periodKey);
    if (identity) {
      const key = customCellSaveKey(identity);
      clearCustomCellDebounce(key);
      customCellSlotsRef.current.delete(key);
      customCellMetaRef.current.delete(key);
    }
    setEditingCellKey(null);
  };

  const editCustomCell = async (row: ClientOperationsRegistryRow, column: ClientOperationsRegistryColumn) => {
    if (!canEdit || !column.editable || !column.custom_column_id || !onRegistryCommand) return;
    if (row.work_cells_enabled === false) return;
    const current = displayForColumn(row, column, t);
    const value = window.prompt((column.label ?? '').trim() || t('clientOperations.value'), current);
    if (value === null) return;
    setCommandError('');
    try {
      await onRegistryCommand({
        command: 'set_client_operations_custom_column_value',
        client_id: row.client_id,
        column_id: column.custom_column_id,
        value,
        operational_period_key: query?.operational_period_key ?? period?.selected_period_key ?? null,
      });
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : t('clientOperations.saveValueFailed'));
    }
  };

  const [columnSettingsTarget, setColumnSettingsTarget] = useState<ClientOperationsRegistryColumn | null>(null);
  const columnSettingsCloseRef = useRef<() => void>(() => {});
  const columnSettingsSave = useClientOperationsModalSave({
    closeOnSuccess: true,
    successHoldMs: 800,
    onClose: () => columnSettingsCloseRef.current(),
  });
  const addColumnCloseRef = useRef<() => void>(() => {});
  const addColumnSave = useClientOperationsModalSave({
    closeOnSuccess: true,
    successHoldMs: 700,
    onClose: () => addColumnCloseRef.current(),
  });
  const niSave = useClientOperationsModalSave({
    closeOnSuccess: false,
    successHoldMs: 800,
  });
  const [settingsSelectedPeriods, setSettingsSelectedPeriods] = useState<string[]>([]);
  const [settingsAutoFuture, setSettingsAutoFuture] = useState(false);
  const [settingsStartPeriod, setSettingsStartPeriod] = useState<string>('');
  const [settingsLegacyBaseline, setSettingsLegacyBaseline] = useState<string>('');
  const [periodSetupSelection, setPeriodSetupSelection] = useState<string[]>([]);
  const [periodSetupSelectAll, setPeriodSetupSelectAll] = useState(false);

  useEffect(() => {
    if (!userColumnPeriodSetup?.needed || !userColumnPeriodSetup.eligible_columns.length) return;
    const pre = userColumnPeriodSetup.eligible_columns.filter((c) => c.preselected).map((c) => c.column_id);
    setPeriodSetupSelection(pre);
    setPeriodSetupSelectAll(pre.length === userColumnPeriodSetup.eligible_columns.length && pre.length > 0);
  }, [userColumnPeriodSetup]);

  const openColumnSettings = (column: ClientOperationsRegistryColumn) => {
    const visibleStarts = [...(column.visible_period_keys ?? [])].sort();
    const start =
      column.auto_extend_from_period_key ??
      visibleStarts[0] ??
      period?.selected_period_key ??
      query?.operational_period_key ??
      '';
    setColumnSettingsTarget(column);
    setSettingsStartPeriod(start);
    setSettingsAutoFuture(Boolean(column.auto_extend_to_future));
    setSettingsSelectedPeriods(
      [...(column.visible_period_keys ?? [])].filter((key) => !start || key >= start),
    );
    setSettingsLegacyBaseline(column.legacy_baseline_period_key ?? period?.selected_period_key ?? '');
    columnSettingsSave.reset();
  };

  columnSettingsCloseRef.current = () => {
    setColumnSettingsTarget(null);
  };

  const saveColumnSettings = async () => {
    if (!columnSettingsTarget?.custom_column_id || !onRegistryCommand) return;
    setCommandError('');
    await columnSettingsSave.run(async () => {
      await onRegistryCommand({
        command: 'set_client_operations_custom_column_period_settings',
        column_id: columnSettingsTarget.custom_column_id,
        operational_period_key: query?.operational_period_key ?? period?.selected_period_key ?? null,
        selected_periods: settingsSelectedPeriods.filter(
          (key) => !settingsStartPeriod || key >= settingsStartPeriod,
        ),
        auto_extend_to_future: settingsAutoFuture,
        start_period_key: settingsStartPeriod || null,
        auto_extend_from_period_key: settingsStartPeriod || null,
        legacy_baseline_period_key: columnSettingsTarget.legacy_baseline_required
          ? settingsLegacyBaseline || null
          : null,
      });
    });
  };

  const confirmPeriodSetup = async () => {
    if (!userColumnPeriodSetup?.needed || !onRegistryCommand) return;
    setCommandError('');
    try {
      await onRegistryCommand({
        command: 'initialize_client_operations_user_columns_for_period',
        operational_period_key: userColumnPeriodSetup.operational_period_key,
        column_ids: periodSetupSelection,
      });
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : t('clientOperations.initPeriodColumnsFailed'));
    }
  };

  const targetPeriodKeyForCopy =
    period?.selected_period_key ?? query?.operational_period_key ?? '';
  const sourcePeriodsForCopy = useMemo(
    () =>
      sourcePeriodsForUserPeriodDataCopy(userPeriodDataCopySourcePeriods, targetPeriodKeyForCopy),
    [userPeriodDataCopySourcePeriods, targetPeriodKeyForCopy],
  );

  const collectTargetConflictSignals = useCallback(() => {
    const customKeys = columns.filter((c) => c.cell_kind === 'custom').map((c) => c.key);
    const customCellTexts = rows.flatMap((row) =>
      customKeys.map((key) => String(row.cells?.[key] ?? '')),
    );
    const manualCellTexts = manualRows.flatMap((row) =>
      Object.entries(row.cells ?? {})
        .filter(([key]) => key !== 'folder')
        .map(([, value]) => String(value ?? '')),
    );
    return { customCellTexts, manualCellTexts };
  }, [columns, rows, manualRows]);

  const executePeriodDataCopy = useCallback(
    async (sourcePeriodKey: string, mode: UserPeriodDataCopyMode) => {
      if (!canEdit || !onRegistryCommand || !targetPeriodKeyForCopy) return;
      setPeriodCopyBusy(true);
      setCommandError('');
      setPeriodCopySourceOpen(false);
      setPeriodCopySelectedSource(null);
      try {
        await onRegistryCommand(
          buildCopyUserPeriodDataCommandBody({
            sourcePeriodKey,
            targetPeriodKey: targetPeriodKeyForCopy,
            mode,
            query: {
              q: query?.q ?? null,
              sort_by: query?.sort_by ?? null,
              sort_dir: query?.sort_dir ?? null,
              filter_operational_reporting: query?.filter_operational_reporting ?? null,
              filter_material: query?.filter_material ?? null,
              filter_payroll: query?.filter_payroll ?? null,
              filter_reporting_type: query?.filter_reporting_type ?? null,
              filter_business_type: query?.filter_business_type ?? null,
              filter_handler: query?.filter_handler ?? null,
              operational_period_key: targetPeriodKeyForCopy,
            },
          }),
        );
        setPeriodCopyDialog(null);
        setPeriodCopyFeedback(
          fillI18n(t('clientOperations.copiedFromTo'), {
            source: formatClientOperationsOperationalPeriodTabLabel(sourcePeriodKey),
            target: formatClientOperationsOperationalPeriodTabLabel(targetPeriodKeyForCopy),
          }),
        );
      } catch (error) {
        setCommandError(error instanceof Error ? error.message : t('clientOperations.copyMonthFailed'));
      } finally {
        setPeriodCopyBusy(false);
      }
    },
    [canEdit, onRegistryCommand, query, targetPeriodKeyForCopy],
  );

  const onSelectCopySourcePeriod = useCallback(
    (sourcePeriodKey: string) => {
      if (!canEdit || !targetPeriodKeyForCopy || sourcePeriodKey === targetPeriodKeyForCopy) return;
      const hasConflict = targetPeriodHasConflictingUserEnteredData(collectTargetConflictSignals());
      setPeriodCopySourceOpen(false);
      setPeriodCopySelectedSource(null);
      if (hasConflict) {
        setPeriodCopyDialog({ sourcePeriodKey, mode: 'empty_only' });
        return;
      }
      void executePeriodDataCopy(sourcePeriodKey, 'empty_only');
    },
    [canEdit, collectTargetConflictSignals, executePeriodDataCopy, targetPeriodKeyForCopy],
  );

  const onConfirmPeriodCopySource = useCallback(() => {
    if (!periodCopySelectedSource) return;
    onSelectCopySourcePeriod(periodCopySelectedSource);
  }, [onSelectCopySourcePeriod, periodCopySelectedSource]);

  const closePeriodCopySourceModal = useCallback(() => {
    setPeriodCopySourceOpen(false);
    setPeriodCopySelectedSource(null);
  }, []);

  const onGridContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!canEdit || !onRegistryCommand) return;
      event.preventDefault();
      event.stopPropagation();
      setPeriodCopyFeedback(null);
      setPeriodCopyDialog(null);
      setPeriodCopySelectedSource(null);
      setPeriodCopySourceOpen(true);
    },
    [canEdit, onRegistryCommand],
  );

  useEffect(() => {
    if (!periodCopySourceOpen && !periodCopyDialog) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (periodCopyDialog) {
        setPeriodCopyDialog(null);
        return;
      }
      closePeriodCopySourceModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePeriodCopySourceModal, periodCopyDialog, periodCopySourceOpen]);

  useEffect(() => {
    if (!periodCopyFeedback) return;
    const timer = window.setTimeout(() => setPeriodCopyFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [periodCopyFeedback]);

  const localizeRegistryCommandError = (error: unknown, fallback: string) => {
    if (error instanceof ApiError) {
      return localizeClientOperationsRegistryCommandError(
        { code: error.code, message: error.message },
        t,
        fallback,
      );
    }
    if (error instanceof Error && error.message) {
      const code = (error as Error & { code?: string }).code;
      return localizeClientOperationsRegistryCommandError({ code, message: error.message }, t, fallback);
    }
    return fallback;
  };

  const runMarkCommand = async (
    markKey: string,
    body: Record<string, unknown>,
    fallback: string,
    optimistic?: { periodKey: string; value: boolean },
  ) => {
    if (!canStartOptimisticCheckboxCommand(pendingMarkKeysRef.current, markKey)) return;
    if (pendingMarkKeysRef.current.has(markKey)) return;
    pendingMarkKeysRef.current.add(markKey);
    setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
    setCommandError('');
    let seq: number | null = null;
    if (optimistic) {
      const entry = beginOptimisticCheckbox(optimisticChecksRef.current, {
        markKey,
        periodKey: optimistic.periodKey,
        value: optimistic.value,
      });
      if (entry) {
        seq = entry.seq;
        setOptimisticChecks(new Map(optimisticChecksRef.current));
        onInvalidateStaleLoads?.();
      }
    }
    try {
      await onRegistryCommand?.(body);
      if (
        seq != null &&
        shouldClearOptimisticCheckboxAfterSuccess({
          entry: optimisticChecksRef.current.get(markKey),
          seq,
        })
      ) {
        optimisticChecksRef.current.delete(markKey);
        setOptimisticChecks(new Map(optimisticChecksRef.current));
      }
    } catch (error) {
      if (seq != null && revertOptimisticCheckbox(optimisticChecksRef.current, markKey, seq)) {
        setOptimisticChecks(new Map(optimisticChecksRef.current));
      }
      setCommandError(localizeRegistryCommandError(error, fallback));
    } finally {
      pendingMarkKeysRef.current.delete(markKey);
      setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
    }
  };

  const commitCustomHeaderRename = async (column: ClientOperationsRegistryColumn, label: string) => {
    if (!canEdit || !column.custom_column_id || !onRegistryCommand) return;
    setCommandError('');
    try {
      await onRegistryCommand({
        command: 'rename_client_operations_custom_column',
        column_id: column.custom_column_id,
        label,
        operational_period_key: query?.operational_period_key ?? period?.selected_period_key ?? null,
      });
      setEditingHeaderColumnId(null);
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : t('clientOperations.renameColumnFailed'));
    }
  };
  const toggleMaterialStream = async (
    row: ClientOperationsRegistryRow,
    stream: 'vat' | 'income_tax_advance' | 'payroll',
  ) => {
    if (statusPaintMode) return;
    if (!canEdit || !onRegistryCommand) return;
    const cells = row.material_cells;
    const cell =
      stream === 'vat'
        ? cells?.vat ?? row.material_brought_cell
        : stream === 'income_tax_advance'
          ? cells?.income_tax_advance
          : cells?.payroll;
    if (!cell?.editable) return;
    const command =
      stream === 'vat'
        ? 'set_material_brought'
        : stream === 'income_tax_advance'
          ? 'set_income_tax_advance_material_brought'
          : 'set_payroll_material_brought';
    const periodKey = viewedCheckboxPeriodKey;
    const markKey = checkboxOptimisticMarkKey(row.client_id, `material:${stream}`, periodKey);
    if (pendingMarkKeysRef.current.has(markKey)) return;
    const aggregateChecked = Boolean(cell.value);
    const current = resolveOptimisticCheckboxChecked({
      aggregateChecked,
      entry: optimisticChecksRef.current.get(markKey),
      viewedPeriodKey: periodKey,
    });
    const next = !current;
    await runMarkCommand(
      markKey,
      {
        command,
        client_id: row.client_id,
        value: next,
        operational_period_key: periodKey || null,
        query,
      },
      t('clientOperations.registry.errors.saveFailed'),
      { periodKey, value: next },
    );
  };
  const toggleNiDeductionsItem = async (
    row: ClientOperationsRegistryRow,
    formKey: '102' | '100' | '126',
  ) => {
    if (statusPaintMode) return;
    if (!canEdit || !onRegistryCommand) return;
    const cell = row.national_insurance_deductions_cell;
    const item = cell?.items[formKey];
    if (!item?.editable) return;
    const periodKey = viewedCheckboxPeriodKey;
    if (formKey === '126') {
      if (item.completed) return;
      const markKey = checkboxOptimisticMarkKey(row.client_id, 'ni:126', periodKey);
      if (pendingMarkKeysRef.current.has(markKey)) return;
      await runMarkCommand(
        markKey,
        {
          command: 'complete_ni_deductions_126_cycle',
          client_id: row.client_id,
          operational_period_key: periodKey || null,
          query,
        },
        t('clientOperations.registry.errors.saveFailed'),
        { periodKey, value: true },
      );
      return;
    }
    const markKey = checkboxOptimisticMarkKey(row.client_id, `ni:${formKey}`, periodKey);
    if (pendingMarkKeysRef.current.has(markKey)) return;
    const current = resolveOptimisticCheckboxChecked({
      aggregateChecked: Boolean(item.completed),
      entry: optimisticChecksRef.current.get(markKey),
      viewedPeriodKey: periodKey,
    });
    const next = !current;
    await runMarkCommand(
      markKey,
      {
        command: formKey === '102' ? 'set_ni_deductions_reported_102' : 'set_ni_deductions_reported_100',
        client_id: row.client_id,
        value: next,
        operational_period_key: periodKey || null,
        query,
      },
      t('clientOperations.registry.errors.saveFailed'),
      { periodKey, value: next },
    );
  };
  const toggleIncomeTaxDeductions = async (row: ClientOperationsRegistryRow) => {
    if (statusPaintMode) return;
    if (!canEdit || !onRegistryCommand) return;
    const cell = row.income_tax_deductions_cell;
    if (!cell?.editable) return;
    const periodKey = viewedCheckboxPeriodKey;
    const markKey = checkboxOptimisticMarkKey(row.client_id, 'itd', periodKey);
    if (pendingMarkKeysRef.current.has(markKey)) return;
    const current = resolveOptimisticCheckboxChecked({
      aggregateChecked: Boolean(cell.completed),
      entry: optimisticChecksRef.current.get(markKey),
      viewedPeriodKey: periodKey,
    });
    const next = !current;
    await runMarkCommand(
      markKey,
      {
        command: 'set_income_tax_deductions_reported',
        client_id: row.client_id,
        value: next,
        operational_period_key: periodKey || null,
        query,
      },
      t('clientOperations.registry.errors.saveFailed'),
      { periodKey, value: next },
    );
  };
  const openReportingPaymentModal = (
    row: ClientOperationsRegistryRow,
    columnKey: string,
    mode: 'file_with_payment' | 'update_payment',
  ) => {
    const reportingCell = row.reporting?.cells?.[columnKey];
    const modal = reportingCell?.payment_modal;
    if (!reportingCell?.obligation_id || !modal) return;
    setPaymentModal({
      mode,
      row,
      columnKey,
      obligationId: reportingCell.obligation_id,
      canonicalId: reportingCell.canonical_id,
      titleKey: modal.title_key,
      options: modal.options,
      confirmKey: modal.confirm_key,
      cancelKey: modal.cancel_key,
      selected: null,
    });
  };
  const toggleReportingFiled = async (
    row: ClientOperationsRegistryRow,
    columnKey: string,
  ) => {
    if (statusPaintMode) return;
    if (!canEdit || !onRegistryCommand) return;
    const reportingCell = row.reporting?.cells?.[columnKey];
    if (!reportingCell?.obligation_id) return;
    const actions = reportingCell.allowed_actions ?? [];
    if (actions.includes('confirm_filing') && reportingCell.payment_question_visible && reportingCell.payment_modal) {
      openReportingPaymentModal(row, columnKey, 'file_with_payment');
      return;
    }
    const markSubmitted = actions.includes('confirm_filing') || reportingCell.can_mark_submitted;
    const markNotSubmitted = actions.includes('unfile') || reportingCell.can_mark_not_submitted;
    if (!markSubmitted && !markNotSubmitted) return;
    await runMarkCommand(
      `${row.client_id}:reporting:${columnKey}`,
      {
        command: markSubmitted
          ? 'mark_client_operations_obligation_reported'
          : 'mark_client_operations_obligation_not_reported',
        client_id: row.client_id,
        obligation_id: reportingCell.obligation_id,
        operational_period_key: query?.operational_period_key ?? null,
        query,
      },
      t('clientOperations.registry.errors.saveFailed'),
    );
  };
  const confirmReportingPaymentModal = async () => {
    if (!paymentModal?.selected || !onRegistryCommand) return;
    const command =
      paymentModal.mode === 'update_payment'
        ? 'confirm_client_operations_obligation_tax_payment'
        : 'confirm_client_operations_obligation_filed_with_payment';
    const markKey = `${paymentModal.row.client_id}:reporting:${paymentModal.columnKey}`;
    setPaymentModal(null);
    await runMarkCommand(
      markKey,
      {
        command,
        client_id: paymentModal.row.client_id,
        obligation_id: paymentModal.obligationId,
        canonical_id: paymentModal.canonicalId,
        payment_classification: paymentModal.selected,
        operational_period_key: query?.operational_period_key ?? null,
        query,
      },
      t('clientOperations.registry.errors.saveFailed'),
    );
  };
  const openFilingDetailModal = (row: ClientOperationsRegistryRow, columnKey: string) => {
    const detail = row.reporting?.cells?.[columnKey]?.filing_detail;
    if (!detail?.openable) return;
    setFilingFeedback(null);
    setEvidenceFeedback(null);
    setFilingModal({
      row,
      columnKey,
      operationalPeriodKey: query?.operational_period_key ?? period?.selected_period_key ?? null,
    });
  };
  const readEvidenceFile = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result ?? '');
        resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] ?? '' : '');
      };
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(file);
    });
  const runFilingAction = async (action: 'report' | 'report_and_pay' | 'paid') => {
    if (!filingModal || !canEdit || !onRegistryCommand) return;
    if (!canStartFilingAction(filingActionLockRef.current || evidenceLockRef.current)) return;
    const liveRow = rows.find((row) => row.client_id === filingModal.row.client_id) ?? filingModal.row;
    const reportingCell = liveRow.reporting?.cells?.[filingModal.columnKey];
    const detail = reportingCell?.filing_detail;
    if (!detail) return;
    if (action === 'paid' && !reportingCell?.obligation_id) return;
    const allowed =
      action === 'report'
        ? detail.can_report
        : action === 'report_and_pay'
          ? detail.can_report_and_pay
          : detail.can_mark_paid;
    if (!allowed) return;
    const boundPeriod = filingModal.operationalPeriodKey;
    const livePeriod = query?.operational_period_key ?? period?.selected_period_key ?? null;
    if (!boundPeriod || livePeriod !== boundPeriod) {
      setFilingModal(null);
      return;
    }
    const clientId = liveRow.client_id;
    const columnKey = filingModal.columnKey;
    const markKey = `${clientId}:reporting:${columnKey}`;
    if (pendingMarkKeysRef.current.has(markKey)) return;
    pendingMarkKeysRef.current.add(markKey);
    filingActionLockRef.current = true;
    setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
    setFilingActionPending(true);
    setFilingFeedback(null);
    setCommandError('');
    const body = buildFilingActionCommandBody({
      action,
      clientId,
      columnKey,
      obligationId: reportingCell?.obligation_id ?? null,
      canonicalId: reportingCell?.canonical_id,
      operationalPeriodKey: boundPeriod,
      query: { ...(query ?? {}), operational_period_key: boundPeriod },
    });
    try {
      const aggregate = await onRegistryCommand(body, { requireApplied: true });
      if (
        !filingAggregateConfirmsAction({
          action,
          clientId,
          columnKey,
          obligationId: reportingCell?.obligation_id ?? null,
          aggregate: aggregate as {
            rows?: Array<{
              client_id?: string;
              reporting?: {
                cells?: Record<
                  string,
                  { obligation_id?: string | null; filing_detail?: { chrome?: string | null } | null } | null
                > | null;
              } | null;
            }>;
          },
        })
      ) {
        setFilingFeedback({
          tone: 'err',
          text: t('clientOperations.registry.reporting.filing.notConfirmed'),
        });
        return;
      }
      setFilingFeedback({
        tone: 'ok',
        text: t(
          action === 'report'
            ? 'clientOperations.registry.reporting.filing.reported'
            : action === 'report_and_pay'
              ? 'clientOperations.registry.reporting.filing.reportedAndPaid'
              : 'clientOperations.registry.reporting.filing.paidRecorded',
        ),
      });
    } catch (error) {
      setFilingFeedback({
        tone: 'err',
        text: localizeRegistryCommandError(error, t('clientOperations.registry.reporting.filing.notConfirmed')),
      });
    } finally {
      pendingMarkKeysRef.current.delete(markKey);
      setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
      filingActionLockRef.current = false;
      setFilingActionPending(false);
    }
  };
  const attachFilingEvidence = async (list: FileList | null) => {
    if (!list?.length || !filingModal || !canEdit || !onRegistryCommand) return;
    if (evidenceLockRef.current || filingActionLockRef.current) return;
    const liveRow = rows.find((row) => row.client_id === filingModal.row.client_id) ?? filingModal.row;
    const reportingCell = liveRow.reporting?.cells?.[filingModal.columnKey];
    if (!reportingCell?.obligation_id) return;
    const boundPeriod = filingModal.operationalPeriodKey;
    const livePeriod = query?.operational_period_key ?? period?.selected_period_key ?? null;
    if (!boundPeriod || livePeriod !== boundPeriod) {
      setFilingModal(null);
      return;
    }
    const files = Array.from(list);
    evidenceLockRef.current = true;
    setEvidencePending(true);
    setEvidenceFeedback(null);
    setCommandError('');
    try {
      for (const file of files) {
        const base64 = await readEvidenceFile(file);
        await onRegistryCommand(
          {
            command: 'attach_client_operations_filing_evidence',
            client_id: liveRow.client_id,
            obligation_id: reportingCell.obligation_id,
            evidence_kind: filingEvidenceKind,
            operational_period_key: boundPeriod,
            file_base64: base64,
            file_name: file.name,
            mime_type: file.type || null,
          },
          { requireApplied: true },
        );
      }
      setEvidenceFeedback({
        tone: 'ok',
        text: t('clientOperations.registry.reporting.filing.documentSaved'),
      });
    } catch (error) {
      setEvidenceFeedback({
        tone: 'err',
        text: localizeRegistryCommandError(error, t('clientOperations.registry.errors.saveFailed')),
      });
    } finally {
      evidenceLockRef.current = false;
      setEvidencePending(false);
    }
  };
  const attachNiEvidence = async (list: FileList | null) => {
    if (!list?.length || !niEvidencePrompt || !canEdit || !onRegistryCommand) return;
    if (evidenceLockRef.current || filingActionLockRef.current) return;
    const files = Array.from(list);
    const clientId = niEvidencePrompt.clientId;
    const evidenceKind = filingEvidenceKind;
    evidenceLockRef.current = true;
    setEvidencePending(true);
    setEvidenceFeedback(null);
    setCommandError('');
    try {
      for (const file of files) {
        const base64 = await readEvidenceFile(file);
        await onRegistryCommand({
          command: 'attach_client_operations_filing_evidence',
          client_id: clientId,
          filing_target: niEvidencePrompt.filingTarget,
          evidence_kind: evidenceKind,
          operational_period_key: query?.operational_period_key ?? null,
          file_base64: base64,
          file_name: file.name,
          mime_type: file.type || null,
        });
      }
      setEvidenceFeedback({
        tone: 'ok',
        text: t('clientOperations.registry.reporting.filing.documentSaved'),
      });
    } catch (error) {
      setEvidenceFeedback({
        tone: 'err',
        text: localizeRegistryCommandError(error, t('clientOperations.registry.errors.saveFailed')),
      });
    } finally {
      evidenceLockRef.current = false;
      setEvidencePending(false);
    }
  };
  const openSelfEmployedNiModal = (row: ClientOperationsRegistryRow) => {
    const liveRow = rows.find((item) => item.client_id === row.client_id) ?? row;
    const ops = liveRow.national_insurance_operations;
    if (!ops?.openable) return;
    niSave.reset();
    setNiFeedback(null);
    setNiModal({
      row: liveRow,
      handlingMethod: ops.handling_method,
      confirmMonthHandled: false,
    });
  };
  const confirmSelfEmployedNiModal = async () => {
    if (!niModal || !onRegistryCommand) return;
    const liveRow = rows.find((row) => row.client_id === niModal.row.client_id) ?? niModal.row;
    const ops = liveRow.national_insurance_operations;
    const method = niModal.handlingMethod;
    if (!ops || !method || !selfEmployedNiShouldPersistSelection({ selectedMethod: method })) return;
    const resolve = Boolean(
      method === 'manual_monthly' && niModal.confirmMonthHandled && ops.can_confirm_month_handled,
    );
    const periodKey = ops.period_key || query?.operational_period_key || null;
    const markKey = `${liveRow.client_id}:ni-self`;
    if (pendingMarkKeysRef.current.has(markKey)) return;
    pendingMarkKeysRef.current.add(markKey);
    setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
    setNiFeedback(null);
    setCommandError('');
    await niSave.run(async () => {
      try {
        const aggregate = await onRegistryCommand(
          {
            command: 'save_client_operations_self_employed_ni',
            client_id: liveRow.client_id,
            handling_method: method,
            confirm_month_handled: resolve,
            operational_period_key: periodKey,
            query,
          },
          { requireApplied: true },
        );
        const confirmed = selfEmployedNiAggregateConfirmsMethod({
          clientId: liveRow.client_id,
          periodKey: String(periodKey ?? ''),
          method,
          aggregate: aggregate as {
            rows?: Array<{
              client_id?: string;
              national_insurance_operations?: { handling_method?: string | null; period_key?: string | null } | null;
            }>;
          },
        });
        const nextRow =
          (aggregate as { rows?: ClientOperationsRegistryRow[] })?.rows?.find(
            (row) => row.client_id === liveRow.client_id,
          ) ?? liveRow;
        setNiModal({
          row: nextRow,
          handlingMethod: nextRow.national_insurance_operations?.handling_method ?? method,
          confirmMonthHandled: false,
        });
        if (!confirmed) {
          throw new Error(t('clientOperations.registry.reporting.ni.notConfirmed'));
        }
        setNiFeedback({
          tone: 'ok',
          text: t('clientOperations.registry.reporting.ni.saved'),
        });
      } catch (error) {
        setNiFeedback({
          tone: 'err',
          text: localizeRegistryCommandError(error, t('clientOperations.registry.reporting.ni.notConfirmed')),
        });
        throw error instanceof Error
          ? error
          : new Error(t('clientOperations.registry.reporting.ni.notConfirmed'));
      } finally {
        pendingMarkKeysRef.current.delete(markKey);
        setPendingMarkKeys(new Set(pendingMarkKeysRef.current));
      }
    });
  };
  const setFilingDateWithPending = async (
    row: ClientOperationsRegistryRow,
    columnKey: 'annual_report' | 'capital_declaration',
    value: string | null,
  ) => {
    if (statusPaintMode) return;
    if (!canEdit || !onRegistryCommand) return;
    const stateKey = pendingFilingDateStateKey(row.client_id, columnKey);
    const gen = (filingDateGenRef.current[stateKey] ?? 0) + 1;
    filingDateGenRef.current[stateKey] = gen;
    setPendingFilingDates((prev) => ({ ...prev, [stateKey]: value ?? '' }));
    setCommandError('');
    try {
      await onRegistryCommand({
        command:
          columnKey === 'annual_report'
            ? 'set_annual_report_operational_target_date'
            : 'set_capital_declaration_operational_target_date',
        client_id: row.client_id,
        operational_period_key: query?.operational_period_key ?? null,
        operational_target_date: value,
        query,
      });
      if (filingDateGenRef.current[stateKey] !== gen) return;
      setPendingFilingDates((prev) => {
        const next = { ...prev };
        delete next[stateKey];
        return next;
      });
    } catch (error) {
      if (filingDateGenRef.current[stateKey] !== gen) return;
      setPendingFilingDates((prev) => {
        const next = { ...prev };
        delete next[stateKey];
        return next;
      });
      setCommandError(error instanceof Error ? error.message : t('clientOperations.saveDueDateFailed'));
    }
  };
  const openCapitalDeclaration = async (row: ClientOperationsRegistryRow) => {
    if (!canEdit || !onRegistryCommand || !row.capital_declaration_cell?.can_open) return;
    setCommandError('');
    try {
      await onRegistryCommand({
        command: 'open_capital_declaration_instance',
        client_id: row.client_id,
        operational_period_key: query?.operational_period_key ?? null,
        query,
      });
    } catch (error) {
      setCommandError(error instanceof Error ? error.message : t('clientOperations.openCapitalDeclarationFailed'));
    }
  };
  const openAnnualCapitalModal = (
    row: ClientOperationsRegistryRow,
    kind: 'annual_report' | 'capital_declaration',
  ) => {
    if (kind === 'annual_report') {
      const filing = row.annual_report_cell?.filing;
      if (!filing) return;
      setAnnualCapitalFeedback(null);
      setAnnualCapitalModal({
        kind,
        clientId: row.client_id,
        taxYear: filing.modal.tax_year,
        submittedOn: filing.modal.submitted_on ?? '',
        confirmOtherTaxYear: false,
        pendingFiles: [],
      });
      return;
    }
    const filing = row.capital_declaration_cell?.filing;
    const canOpenModal =
      row.capital_declaration_cell?.allowed_actions?.can_open_modal ??
      Boolean(filing?.can_open_modal ?? filing?.square_visible);
    if (!filing || !canOpenModal) return;
    setAnnualCapitalFeedback(null);
    setAnnualCapitalModal({
      kind,
      clientId: row.client_id,
      taxYear: 0,
      submittedOn: filing.modal.submitted_on ?? '',
      confirmOtherTaxYear: false,
      pendingFiles: [],
    });
  };
  const addAnnualCapitalPendingFiles = async (files: File[]) => {
    if (!files.length) return;
    try {
      const encoded = await Promise.all(
        files.map(async (file) => ({
          file_name: file.name,
          file_base64: await readEvidenceFile(file),
          mime_type: file.type || null,
        })),
      );
      setAnnualCapitalModal((current) => {
        if (!current) return current;
        const live = rows.find((row) => row.client_id === current.clientId);
        const existingHas1301 = Boolean(
          live?.annual_report_cell?.filing?.modal.files.some((file) => file.source_kind === 'form_1301'),
        );
        let hasForm1301 = existingHas1301 || current.pendingFiles.some((file) => file.kind === 'form_1301');
        const nextFiles = [...current.pendingFiles];
        for (const item of encoded) {
          const kind = nextAnnualCapitalPendingKind({ filingKind: current.kind, hasForm1301 });
          if (kind === 'form_1301') hasForm1301 = true;
          nextFiles.push({ kind, ...item });
        }
        return { ...current, pendingFiles: nextFiles };
      });
    } catch {
      setAnnualCapitalFeedback({ tone: 'err', text: t('clientOperations.registry.errors.saveFailed') });
    }
  };
  const openAnnualCapitalLinkedFile = async (
    clientId: string,
    fileAssetId: string,
    tabScope: 'annual_report' | 'capital_declaration',
  ) => {
    try {
      const { url } = await apiJson<{ url: string }>(
        `${moduleClientOperationsAnnualFileOpen(clientId, fileAssetId)}?tab_scope=${tabScope}`,
        { method: 'GET' },
      );
      if (url) window.open(url, '_blank', 'noopener');
    } catch (error) {
      setAnnualCapitalFeedback({
        tone: 'err',
        text: localizeRegistryCommandError(error, t('clientOperations.registry.errors.saveFailed')),
      });
    }
  };
  const confirmAnnualCapitalFiling = async () => {
    if (!annualCapitalModal || !canEdit || !onRegistryCommand) return;
    if (annualCapitalPending) return;
    const liveRow = rows.find((row) => row.client_id === annualCapitalModal.clientId);
    if (!liveRow) return;
    const period = query?.operational_period_key ?? null;
    setAnnualCapitalPending(true);
    setAnnualCapitalFeedback(null);
    try {
      onInvalidateStaleLoads?.();
      if (annualCapitalModal.kind === 'annual_report') {
        const filing = liveRow.annual_report_cell?.filing;
        if (!filing) return;
        await onRegistryCommand(
          {
            command: 'file_client_operations_annual_report',
            client_id: liveRow.client_id,
            operational_period_key: period,
            tax_year: annualCapitalModal.taxYear,
            submitted_on: annualCapitalModal.submittedOn || null,
            confirm_other_tax_year: annualCapitalModal.confirmOtherTaxYear,
            files: annualCapitalModal.pendingFiles,
            query,
          },
          { requireApplied: true },
        );
      } else {
        const filing = liveRow.capital_declaration_cell?.filing;
        const canFile =
          liveRow.capital_declaration_cell?.allowed_actions?.can_file ?? Boolean(filing?.can_open_modal);
        if (!filing || !canFile) return;
        await onRegistryCommand(
          {
            command: 'file_client_operations_capital_declaration',
            client_id: liveRow.client_id,
            operational_period_key: period,
            instance_id: filing.instance_id,
            submitted_on: annualCapitalModal.submittedOn || null,
            files: annualCapitalModal.pendingFiles,
            query,
          },
          { requireApplied: true },
        );
      }
      setAnnualCapitalFeedback(null);
      setAnnualCapitalModal(null);
    } catch (error) {
      setAnnualCapitalFeedback({
        tone: 'err',
        text: localizeRegistryCommandError(error, t('clientOperations.registry.errors.saveFailed')),
      });
    } finally {
      setAnnualCapitalPending(false);
    }
  };
  const createColumn = async () => {
    if (!addColumnLabel.trim() || !onRegistryCommand) return;
    setCommandError('');
    await addColumnSave.run(async () => {
      await onRegistryCommand({
        command: 'create_client_operations_custom_column',
        label: addColumnLabel.trim(),
        data_type: addColumnDataType,
        operational_period_key: query?.operational_period_key ?? period?.selected_period_key ?? null,
      });
    });
  };
  addColumnCloseRef.current = () => {
    setAddColumnOpen(false);
    setAddColumnLabel('');
    addColumnSave.reset();
  };

  const primaryToolbarIds = [
    'undo',
    'redo',
    'search',
    'filter',
    'sort_asc',
    'sort_desc',
    'align_right',
    'align_center',
    'align_left',
    'wrap_text',
    'bold',
    'italic',
    'underline',
    'freeze_columns',
    'add_column',
  ];
  const moreToolbarIds = ['text_color', 'fill_color', 'number_format', 'borders', 'toggle_columns'];

  /**
   * ONE search field. Typing only updates suggestions from the current aggregate.
   * Confirming a suggestion scrolls to the row; it does not filter the registry GET.
   * Search draft lives in ClientOperationsRegistrySearchField so the table does not re-render on keystroke.
   */
  const renderSearchField = (placement: 'toolbar') => (
    <ClientOperationsRegistrySearchField
      placement={placement}
      searchIndex={searchIndex}
      rows={rows}
      initialQuery={query?.q ?? ''}
      searchEnabled={isCap('search')}
      searchTitle={capTitle('search')}
      workspaceScope={query?.workspace_scope ?? null}
      workspaceSubjectUserId={query?.workspace_subject_user_id ?? null}
      t={t}
      onClear={() => applyLiveSearch('')}
      onConfirmInSheet={focusRegistryClient}
      onConfirmMissing={(hit) =>
        openClientModal({
          client_id: hit.client_id,
          client_name: hit.client_name,
          tax_id: hit.tax_id,
          cells: {},
        } as ClientOperationsRegistryRow)
      }
    />
  );

  const renderSpreadsheetToolbar = () => {
    const currentPk = focusedCell ? clientOperationsPresentationCellKey(focusedCell) : null;
    const currentCellPres = currentPk ? cellPresentation[currentPk] : undefined;
    // Toolbar always looks active: show cell values when selected, else current tool defaults.
    const currentColor = currentCellPres?.color ?? presentationToolDefaults.color;
    const currentFontSize = currentCellPres?.fontSize ?? presentationToolDefaults.fontSize;
    const currentBold = currentCellPres?.bold ?? presentationToolDefaults.bold;
    const currentItalic = currentCellPres?.italic ?? presentationToolDefaults.italic;
    const currentUnderline = currentCellPres?.underline ?? presentationToolDefaults.underline;
    const currentAlign = currentCellPres?.align ?? presentationToolDefaults.align;
    const currentWrap = currentCellPres?.wrap ?? presentationToolDefaults.wrap;
    const currentFill = currentCellPres?.fill ?? presentationToolDefaults.fill;
    const fillGroups = clientOperationsFillPaletteGroups();
    const paletteRows = clientOperationsTextColorPaletteRows();

    return (
      <div className="nx-co-sheet__toolbar" role="toolbar" aria-label={t('clientOperations.sheetTools')}>
        <div className="nx-co-sheet__toolbar-group nx-co-sheet__toolbar-group--mobile-toggle">
          <button
            type="button"
            className={`nx-co-sheet__btn${mobileToolsOpen ? ' is-active' : ''}`}
            data-testid="client-operations-mobile-tools"
            aria-expanded={mobileToolsOpen}
            aria-controls="client-operations-sheet-tools"
            onClick={() => setMobileToolsOpen((open) => !open)}
          >
            {t('clientOperations.mobileTools')}
          </button>
        </div>
        {/* ── Undo ── */}
        <div className="nx-co-sheet__toolbar-group" id="client-operations-sheet-tools">
          <button
            type="button"
            className="nx-co-sheet__btn nx-co-sheet__btn--icon"
            disabled={!isCap('undo') || coUndoStack.length === 0}
            title={capTitle('undo') ?? t('clientOperations.undo')}
            aria-label={t('clientOperations.undo')}
            onClick={undoLastAction}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" d="M9.5 7.5H6.75A4.75 4.75 0 0 0 2 12.25v0A4.75 4.75 0 0 0 6.75 17H14a5 5 0 0 0 5-5" />
              <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" d="M9.5 4.5 6.5 7.5l3 3" />
            </svg>
          </button>
          {/* HIDDEN — redo retained for later restore */}
          <button type="button" className="nx-co-sheet__btn" hidden disabled={!isCap('redo') || redoStack.length === 0} title={capTitle('redo')} onClick={redoPresentation}>{t('clientOperations.redo')}</button>
        </div>

        {/* ── Format: B I U | align | font-size | A-color (always visually active) ── */}
        <div className="nx-co-sheet__toolbar-group nx-co-sheet__toolbar-group--secondary">
          <button
            type="button"
            className={`nx-co-sheet__btn${currentBold ? ' is-active' : ''}`}
            disabled={!isCap('bold')}
            title={capTitle('bold')}
            aria-pressed={currentBold}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ bold: !currentBold })}
          ><strong>B</strong></button>
          <button
            type="button"
            className={`nx-co-sheet__btn${currentItalic ? ' is-active' : ''}`}
            disabled={!isCap('italic')}
            title={capTitle('italic')}
            aria-pressed={currentItalic}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ italic: !currentItalic })}
          ><em>I</em></button>
          <button
            type="button"
            className={`nx-co-sheet__btn${currentUnderline ? ' is-active' : ''}`}
            disabled={!isCap('underline')}
            title={capTitle('underline')}
            aria-pressed={currentUnderline}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ underline: !currentUnderline })}
          ><span style={{ textDecoration: 'underline' }}>U</span></button>

          <button
            type="button"
            className={`nx-co-sheet__btn nx-co-sheet__btn--icon${currentAlign === 'right' ? ' is-active' : ''}`}
            disabled={!isCap('align_right')}
            title={capTitle('align_right') ?? t('clientOperations.alignRight')}
            aria-label={t('clientOperations.alignRight')}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ align: 'right' })}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M20 7H8M20 12H4M20 17H10" /></svg>
          </button>
          <button
            type="button"
            className={`nx-co-sheet__btn nx-co-sheet__btn--icon${currentAlign === 'center' ? ' is-active' : ''}`}
            disabled={!isCap('align_center')}
            title={capTitle('align_center') ?? t('clientOperations.alignCenter')}
            aria-label={t('clientOperations.alignCenter')}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ align: 'center' })}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M18 7H6M20 12H4M17 17H7" /></svg>
          </button>
          <button
            type="button"
            className={`nx-co-sheet__btn nx-co-sheet__btn--icon${currentAlign === 'left' ? ' is-active' : ''}`}
            disabled={!isCap('align_left')}
            title={capTitle('align_left') ?? t('clientOperations.alignLeft')}
            aria-label={t('clientOperations.alignLeft')}
            onMouseDown={preserveActiveCellOnToolbarMouseDown}
            onClick={() => commitPresentationOrToolDefault({ align: 'left' })}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M4 7h12M4 12h16M4 17h10" /></svg>
          </button>
          {/* HIDDEN — wrap retained */}
          <button type="button" className={`nx-co-sheet__btn${currentWrap ? ' is-active' : ''}`} hidden disabled={!isCap('wrap_text')} title={capTitle('wrap_text')} onClick={() => commitPresentationOrToolDefault({ wrap: !currentWrap })}>{t('clientOperations.wrapText')}</button>

          {/* Font-size selector — custom popover: native select is blocked by toolbar mousedown preserve */}
          <div className="nx-co-sheet__font-size-wrap">
            <button
              type="button"
              data-testid="font-size-control"
              className={`nx-co-sheet__btn nx-co-sheet__font-size-select${fontSizeMenuOpen ? ' is-active' : ''}`}
              title={t('clientOperations.fontSize')}
              aria-label={t('clientOperations.fontSize')}
              aria-haspopup="listbox"
              aria-expanded={fontSizeMenuOpen}
              onMouseDown={preserveActiveCellOnToolbarMouseDown}
              onClick={() => {
                setFontSizeMenuOpen((open) => !open);
                setColorPaletteOpen(false);
                setFillPaletteOpen(false);
              }}
            >
              {currentFontSize}
            </button>
            {fontSizeMenuOpen ? (
              <div className="nx-co-sheet__font-size-menu" role="listbox" aria-label={t('clientOperations.fontSize')}>
                {CLIENT_OPERATIONS_FONT_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    role="option"
                    aria-selected={sz === currentFontSize}
                    className={`nx-co-sheet__font-size-option${sz === currentFontSize ? ' is-selected' : ''}`}
                    onMouseDown={preserveActiveCellOnToolbarMouseDown}
                    onClick={() => {
                      commitPresentationOrToolDefault({ fontSize: sz });
                      setFontSizeMenuOpen(false);
                    }}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* A text-color icon — always visually active */}
          <div className="nx-co-sheet__color-picker-wrap">
            <button
              type="button"
              data-testid="text-color-control"
              className={`nx-co-sheet__btn nx-co-sheet__btn--icon nx-co-sheet__color-a-btn${colorPaletteOpen ? ' is-active' : ''}`}
              disabled={!isCap('text_color')}
              title={t('clientOperations.textColor')}
              aria-label={t('clientOperations.textColor')}
              aria-expanded={colorPaletteOpen}
              onMouseDown={preserveActiveCellOnToolbarMouseDown}
              onClick={() => {
                setColorPaletteOpen((v) => !v);
                setFillPaletteOpen(false);
                setFontSizeMenuOpen(false);
              }}
            >
              <span
                className="nx-co-sheet__color-a-letter"
                aria-hidden="true"
                style={{ borderBottomColor: currentColor }}
              >A</span>
            </button>
            {colorPaletteOpen && (
              <div className="nx-co-sheet__color-palette" role="dialog" aria-label={t('clientOperations.chooseTextColor')}>
                {([paletteRows.standard, paletteRows.beautiful] as const).map((row, ri) => (
                  <div key={ri} className="nx-co-sheet__color-palette-row">
                    {row.map((swatch) => (
                      <button
                        key={swatch.id}
                        type="button"
                        className="nx-co-sheet__color-swatch"
                        style={{ background: swatch.hex }}
                        title={localizeSystemLabel(t, swatch.label_key, swatch.label_he)}
                        aria-label={localizeSystemLabel(t, swatch.label_key, swatch.label_he)}
                        onMouseDown={preserveActiveCellOnToolbarMouseDown}
                        onClick={() => {
                          commitPresentationOrToolDefault({ color: swatch.hex });
                          setColorPaletteOpen(false);
                        }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="nx-co-sheet__fill-picker-wrap">
            <button
              type="button"
              data-testid="fill-color-control"
              className={`nx-co-sheet__btn nx-co-sheet__btn--icon nx-co-sheet__fill-bucket-btn${fillPaletteOpen ? ' is-active' : ''}`}
              disabled={!isCap('fill_color')}
              title={t('clientOperations.fillColor')}
              aria-label={t('clientOperations.fillColor')}
              aria-expanded={fillPaletteOpen}
              onMouseDown={preserveActiveCellOnToolbarMouseDown}
              onClick={() => {
                setFillPaletteOpen((open) => !open);
                setColorPaletteOpen(false);
                setFontSizeMenuOpen(false);
              }}
            >
              <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" d="M7 14.5 14.5 7l2.5 2.5L9.5 17H7z" />
                <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M13.2 8.3 15.7 10.8" />
                <path fill={currentFill && currentFill !== 'none' ? currentFill : 'currentColor'} stroke="currentColor" strokeWidth="1.25" d="M16.8 15.2c1.4 0 2.5 1 2.5 2.2 0 1.5-2.5 3.4-2.5 3.4s-2.5-1.9-2.5-3.4c0-1.2 1.1-2.2 2.5-2.2z" />
              </svg>
            </button>
            {fillPaletteOpen ? (
              <div className="nx-co-sheet__fill-palette" role="dialog" aria-label={t('clientOperations.chooseFillColor')}>
                <div className="nx-co-sheet__fill-palette-actions">
                  <button
                    type="button"
                    className={`nx-co-sheet__fill-action${normalizeClientOperationsFill(currentFill) == null ? ' is-selected' : ''}`}
                    data-testid="fill-remove"
                    title={t('clientOperations.removeFill')}
                    onMouseDown={preserveActiveCellOnToolbarMouseDown}
                    onClick={() => {
                      commitPresentationOrToolDefault({ fill: '' });
                      setFillPaletteOpen(false);
                    }}
                  >
                    {t('clientOperations.removeFill')}
                  </button>
                  <button
                    type="button"
                    className={`nx-co-sheet__fill-white${normalizeClientOperationsFill(currentFill) === CLIENT_OPERATIONS_FILL_WHITE ? ' is-selected' : ''}`}
                    data-testid="fill-white"
                    style={{ background: CLIENT_OPERATIONS_FILL_WHITE }}
                    title={t('clientOperations.fillWhite')}
                    aria-label={t('clientOperations.fillWhite')}
                    onMouseDown={preserveActiveCellOnToolbarMouseDown}
                    onClick={() => {
                      commitPresentationOrToolDefault({ fill: CLIENT_OPERATIONS_FILL_WHITE });
                      setFillPaletteOpen(false);
                    }}
                  />
                </div>
                <div className="nx-co-sheet__fill-palette-grid" data-testid="fill-palette-grid">
                  {fillGroups.map((group) => (
                    <div key={group[0]?.group ?? 'group'} className="nx-co-sheet__fill-palette-col">
                      {group.map((swatch) => (
                        <button
                          key={swatch.id}
                          type="button"
                          className={`nx-co-sheet__fill-swatch${normalizeClientOperationsFill(currentFill) === swatch.hex ? ' is-selected' : ''}`}
                          style={{ background: swatch.hex }}
                          title={swatch.hex}
                          aria-label={swatch.hex}
                          data-fill-hex={swatch.hex}
                          onMouseDown={preserveActiveCellOnToolbarMouseDown}
                          onClick={() => {
                            commitPresentationOrToolDefault({ fill: swatch.hex });
                            setFillPaletteOpen(false);
                          }}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* ── Column visibility icon → popover ── */}
        <div className="nx-co-sheet__toolbar-group">
          <div className="nx-co-sheet__col-visibility-wrap">
            <button
              type="button"
              data-testid="column-visibility-control"
              className={`nx-co-sheet__btn nx-co-sheet__btn--icon${columnVisibilityOpen ? ' is-active' : ''}`}
              title={t('clientOperations.showHideColumns')}
              aria-label={t('clientOperations.showHideColumns')}
              aria-expanded={columnVisibilityOpen}
              onClick={() => setColumnVisibilityOpen((v) => !v)}
            >
              {/* Excel-like columns+eye SVG */}
              <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="2" y="5" width="20" height="14" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <line x1="8" y1="5" x2="8" y2="19" stroke="currentColor" strokeWidth="1.5" />
                <line x1="16" y1="5" x2="16" y2="19" stroke="currentColor" strokeWidth="1.5" />
                <path d="M4 12c2-3 4-4 8-4s6 1 8 4c-2 3-4 4-8 4s-6-1-8-4Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="12" cy="12" r="2" fill="currentColor" />
              </svg>
            </button>
            {columnVisibilityOpen && (
              <div className="nx-co-sheet__col-visibility-popover" role="dialog" aria-label={t('clientOperations.showHideColumns')}>
                {columns.filter((c) => c.cell_kind !== 'folder').map((c) => {
                  const mandatory = isClientOperationsMandatoryVisibleColumn(c.key);
                  return (
                    <label key={c.key} className="nx-co-sheet__col-visibility-item">
                      <input
                        type="checkbox"
                        className="nx-co-sheet__checkbox"
                        checked={!hiddenColumns.has(c.key)}
                        disabled={mandatory}
                        onChange={() => { if (!mandatory) toggleHiddenColumn(c.key); }}
                      />
                      {c.label}
                      {mandatory ? <span className="nx-co-sheet__col-visibility-mandatory">✦</span> : null}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* ── Status paint modes ── */}
        {manualStatusPaintModes.length ? (
          <div className="nx-co-sheet__toolbar-group nx-co-sheet__toolbar-group--status-paint" role="toolbar" aria-label={t('clientOperations.statusPaint')}>
            {manualStatusPaintModes.map((mode) => {
              const statusLabel = localizeSystemLabel(t, mode.label_key, mode.label_he);
              return (
              <button
                key={mode.id}
                type="button"
                className={`nx-co-sheet__status-mode nx-co-sheet__status-mode--${mode.presentation_token}${statusPaintMode === mode.id ? ' is-active' : ''}`}
                disabled={!canEdit}
                aria-pressed={statusPaintMode === mode.id}
                aria-label={statusLabel}
                title={statusLabel}
                onClick={() => setStatusPaintMode((current) => (current === mode.id ? null : mode.id))}
              >
                <span className="nx-co-sheet__status-mode-swatch" aria-hidden="true" />
                <span className="nx-co-sheet__sr-only">{statusLabel}</span>
              </button>
              );
            })}
          </div>
        ) : null}

        <div className="nx-co-sheet__toolbar-group nx-co-sheet__toolbar-group--search">
          {renderSearchField('toolbar')}
          {(() => {
            const formulaColumn = focusedCell?.colKey
              ? columns.find((column) => column.key === focusedCell.colKey) ?? null
              : null;
            const formulaRow = focusedCell?.clientId
              ? rows.find((row) => row.client_id === focusedCell.clientId) ?? null
              : null;
            const formulaActive = Boolean(
              formulaColumn &&
                formulaRow &&
                !focusedCell?.rowKey &&
                isClientOperationsFormulaBarColumn(formulaColumn),
            );
            const formulaIsNotes = formulaColumn?.cell_kind === 'notes';
            const formulaEditable = Boolean(
              formulaActive &&
                formulaColumn &&
                formulaRow &&
                formulaRow.work_cells_enabled !== false &&
                isClientOperationsFormulaBarEditable({ column: formulaColumn, canEdit }),
            );
            const formulaPk =
              formulaRow && formulaColumn ? cellKey(formulaRow.client_id, formulaColumn.key) : null;
            const displayedFormula =
              formulaActive && formulaRow && formulaColumn
                ? formulaIsNotes
                  ? notesCellDraftForDisplay(formulaRow) ?? formulaRow.notes_cell_text_he ?? ''
                  : displayCustomColumnValue(
                      formulaRow,
                      formulaColumn,
                      customCellDraftForDisplay(formulaRow, formulaColumn),
                    )
                : '';
            const formulaText =
              formulaActive && (formulaBarActive || editingCellKey === formulaPk)
                ? cellDraft
                : displayedFormula;
            return (
              <div className="nx-co-sheet__formula-bar" data-testid="client-operations-formula-bar">
                <textarea
                  className="nx-co-sheet__formula-bar-input"
                  rows={1}
                  dir={lang === 'he' ? 'rtl' : 'ltr'}
                  spellCheck={false}
                  disabled={!formulaActive}
                  readOnly={!formulaEditable}
                  value={formulaText}
                  title={formulaText || t('clientOperations.formulaBar')}
                  aria-label={t('clientOperations.formulaBar')}
                  placeholder={formulaActive ? t('clientOperations.formulaBarPlaceholder') : ''}
                  onFocus={() => {
                    if (!formulaRow || !formulaColumn) return;
                    formulaBarFocusedRef.current = true;
                    setFormulaBarActive(true);
                    setCellDraft(
                      formulaColumn.cell_kind === 'notes'
                        ? notesCellDraftForDisplay(formulaRow) ?? formulaRow.notes_cell_text_he ?? ''
                        : displayCustomColumnValue(
                            formulaRow,
                            formulaColumn,
                            customCellDraftForDisplay(formulaRow, formulaColumn),
                          ),
                    );
                  }}
                  onBlur={(event) => {
                    formulaBarFocusedRef.current = false;
                    setFormulaBarActive(false);
                    if (!formulaEditable || !formulaRow || !formulaColumn) return;
                    if (formulaColumn.cell_kind !== 'notes') return;
                    const next = (event.currentTarget as HTMLTextAreaElement).value;
                    commitNotesCellEdit(formulaRow, formulaColumn, next);
                  }}
                  onChange={(event) => {
                    if (!formulaEditable || !formulaRow || !formulaColumn) return;
                    const next = event.target.value;
                    setCellDraft(next);
                    if (formulaColumn.cell_kind === 'notes') {
                      rememberNotesCellDraft(formulaRow, formulaColumn, next);
                      return;
                    }
                    scheduleCustomCellAutosave(formulaRow, formulaColumn, next);
                  }}
                  onKeyDown={(event) => {
                    if (!formulaRow || !formulaColumn) return;
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      const next = (event.currentTarget as HTMLTextAreaElement).value;
                      if (!formulaEditable) return;
                      if (formulaColumn.cell_kind === 'notes') {
                        commitNotesCellEdit(formulaRow, formulaColumn, next);
                        return;
                      }
                      void commitCustomCellEdit(formulaRow, formulaColumn, next);
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      if (formulaColumn.cell_kind === 'notes') {
                        cancelNotesCellEdit(formulaRow, formulaColumn);
                        return;
                      }
                      cancelCustomCellEdit(formulaRow, formulaColumn);
                    }
                  }}
                />
              </div>
            );
          })()}
        </div>
        {/* HIDDEN for now — keep underlying capabilities/handlers for later restore:
            סינון / מיון ↑ / מיון ↓ / הקפאה */}

        {/* ── Fullscreen ── */}
        <div className="nx-co-sheet__toolbar-group">
          {/* הקפאה hidden from toolbar — freezeOn + sticky CSS implementation retained. */}
          {/* + עמודה hidden — 10 user slots via ensure_client_operations_user_column_slots command. */}
          <button
            type="button"
            className={`nx-co-sheet__btn${fullscreenOpen ? ' is-active' : ''}`}
            disabled={capById.has('fullscreen') && !isCap('fullscreen')}
            title={fullscreenOpen ? t('clientOperations.exitFullscreen') : (capTitle('fullscreen') ?? t('clientOperations.fullscreen'))}
            aria-label={fullscreenOpen ? t('clientOperations.exitFullscreen') : t('clientOperations.fullscreen')}
            aria-pressed={fullscreenOpen}
            onClick={() => setFullscreenOpen((open) => !open)}
          >
            {fullscreenOpen ? t('clientOperations.exitFullscreen') : `⊞ ${t('clientOperations.fullscreen')}`}
          </button>

          {/* Create-client lives on /clients — keep Core command + modal, hide this toolbar button. */}

          <button
            type="button"
            data-testid="smart-archive-trigger"
            className="nx-co-sheet__btn nx-co-sheet__btn--icon"
            title={t('smartArchive.title')}
            aria-label={t('smartArchive.title')}
            onClick={() => smartArchive.open()}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <rect x="1.7" y="8.3" width="8.8" height="7.6" rx="2.6" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <rect x="13.5" y="8.3" width="8.8" height="7.6" rx="2.6" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <path d="M10.5 11.7c.55-1.05 2.45-1.05 3 0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M1.7 10.2.55 8.55M22.3 10.2l1.15-1.65" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          {/* ── Print ── */}
          <button
            type="button"
            data-testid="print-control"
            className="nx-co-sheet__btn nx-co-sheet__btn--icon"
            title={t('clientOperations.print')}
            aria-label={t('clientOperations.print')}
            onClick={handlePrint}
          >
            <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <rect x="5" y="2" width="14" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M5 10H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2v-4h14v4h2a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H5Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <rect x="7" y="15" width="10" height="7" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="18" cy="13" r="1" fill="currentColor" />
            </svg>
          </button>

          <div className="nx-co-sheet__reports-wrap">
            <button
              type="button"
              ref={reportsControlRef}
              data-testid="reports-control"
              className="nx-co-sheet__btn nx-co-sheet__btn--icon"
              title={reportsError ?? t('clientOperations.reports')}
              aria-label={t('clientOperations.reports')}
              aria-expanded={reportsMenuOpen}
              aria-haspopup="menu"
              onClick={() => setReportsMenuOpen((open) => !open)}
            >
              <svg className="nx-co-sheet__toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M6 3h8l4 4v14H6V3Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M14 3v4h4" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M9 13v5M12 11v7M15 15v3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
            {reportsMenuOpen
              ? createPortal(
                  <div
                    ref={reportsMenuRef}
                    className="nx-co-sheet__reports-menu"
                    role="menu"
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    aria-label={t('clientOperations.reports')}
                    data-testid="reports-menu"
                    style={{ top: reportsMenuPos.top, left: reportsMenuPos.left }}
                  >
                    {(
                      [
                        ['annual_to_handle', 'clientOperations.reportsAnnualToHandle'],
                        ['capital_to_handle', 'clientOperations.reportsCapitalToHandle'],
                        ['submitted', 'clientOperations.reportsSubmitted'],
                      ] as const
                    ).map(([reportType, labelKey]) => (
                      <button
                        key={reportType}
                        type="button"
                        role="menuitem"
                        className="nx-co-sheet__reports-item"
                        disabled={reportsBusy}
                        onClick={() => void openPrintableReport(reportType)}
                      >
                        <svg className="nx-co-sheet__reports-item-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                          <path d="M6 3h8l4 4v14H6V3Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
                          <path d="M14 3v4h4" fill="none" stroke="currentColor" strokeWidth="1.5" />
                          <path d="M9 13v5M12 11v7M15 15v3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        </svg>
                        <span>{t(labelKey)}</span>
                      </button>
                    ))}
                  </div>,
                  document.body,
                )
              : null}
          </div>

          {/* ── עוד (fill/number/borders — text_color removed to toolbar A button) ── */}
          <div className="nx-co-sheet__more">
            <button
              type="button"
              className="nx-co-sheet__btn"
              title={t('clientOperations.moreSheetActions')}
              hidden
              data-testid="co-toolbar-more"
              aria-hidden="true"
              onClick={() => setMoreOpen((v) => !v)}
            >
              {t('clientOperations.more')}
            </button>
            {moreOpen ? (
              <div className="nx-co-sheet__more-menu">
                <label className="nx-co-sheet__btn" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {t('clientOperations.fillColor')}
                  <input
                    className="nx-co-sheet__color"
                    type="color"
                    disabled={!isCap('fill_color')}
                    title={capTitle('fill_color')}
                    onChange={(e) => commitPresentationOrToolDefault({ fill: e.target.value })}
                  />
                </label>
                <label className="nx-co-sheet__btn nx-co-sheet__number-format">
                  {t('clientOperations.numberFormat')}
                  <select
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    value={
                      currentCellPres?.numberFormat
                      ?? presentationToolDefaults.numberFormat
                      ?? 'general'
                    }
                    disabled={!isCap('number_format')}
                    title={capTitle('number_format')}
                    onChange={(e) => commitPresentationOrToolDefault({ numberFormat: e.target.value as CellPresentation['numberFormat'] })}
                  >
                    <option value="general">{t('clientOperations.formatGeneral')}</option>
                    <option value="number">{t('clientOperations.formatNumber')}</option>
                    <option value="currency">{t('clientOperations.formatCurrency')}</option>
                    <option value="percent">{t('clientOperations.formatPercent')}</option>
                    <option value="date">{t('clientOperations.formatDate')}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className={`nx-co-sheet__btn${bordersOn ? ' is-active' : ''}`}
                  disabled={!isCap('borders')}
                  title={capTitle('borders')}
                  onClick={() => setBordersOn((v) => !v)}
                >
                  {t('clientOperations.borders')}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Keep capability ids referenced for tests / future collapse */}
        <span hidden>
          {[...primaryToolbarIds, ...moreToolbarIds].join(',')}
          {capTitle('add_column')}
        </span>
      </div>
    );
  };

  const renderReportingKpis = () => {
    if (periodContentPending) return null;
    if (!reportingDashboard?.kpi_cards) return null;
    return (
      <section className="nx-co-registry__kpis" data-testid="client-operations-reporting-dashboard" aria-label={t('clientOperations.registry.reporting.filterAll')}>
        {mobileWorkspace ? (
          <p className="nx-co-mobile-desktop-only" data-testid="client-operations-mobile-desktop-only" role="note">
            <span className="nx-co-mobile-desktop-only__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <rect x="3" y="4" width="18" height="12" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.7" />
                <path d="M8 20h8M12 16v4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </span>
            <span>{t('clientOperations.mobileDesktopOnly')}</span>
          </p>
        ) : null}
        <div className="nx-co-sheet__reporting-kpis" role="group" aria-label={t('clientOperations.registry.reporting.filterAll')}>
          {reportingDashboard.kpi_cards.map((card) => {
            const countOnly = card.value_kind === 'count';
            const valueLabel = countOnly
              ? String(card.submitted_count)
              : `${card.submitted_count} / ${card.total_count}`;
            return (
              <div
                key={card.id}
                data-testid="client-operations-reporting-kpi"
                data-kpi-id={card.id}
                data-value-kind={countOnly ? 'count' : 'ratio'}
                className={`nx-co-sheet__reporting-kpi is-${card.remaining_tone}${countOnly ? ' is-count' : ''}${card.id === 'annual' ? ' is-annual' : ''}`}
                aria-label={`${t(card.label_key)} ${valueLabel}`}
              >
                <span className="nx-co-sheet__reporting-kpi-label-row">
                  <span className="nx-co-sheet__reporting-kpi-label">{t(card.label_key)}</span>
                  {card.id === 'annual' && Array.isArray(card.annual_tax_year_options) && card.annual_tax_year_options.length ? (
                    <span className="nx-co-sheet__reporting-kpi-year-wrap" ref={annualYearRef}>
                      <button
                        type="button"
                        className="nx-co-sheet__reporting-kpi-year"
                        data-testid="client-operations-annual-kpi-year"
                        aria-label={t(card.label_key)}
                        aria-haspopup="listbox"
                        aria-expanded={annualYearOpen}
                        aria-controls="client-operations-annual-kpi-year-menu"
                        onClick={(event) => {
                          event.stopPropagation();
                          setAnnualYearOpen((open) => !open);
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                      >
                        <span className="nx-co-sheet__reporting-kpi-year-value">
                          {String(card.annual_tax_year ?? card.annual_tax_year_default ?? '')}
                        </span>
                        <svg className="nx-co-sheet__reporting-kpi-year-caret" viewBox="0 0 10 6" aria-hidden="true" focusable="false">
                          <path
                            d="M1 1.2 5 5l4-3.8"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      {annualYearOpen
                        ? createPortal(
                            <ul
                              ref={annualYearMenuRef}
                              id="client-operations-annual-kpi-year-menu"
                              className="nx-co-sheet__reporting-kpi-year-menu"
                              role="listbox"
                              data-testid="client-operations-annual-kpi-year-menu"
                              style={
                                annualYearMenuPos
                                  ? {
                                      top: annualYearMenuPos.top,
                                      left: annualYearMenuPos.left,
                                      maxHeight: annualYearMenuPos.maxHeight,
                                    }
                                  : { visibility: 'hidden', top: 0, left: 0 }
                              }
                            >
                              {card.annual_tax_year_options.map((year) => {
                                const selected =
                                  String(year) === String(card.annual_tax_year ?? card.annual_tax_year_default ?? '');
                                return (
                                  <li key={year} role="presentation">
                                    <button
                                      type="button"
                                      role="option"
                                      aria-selected={selected}
                                      className={`nx-co-sheet__reporting-kpi-year-option${selected ? ' is-selected' : ''}`}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        setAnnualYearOpen(false);
                                        if (!onQueryChange) return;
                                        onQueryChange({
                                          q: query?.q ?? null,
                                          sort_by: query?.sort_by ?? null,
                                          sort_dir: query?.sort_dir ?? null,
                                          filter_operational_reporting: query?.filter_operational_reporting ?? null,
                                          filter_material: query?.filter_material ?? null,
                                          filter_payroll: query?.filter_payroll ?? null,
                                          filter_reporting_type: query?.filter_reporting_type ?? null,
                                          filter_business_type: query?.filter_business_type ?? null,
                                          filter_handler: query?.filter_handler ?? null,
                                          filter_reporting_kpi: query?.filter_reporting_kpi ?? null,
                                          annual_kpi_tax_year: Number(year),
                                        }, { quiet: true });
                                      }}
                                    >
                                      {year}
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>,
                            document.body,
                          )
                        : null}
                    </span>
                  ) : null}
                </span>
                <span className="nx-co-sheet__reporting-kpi-frac">
                  <span className={countOnly ? 'is-count' : 'is-submitted'}>{card.submitted_count}</span>
                  {countOnly ? null : <span className="is-muted"> / {card.total_count}</span>}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const renderPreviousPeriods = () => {
    if (periodContentPending) return null;
    if (!reportingDashboard) return null;
    const previous = reportingDashboard.previous_periods;
    if (!previous) return null;
    return (
      <div className="nx-co-registry__previous nx-co-sheet__reporting-previous" data-testid="client-operations-previous-periods-section">
        <button
          type="button"
          className="nx-co-sheet__reporting-previous-btn"
          data-testid="client-operations-previous-periods"
          aria-haspopup="listbox"
          title={previous.periods.map((p) => p.display_label).join(' · ') || undefined}
          disabled={!previous.incomplete_count}
        >
          {t('clientOperations.registry.reporting.previousIncomplete')}
          <strong> {previous.incomplete_count} {t('clientOperations.registry.reporting.previousIncompleteCount')}</strong>
          {previous.overdue_count > 0 ? (
            <span className="is-overdue">
              {' · '}
              {previous.overdue_count} {t('clientOperations.registry.reporting.overduePeriods')}
            </span>
          ) : null}
        </button>
        {previous.periods.length ? (
          <div className="nx-co-sheet__reporting-previous-list" role="listbox" aria-label={t('clientOperations.registry.reporting.previousIncomplete')}>
            {previous.periods.map((item) => (
              <button
                key={item.period_key}
                type="button"
                role="option"
                className={item.overdue ? 'is-overdue' : undefined}
                onClick={() => onPeriodChange?.(item.navigate_period_key)}
              >
                {item.display_label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  const renderRegistrySort = () => {
    if (!reportingDashboard?.sort_options.length) return null;
    const activeSort = query?.sort_by ?? reportingDashboard.active_sort ?? 'priority';
    return (
      <label className="nx-co-sheet__reporting-sort">
        <span>{t('clientOperations.registry.reporting.sortLabel')}</span>
        <select
          dir={lang === 'he' ? 'rtl' : 'ltr'}
          value={activeSort === 'client_name' ? 'client_name' : 'priority'}
          disabled={!onQueryChange}
          onChange={(event) => {
            if (!onQueryChange) return;
            onQueryChange({
              q: query?.q ?? null,
              sort_by: event.target.value,
              sort_dir: query?.sort_dir ?? null,
              filter_operational_reporting: query?.filter_operational_reporting ?? null,
              filter_material: query?.filter_material ?? null,
              filter_payroll: query?.filter_payroll ?? null,
              filter_reporting_type: query?.filter_reporting_type ?? null,
              filter_business_type: query?.filter_business_type ?? null,
              filter_handler: query?.filter_handler ?? null,
              filter_reporting_kpi: query?.filter_reporting_kpi ?? null,
              annual_kpi_tax_year: query?.annual_kpi_tax_year ?? null,
            }, { quiet: true });
          }}
        >
          {reportingDashboard.sort_options.map((opt) => (
            <option key={opt.id} value={opt.id}>{t(opt.label_key)}</option>
          ))}
        </select>
      </label>
    );
  };

  const renderFilterBar = () => {
    if (!filters?.definitions?.length) return null;
    // Optimistic selection from query (set immediately in parent onChange).
    // Never wait for filters.active — that snaps the control back until the GET returns.
    const fromQueryOrAll = (value: string | null | undefined) =>
      value && value.trim() ? value.trim() : 'all';
    const selectedById: Record<string, string> = query
      ? {
          operational_reporting: fromQueryOrAll(query.filter_operational_reporting),
          material: fromQueryOrAll(query.filter_material),
          payroll: fromQueryOrAll(query.filter_payroll),
          reporting_type: fromQueryOrAll(query.filter_reporting_type),
          business_type: fromQueryOrAll(query.filter_business_type),
          handler: fromQueryOrAll(query.filter_handler),
        }
      : {
          operational_reporting: filters.active?.operational_reporting ?? 'all',
          material: filters.active?.material ?? 'all',
          payroll: filters.active?.payroll ?? 'all',
          reporting_type: filters.active?.reporting_type ?? 'all',
          business_type: filters.active?.business_type ?? 'all',
          handler: filters.active?.handler ?? 'all',
        };
    const clearAvailable =
      selectedById.operational_reporting !== 'all' ||
      selectedById.material !== 'all' ||
      selectedById.payroll !== 'all' ||
      selectedById.reporting_type !== 'all' ||
      selectedById.business_type !== 'all' ||
      selectedById.handler !== 'all' ||
      filters.clear_action?.available === true;
    return (
      <div
        className="nx-co-sheet__filter-bar"
        role="toolbar"
        aria-label={t('clientOperations.filterAria')}
        data-testid="client-operations-filter-bar"
      >
        <button
          type="button"
          className={`nx-co-sheet__btn nx-co-sheet__mobile-filters-toggle${mobileFiltersOpen ? ' is-active' : ''}`}
          data-testid="client-operations-mobile-filters"
          aria-expanded={mobileFiltersOpen}
          onClick={() => setMobileFiltersOpen((open) => !open)}
        >
          {t('clientOperations.mobileFilters')}
        </button>
        <div className="nx-co-sheet__filter-bar-scroll">
          {filters.definitions
            .filter((def) => showHandler || def.id !== 'handler')
            .map((def) => {
            const widthClass =
              def.width_hint === 'wide'
                ? ' nx-co-sheet__filter-control--wide'
                : def.width_hint === 'handler'
                  ? ' nx-co-sheet__filter-control--handler'
                  : '';
            const selected = selectedById[def.id] ?? 'all';
            const isMulti = def.selection_mode === 'multi';
            const controlClass = `nx-co-sheet__filter-control${widthClass}`;
            if (isMulti) {
              return (
                <div key={def.id} className={controlClass} data-filter-id={def.id}>
                  <span className="nx-co-sheet__filter-label">{localizeSystemLabel(t, def.label_key, def.label_he)}</span>
                  <ClientOperationsMultiSelectFilter
                    filterId={def.id}
                    labelHe={localizeSystemLabel(t, def.label_key, def.label_he)}
                    options={def.options.map((opt) => ({
                      ...opt,
                      label_he: localizeSystemLabel(t, opt.label_key, opt.label_he),
                    }))}
                    value={selected}
                    disabled={!onQueryChange}
                    onChange={(nextCsv: string) => applyBusinessFilterChange(def.id, nextCsv)}
                  />
                </div>
              );
            }
            return (
              <label
                key={def.id}
                className={controlClass}
                data-filter-id={def.id}
              >
                <span className="nx-co-sheet__filter-label">{localizeSystemLabel(t, def.label_key, def.label_he)}</span>
                <span className="nx-co-sheet__filter-select-wrap">
                  <select
                    className="nx-co-sheet__filter-select"
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    value={selected}
                    disabled={!onQueryChange}
                    title={localizeSystemLabel(t, def.label_key, def.label_he)}
                    aria-label={localizeSystemLabel(t, def.label_key, def.label_he)}
                    onChange={(e) => applyBusinessFilterChange(def.id, e.target.value)}
                  >
                    {def.options.map((opt) => (
                      <option key={opt.id} value={opt.id} disabled={opt.enabled === false}>
                        {localizeSystemLabel(t, opt.label_key, opt.label_he)}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
            );
          })}
          <button
            type="button"
            className="nx-co-sheet__filter-clear"
            disabled={!onQueryChange || !clearAvailable}
            title={localizeSystemLabel(t, filters.clear_action?.label_key, filters.clear_action?.label_he ?? t('clientOperations.clearFilter'))}
            onClick={clearBusinessFilters}
          >
            {localizeSystemLabel(t, filters.clear_action?.label_key, filters.clear_action?.label_he ?? t('clientOperations.clearFilter'))}
          </button>
        </div>
      </div>
    );
  };

  const renderCellContent = (r: ClientOperationsRegistryRow, col: ClientOperationsRegistryColumn) => {
    if (col.cell_kind === 'folder') {
      return (
        <button
          type="button"
          className={isSpreadsheet ? 'nx-co-sheet__folder-btn' : undefined}
          onClick={() => openClientModal(r)}
          style={
            isSpreadsheet
              ? undefined
              : {
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 18,
                  lineHeight: 1,
                }
          }
          aria-label={`Open client case ${r.client_name ?? ''}`}
        >
          {/* Unified amber folder (shape preserved) — presentation only, same openClientModal path. */}
          <span className="nx-co-sheet__folder-wrap">
            {isSpreadsheet ? <ClientOperationsFolderIcon /> : '📁'}
            {(r.unread_intake_batches ?? 0) > 0 ? (
              <span className="nx-co-sheet__folder-unread" aria-label={t('clientOperations.annual.newReceived')}>
                {r.unread_intake_batches}
              </span>
            ) : null}
          </span>
        </button>
      );
    }
    if (col.cell_kind === 'notes') {
      const text = r.notes_cell_text_he ?? '';
      return (
        <span className={`nx-co-sheet__custom-cell${text ? '' : ' is-blank'}`} title={text || undefined}>
          {text}
        </span>
      );
    }
    if (col.cell_kind === 'custom') {
      const value = displayCustomColumnValue(r, col, customCellDraftForDisplay(r, col));
      return canEdit && col.editable ? (
        <button
          type="button"
          className={`nx-co-sheet__custom-cell${value ? '' : ' is-blank'}`}
          onDoubleClick={() => void editCustomCell(r, col)}
          title={t('clientOperations.doubleClickToEdit')}
        >
          {value}
        </button>
      ) : (
        value
      );
    }
    if (col.cell_kind === 'operational_date') {
      const operationalCell =
        col.key === 'annual_report'
          ? r.annual_report_cell
          : col.key === 'capital_declaration'
            ? r.capital_declaration_cell
            : null;
      const capitalCell = col.key === 'capital_declaration' ? r.capital_declaration_cell : null;
      const annualCapitalFiling =
        col.key === 'annual_report'
          ? r.annual_report_cell?.filing
          : col.key === 'capital_declaration'
            ? r.capital_declaration_cell?.filing
            : undefined;
      const capitalSquareVisible =
        col.key === 'capital_declaration' &&
        capitalCell?.assignment_state !== 'not_applicable' &&
        capitalCell?.filing?.square_visible !== false;
      const filingSquare =
        annualCapitalFiling &&
        (col.key === 'annual_report' || capitalSquareVisible) ? (
          <button
            type="button"
            className={`nx-co-sheet__filing-square is-${annualCapitalFiling.square_chrome}`}
            data-testid={`co-${col.key}-filing-square`}
            title={t('clientOperations.registry.reporting.annualCapital.openFiling')}
            aria-label={`${t('clientOperations.registry.reporting.annualCapital.openFiling')} — ${r.client_name ?? r.client_id}`}
            onClick={(event) => {
              event.stopPropagation();
              if (statusPaintMode) {
                paintCellManualStatus(r, col.key);
                return;
              }
              if (consumeFormatSelectionClick(event)) return;
              openAnnualCapitalModal(r, col.key === 'annual_report' ? 'annual_report' : 'capital_declaration');
            }}
          />
        ) : null;
      const wrapDate = (control: import('react').ReactElement) => {
        const canOpenCompletedCapital =
          col.key === 'capital_declaration' &&
          Boolean(operationalCell?.applicable) &&
          Boolean(r.capital_declaration_cell?.allowed_actions?.can_open_new ?? r.capital_declaration_cell?.can_open);
        const extraOpen = canOpenCompletedCapital ? (
          <button
            type="button"
            className="nx-co-sheet__capital-new"
            disabled={!canEdit || !onRegistryCommand}
            title={t('clientOperations.openCapitalDeclaration')}
            aria-label={`${t('clientOperations.openCapitalDeclaration')} — ${r.client_name ?? r.client_id}`}
            onClick={(event) => {
              event.stopPropagation();
              void openCapitalDeclaration(r);
            }}
          >
            +
          </button>
        ) : null;
        if (!filingSquare && !extraOpen) return control;
        return (
          <div className="nx-co-sheet__date-with-square">
            {control}
            {filingSquare}
            {extraOpen}
          </div>
        );
      };
      const capitalShowDash =
        col.key === 'capital_declaration' &&
        (!capitalCell ||
          capitalCell.assignment_state === 'not_applicable' ||
          (capitalCell.assignment_state == null && capitalCell.applicable === false));
      const showOperationalDash =
        col.key === 'capital_declaration' ? capitalShowDash : !operationalCell?.applicable;
      if (showOperationalDash || !operationalCell) {
        return (
          <span className="nx-co-sheet__plain-dash" aria-label={`${col.label} —`}>
            —
          </span>
        );
      }
      const confirmedDate = operationalCell.visible_date ?? operationalCell.operational_target_date ?? '';
      const pendingDateKey = pendingFilingDateStateKey(r.client_id, col.key);
      const pendingDate = pendingFilingDates[pendingDateKey];
      const value = displayedPendingIsoDate({ confirmed: confirmedDate, pending: pendingDate });
      const displayValue =
        pendingDate !== undefined ? formatOperationalDateLabel(pendingDate, lang) : displayForColumn(r, col, t);
      const disabled = !canEdit || !col.editable || !operationalCell.editable || !onRegistryCommand;
      const dateInputId = `co-date-${col.key}-${r.client_id}`;
      const dateInputName = `co_${col.key}_operational_target_date`;
      return wrapDate(
        <label
          className={`nx-co-sheet__date-field${disabled ? ' is-disabled' : ''}${col.key === 'capital_declaration' ? ' nx-co-sheet__date-field--capital' : ''}`}
          htmlFor={dateInputId}
          onClick={(event) => {
            // Prevent row/folder navigation; native input owns the hit target.
            event.stopPropagation();
            if (statusPaintMode) {
              event.preventDefault();
              paintCellManualStatus(r, col.key);
              return;
            }
            // Presentation-only selection — does not change the date domain value.
            consumeFormatSelectionClick(event);
          }}
          onPointerDown={(event) => {
            // Label chrome is pointer-events:none on children; still stop row selection.
            event.stopPropagation();
            if (statusPaintMode) {
              event.preventDefault();
              paintCellManualStatus(r, col.key);
              return;
            }
            beginFormatPointerSelection(event, r.client_id, col);
          }}
        >
          <span className={`nx-co-sheet__date-field-value${value ? '' : ' is-empty'}`}>
            {value ? displayValue : '\u00a0'}
          </span>
          <span className="nx-co-sheet__date-field-icon" aria-hidden="true">
            <ClientOperationsCalendarIcon />
          </span>
          <input
            id={dateInputId}
            name={dateInputName}
            type="date"
            className="nx-co-sheet__date-field-input"
            value={value}
            disabled={disabled}
            aria-label={`${col.label} — ${r.client_name ?? r.client_id}`}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (statusPaintMode) return;
              beginFormatPointerSelection(event, r.client_id, col);
              // Keep native picker off the drag path; unmoved pointerup/mouseup calls showPicker.
              event.preventDefault();
              pendingDatePickerRef.current = disabled ? null : event.currentTarget;
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (statusPaintMode) return;
              if (consumeFormatSelectionClick(event)) return;
              if (disabled) return;
              tryShowNativeDatePicker(event.currentTarget);
            }}
            onChange={(event) => {
              endFormatPointerGesture(false);
              const next = event.currentTarget.value || null;
              const columnKey = col.key === 'annual_report' ? 'annual_report' : 'capital_declaration';
              void setFilingDateWithPending(r, columnKey, next);
            }}
          />
        </label>,
      );
    }

    if (col.cell_kind === 'checkbox' && col.key === 'material_brought') {
      const periodLabel = query?.operational_period_key ?? '';
      const clientLabel = r.client_name ?? r.client_id;
      const streams: Array<{
        key: 'vat' | 'income_tax_advance' | 'payroll';
        labelHe: string;
        cell: ClientOperationsMaterialCell | undefined;
      }> = [
        {
          key: 'vat',
          labelHe: t('clientOperations.registry.columns.vat'),
          cell: r.material_cells?.vat ?? r.material_brought_cell,
        },
        {
          key: 'income_tax_advance',
          labelHe: t('clientOperations.registry.columns.incomeTaxAdvance'),
          cell: r.material_cells?.income_tax_advance,
        },
        {
          key: 'payroll',
          labelHe: t('clientOperations.registry.columns.payroll'),
          cell: r.material_cells?.payroll,
        },
      ];
      return (
        <div className="nx-co-sheet__material" role="group" aria-label={`${t('clientOperations.material')} — ${clientLabel}`}>
          {streams.map((stream) => {
            // Backend owns configured/due. Not configured → —. Configured+not-due → disabled square.
            const configured = Boolean(
              stream.cell?.configured ?? stream.cell?.applicable,
            );
            if (stream.key === 'vat' && stream.cell?.handling === 'external') {
              const title = t(stream.cell.title_key || 'clientOperations.vatExternalHandling');
              return (
                <span
                  key={stream.key}
                  className="nx-co-sheet__vat-external nx-co-sheet__material-slot is-na nx-co-sheet__plain-dash"
                  data-testid="client-operations-vat-external-material-dash"
                  title={title}
                  aria-label={`${t('clientOperations.material')} ${stream.labelHe} — ${clientLabel} — ${periodLabel} — ${title}`}
                >
                  —
                </span>
              );
            }
            if (!configured) {
              return (
                <span
                  key={stream.key}
                  className="nx-co-sheet__material-slot is-na nx-co-sheet__plain-dash"
                  title={`${stream.labelHe} ${t('clientOperations.notConfigured')}`}
                  aria-label={`${t('clientOperations.material')} ${stream.labelHe} — ${clientLabel} — ${periodLabel} — ${t('clientOperations.notConfigured')}`}
                >
                  —
                </span>
              );
            }
            const editable = Boolean(stream.cell?.editable) && r.work_cells_enabled !== false;
            const markKey = checkboxOptimisticMarkKey(r.client_id, `material:${stream.key}`, viewedCheckboxPeriodKey);
            const aggregateChecked = Boolean(stream.cell?.value);
            const checked = resolveOptimisticCheckboxChecked({
              aggregateChecked,
              entry: optimisticChecks.get(markKey),
              viewedPeriodKey: viewedCheckboxPeriodKey,
            });
            const saving = pendingMarkKeys.has(markKey);
            return (
              <label
                key={stream.key}
                className={`nx-co-sheet__material-slot${editable ? '' : ' is-inactive'}${saving ? ' is-saving' : ''}`}
                title={
                  stream.cell?.title_key
                    ? t(stream.cell.title_key)
                    : editable
                      ? undefined
                      : `${stream.labelHe} ${t('clientOperations.configuredNoReportThisMonth')}`
                }
              >
                <input
                  type="checkbox"
                  className="nx-co-sheet__checkbox"
                  checked={checked}
                  disabled={!editable || !canEdit || !col.editable || !onRegistryCommand}
                  aria-busy={saving}
                  aria-label={`${t('clientOperations.material')} ${stream.labelHe} — ${clientLabel} — ${periodLabel}${editable ? '' : t('clientOperations.notRequiredThisMonth')}${saving ? ` — ${t('clientOperations.registry.saving')}` : ''}`}
                  onChange={() => {
                    if (statusPaintMode) return;
                    if (pendingMarkKeysRef.current.has(markKey)) return;
                    void toggleMaterialStream(r, stream.key);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (statusPaintMode) {
                      event.preventDefault();
                      paintCellManualStatus(r, col.key);
                      return;
                    }
                    // Presentation-only selection — does not change checkbox domain value.
                    if (consumeFormatSelectionClick(event)) {
                      event.preventDefault();
                    }
                  }}
                />
              </label>
            );
          })}
        </div>
      );
    }
    if (col.cell_kind === 'checkbox' && col.key === 'national_insurance_deductions') {
      const periodLabel = query?.operational_period_key ?? '';
      const clientLabel = r.client_name ?? r.client_id;
      const niCell = r.national_insurance_deductions_cell;
      const niConfigured = Boolean(niCell?.configured ?? niCell?.applicable);
      if (!niConfigured) {
        return (
          <span className="nx-co-sheet__plain-dash" title={t('clientOperations.noDeductionsFile')} aria-label={`${col.label} —`}>
            —
          </span>
        );
      }
      const forms: Array<{ key: '102' | '100' | '126'; labelHe: string }> = [
        { key: '102', labelHe: '102' },
        { key: '100', labelHe: '100' },
        { key: '126', labelHe: '126' },
      ];
      const attachLabel = t('clientOperations.registry.reporting.filing.attach');
      return (
        <div className="nx-co-sheet__ni-forms" role="group" aria-label={`${t('clientOperations.niDeductionsShort')} — ${clientLabel}`}>
          {niCell?.applicable ? (
            <button
              type="button"
              className="nx-co-sheet__ni-clip"
              title={attachLabel}
              aria-label={attachLabel}
              disabled={!canEdit || !onRegistryCommand}
              onClick={(event) => {
                event.stopPropagation();
                setEvidenceFeedback(null);
                setNiEvidencePrompt({ clientId: r.client_id, filingTarget: 'national_insurance_deductions' });
              }}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path fill="currentColor" d="M16.5 6.5v9.2a4.5 4.5 0 1 1-9 0V6.8a3 3 0 0 1 6 0v8.2a1.5 1.5 0 0 1-3 0V7.2h-1.5v7.8a3 3 0 0 0 6 0V6.8a4.5 4.5 0 0 0-9 0v8.9a6 6 0 0 0 12 0V6.5h-1.5Z" />
              </svg>
            </button>
          ) : null}
          <div className="nx-co-sheet__material">
          {forms.map((form) => {
            const item = niCell!.items[form.key];
            const itemConfigured = Boolean(item?.configured ?? item?.applicable ?? niConfigured);
            if (!itemConfigured) {
              return (
                <span
                  key={form.key}
                  className="nx-co-sheet__material-slot is-na nx-co-sheet__plain-dash"
                  title={`${form.labelHe} ${t('clientOperations.notConfigured')}`}
                  aria-label={`${t('clientOperations.niDeductionsShort')} ${form.labelHe} — ${clientLabel} — ${periodLabel} — ${t('clientOperations.notConfigured')}`}
                >
                  —
                </span>
              );
            }
            const editable = Boolean(item?.editable) && !(form.key === '126' && item?.completed);
            const markKey = checkboxOptimisticMarkKey(r.client_id, `ni:${form.key}`, viewedCheckboxPeriodKey);
            const checked = resolveOptimisticCheckboxChecked({
              aggregateChecked: Boolean(item?.completed),
              entry: optimisticChecks.get(markKey),
              viewedPeriodKey: viewedCheckboxPeriodKey,
            });
            const saving = pendingMarkKeys.has(markKey);
            return (
              <label
                key={form.key}
                className={`nx-co-sheet__material-slot${editable ? '' : ' is-inactive'}${saving ? ' is-saving' : ''}`}
                title={editable ? undefined : `${form.labelHe} ${t('clientOperations.configuredNoReportThisMonth')}`}
              >
                <input
                  type="checkbox"
                  className="nx-co-sheet__checkbox"
                  checked={checked}
                  disabled={!editable || !canEdit || !col.editable || !onRegistryCommand}
                  aria-busy={saving}
                  aria-label={`${t('clientOperations.niDeductionsShort')} ${form.labelHe} — ${clientLabel} — ${periodLabel}${editable ? '' : t('clientOperations.notRequiredThisMonth')}${saving ? ` — ${t('clientOperations.registry.saving')}` : ''}`}
                  onChange={() => {
                    if (statusPaintMode) return;
                    if (pendingMarkKeysRef.current.has(markKey)) return;
                    void toggleNiDeductionsItem(r, form.key);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (statusPaintMode) {
                      event.preventDefault();
                      paintCellManualStatus(r, col.key);
                      return;
                    }
                    // Presentation-only selection — does not change checkbox domain value.
                    if (consumeFormatSelectionClick(event)) {
                      event.preventDefault();
                    }
                  }}
                />
              </label>
            );
          })}
          </div>
        </div>
      );
    }
    if (col.cell_kind === 'checkbox' && col.key === 'income_tax_deductions') {
      const periodLabel = query?.operational_period_key ?? '';
      const clientLabel = r.client_name ?? r.client_id;
      const cell = r.income_tax_deductions_cell;
      if (!cell?.configured) {
        return (
          <span className="nx-co-sheet__plain-dash" title={t('clientOperations.noDeductionsFile')} aria-label={`${col.label} —`}>
            —
          </span>
        );
      }
      const editable = Boolean(cell.editable);
      const markKey = checkboxOptimisticMarkKey(r.client_id, 'itd', viewedCheckboxPeriodKey);
      const checked = resolveOptimisticCheckboxChecked({
        aggregateChecked: Boolean(cell.completed),
        entry: optimisticChecks.get(markKey),
        viewedPeriodKey: viewedCheckboxPeriodKey,
      });
      const saving = pendingMarkKeys.has(markKey);
      const attachLabel = t('clientOperations.registry.reporting.filing.attach');
      return (
        <div className="nx-co-sheet__ni-forms" role="group" aria-label={`${col.label} — ${clientLabel}`}>
          <button
            type="button"
            className="nx-co-sheet__ni-clip"
            title={attachLabel}
            aria-label={attachLabel}
            disabled={!canEdit || !onRegistryCommand}
            onClick={(event) => {
              event.stopPropagation();
              setEvidenceFeedback(null);
              setNiEvidencePrompt({ clientId: r.client_id, filingTarget: 'income_tax_deductions' });
            }}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path fill="currentColor" d="M16.5 6.5v9.2a4.5 4.5 0 1 1-9 0V6.8a3 3 0 0 1 6 0v8.2a1.5 1.5 0 0 1-3 0V7.2h-1.5v7.8a3 3 0 0 0 6 0V6.8a4.5 4.5 0 0 0-9 0v8.9a6 6 0 0 0 12 0V6.5h-1.5Z" />
            </svg>
          </button>
          <label
            className={`nx-co-sheet__itd-slot${editable ? '' : ' is-inactive'}${saving ? ' is-saving' : ''}`}
            title={
              editable
                ? undefined
                : t(cell.title_key || 'clientOperations.hasDeductionsFileNoReport')
            }
          >
            <input
              type="checkbox"
              className="nx-co-sheet__checkbox"
              checked={checked}
              disabled={!editable || !canEdit || !col.editable || !onRegistryCommand}
              aria-busy={saving}
              aria-label={`${col.label} — ${clientLabel} — ${periodLabel}${editable ? '' : t('clientOperations.notRequiredThisMonth')}${saving ? ` — ${t('clientOperations.registry.saving')}` : ''}`}
              onChange={() => {
                if (statusPaintMode) return;
                if (pendingMarkKeysRef.current.has(markKey)) return;
                void toggleIncomeTaxDeductions(r);
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (statusPaintMode) {
                  event.preventDefault();
                  paintCellManualStatus(r, col.key);
                  return;
                }
                // Presentation-only selection — does not change checkbox domain value.
                if (consumeFormatSelectionClick(event)) {
                  event.preventDefault();
                }
              }}
            />
          </label>
        </div>
      );
    }
    if (col.cell_kind === 'checkbox') {
      return displayForColumn(r, col, t);
    }
    if (col.key === 'handler') {
      const text = displayForColumn(r, col, t);
      const names = r.assigned_employees?.names ?? [];
      return (
        <span className="nx-co-sheet__handler" title={names.length > 1 ? names.join(' · ') : undefined}>
          {text}
        </span>
      );
    }
    if (col.key === 'national_insurance') {
      const ops = r.national_insurance_operations;
      const text = displayForColumn(r, col, t);
      if (!ops?.openable) {
        return (
          <span className="nx-co-sheet__plain-dash" aria-label={`${col.label} —`}>
            —
          </span>
        );
      }
      return (
        <button
          type="button"
          className={`nx-co-sheet__ni-amount${ops.ni_indicator_alert ? ' is-office-reminder' : ''}`}
          data-testid="client-operations-ni-amount"
          data-office-reminder={ops.office_reminder ? 'true' : 'false'}
          data-january-confirmation={ops.january_confirmation_required ? 'true' : 'false'}
          data-standing-order={ops.standing_order_active ? 'active' : 'inactive'}
          data-handling-method={ops.handling_method ?? 'unresolved'}
          data-handling-source={ops.handling_method_source}
          title={t(ops.standing_order_status_key)}
          onClick={(event) => {
            event.stopPropagation();
            if (statusPaintMode) {
              paintCellManualStatus(r, col.key);
              return;
            }
            openSelfEmployedNiModal(r);
          }}
        >
          {text}
        </button>
      );
    }
    if (col.key === 'client_name') {
      const text = displayForColumn(r, col, t);
      return (
        <button
          type="button"
          className={isSpreadsheet ? 'nx-co-sheet__client-name-btn' : 'nx-co-sheet__client-name-btn'}
          onClick={(e) => {
            e.stopPropagation();
            openQuickProfile(r, e.currentTarget);
          }}
          aria-label={`${t('clientOperations.quickCard')} ${r.client_name ?? ''}`}
        >
          {text}
        </button>
      );
    }
    // Configuration / frequency text comes ready-made from the aggregate.
    // Period "not due this month" must NOT overwrite configured labels with —.
    // (CSS `is-not-applicable` may still dim filing-due semantics separately.)
    const reportingCell = r.reporting?.cells?.[col.key];
    const filingDetail = reportingCell?.filing_detail;
    if (col.key === 'vat' && registryVatShowsExternalSquare(r)) {
      const title = t(
        r.material_cells?.vat?.title_key ||
          r.cell_label_keys?.vat ||
          'clientOperations.vatExternalHandling',
      );
      return (
        <span
          className="nx-co-sheet__vat-external nx-co-sheet__material-slot is-na nx-co-sheet__plain-dash"
          data-testid="client-operations-vat-external-square"
          title={title}
          aria-label={title}
        >
          —
        </span>
      );
    }
    if (col.key === 'income_tax_advance' && registryIncomeTaxAdvanceShowsExternalSquare(r)) {
      const title = t(
        r.material_cells?.income_tax_advance?.title_key ||
          r.cell_label_keys?.income_tax_advance ||
          'clientOperations.incomeTaxAdvancesExternalHandling',
      );
      return (
        <span
          className="nx-co-sheet__ita-external"
          data-testid="client-operations-ita-external-square"
          title={title}
          aria-label={title}
        >
          <label className="nx-co-sheet__material-slot is-inactive">
            <input
              type="checkbox"
              className="nx-co-sheet__checkbox"
              disabled
              checked={false}
              tabIndex={-1}
              title={title}
              aria-label={title}
            />
          </label>
        </span>
      );
    }
    if (filingDetail) {
      const declarationMark = filingDetail.declaration_mark;
      if (declarationMark?.visible) {
        const markTooltip = t(declarationMark.tooltip_key);
        const filedMark = declarationMark.chrome === 'filed';
        return (
          <span className="nx-co-sheet__vat-patur" data-testid="client-operations-exempt-declaration">
            <label className={`nx-co-sheet__vat-patur-square${declarationMark.interactive ? '' : ' is-inactive'}`}>
              <input
                type="checkbox"
                className="nx-co-sheet__checkbox"
                checked={filedMark}
                disabled={!declarationMark.interactive || !canEdit}
                title={markTooltip}
                aria-label={markTooltip}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                onChange={(event) => {
                  event.stopPropagation();
                  if (statusPaintMode) {
                    paintCellManualStatus(r, col.key);
                    return;
                  }
                  if (!declarationMark.interactive) return;
                  openFilingDetailModal(r, col.key);
                }}
              />
            </label>
          </span>
        );
      }
      if (!filingDetail.openable || filingDetail.chrome === 'not_applicable') {
        const identityText = displayForColumn(r, col, t).trim();
        if (identityText && identityText !== '—') {
          return <span className="nx-co-sheet__frequency-label">{identityText}</span>;
        }
        return (
          <span className="nx-co-sheet__plain-dash" aria-label={`${col.label} —`}>
            —
          </span>
        );
      }
      const text = displayForColumn(r, col, t);
      const filed = filingDetail.chrome === 'filed_unpaid' || filingDetail.chrome === 'filed_paid';
      const cellTooltip = t(reportingCell?.tooltip_key || filingDetail.filing_status_key);
      return (
        <button
          type="button"
          className={`nx-co-sheet__frequency-cell is-${filingDetail.chrome}`}
          data-testid="client-operations-frequency-cell"
          data-chrome={filingDetail.chrome}
          title={cellTooltip}
          aria-label={filed ? `${col.label} — ${cellTooltip}` : undefined}
          onClick={(event) => {
            event.stopPropagation();
            if (statusPaintMode) {
              paintCellManualStatus(r, col.key);
              return;
            }
            openFilingDetailModal(r, col.key);
          }}
        >
          <span className="nx-co-sheet__frequency-label">{text}</span>
          {filed ? <span className={`nx-co-sheet__filing-mark is-${filingDetail.chrome}`} aria-hidden="true" /> : null}
        </button>
      );
    }
    if (reportingCell?.overlay_visible && col.key !== 'payroll') {
      const text = displayForColumn(r, col, t);
      const markKey = `${r.client_id}:reporting:${col.key}`;
      const saving = pendingMarkKeys.has(markKey);
      const actions = reportingCell.allowed_actions ?? [];
      const canToggle = Boolean(
        (actions.includes('confirm_filing') || actions.includes('unfile')) &&
          canEdit &&
          onRegistryCommand,
      );
      const canUpdatePayment = Boolean(
        actions.includes('update_payment') && canEdit && onRegistryCommand,
      );
      const tooltip = t(reportingCell.tooltip_key || reportingCell.tone_label_key);
      const icon = reportingCell.display_icon ?? 'none';
      return (
        <span className="nx-co-sheet__reporting-cell">
          {reportingCell.display_dash ? (
            <>
              <span className="nx-co-sheet__plain-dash" aria-hidden="true">—</span>
              <span className="nx-co-sheet__sr-only">{t(reportingCell.tone_label_key)}</span>
            </>
          ) : (
            <>
              {icon === 'check' ? (
                <span className="nx-co-sheet__reporting-check" aria-hidden="true">✓</span>
              ) : icon === 'bang_overdue' ? (
                <span className="nx-co-sheet__reporting-overdue" aria-hidden="true">!</span>
              ) : icon === 'bang_payment' ? (
                <button
                  type="button"
                  className="nx-co-sheet__reporting-payment-bang"
                  disabled={!canUpdatePayment || saving}
                  title={tooltip}
                  aria-label={tooltip}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (statusPaintMode || !canUpdatePayment) return;
                    openReportingPaymentModal(r, col.key, 'update_payment');
                  }}
                >
                  !
                </button>
              ) : icon === 'unknown' ? (
                <button
                  type="button"
                  className="nx-co-sheet__reporting-payment-unknown"
                  disabled={!canUpdatePayment || saving}
                  title={tooltip}
                  aria-label={tooltip}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (statusPaintMode || !canUpdatePayment) return;
                    openReportingPaymentModal(r, col.key, 'update_payment');
                  }}
                >
                  ?
                </button>
              ) : null}
              {canToggle ? (
                <label className={`nx-co-sheet__reporting-mark${saving ? ' is-saving' : ''}`}>
                  <input
                    type="checkbox"
                    className="nx-co-sheet__checkbox"
                    checked={reportingCell.submitted}
                    disabled={saving}
                    aria-busy={saving}
                    aria-label={`${t(reportingCell.tone_label_key)} — ${col.label} — ${r.client_name ?? r.client_id}`}
                    title={t(reportingCell.submitted ? 'clientOperations.registry.reporting.markNotSubmitted' : 'clientOperations.registry.reporting.markSubmitted')}
                    onChange={() => {
                      if (statusPaintMode) return;
                      void toggleReportingFiled(r, col.key);
                    }}
                    onClick={(event) => event.stopPropagation()}
                  />
                </label>
              ) : (
                <span className="nx-co-sheet__sr-only">{t(reportingCell.tone_label_key)}</span>
              )}
              <span>{text}</span>
            </>
          )}
        </span>
      );
    }
    return displayForColumn(r, col, t);
  };

  const renderSpreadsheetTable = () => {
    const tableWidthPx = sumClientOperationsSpreadsheetColumnWidths(
      visibleColumns.map((column) => widthForColumn(column)),
    );
    return (
    <div
      ref={sheetCanvasRef}
      className="nx-co-sheet__canvas"
      tabIndex={0}
      onContextMenu={onGridContextMenu}
      data-testid="client-operations-grid-surface"
      onKeyDown={(event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('input, textarea, select')) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          selectAllFormatCells();
        }
      }}
    >
      <table
        className={`nx-co-sheet__table${freezeOn ? ' is-frozen' : ''}${bordersOn ? '' : ' is-borders-off'}${isResizingColumn ? ' is-resizing' : ''}`}
        style={{
          width: tableWidthPx,
          minWidth: tableWidthPx,
          ['--nx-co-sheet-table-width' as string]: `${tableWidthPx}px`,
        }}
      >
        <colgroup>
          {visibleColumns.map((column) => {
            const width = widthForColumn(column);
            return (
              <col
                key={column.key}
                style={{ width, minWidth: width, maxWidth: width }}
              />
            );
          })}
        </colgroup>
        <thead><tr>
          {visibleColumns.map((column) => (
            <th
              key={column.key}
              data-col={column.key}
              data-freeze={column.freeze_default ? 'true' : 'false'}
              style={{ textAlign: column.align, width: widthForColumn(column) }}
            >
              {column.key === 'material_brought' ? (
                <div className="nx-co-sheet__material-header">
                  <span className="nx-co-sheet__material-header-title">{t('clientOperations.material')}</span>
                  <div className="nx-co-sheet__material-header-subs" aria-hidden="true">
                    <span>{t('clientOperations.registry.columns.vat')}</span>
                    <span>{t('clientOperations.registry.columns.incomeTaxAdvance')}</span>
                    <span>{t('clientOperations.registry.columns.payroll')}</span>
                  </div>
                </div>
              ) : column.key === 'national_insurance_deductions' ? (
                <div className="nx-co-sheet__material-header is-ni-evidence">
                  <span className="nx-co-sheet__material-header-title">{t('clientOperations.niDeductionsShort')}</span>
                  <div className="nx-co-sheet__material-header-subs" aria-hidden="true">
                    <span>102</span>
                    <span>100</span>
                    <span>126</span>
                  </div>
                </div>
              ) : column.cell_kind === 'custom' ? (
                <div className="nx-co-sheet__custom-header">
                  {editingHeaderColumnId === column.custom_column_id ? (
                    <input
                      className="nx-co-sheet__header-edit"
                      value={headerDraft}
                      autoFocus
                      aria-label={t('clientOperations.columnName')}
                      onChange={(event) => setHeaderDraft(event.target.value)}
                      onClick={(event) => event.stopPropagation()}
                      onBlur={() => void commitCustomHeaderRename(column, headerDraft)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitCustomHeaderRename(column, headerDraft);
                        }
                        if (event.key === 'Escape') {
                          setEditingHeaderColumnId(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className={`nx-co-sheet__header-label${(column.label ?? '').trim() ? '' : ' is-blank'}`}
                      disabled={!canEdit || !column.custom_column_id}
                      title={
                        (column.label ?? '').trim() ||
                        (canEdit ? t('clientOperations.doubleClickToRenameColumn') : undefined)
                      }
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        event.preventDefault();
                        if (!canEdit || !column.custom_column_id) return;
                        setEditingHeaderColumnId(column.custom_column_id);
                        setHeaderDraft((column.label ?? '').trim());
                      }}
                    >
                      {(column.label ?? '').trim() || '\u00A0'}
                    </button>
                  )}
                  {canEdit && column.settings_available !== false ? (
                    <button
                      type="button"
                      className="nx-co-sheet__col-gear"
                      aria-label={t('clientOperations.columnSettings')}
                      title={t('clientOperations.columnSettings')}
                      onMouseDown={(event) => {
                        // Keep rename/resize isolated — gear must not steal header rename focus incorrectly.
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        openColumnSettings(column);
                      }}
                    >
                      <svg className="nx-co-sheet__col-gear-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path
                          fill="currentColor"
                          d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.07 7.07 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.59.24-1.13.55-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.77 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94L2.89 14.52a.5.5 0 0 0-.12.64l1.92 3.32c.14.24.43.34.68.22l2.39-.96c.5.39 1.04.7 1.63.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.59-.24 1.13-.55 1.63-.94l2.39.96c.25.12.54.02.68-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z"
                        />
                      </svg>
                    </button>
                  ) : null}
                </div>
              ) : column.cell_kind === 'folder' ? (
                <span className="nx-co-sheet__folder-header" title={column.label}>
                  <ClientOperationsFolderIcon />
                  <span className="nx-co-sheet__sr-only">{column.label}</span>
                </span>
              ) : (
                systemColumnHeaderLabel(column, t)
              )}
              <span className="nx-co-sheet__resize-handle is-end" role="separator" aria-label={`${t('clientOperations.resizeColumn')} ${systemColumnHeaderLabel(column, t)}`} onMouseDown={(event) => beginResize(event, column, CLIENT_OPERATIONS_RESIZE_HANDLE_EDGE)} />
            </th>
          ))}
        </tr></thead>
        <tbody>
          {!periodContentPending
            ? rows.map((row) => (
            <tr
              key={row.client_id}
              data-client-id={row.client_id}
              className={[
                selectedRowId === row.client_id ? 'is-selected' : '',
                searchHitClientId === row.client_id ? 'is-search-hit' : '',
                clientOperationsRegistryRowWashClass(row),
              ].filter(Boolean).join(' ') || undefined}
              title={
                isClientOperationsOfficeInactiveRow(row)
                  ? undefined
                  : row.reporting?.row_tone_label_key
                    ? t(row.reporting.row_tone_label_key)
                    : undefined
              }
              aria-label={
                isClientOperationsOfficeInactiveRow(row)
                  ? undefined
                  : row.reporting?.row_tone_label_key
                    ? `${row.client_name ?? row.client_id} — ${t(row.reporting.row_tone_label_key)}`
                    : undefined
              }
              onClick={() => {
                setSelectedRowId(row.client_id);
                if (mobileWorkspace) openClientModal(row);
              }}
            >
              {visibleColumns.map((column) => {
                const pk = cellKey(row.client_id, column.key);
                const notesDisplayText = notesCellDraftForDisplay(row) ?? row.notes_cell_text_he ?? '';
                const presentation = cellPresentation[pk];
                const focused =
                  Boolean(focusedCell?.clientId) &&
                  focusedCell?.clientId === row.client_id &&
                  focusedCell.colKey === column.key;
                const formatCell = { clientId: row.client_id, colKey: column.key };
                const inFormatRange = isClientOperationsFormatRangeCell({
                  keys: formatSelectionKeys,
                  cell: formatCell,
                });
                const selectionFrameClass = clientOperationsSelectionFrameClass(
                  clientOperationsSelectionFrameEdges({
                    keys: formatSelectionKeys,
                    cell: formatCell,
                    rowIds: formatSelectionRowIds,
                    columnKeys: formatSelectionColumnKeys,
                  }),
                );
                const manualStatus = row.manual_cell_statuses?.[column.key];
                const statusToken = manualStatus?.presentation_token ?? null;
                const reportingCell = row.reporting?.cells?.[column.key];
                const allowDecorativeFill = clientOperationsCellAllowsDecorativeFill({
                  columnKey: column.key,
                  cellKind: column.cell_kind,
                  manualStatusToken: statusToken,
                  reportingTone: reportingCell?.tone,
                  filingChrome: reportingCell?.filing_detail?.chrome,
                  systemStatusLocked:
                    (column.key === 'annual_report' &&
                      row.annual_report_cell?.filing?.square_chrome === 'filed') ||
                    (column.key === 'capital_declaration' &&
                      row.capital_declaration_cell?.filing?.square_chrome === 'filed'),
                });
                const paintBlocked =
                  Boolean(statusPaintMode) &&
                  column.key !== 'folder' &&
                  column.key !== 'client_name' &&
                  Boolean(manualStatus) &&
                  statusPaintMode !== null &&
                  !(
                    statusPaintMode === 'clear'
                      ? manualStatus!.allowed_statuses.includes('clear')
                      : manualStatus!.allowed_statuses.includes(statusPaintMode)
                  );
                return (
                  <td
                    key={column.key}
                    data-col={column.key}
                    data-freeze={column.freeze_default ? 'true' : 'false'}
                    data-format-selected={focused || inFormatRange ? 'true' : 'false'}
                    data-testid={focused ? 'co-active-format-cell' : undefined}
                    className={[
                      focused ? 'is-focused is-format-selected' : inFormatRange ? 'is-format-selected' : '',
                      inFormatRange || focused ? selectionFrameClass : '',
                      editingCellKey === pk &&
                      (column.cell_kind === 'custom' || column.cell_kind === 'notes')
                        ? 'is-editing-custom'
                        : '',
                      !isClientOperationsOfficeInactiveRow(row) && statusToken
                        ? `is-manual-status-${statusToken}`
                        : '',
                      statusPaintMode ? 'is-paint-mode' : '',
                      paintBlocked ? 'is-paint-blocked' : '',
                      obligationApplicable(row, column.key) === false ? 'is-not-applicable' : '',
                      isClientOperationsOfficeInactiveRow(row)
                        ? ''
                        : filingCellPresentationClass(reportingCell),
                      !isClientOperationsOfficeInactiveRow(row) &&
                      row.reporting?.row_tone === 'complete' &&
                      (row.reporting.row_tone_paint_column_keys ?? []).includes(column.key)
                        ? 'is-row-tone-paint'
                        : '',
                      !isClientOperationsOfficeInactiveRow(row) &&
                      ((column.key === 'annual_report' &&
                        row.annual_report_cell?.filing?.square_chrome === 'filed') ||
                      (column.key === 'capital_declaration' &&
                        row.capital_declaration_cell?.filing?.square_chrome === 'filed'))
                        ? 'is-annual-capital-filed'
                        : '',
                      !isClientOperationsOfficeInactiveRow(row) &&
                      column.key === 'national_insurance' &&
                      row.national_insurance_operations?.ni_indicator_alert
                        ? 'is-ni-office-reminder'
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined}
                    title={
                      column.key === 'client_name'
                        ? (row.client_name ?? undefined)
                        : reportingCell
                          ? t(reportingCell.tooltip_key || reportingCell.tone_label_key)
                          : column.cell_kind === 'custom'
                            ? displayCustomColumnValue(row, column, customCellDraftForDisplay(row, column)) || undefined
                            : column.cell_kind === 'notes'
                              ? notesDisplayText || undefined
                            : undefined
                    }
                    onMouseDown={(event) => {
                      // Paint mode owns the gesture via capture click — do not turn into format selection.
                      beginFormatPointerSelection(event, row.client_id, column);
                    }}
                    onMouseEnter={(event) => {
                      extendFormatPointerSelection(row.client_id, column, {
                        clientX: event.clientX,
                        clientY: event.clientY,
                        buttons: event.buttons,
                      });
                    }}
                    onClickCapture={(event) => {
                      if (!statusPaintMode) return;
                      if (column.key === 'folder' || column.key === 'client_name') return;
                      if (
                        column.key === 'income_tax_advance' &&
                        registryIncomeTaxAdvanceShowsExternalSquare(row)
                      ) {
                        return;
                      }
                      if (column.key === 'vat' && registryVatShowsExternalSquare(row)) {
                        return;
                      }
                      // Paint mode owns the gesture — child controls must not toggle/edit.
                      // Do NOT turn paint clicks into formatting selection (paint has priority).
                      event.preventDefault();
                      event.stopPropagation();
                      setSelectedRowId(row.client_id);
                      paintCellManualStatus(row, column.key);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (statusPaintMode) return;
                      if (consumeFormatSelectionClick(event)) return;
                      if (column.cell_kind === 'custom' && canEdit && column.editable) {
                        beginCustomCellEdit(row, column);
                      }
                      if (column.cell_kind === 'notes' && canEdit) {
                        beginNotesCellEdit(row, column);
                      }
                    }}
                    style={{
                      textAlign: presentation?.align ?? column.align,
                      whiteSpace:
                        column.cell_kind === 'notes'
                          ? 'nowrap'
                          : presentation?.wrap
                            ? 'pre-wrap'
                            : undefined,
                      fontWeight: presentation?.bold ? 700 : undefined,
                      fontStyle: presentation?.italic ? 'italic' : undefined,
                      textDecoration: presentation?.underline ? 'underline' : undefined,
                      color: resolveRegistryCellTextColor(presentation?.color),
                      // Apply explicit font-size only when user has chosen one for this cell.
                      fontSize: presentation?.fontSize != null ? `${presentation.fontSize}px` : undefined,
                      // Manual / system status owns the cell fill; decorative fill never covers obligation chrome.
                      background: statusToken || !allowDecorativeFill ? undefined : presentation?.fill,
                    }}
                  >
                    {column.cell_kind === 'notes'
                      ? canEdit && row.work_cells_enabled !== false
                        ? editingCellKey === pk
                          ? (
                            <input
                              className="nx-co-sheet__custom-cell-input"
                              value={cellDraft}
                              autoFocus
                              aria-label={(column.label ?? '').trim() || t('clientOperations.registry.columns.notes')}
                              onChange={(event) => {
                                const next = event.target.value;
                                setCellDraft(next);
                                rememberNotesCellDraft(row, column, next);
                              }}
                              onClick={(event) => event.stopPropagation()}
                              onBlur={(event) => {
                                const next = event.relatedTarget;
                                if (
                                  next instanceof Element &&
                                  next.closest('.nx-co-sheet__formula-bar')
                                ) {
                                  return;
                                }
                                commitNotesCellEdit(row, column, event.currentTarget.value);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  commitNotesCellEdit(row, column, cellDraft);
                                }
                                if (event.key === 'Escape') {
                                  event.preventDefault();
                                  cancelNotesCellEdit(row, column);
                                }
                                if (event.key === 'Tab') {
                                  event.preventDefault();
                                  commitNotesCellEdit(row, column, cellDraft);
                                  moveExcelEditToNextCell({
                                    rowKind: 'client',
                                    rowId: row.client_id,
                                    columnKey: column.key,
                                  });
                                }
                              }}
                            />
                          )
                          : (
                            <span className={`nx-co-sheet__custom-cell${notesDisplayText ? '' : ' is-blank'}`}>
                              {notesDisplayText}
                            </span>
                          )
                        : notesDisplayText
                      : column.cell_kind === 'custom'
                      ? canEdit && column.editable && row.work_cells_enabled !== false
                        ? editingCellKey === pk
                          ? (
                            <input
                              className="nx-co-sheet__custom-cell-input"
                              value={cellDraft}
                              autoFocus
                              aria-label={(column.label ?? '').trim() || t('clientOperations.columnValue')}
                              onChange={(event) => {
                                const next = event.target.value;
                                setCellDraft(next);
                                scheduleCustomCellAutosave(row, column, next);
                              }}
                              onClick={(event) => event.stopPropagation()}
                              onBlur={(event) => {
                                const next = event.relatedTarget;
                                if (
                                  next instanceof Element &&
                                  next.closest('.nx-co-sheet__formula-bar')
                                ) {
                                  return;
                                }
                                void commitCustomCellEdit(row, column, cellDraft);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void commitCustomCellEdit(row, column, cellDraft);
                                }
                                if (event.key === 'Escape') {
                                  event.preventDefault();
                                  cancelCustomCellEdit(row, column);
                                }
                                if (event.key === 'Tab') {
                                  event.preventDefault();
                                  void commitCustomCellEdit(row, column, cellDraft);
                                  moveExcelEditToNextCell({
                                    rowKind: 'client',
                                    rowId: row.client_id,
                                    columnKey: column.key,
                                  });
                                }
                              }}
                            />
                          )
                          : (
                            <span
                              className={`nx-co-sheet__custom-cell${displayCustomColumnValue(row, column, customCellDraftForDisplay(row, column)) ? '' : ' is-blank'}`}
                            >
                              {formatPresentationValue(
                                displayCustomColumnValue(row, column, customCellDraftForDisplay(row, column)),
                                column,
                                presentation,
                              )}
                            </span>
                          )
                        : (
                          formatPresentationValue(
                            displayCustomColumnValue(row, column, customCellDraftForDisplay(row, column)),
                            column,
                            presentation,
                          )
                        )
                      : renderCellContent(row, column)}
                  </td>
                );
              })}
            </tr>
          ))
            : null}
          {!periodContentPending
            ? manualRows.map((row) => (
            // Manual rows are NOT eligible for status paint (no fabricated client_id).
            <tr
              key={row.row_key}
              data-row-kind="manual"
              data-row-key={row.row_key}
              data-testid={`co-manual-row-${row.manual_row_slot}`}
              className={selectedRowId === row.row_key ? 'is-selected' : undefined}
              onClick={() => setSelectedRowId(row.row_key)}
            >
              {visibleColumns.map((column) => {
                const pk = cellKey(row.row_key, column.key);
                const viewedPeriodForOverlay =
                  query?.operational_period_key ?? period?.selected_period_key ?? '';
                const overlayPk = manualDraftOverlayKey(
                  viewedPeriodForOverlay,
                  row.row_key,
                  column.key,
                );
                const presentation = cellPresentation[pk];
                const focused =
                  Boolean(focusedCell?.rowKey) &&
                  focusedCell?.rowKey === row.row_key &&
                  focusedCell.colKey === column.key;
                const formatCell = { rowKey: row.row_key, colKey: column.key };
                const inFormatRange = isClientOperationsFormatRangeCell({
                  keys: formatSelectionKeys,
                  cell: formatCell,
                });
                const selectionFrameClass = clientOperationsSelectionFrameClass(
                  clientOperationsSelectionFrameEdges({
                    keys: formatSelectionKeys,
                    cell: formatCell,
                    rowIds: formatSelectionRowIds,
                    columnKeys: formatSelectionColumnKeys,
                  }),
                );
                const cellPres = row.cell_presentation?.[column.key];
                const isFolderCell = cellPres?.cell_kind === 'folder';
                const isManualText = cellPres?.cell_kind === 'manual_text';
                const canEditManual = Boolean(canEdit && isManualText && cellPres?.editable);
                const overlayDraft = manualDraftOverlay[overlayPk];
                const displayValue = isFolderCell
                  ? ''
                  : overlayDraft != null
                    ? overlayDraft
                    : formatCustomExcelCellDisplay(row.cells?.[column.key]);
                return (
                  <td
                    key={column.key}
                    data-col={column.key}
                    data-row-kind="manual"
                    data-cell-kind={cellPres?.cell_kind ?? undefined}
                    data-freeze={column.freeze_default ? 'true' : 'false'}
                    data-format-selected={focused || inFormatRange ? 'true' : 'false'}
                    data-testid={focused ? 'co-active-format-cell' : undefined}
                    className={[
                      focused ? 'is-focused is-format-selected' : inFormatRange ? 'is-format-selected' : '',
                      inFormatRange || focused ? selectionFrameClass : '',
                      editingCellKey === pk && isManualText ? 'is-editing-custom is-editing-manual' : '',
                      statusPaintMode ? 'is-paint-mode' : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined}
                    onMouseDown={(event) => {
                      if (isFolderCell) return;
                      beginFormatPointerSelection(event, row.row_key, column, { rowKey: row.row_key });
                    }}
                    onMouseEnter={(event) => {
                      if (isFolderCell) return;
                      extendFormatPointerSelection(row.row_key, column, {
                        rowKey: row.row_key,
                        clientX: event.clientX,
                        clientY: event.clientY,
                        buttons: event.buttons,
                      });
                    }}
                    onClickCapture={(event) => {
                      // Manual rows are NOT eligible for status paint (no fabricated client_id).
                      if (!statusPaintMode) return;
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (statusPaintMode) return;
                      if (isFolderCell) return;
                      if (consumeFormatSelectionClick(event)) return;
                      if (canEditManual) beginManualRowCellEdit(row, column);
                    }}
                    style={{
                      textAlign: presentation?.align ?? column.align,
                      whiteSpace: presentation?.wrap ? 'pre-wrap' : undefined,
                      fontWeight: presentation?.bold ? 700 : undefined,
                      fontStyle: presentation?.italic ? 'italic' : undefined,
                      textDecoration: presentation?.underline ? 'underline' : undefined,
                      color: resolveRegistryCellTextColor(presentation?.color),
                      fontSize: presentation?.fontSize != null ? `${presentation.fontSize}px` : undefined,
                      background: clientOperationsCellAllowsDecorativeFill({
                        columnKey: column.key,
                        cellKind: cellPres?.cell_kind ?? column.cell_kind,
                      })
                        ? presentation?.fill
                        : undefined,
                    }}
                  >
                    {isFolderCell ? null : canEditManual ? (
                      editingCellKey === pk ? (
                        <input
                          className="nx-co-sheet__custom-cell-input nx-co-sheet__manual-cell-input"
                          value={cellDraft}
                          autoFocus
                          aria-label={(column.label ?? '').trim() || t('clientOperations.manualValue')}
                          data-testid={`co-manual-cell-input-${row.manual_row_slot}-${column.key}`}
                          onChange={(event) => {
                            const next = event.target.value;
                            setCellDraft(next);
                            scheduleManualRowCellAutosave(row, column, next);
                          }}
                          onClick={(event) => event.stopPropagation()}
                          onBlur={() => void commitManualRowCellEdit(row, column, cellDraft)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              // Optional navigation finish — persistence already started on each keystroke.
                              void commitManualRowCellEdit(row, column, cellDraft);
                            }
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              cancelManualRowCellEdit(row, column);
                            }
                            if (event.key === 'Tab') {
                              event.preventDefault();
                              void commitManualRowCellEdit(row, column, cellDraft);
                              moveExcelEditToNextCell({
                                rowKind: 'manual',
                                rowId: row.row_key,
                                columnKey: column.key,
                              });
                            }
                          }}
                        />
                      ) : (
                        <span className={`nx-co-sheet__custom-cell${displayValue ? '' : ' is-blank'}`}>
                          {formatPresentationValue(displayValue, column, presentation)}
                        </span>
                      )
                    ) : (
                      formatPresentationValue(displayValue, column, presentation)
                    )}
                  </td>
                );
              })}
            </tr>
          ))
            : null}
          {Array.from({ length: sheetFillerRowCount }, (_, i) => (
            <tr key={`filler-${i}`} data-row-kind="filler" aria-hidden="true" className="nx-co-sheet__filler-row">
              {visibleColumns.map((column) => (
                <td key={column.key} data-col={column.key} data-row-kind="filler" data-freeze={column.freeze_default ? 'true' : 'false'}>
                  {'\u00a0'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {periodContentPending ? (
        <div
          className="nx-co-sheet__period-pending"
          data-testid="client-operations-period-pending"
          aria-busy="true"
          aria-live="polite"
        >
          <div className="nx-co-sheet__period-pending-line" />
          <div className="nx-co-sheet__period-pending-line" />
          <div className="nx-co-sheet__period-pending-line" />
          <p className="nx-co-sheet__period-pending-label">{t('clientOperations.loadingPeriod')}</p>
        </div>
      ) : null}
    </div>
  );
  };

  const modals = (
    <>
      {paymentModal ? (
        <div className="nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass">
          <div
            className="nx-glass-card nx-clients-modal nx-co-payment-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-co-payment-title"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
            data-testid="client-operations-payment-modal"
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-co-payment-title">{t(paymentModal.titleKey)}</h3>
              <button
                type="button"
                onClick={() => setPaymentModal(null)}
                className="nx-clients-modal__close"
                aria-label={t(paymentModal.cancelKey)}
              >
                ×
              </button>
            </div>
            <form
              className="nx-clients-form"
              onSubmit={(event) => {
                event.preventDefault();
                void confirmReportingPaymentModal();
              }}
              noValidate
            >
              <div className="nx-clients-form__body">
                <fieldset className="nx-co-payment-confirm-options">
                  <legend className="nx-clients-form__label-line">{t(paymentModal.titleKey)}</legend>
                  {paymentModal.options.map((option) => (
                    <label key={option.id} className="nx-co-payment-confirm-option">
                      <input
                        type="radio"
                        name="nx-co-payment-classification"
                        value={option.id}
                        checked={paymentModal.selected === option.id}
                        onChange={() => setPaymentModal((current) => (current ? { ...current, selected: option.id } : current))}
                      />
                      <span>{t(option.label_key)}</span>
                    </label>
                  ))}
                </fieldset>
              </div>
              <div className="nx-clients-form__footer">
                <button
                  type="submit"
                  className="nx-glass-btn nx-glass-btn--purple"
                  disabled={!paymentModal.selected}
                >
                  {t(paymentModal.confirmKey)}
                </button>
                <button
                  type="button"
                  className="nx-glass-btn nx-glass-btn--secondary"
                  onClick={() => setPaymentModal(null)}
                >
                  {t(paymentModal.cancelKey)}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      {niEvidencePrompt ? (() => {
        const liveRow = rows.find((row) => row.client_id === niEvidencePrompt.clientId);
        const reportingAttachment =
          liveRow?.reporting?.cells?.[niEvidencePrompt.filingTarget]?.evidence_attachment;
        const periodKey = query?.operational_period_key ?? reportingAttachment?.period_key ?? '';
        const attachment = reportingAttachment ?? {
          notice_key: 'clientOperations.registry.reporting.filing.attachmentNotice',
          filing_label_key:
            niEvidencePrompt.filingTarget === 'income_tax_deductions'
              ? 'clientOperations.registry.columns.incomeTaxDeductions'
              : 'clientOperations.registry.columns.niDeductions',
          period_key: periodKey,
          period_display: periodKey,
          evidence: [] as Array<{
            document_id: string;
            file_name: string | null;
            evidence_kind: 'filing' | 'payment';
            reporting_period_display: string;
          }>,
        };
        return (
          <div className="nx-clients-overlay nx-co-ni-overlay">
            <div
              className="nx-glass-card nx-clients-modal nx-co-ops-modal nx-co-ni-modal nx-co-filing-modal"
              role="dialog"
              aria-modal="true"
              dir={lang === 'he' ? 'rtl' : 'ltr'}
            >
              <div className="nx-clients-modal__head">
                <h3>{t(attachment.filing_label_key)}</h3>
                <button type="button" className="nx-clients-modal__close" disabled={evidencePending} onClick={() => setNiEvidencePrompt(null)} aria-label={t('clientOperations.registry.reporting.filing.cancel')}>×</button>
              </div>
              <div className="nx-clients-form__body nx-co-ni-modal__body">
                <p className="nx-co-filing-modal__notice">
                  {fillI18n(t(attachment.notice_key), {
                    filing: t(attachment.filing_label_key),
                    period: attachment.period_display || attachment.period_key,
                  })}
                </p>
                <div className="nx-co-filing-modal__evidence-row">
                  <button type="button" className="nx-co-filing-modal__clip" aria-label={t('clientOperations.registry.reporting.filing.attach')} disabled={evidencePending} onClick={() => niEvidenceInputRef.current?.click()}>
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                      <path fill="currentColor" d="M16.5 6.5v9.2a4.5 4.5 0 1 1-9 0V6.8a3 3 0 0 1 6 0v8.2a1.5 1.5 0 0 1-3 0V7.2h-1.5v7.8a3 3 0 0 0 6 0V6.8a4.5 4.5 0 0 0-9 0v8.9a6 6 0 0 0 12 0V6.5h-1.5Z" />
                    </svg>
                  </button>
                  <label className="nx-co-filing-modal__kind">
                    <input type="radio" name="ni-evidence-kind" checked={filingEvidenceKind === 'filing'} disabled={evidencePending} onChange={() => setFilingEvidenceKind('filing')} />
                    {t('clientOperations.registry.reporting.filing.evidenceFiling')}
                  </label>
                  <label className="nx-co-filing-modal__kind">
                    <input type="radio" name="ni-evidence-kind" checked={filingEvidenceKind === 'payment'} disabled={evidencePending} onChange={() => setFilingEvidenceKind('payment')} />
                    {t('clientOperations.registry.reporting.filing.evidencePayment')}
                  </label>
                  <input
                    ref={niEvidenceInputRef}
                    type="file"
                    multiple
                    hidden
                    disabled={evidencePending}
                    onChange={(event) => {
                      if (evidenceLockRef.current) {
                        event.target.value = '';
                        return;
                      }
                      void attachNiEvidence(event.target.files);
                      event.target.value = '';
                    }}
                  />
                </div>
                {evidencePending ? (
                  <p className="nx-co-filing-modal__notice" role="status">{t('clientOperations.registry.reporting.filing.uploading')}</p>
                ) : null}
                {evidenceFeedback ? (
                  <p className={`nx-co-filing-modal__notice is-${evidenceFeedback.tone}`} role={evidenceFeedback.tone === 'err' ? 'alert' : 'status'}>
                    {evidenceFeedback.text}
                  </p>
                ) : null}
                {attachment.evidence.length ? (
                  <ul className="nx-co-filing-modal__files">
                    {attachment.evidence.map((item) => (
                      <li key={item.document_id}>{item.file_name || item.document_id}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          </div>
        );
      })() : null}
      {filingModal ? (() => {
        const liveRow = rows.find((row) => row.client_id === filingModal.row.client_id) ?? filingModal.row;
        const reportingCell = liveRow.reporting?.cells?.[filingModal.columnKey];
        const detail = reportingCell?.filing_detail;
        if (!detail) return null;
        const frequencyText = displayForColumn(
          liveRow,
          { key: filingModal.columnKey, label: '', cell_kind: 'text', value_field: null, visible: true, system: true, editable: false, freeze_default: false, align: 'center' },
          t,
        );
        const canMutate = Boolean(canEdit && onRegistryCommand && !filingActionPending && !evidencePending);
        const hasObligation = Boolean(reportingCell?.obligation_id);
        const reportEnabled = filingModalActionEnabled({
          canMutate,
          action: 'report',
          can_report: detail.can_report,
          can_report_and_pay: detail.can_report_and_pay,
          can_mark_paid: detail.can_mark_paid,
          hasObligation,
        });
        const reportAndPayEnabled = filingModalActionEnabled({
          canMutate,
          action: 'report_and_pay',
          can_report: detail.can_report,
          can_report_and_pay: detail.can_report_and_pay,
          can_mark_paid: detail.can_mark_paid,
          hasObligation,
        });
        const paidEnabled = filingModalActionEnabled({
          canMutate,
          action: 'paid',
          can_report: detail.can_report,
          can_report_and_pay: detail.can_report_and_pay,
          can_mark_paid: detail.can_mark_paid,
          hasObligation,
        });
        const noPermissionKey = 'clientOperations.registry.reporting.filing.noPermission';
        const reportDisabledReason = filingActionDisabledReasonKey({
          enabled: reportEnabled,
          canMutate,
          aggregateReasonKey: detail.report_disabled_reason_key,
          noPermissionKey,
        });
        const reportAndPayDisabledReason = filingActionDisabledReasonKey({
          enabled: reportAndPayEnabled,
          canMutate,
          aggregateReasonKey: detail.report_and_pay_disabled_reason_key,
          noPermissionKey,
        });
        const paidDisabledReason = filingActionDisabledReasonKey({
          enabled: paidEnabled,
          canMutate,
          aggregateReasonKey: detail.paid_disabled_reason_key,
          noPermissionKey,
        });
        return (
          <div className="nx-clients-overlay nx-co-ni-overlay">
            <div
              className="nx-glass-card nx-clients-modal nx-co-ops-modal nx-co-ni-modal nx-co-filing-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="nx-co-filing-title"
              dir={lang === 'he' ? 'rtl' : 'ltr'}
              data-testid="client-operations-filing-modal"
              aria-busy={filingActionPending || evidencePending}
            >
              <div className="nx-clients-modal__head">
                <h3 id="nx-co-filing-title">{t(detail.title_key)}</h3>
                <button
                  type="button"
                  onClick={() => setFilingModal(null)}
                  className="nx-clients-modal__close"
                  aria-label={t(detail.cancel_key)}
                  disabled={filingActionPending || evidencePending}
                >
                  ×
                </button>
              </div>
              <form
                className="nx-clients-form"
                onSubmit={(event) => event.preventDefault()}
                noValidate
              >
                <div className="nx-clients-form__body nx-co-ni-modal__body">
                  <div className="nx-co-ni-modal__grid">
                  <section className="nx-co-ni-modal__col" aria-labelledby="nx-co-filing-details">
                  <h4 id="nx-co-filing-details" className="nx-co-ni-modal__col-title">
                    {t('clientOperations.registry.reporting.filing.detailsTitle')}
                  </h4>
                  <dl className="nx-co-ni-modal__facts">
                    <div className="nx-co-ni-modal__row">
                      <dt>{t(detail.client_key)}</dt>
                      <dd>{liveRow.client_name ?? liveRow.client_id}</dd>
                    </div>
                    <div className="nx-co-ni-modal__row">
                      <dt>{t(detail.period_label_key)}</dt>
                      <dd>{detail.period_display || detail.period_key}</dd>
                    </div>
                    <div className="nx-co-ni-modal__row">
                      <dt>{t(detail.frequency_key)}</dt>
                      <dd>{frequencyText}</dd>
                    </div>
                    <div className="nx-co-ni-modal__row">
                      <dt>{t(detail.status_key)}</dt>
                      <dd>{t(detail.filing_status_key)}</dd>
                    </div>
                    <div className="nx-co-ni-modal__row">
                      <dt>{t(detail.filed_on_key)}</dt>
                      <dd>{detail.filed_on_display || t(detail.not_recorded_key)}</dd>
                    </div>
                    {detail.submission_reference ? (
                      <div className="nx-co-ni-modal__row">
                        <dt>{t(detail.reference_key)}</dt>
                        <dd>{detail.submission_reference}</dd>
                      </div>
                    ) : null}
                    {detail.payment_applies ? (
                      <div className="nx-co-ni-modal__row">
                        <dt>{t(detail.payment_status_key)}</dt>
                        <dd>{t(reportingPaymentStateLabelKey(detail.payment_state))}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {detail.material_warning_key ? (
                    <p className="nx-co-filing-modal__notice" role="status">{t(detail.material_warning_key)}</p>
                  ) : null}
                  </section>
                  <section className="nx-co-ni-modal__col" aria-labelledby="nx-co-filing-actions">
                  <h4 id="nx-co-filing-actions" className="nx-co-ni-modal__col-title">
                    {t('clientOperations.registry.reporting.filing.actionsTitle')}
                  </h4>
                  <div className="nx-co-filing-modal__evidence">
                    <p className="nx-co-filing-modal__notice">
                      {fillI18n(t(detail.attachment_notice_key ?? 'clientOperations.registry.reporting.filing.attachmentNotice'), {
                        filing: t(detail.title_key),
                        period: detail.period_display || detail.period_key,
                      })}
                    </p>
                    <div className="nx-co-filing-modal__evidence-row">
                      <button
                        type="button"
                        className="nx-co-filing-modal__clip"
                        aria-label={t('clientOperations.registry.reporting.filing.attach')}
                        disabled={!canMutate || !hasObligation}
                        onClick={() => filingEvidenceInputRef.current?.click()}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                          <path fill="currentColor" d="M16.5 6.5v9.2a4.5 4.5 0 1 1-9 0V6.8a3 3 0 0 1 6 0v8.2a1.5 1.5 0 0 1-3 0V7.2h-1.5v7.8a3 3 0 0 0 6 0V6.8a4.5 4.5 0 0 0-9 0v8.9a6 6 0 0 0 12 0V6.5h-1.5Z" />
                        </svg>
                      </button>
                      <label className="nx-co-filing-modal__kind">
                        <input type="radio" name="filing-evidence-kind" checked={filingEvidenceKind === 'filing'} disabled={evidencePending || filingActionPending} onChange={() => setFilingEvidenceKind('filing')} />
                        {t('clientOperations.registry.reporting.filing.evidenceFiling')}
                      </label>
                      <label className="nx-co-filing-modal__kind">
                        <input type="radio" name="filing-evidence-kind" checked={filingEvidenceKind === 'payment'} disabled={evidencePending || filingActionPending} onChange={() => setFilingEvidenceKind('payment')} />
                        {t('clientOperations.registry.reporting.filing.evidencePayment')}
                      </label>
                      <input
                        ref={filingEvidenceInputRef}
                        type="file"
                        multiple
                        hidden
                        disabled={evidencePending || filingActionPending}
                        onChange={(event) => {
                          if (evidenceLockRef.current || filingActionLockRef.current) {
                            event.target.value = '';
                            return;
                          }
                          void attachFilingEvidence(event.target.files);
                          event.target.value = '';
                        }}
                      />
                    </div>
                    {evidencePending ? (
                      <p className="nx-co-filing-modal__notice" role="status">{t('clientOperations.registry.reporting.filing.uploading')}</p>
                    ) : null}
                    {evidenceFeedback ? (
                      <p className={`nx-co-filing-modal__notice is-${evidenceFeedback.tone}`} role={evidenceFeedback.tone === 'err' ? 'alert' : 'status'}>
                        {evidenceFeedback.text}
                      </p>
                    ) : null}
                    {(detail.evidence ?? []).length ? (
                      <ul className="nx-co-filing-modal__files">
                        {(detail.evidence ?? []).map((item) => (
                          <li key={item.document_id}>
                            {item.file_name || item.document_id}
                            {' · '}
                            {t(item.evidence_kind === 'payment'
                              ? 'clientOperations.registry.reporting.filing.evidencePayment'
                              : 'clientOperations.registry.reporting.filing.evidenceFiling')}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  </section>
                  </div>
                </div>
                {filingActionPending || filingFeedback ? (
                  <div
                    className={`nx-co-filing-modal__result is-${filingActionPending ? 'pending' : filingFeedback?.tone}`}
                    role={filingFeedback?.tone === 'err' ? 'alert' : 'status'}
                    aria-live="polite"
                    data-testid="client-operations-filing-result"
                  >
                    <span className="nx-co-filing-modal__result-icon" aria-hidden="true">
                      {filingActionPending ? '…' : filingFeedback?.tone === 'ok' ? '✓' : '!'}
                    </span>
                    <span>
                      {filingActionPending
                        ? t('clientOperations.registry.reporting.filing.saving')
                        : filingFeedback?.text}
                    </span>
                  </div>
                ) : null}
                <div className="nx-clients-form__footer nx-co-ni-modal__footer nx-co-ops-modal__actions">
                  <button
                    type="button"
                    className="nx-glass-btn nx-glass-btn--secondary"
                    data-testid="client-operations-filing-report"
                    disabled={!reportEnabled}
                    title={reportDisabledReason ? t(reportDisabledReason) : undefined}
                    onClick={() => void runFilingAction('report')}
                  >
                    {t(detail.report_key)}
                  </button>
                  <button
                    type="button"
                    className="nx-glass-btn nx-glass-btn--secondary"
                    data-testid="client-operations-filing-report-paid"
                    disabled={!reportAndPayEnabled}
                    title={reportAndPayDisabledReason ? t(reportAndPayDisabledReason) : undefined}
                    onClick={() => void runFilingAction('report_and_pay')}
                  >
                    {t(detail.report_and_paid_key)}
                  </button>
                  <button
                    type="button"
                    className="nx-glass-btn nx-glass-btn--purple"
                    data-testid="client-operations-filing-paid"
                    disabled={!paidEnabled}
                    title={paidDisabledReason ? t(paidDisabledReason) : undefined}
                    onClick={() => void runFilingAction('paid')}
                  >
                    {t(detail.paid_key)}
                  </button>
                  <button
                    type="button"
                    className="nx-glass-btn nx-glass-btn--secondary"
                    disabled={filingActionPending || evidencePending}
                    onClick={() => setFilingModal(null)}
                  >
                    {t(detail.cancel_key)}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })() : null}
      {annualCapitalModal ? (() => {
        const liveRow = rows.find((row) => row.client_id === annualCapitalModal.clientId);
        if (!liveRow) return null;
        const filing =
          annualCapitalModal.kind === 'annual_report'
            ? liveRow.annual_report_cell?.filing
            : liveRow.capital_declaration_cell?.filing;
        if (!filing) return null;
        const canSubmit = Boolean(canEdit && onRegistryCommand && filing.can_open_modal && !annualCapitalPending);
        return (
          <ClientOperationsAnnualCapitalFilingModal
            state={annualCapitalModal}
            liveRow={liveRow}
            lang={lang}
            t={t}
            canSubmit={canSubmit}
            pending={annualCapitalPending}
            feedback={annualCapitalFeedback}
            onClose={() => setAnnualCapitalModal(null)}
            onSubmit={() => void confirmAnnualCapitalFiling()}
            onStateChange={(patch) =>
              setAnnualCapitalModal((current) => (current ? { ...current, ...patch } : current))
            }
            onAddFiles={(files) => void addAnnualCapitalPendingFiles(files)}
            onRemovePendingFile={(index) =>
              setAnnualCapitalModal((current) =>
                current
                  ? { ...current, pendingFiles: current.pendingFiles.filter((_, itemIndex) => itemIndex !== index) }
                  : current,
              )
            }
            onOpenLinkedFile={(file) =>
              void openAnnualCapitalLinkedFile(
                liveRow.client_id,
                file.file_asset_id,
                annualCapitalModal.kind,
              )
            }
          />
        );
      })() : null}
      {niModal?.row.national_insurance_operations ? (() => {
        const ops = niModal.row.national_insurance_operations;
        if (!ops) return null;
        const amount = niModal.row.cells?.national_insurance || niModal.row.national_insurance_status || '—';
        const selectedMethod = niModal.handlingMethod;
        const canSave = Boolean(
          canEdit &&
            onRegistryCommand &&
            ops.can_set_handling_method &&
            selfEmployedNiShouldPersistSelection({ selectedMethod }),
        );
        const monthHandledChecked = Boolean(ops.action_resolved || niModal.confirmMonthHandled);
        return (
          <div className="nx-clients-overlay nx-co-ni-overlay">
            <div
              className="nx-glass-card nx-clients-modal nx-co-ops-modal nx-co-ni-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="nx-co-ni-title"
              dir={lang === 'he' ? 'rtl' : 'ltr'}
              data-testid="client-operations-ni-modal"
            >
              <div className="nx-clients-modal__head">
                <h3 id="nx-co-ni-title">{t(ops.title_key)}</h3>
                <button
                  type="button"
                  onClick={() => setNiModal(null)}
                  className="nx-clients-modal__close"
                  aria-label={t(ops.cancel_key)}
                >
                  ×
                </button>
              </div>
              <form
                className="nx-clients-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void confirmSelfEmployedNiModal();
                }}
                noValidate
              >
                <div className="nx-clients-form__body nx-co-ni-modal__body">
                  <div className="nx-co-ni-modal__grid">
                    <section className="nx-co-ni-modal__col" aria-labelledby="nx-co-ni-client-col">
                      <h4 id="nx-co-ni-client-col" className="nx-co-ni-modal__col-title">
                        {t(ops.client_details_key)}
                      </h4>
                      <dl className="nx-co-ni-modal__facts">
                        <div className="nx-co-ni-modal__row">
                          <dt>{t(ops.client_key)}</dt>
                          <dd>{niModal.row.client_name ?? niModal.row.client_id}</dd>
                        </div>
                        <div className="nx-co-ni-modal__row">
                          <dt>{t(ops.amount_key)}</dt>
                          <dd>{amount}</dd>
                        </div>
                        <div className="nx-co-ni-modal__row">
                          <dt>{t(ops.month_key)}</dt>
                          <dd>{ops.period_display || ops.period_key}</dd>
                        </div>
                        <div className="nx-co-ni-modal__row">
                          <dt>{t(ops.resolution_key)}</dt>
                          <dd>{t(ops.action_status_key)}</dd>
                        </div>
                      </dl>
                    </section>
                    <fieldset className="nx-co-ni-modal__col" aria-labelledby="nx-co-ni-handling-col">
                      <h4 id="nx-co-ni-handling-col" className="nx-co-ni-modal__col-title">
                        {t(ops.handling_title_key)}
                      </h4>
                      <div className="nx-co-ni-modal__options">
                      {ops.handling_options.map((option) => (
                        <label
                          key={option.id}
                          className={`nx-co-ni-modal__option${selectedMethod === option.id ? ' is-selected' : ''}`}
                          data-testid={`client-operations-ni-handling-${option.id}`}
                        >
                          <input
                            type="radio"
                            name="nx-co-ni-handling"
                            value={option.id}
                            checked={selectedMethod === option.id}
                            disabled={!canEdit || !ops.can_set_handling_method}
                            onChange={() =>
                              setNiModal((current) =>
                                current
                                  ? {
                                      ...current,
                                      handlingMethod: option.id,
                                      confirmMonthHandled:
                                        option.id === 'manual_monthly' ? current.confirmMonthHandled : false,
                                    }
                                  : current,
                              )
                            }
                          />
                          <span>{t(option.label_key)}</span>
                        </label>
                      ))}
                      {selectedMethod === 'manual_monthly' ? (
                        <label
                          className="nx-co-ni-modal__month-action"
                          data-testid="client-operations-ni-month-handled"
                        >
                          <input
                            type="checkbox"
                            checked={monthHandledChecked}
                            disabled={!canEdit || ops.action_resolved}
                            onChange={(event) =>
                              setNiModal((current) =>
                                current ? { ...current, confirmMonthHandled: event.target.checked } : current,
                              )
                            }
                          />
                          <span>{t(ops.month_handled_key)}</span>
                        </label>
                      ) : null}
                      </div>
                    </fieldset>
                  </div>
                </div>
                {niFeedback ? (
                  <div
                    className={`nx-co-filing-modal__result is-${niFeedback.tone}`}
                    role={niFeedback.tone === 'err' ? 'alert' : 'status'}
                    aria-live="polite"
                    data-testid="client-operations-ni-result"
                  >
                    <span className="nx-co-filing-modal__result-icon" aria-hidden="true">
                      {niFeedback.tone === 'ok' ? '✓' : '!'}
                    </span>
                    <span>{niFeedback.text}</span>
                  </div>
                ) : null}
                <div className="nx-clients-form__footer nx-co-ni-modal__footer">
                  <ClientOperationsModalSaveChrome
                    phase={niSave.phase}
                    error={niSave.error}
                    unknownOutcome={niSave.unknownOutcome}
                    onSave={() => void confirmSelfEmployedNiModal()}
                    onCancel={() => {
                      niSave.reset();
                      setNiModal(null);
                    }}
                    saveLabel={t(ops.save_key)}
                    savingLabel={t('clientOperations.saving')}
                    savedLabel={t('clientOperations.saved')}
                    cancelLabel={t(ops.cancel_key)}
                    unknownLabel={t('clientOperations.saveOutcomeUnknown')}
                    disabled={!canSave || pendingMarkKeys.has(`${niModal.row.client_id}:ni-self`)}
                  />
                </div>
              </form>
            </div>
          </div>
        );
      })() : null}
      {showCreateClient && canCreateCoreClient ? (
        <div className="nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass">
          <div
            className="nx-glass-card nx-clients-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-co-create-title"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-co-create-title">{t('clients.create.title')}</h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateClient(false);
                  resetCreateClientForm();
                }}
                className="nx-clients-modal__close"
                aria-label={t('common.cancel')}
              >
                ×
              </button>
            </div>
            <form onSubmit={submitCreateCoreClient} className="nx-clients-form" noValidate>
              <div className="nx-clients-form__body">
                {createError ? (
                  <div className="nx-client-create__span nx-glass-alert nx-glass-alert--error" role="alert">
                    {createError}
                  </div>
                ) : null}
                <label>
                  <span className="nx-clients-form__label-line">
                    {t('clients.create.taxId')} <AccountRequiredMark />
                  </span>
                  <input
                    ref={createTaxIdRef}
                    type="text"
                    value={createTaxId}
                    onChange={(ev) => {
                      setCreateTaxId(ev.target.value);
                      if (createInvalidField === 'tax_id') setCreateInvalidField(null);
                    }}
                    required
                    aria-invalid={createInvalidField === 'tax_id'}
                    className={`nx-glass-input nx-ltr${createInvalidField === 'tax_id' ? ' is-invalid' : ''}`}
                  />
                </label>
                <label>
                  <span className="nx-clients-form__label-line">
                    {t('clients.create.displayName')} <AccountRequiredMark />
                  </span>
                  <input
                    ref={createNameRef}
                    type="text"
                    value={createName}
                    onChange={(ev) => {
                      setCreateName(ev.target.value);
                      if (createInvalidField === 'display_name') setCreateInvalidField(null);
                    }}
                    required
                    aria-invalid={createInvalidField === 'display_name'}
                    className={`nx-glass-input${createInvalidField === 'display_name' ? ' is-invalid' : ''}`}
                  />
                </label>
                <label>
                  {t('clients.create.type')}
                  <select
                    ref={createTypeRef}
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    value={createType}
                    onChange={(ev) => setCreateType(ev.target.value)}
                    aria-invalid={createInvalidField === 'client_type'}
                    className={`nx-glass-input${createInvalidField === 'client_type' ? ' is-invalid' : ''}`}
                  >
                    <option value="business_customer">{t('clients.type.business_customer')}</option>
                    <option value="individual_customer">{t('clients.type.individual_customer')}</option>
                    <option value="supplier">{t('clients.type.supplier')}</option>
                    <option value="partner">{t('clients.type.partner')}</option>
                    <option value="other">{t('clients.type.other')}</option>
                  </select>
                </label>
                <label>
                  {t('clientOperations.fields.startedAt')}
                  <input
                    type="date"
                    value={createTreatmentStartedOn}
                    onChange={(ev) => setCreateTreatmentStartedOn(ev.target.value)}
                    className="nx-glass-input nx-ltr"
                    aria-label={t('clientOperations.fields.startedAt')}
                  />
                </label>
                <label>
                  {t('clientOperations.fields.businessOpenedOn')}
                  <input
                    type="date"
                    value={createBusinessOpenedOn}
                    onChange={(ev) => setCreateBusinessOpenedOn(ev.target.value)}
                    className="nx-glass-input nx-ltr"
                    aria-label={t('clientOperations.fields.businessOpenedOn')}
                  />
                </label>
                <label>
                  {t('clients.contact.website')}
                  <input type="url" value={createWebsite} onChange={(ev) => setCreateWebsite(ev.target.value)} placeholder="https://" className="nx-glass-input nx-ltr" />
                </label>
                <h4 className="nx-client-create__span">
                  {t('clients.contact.section')}{' '}
                  <AccountRequiredMark />
                  <span className="nx-clients-required-caption"> {t('clients.contact.orRequired')}</span>
                </h4>
                <label>
                  {t('clients.details.phone')}
                  <input
                    ref={createPhoneRef}
                    type="text"
                    value={createPhone}
                    onChange={(ev) => {
                      setCreatePhone(ev.target.value);
                      if (createInvalidField === 'contact') setCreateInvalidField(null);
                    }}
                    placeholder={t('clients.contact.phonePlaceholder')}
                    aria-invalid={createInvalidField === 'contact'}
                    className={`nx-glass-input nx-ltr${createInvalidField === 'contact' ? ' is-invalid' : ''}`}
                  />
                </label>
                <label>
                  {t('clients.details.email')}
                  <input
                    ref={createEmailRef}
                    type="email"
                    value={createEmail}
                    onChange={(ev) => {
                      setCreateEmail(ev.target.value);
                      if (createInvalidField === 'contact') setCreateInvalidField(null);
                    }}
                    placeholder={t('clients.contact.emailPlaceholder')}
                    aria-invalid={createInvalidField === 'contact'}
                    className={`nx-glass-input nx-ltr${createInvalidField === 'contact' ? ' is-invalid' : ''}`}
                  />
                </label>
                <h4 className="nx-client-create__span">{t('clients.address.section')}</h4>
                <label>
                  {t('clients.address.country')}
                  <input type="text" value={createCountry} onChange={(ev) => setCreateCountry(ev.target.value)} placeholder="IL" maxLength={2} className="nx-glass-input nx-ltr" />
                </label>
                <label>
                  {t('clients.address.city')}
                  <input type="text" value={createCity} onChange={(ev) => setCreateCity(ev.target.value)} className="nx-glass-input" />
                </label>
                <label>
                  {t('clients.address.street')}
                  <input type="text" value={createStreet} onChange={(ev) => setCreateStreet(ev.target.value)} className="nx-glass-input" />
                </label>
                <label>
                  {t('clients.address.postalCode')}
                  <input type="text" value={createPostalCode} onChange={(ev) => setCreatePostalCode(ev.target.value)} className="nx-glass-input" />
                </label>
              </div>
              <div className="nx-clients-form__footer">
                <button type="submit" disabled={createSubmitting} className="nx-glass-btn nx-glass-btn--purple">
                  {createSubmitting ? t('common.loading') : t('common.create')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateClient(false);
                    resetCreateClientForm();
                  }}
                  className="nx-glass-btn nx-glass-btn--secondary"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {modalOpen && (
        <ClientWorkspaceModal
          open={modalOpen}
          workspace={modalData}
          loading={modalLoading}
          error={modalError}
          initialTab={modalInitialTab}
          onClose={() => {
            setModalOpen(false);
            setModalInitialTab(undefined);
          }}
          onClientProfileSaved={(registry) => {
            if (registry) onApplyAggregate?.(registry);
            else reloadRegistry();
          }}
          onTaxSettingsSaved={(registry) => {
            onInvalidateStaleLoads?.();
            if (registry) onApplyAggregate?.(registry);
            closeQuickProfile();
          }}
          registryQuery={query ?? null}
          onUnknownCommandReconcile={
            modalData?.client?.id
              ? () =>
                  apiJson<ClientOperationsCaseResponse>(
                    moduleClientOperationsCase(modalData.client.id, {
                      operational_period_key: viewedCheckboxPeriodKey || undefined,
                    }),
                  )
              : undefined
          }
        />
      )}

      {quickProfileAnchor ? (
        <ClientOperationsClientQuickProfilePopover
          profile={quickProfile}
          anchorEl={quickProfileAnchor}
          loading={quickProfileLoading || quickProfile?.client_id !== quickProfileClientId}
          onClose={closeQuickProfile}
        />
      ) : null}
    </>
  );

  if (isSpreadsheet) {
    const workspaceSelectorOptions = workspace?.selector_options ?? workspace?.allowed_scopes ?? [];
    const workspaceSelectorVisible =
      Boolean(workspace?.selector_visible) && workspaceSelectorOptions.length > 0;
    const workspaceSelectValue = workspace
      ? encodeClientOperationsWorkspaceOptionValue({
          scope_kind: workspace.scope_kind,
          subject_user_id: workspace.workspace_subject_user_id,
        })
      : 'OFFICE';
    const workspaceSelector = workspaceSelectorVisible ? (
      <div className="nx-co-app-header__workspace" data-testid="client-operations-workspace-selector">
        <label className="nx-co-sheet__sr-only" htmlFor="client-operations-workspace-select">
          {t('clientOperations.workspace')}
        </label>
        <select
          id="client-operations-workspace-select"
          className="nx-co-app-header__workspace-select"
          dir={lang === 'he' ? 'rtl' : 'ltr'}
          value={workspaceSelectValue}
          disabled={!onWorkspaceChange}
          onChange={(event) => onWorkspaceChange?.(event.target.value)}
          aria-label={t('clientOperations.workspace')}
        >
          {workspaceSelectorOptions.map((opt) => {
            const value = encodeClientOperationsWorkspaceOptionValue({
              scope_kind: opt.scope_kind,
              subject_user_id: opt.subject_user_id,
            });
            return (
              <option key={value} value={value}>
                {localizeSystemLabel(t, opt.label_key, opt.label_he)}
              </option>
            );
          })}
        </select>
      </div>
    ) : null;

    const headerEndCluster = (
      <div className="nx-co-app-header__end-cluster">
        <button
          type="button"
          className="nx-co-app-header__todo-btn"
          data-testid="client-operations-todo-list-button"
          onClick={() => setTodoBoardOpen(true)}
        >
          {t('clientOperations.todo.list')}
        </button>
        {workspaceSelector}
      </div>
    );

    return (
      <div
        className="nx-co-registry"
        data-testid="client-operations-spreadsheet"
        data-fullscreen={fullscreenOpen ? 'true' : 'false'}
      >
        {headerWorkspaceSlot
          ? createPortal(headerEndCluster, headerWorkspaceSlot)
          : headerEndCluster}
        {headerSearchSlot && !fullscreenOpen && !mobileWorkspace
          ? createPortal(renderReportingKpis(), headerSearchSlot)
          : null}
        <div
          className={`nx-co-sheet${fullscreenOpen ? ' nx-co-sheet--app-fullscreen' : ''}${
            mobileToolsOpen ? ' is-mobile-tools-open' : ''
          }${mobileFiltersOpen ? ' is-mobile-filters-open' : ''}${
            mobileWorkspace ? ' is-mobile-workspace' : ''
          }`}
        >
        {/* Inner sheet title removed — module title renders once in the route header. */}
        {headerSearchSlot && !fullscreenOpen && !mobileWorkspace
          ? null
          : isHistoricalSheet && !mobileWorkspace
            ? null
            : renderReportingKpis()}
        {isHistoricalSheet ? null : renderRegistrySort()}
        {isHistoricalSheet ? null : renderSpreadsheetToolbar()}
        {isHistoricalSheet ? null : renderFilterBar()}
        {error ? <div className="nx-co-sheet__error">{error}</div> : null}
        {backgroundSavePending ? (
          <p
            className="nx-co-sheet__sr-only"
            role="status"
            aria-live="polite"
            data-testid="client-operations-save-indicator"
          >
            {t('clientOperations.saving')}
          </p>
        ) : null}
        <div
          className={`nx-co-sheet__workspace${loading ? ' is-loading' : ''}${
            periodContentPending ? ' is-period-pending' : ''
          }`}
        >
          {commandError ? (
            <div
              className="nx-co-sheet__command-notice"
              role="status"
              aria-live="assertive"
              data-testid="client-operations-command-notice"
            >
              {commandError}
            </div>
          ) : null}
          {loading ? <p className="nx-co-sheet__loading nx-co-sheet__loading--inline">{t('clientOperations.loadingPeriod')}</p> : null}
          {period?.work_start_data_protection?.banner_visible === true ? (
            <p className="nx-co-sheet__historical-banner" role="status">
              {t('clientOperations.periods.workStartContradiction')}
            </p>
          ) : null}
          {isHistoricalSheet ? (
            historicalSheet ? (
            <ClientOperationsHistoricalSheetGrid
              sheet={historicalSheet}
              canEdit={canEdit && historicalSheet.can_edit}
              onRegisterFlush={(flush) => {
                historicalFlushRef.current = flush;
              }}
              onSave={async (input) => {
                if (!onRegistryCommand) return null;
                const data = (await onRegistryCommand({
                  command: 'save_client_operations_historical_sheet',
                  operational_period_key: historicalSheet.operational_period_key,
                  expected_sheet_revision: input.expected_sheet_revision,
                  mutations: input.mutations,
                })) as { historical_sheet?: ClientOperationsHistoricalSheetAggregate | null };
                return data?.historical_sheet ?? null;
              }}
              onUndo={async (expectedSheetRevision) => {
                if (!onRegistryCommand) return null;
                const data = (await onRegistryCommand({
                  command: 'undo_client_operations_historical_sheet',
                  operational_period_key: historicalSheet.operational_period_key,
                  expected_sheet_revision: expectedSheetRevision,
                })) as { historical_sheet?: ClientOperationsHistoricalSheetAggregate | null };
                return data?.historical_sheet ?? null;
              }}
            />
            ) : (
              <div className="nx-co-sheet__canvas" data-testid="client-operations-historical-pending" />
            )
          ) : (
            <>{renderSpreadsheetTable()}</>
          )}
        </div>
        <ClientOperationsPeriodSheetTabs
          availablePeriods={period?.available_periods ?? []}
          availablePeriodSheets={period?.available_period_sheets ?? []}
          selectedPeriodKey={period?.selected_period_key ?? query?.operational_period_key ?? null}
          defaultPeriodKey={period?.default_period_key ?? null}
          workYear={period?.work_year ?? null}
          canOpenWorkYear={Boolean(
            canEdit &&
              onRegistryCommand &&
              period?.work_year?.plus_action &&
              (period.work_year.plus_action !== 'confirm_legacy_work_start' ||
                period.work_year.can_confirm_legacy_work_start === true),
          )}
          onSelectPeriod={(key) => flushDirtyBeforePeriodChange(key)}
          onOpenWorkYear={(workYear) => {
            if (!onRegistryCommand) return;
            void onRegistryCommand({
              command: 'open_client_operations_work_year',
              work_year: workYear,
            });
          }}
          onSetOfficeWorkStart={(workStartPeriodKey) => {
            if (!onRegistryCommand) return;
            void onRegistryCommand({
              command: 'set_client_operations_office_work_start',
              work_start_period_key: workStartPeriodKey,
            });
          }}
          trailing={mobileWorkspace || isHistoricalSheet ? null : renderPreviousPeriods()}
        />
        {mobileWorkspace && !isHistoricalSheet ? (
          <div className="nx-co-sheet__mobile-previous">{renderPreviousPeriods()}</div>
        ) : null}
        {periodCopyFeedback ? (
          <div className="nx-co-sheet__copy-feedback" role="status" aria-live="polite">
            {periodCopyFeedback}
          </div>
        ) : null}
        {periodCopySourceOpen && canEdit
          ? createPortal(
              <div
                className="nx-co-period-copy-backdrop"
                role="presentation"
                data-testid="client-operations-period-copy-source-backdrop"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) closePeriodCopySourceModal();
                }}
              >
                <div
                  className="nx-co-period-copy-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t('clientOperations.copyFromMonth')}
                  data-testid="client-operations-period-copy-source-modal"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <h2 className="nx-co-period-copy-modal__title">{t('clientOperations.copyFromMonth')}</h2>
                  <p className="nx-co-period-copy-modal__body">{t('clientOperations.copyFromMonthBody')}</p>
                  {sourcePeriodsForCopy.length === 0 ? (
                    <div className="nx-co-period-copy-modal__empty">{t('clientOperations.noMonthsAvailable')}</div>
                  ) : (
                    <div
                      className="nx-co-period-copy-modal__period-list"
                      role="listbox"
                      aria-label={t('clientOperations.chooseSourceMonth')}
                    >
                      {sourcePeriodsForCopy.map((key) => {
                        const selected = periodCopySelectedSource === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={`nx-co-period-copy-modal__period-option${selected ? ' is-selected' : ''}`}
                            disabled={periodCopyBusy}
                            onClick={() => setPeriodCopySelectedSource(key)}
                          >
                            {formatClientOperationsOperationalPeriodTabLabel(key)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="nx-co-period-copy-modal__actions">
                    <button
                      type="button"
                      className="nx-co-period-copy-btn nx-co-period-copy-btn--secondary"
                      disabled={periodCopyBusy}
                      onClick={closePeriodCopySourceModal}
                    >
                      {t('clientOperations.cancel')}
                    </button>
                    <button
                      type="button"
                      className="nx-co-period-copy-btn nx-co-period-copy-btn--primary"
                      disabled={periodCopyBusy || !periodCopySelectedSource}
                      onClick={onConfirmPeriodCopySource}
                    >
                      {t('clientOperations.continue')}
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
        {periodCopyDialog
          ? createPortal(
              <div
                className="nx-co-period-copy-backdrop"
                role="presentation"
                data-testid="client-operations-period-copy-conflict-backdrop"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) setPeriodCopyDialog(null);
                }}
              >
                <div
                  className="nx-co-period-copy-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t('clientOperations.copyFromMonthTitle')}
                  data-testid="client-operations-period-copy-dialog"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <h2 className="nx-co-period-copy-modal__title">{t('clientOperations.copyFromMonthConfirmTitle')}</h2>
                  <p className="nx-co-period-copy-modal__body">
                    {fillI18n(t('clientOperations.copyExistingManual'), {
                      month: formatClientOperationsOperationalPeriodTabLabel(targetPeriodKeyForCopy),
                    })}
                  </p>
                  <p className="nx-co-period-copy-modal__body">
                    {fillI18n(t('clientOperations.copyHow'), {
                      source: formatClientOperationsOperationalPeriodTabLabel(periodCopyDialog.sourcePeriodKey),
                    })}
                  </p>
                  <label
                    className={`nx-co-period-copy-modal__radio${periodCopyDialog.mode === 'empty_only' ? ' is-selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="nx-co-period-copy-mode"
                      checked={periodCopyDialog.mode === 'empty_only'}
                      onChange={() =>
                        setPeriodCopyDialog((current) =>
                          current ? { ...current, mode: 'empty_only' } : current,
                        )
                      }
                    />
                    <span>{t('clientOperations.copyEmptyOnly')}</span>
                  </label>
                  <label
                    className={`nx-co-period-copy-modal__radio${periodCopyDialog.mode === 'replace_existing' ? ' is-selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="nx-co-period-copy-mode"
                      checked={periodCopyDialog.mode === 'replace_existing'}
                      onChange={() =>
                        setPeriodCopyDialog((current) =>
                          current ? { ...current, mode: 'replace_existing' } : current,
                        )
                      }
                    />
                    <span>{t('clientOperations.copyReplace')}</span>
                  </label>
                  <div className="nx-co-period-copy-modal__actions">
                    <button
                      type="button"
                      className="nx-co-period-copy-btn nx-co-period-copy-btn--secondary"
                      disabled={periodCopyBusy}
                      onClick={() => setPeriodCopyDialog(null)}
                    >
                      {t('clientOperations.cancel')}
                    </button>
                    <button
                      type="button"
                      className="nx-co-period-copy-btn nx-co-period-copy-btn--primary"
                      disabled={periodCopyBusy}
                      onClick={() =>
                        void executePeriodDataCopy(
                          periodCopyDialog.sourcePeriodKey,
                          periodCopyDialog.mode,
                        )
                      }
                    >
                      {t('clientOperations.copy')}
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
        {userColumnPeriodSetup?.needed && (userColumnPeriodSetup.eligible_columns?.length ?? 0) > 0 && canEdit ? (
          <div className="nx-co-sheet__dialog-backdrop" role="presentation">
            <div className="nx-co-sheet__dialog" role="dialog" aria-modal="true" aria-label={t('clientOperations.periodColumns')}>
              <h2>{`${t('clientOperations.periodColumns')} ${userColumnPeriodSetup.operational_period_key.slice(5)}.${userColumnPeriodSetup.operational_period_key.slice(2, 4)}`}</h2>
              <label className="nx-co-sheet__check">
                <input
                  type="checkbox"
                  checked={periodSetupSelectAll}
                  onChange={(event) => {
                    const on = event.target.checked;
                    setPeriodSetupSelectAll(on);
                    setPeriodSetupSelection(
                      on ? userColumnPeriodSetup.eligible_columns.map((c) => c.column_id) : [],
                    );
                  }}
                />
                {t('clientOperations.all')}
              </label>
              {userColumnPeriodSetup.eligible_columns.map((col) => (
                <label key={col.column_id} className="nx-co-sheet__check">
                  <input
                    type="checkbox"
                    checked={periodSetupSelection.includes(col.column_id)}
                    onChange={(event) => {
                      setPeriodSetupSelection((prev) => {
                        if (event.target.checked) return [...new Set([...prev, col.column_id])];
                        return prev.filter((id) => id !== col.column_id);
                      });
                    }}
                  />
                  {col.label}
                </label>
              ))}
              <div className="nx-co-sheet__dialog-actions">
                <button type="button" className="nx-co-sheet__btn is-active" onClick={() => void confirmPeriodSetup()}>
                  {t('clientOperations.confirm')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {columnSettingsTarget ? (() => {
          const availablePeriods = period?.available_periods ?? [];
          const dataTypeKey =
            columnSettingsTarget.data_type === 'number'
              ? 'clientOperations.formatNumber'
              : columnSettingsTarget.data_type === 'date'
                ? 'clientOperations.formatDate'
                : columnSettingsTarget.data_type === 'boolean'
                  ? 'clientOperations.yesNo'
                  : 'clientOperations.text';
          const applyStartPeriod = (nextStart: string, autoFuture = settingsAutoFuture) => {
            setSettingsStartPeriod(nextStart);
            setSettingsSelectedPeriods((prev) => {
              const floor = nextStart ? prev.filter((key) => key >= nextStart) : prev;
              if (!autoFuture) return floor;
              return availablePeriods.filter((key) => !nextStart || key >= nextStart);
            });
          };
          return (
          <div className="nx-clients-overlay nx-co-ni-overlay">
            <div
              className="nx-glass-card nx-clients-modal nx-co-ops-modal nx-co-ni-modal nx-co-column-settings-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="nx-co-column-settings-title"
              dir={lang === 'he' ? 'rtl' : 'ltr'}
              data-testid="client-operations-column-settings-modal"
            >
              <div className="nx-clients-modal__head">
                <h3 id="nx-co-column-settings-title">{t('clientOperations.columnSettings')}</h3>
                <button
                  type="button"
                  className="nx-clients-modal__close"
                  onClick={() => {
                    columnSettingsSave.reset();
                    setColumnSettingsTarget(null);
                  }}
                  aria-label={t('clientOperations.close')}
                >
                  ×
                </button>
              </div>
              <form
                className="nx-clients-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveColumnSettings();
                }}
                noValidate
              >
                <div className="nx-clients-form__body nx-co-ni-modal__body">
                  <div className="nx-co-ni-modal__grid">
                    <section className="nx-co-ni-modal__col" aria-labelledby="nx-co-column-settings-details">
                      <h4 id="nx-co-column-settings-details" className="nx-co-ni-modal__col-title">
                        {t('clientOperations.columnSettings')}
                      </h4>
                      <dl className="nx-co-ni-modal__facts">
                        <div className="nx-co-ni-modal__row">
                          <dt>{t('clientOperations.columnName')}</dt>
                          <dd>{columnSettingsTarget.label}</dd>
                        </div>
                        <div className="nx-co-ni-modal__row">
                          <dt>{t('clientOperations.dataType')}</dt>
                          <dd>{t(dataTypeKey)}</dd>
                        </div>
                      </dl>
                      <label className="nx-co-ni-modal__field">
                        <span>{t('clientOperations.columnStartPeriod')}</span>
                        <select
                          dir={lang === 'he' ? 'rtl' : 'ltr'}
                          value={settingsStartPeriod}
                          onChange={(event) => applyStartPeriod(event.target.value)}
                        >
                          {availablePeriods.map((key) => (
                            <option key={key} value={key}>
                              {formatClientOperationsOperationalPeriodTabLabel(key)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {columnSettingsTarget.legacy_baseline_required ? (
                        <label className="nx-co-ni-modal__field">
                          <span>{t('clientOperations.existingDataStartPeriod')}</span>
                          <select
                            dir={lang === 'he' ? 'rtl' : 'ltr'}
                            value={settingsLegacyBaseline}
                            onChange={(event) => setSettingsLegacyBaseline(event.target.value)}
                          >
                            {availablePeriods.map((key) => (
                              <option key={key} value={key}>
                                {formatClientOperationsOperationalPeriodTabLabel(key)}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      <label className="nx-co-ni-modal__option">
                        <input
                          type="checkbox"
                          checked={settingsAutoFuture}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSettingsAutoFuture(checked);
                            applyStartPeriod(settingsStartPeriod, checked);
                          }}
                        />
                        <span>{t('clientOperations.fromCurrentPeriodOn')}</span>
                      </label>
                    </section>
                    <section className="nx-co-ni-modal__col" aria-labelledby="nx-co-column-settings-periods">
                      <h4 id="nx-co-column-settings-periods" className="nx-co-ni-modal__col-title">
                        {t('clientOperations.columnSettingsSubtitle')}
                      </h4>
                      <div className="nx-co-ni-modal__options nx-co-column-settings-periods">
                        {availablePeriods.map((key) => {
                          const beforeStart = Boolean(settingsStartPeriod && key < settingsStartPeriod);
                          return (
                            <label
                              key={key}
                              className={`nx-co-ni-modal__option${!beforeStart && settingsSelectedPeriods.includes(key) ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                checked={!beforeStart && settingsSelectedPeriods.includes(key)}
                                disabled={beforeStart}
                                onChange={(event) => {
                                  setSettingsSelectedPeriods((prev) => {
                                    if (event.target.checked) return [...new Set([...prev, key])].sort();
                                    return prev.filter((p) => p !== key);
                                  });
                                }}
                              />
                              <span>{formatClientOperationsOperationalPeriodTabLabel(key)}</span>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                </div>
                <div className="nx-clients-form__footer nx-co-ni-modal__footer">
                  <ClientOperationsModalSaveChrome
                    phase={columnSettingsSave.phase}
                    error={columnSettingsSave.error}
                    unknownOutcome={columnSettingsSave.unknownOutcome}
                    onSave={() => void saveColumnSettings()}
                    onCancel={() => {
                      columnSettingsSave.reset();
                      setColumnSettingsTarget(null);
                    }}
                    saveLabel={t('clientOperations.save')}
                    savingLabel={t('clientOperations.saving')}
                    savedLabel={t('clientOperations.saved')}
                    cancelLabel={t('clientOperations.cancel')}
                    unknownLabel={t('clientOperations.saveOutcomeUnknown')}
                    disabled={!onRegistryCommand}
                  />
                </div>
              </form>
            </div>
          </div>
          );
        })() : null}
        {addColumnOpen ? (
          <div className="nx-co-sheet__dialog-backdrop" role="presentation">
            <div className="nx-co-sheet__dialog" role="dialog" aria-modal="true" aria-label={t('clientOperations.addColumn')}>
              <button type="button" className="nx-co-sheet__close" onClick={() => setAddColumnOpen(false)} aria-label={t('clientOperations.close')}>×</button>
              <h2>{t('clientOperations.addColumn')}</h2>
              <label>{t('clientOperations.columnName')}<input value={addColumnLabel} onChange={(event) => setAddColumnLabel(event.target.value)} autoFocus /></label>
              <label>{t('clientOperations.dataType')}<select dir={lang === 'he' ? 'rtl' : 'ltr'} value={addColumnDataType} onChange={(event) => setAddColumnDataType(event.target.value as typeof addColumnDataType)}><option value="text">{t('clientOperations.text')}</option><option value="number">{t('clientOperations.formatNumber')}</option><option value="date">{t('clientOperations.formatDate')}</option><option value="boolean">{t('clientOperations.yesNo')}</option></select></label>
              <ClientOperationsModalSaveChrome
                phase={addColumnSave.phase}
                error={addColumnSave.error}
                unknownOutcome={addColumnSave.unknownOutcome}
                onSave={() => void createColumn()}
                onCancel={() => addColumnCloseRef.current()}
                saveLabel={t('clientOperations.save')}
                savingLabel={t('clientOperations.saving')}
                savedLabel={t('clientOperations.saved')}
                cancelLabel={t('clientOperations.cancel')}
                unknownLabel={t('clientOperations.saveOutcomeUnknown')}
                disabled={!addColumnLabel.trim() || !onRegistryCommand}
              />
            </div>
          </div>
        ) : null}
        {modals}
        <ClientOperationsTodoBoardModal
          open={todoBoardOpen}
          onClose={() => setTodoBoardOpen(false)}
          workspaceQuery={{
            workspace_scope: query?.workspace_scope ?? null,
            workspace_subject_user_id: query?.workspace_subject_user_id ?? null,
          }}
          workspaceLabelHe={workspace?.label_he ?? null}
          workspaceLabelKey={workspace?.label_key ?? null}
          canEdit={canEdit}
        />
        </div>
      </div>
    );
  }

  return (
    <div>
      {showPageHeader ? (
        <PageHeader title={t('clientOperations.clientsBrand')} subtitle="Client registry (module v1 skeleton)" />
      ) : null}

      <SectionCard style={{ padding: 20 }}>
        {error && <div style={{ color: '#eef6ff', marginBottom: 12 }}>{error}</div>}
        {loading ? (
          <p style={{ color: '#6b7280' }}>{t('clientOperations.loading')}</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, direction: 'inherit' }}>
                <thead>
                  <tr style={{ background: '#f3f4f6' }}>
                    {visibleColumns.map((c) => (
                      <th
                        key={c.key}
                        style={{
                          padding: c.cell_kind === 'folder' ? '12px 8px' : '12px 16px',
                          textAlign: c.align,
                        }}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.client_id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      {visibleColumns.map((c) => (
                        <td
                          key={c.key}
                          style={{
                            padding: c.cell_kind === 'folder' ? '12px 8px' : '12px 16px',
                            textAlign: c.align,
                            fontWeight: c.key === 'client_name' || c.key === 'vat_due' ? 600 : undefined,
                            fontFamily:
                              c.key === 'tax_id' || c.key === 'handler' ? 'Arial, sans-serif' : undefined,
                            maxWidth: c.cell_kind === 'notes' ? 160 : undefined,
                            cursor: c.cell_kind === 'notes' ? 'pointer' : undefined,
                            overflow: c.cell_kind === 'notes' ? 'visible' : undefined,
                            whiteSpace: c.cell_kind === 'notes' ? 'nowrap' : undefined,
                            width: c.cell_kind === 'folder' ? 40 : undefined,
                          }}
                        >
                          {renderCellContent(r, c)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {rows.length === 0 && (
              <p style={{ padding: 24, color: '#6b7280', textAlign: 'center' }}>No clients found.</p>
            )}
          </>
        )}
      </SectionCard>
      {modals}
    </div>
  );
}
