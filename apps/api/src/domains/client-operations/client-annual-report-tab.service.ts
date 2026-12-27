import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { isCurrentAuthorizedClient } from './client-operations-authorized-client.js';
import { loadAnnualCapitalTabFactsRpc } from './client-operations-tab-facts.rpc.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import {
  isSupabaseMissingColumnError,
  isSupabaseMissingTableError,
  isSupabaseUniqueViolation,
  PUBLIC_DATABASE_ERROR_MESSAGE,
} from '../../shared/supabase-errors.js';
import { requireGuardedUpload } from '../../shared/file-content-guard.js';
import { assertFileAssetDownloadable } from '../../shared/document-download-guard.js';
import { isFileAssetDownloadable } from '../../shared/document-malware-scan.pure.js';
import { documentScanRequired } from '../../shared/document-malware-scan.service.js';
import { scheduleAnnualWorkEventMapping } from './client-operations-work-engine-bridge.js';
import {
  applyAnnualDocumentCommandAtomic,
  type AnnualDocumentCommandMutation,
} from './client-annual-document-command.rpc.js';
import {
  DOCUMENT_DIRECT_UPLOAD_TTL_MS,
  canCompleteDocumentUploadSession,
  objectSizeWithinDeclaredLimit,
  sanitizeDocumentUploadFileName,
} from '../documents/document-direct-upload.pure.js';
import {
  applyAnnualDocumentClientListSelection,
  asDocumentListInput,
  buildAnnualClientDocumentListSection,
  emptyAnnualClientDocumentListSection,
  generateAnnualClientDocumentListPdf,
  loadClientEmail,
  loadDocflowThreads,
  sendAnnualClientDocumentListViaDocflow,
  sendAnnualClientDocumentListViaEmail,
  supportsAnnualClientListColumns,
  type AnnualClientDocumentListSection,
} from './client-annual-client-document-list.service.js';
import {
  ackClientReceivedDocuments,
  loadClientReceivedDocumentsSection,
  loadReceivedFileAssetForAssign,
  receivedIntakeFileMayOpen,
  setClientSecureDocumentIntakeOpen,
  setOwnerAuthorizedIntakeTestClient,
  type ClientReceivedDocumentsSection,
} from './client-secure-document-intake.service.js';
import {
  AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
  REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
} from './owner-intake-fixture.pure.js';
import {
  defaultIncludeInClientList,
  mergeClientDocumentListCatalogRows,
  remapSelectedClientDocumentListRowIds,
} from './client-annual-client-document-list.pure.js';
import { logClientOperationsTiming } from './client-operations-command-timing.js';
import { runExclusiveByKey } from './client-operations-registry-incremental.pure.js';
import {
  ANNUAL_CONTROL_STATUS_LABEL_KEY,
  ANNUAL_DOC_STATUS_LABEL_KEY,
  ANNUAL_DOCUMENT_DESCRIPTION_KEY,
  ANNUAL_DOCUMENT_LABEL_KEY,
  ANNUAL_SUBMISSION_STATUS_LABEL_KEY,
  ANNUAL_TAB_TITLE_KEY,
} from './client-operations-ui-labels.pure.js';
import {
  annualCatalogRowRequired,
  annualDocumentSummaryCounts,
  annualFilingSubmittedOnByYear,
  annualReadinessFromCounts,
  annualTabViewTaxYears,
  buildAnnualCatalogRowId,
  buildAnnualFilingYearBoard,
  buildAnnualFilingYearItem,
  buildAnnualOlderTaxYearOptions,
  buildAnnualYearPresentationFlags,
  annualDocumentRowBadgeClass,
  applyCapitalDocumentControlPresentation,
  buildCapitalHistoryEntries,
  buildCapitalWorkingControlState,
  checklistFileIdsForFilingYear,
  computeCapitalDocumentRowPresentation,
  currentUtcOperationalPeriodKey,
  fileTypeLabelFromMeta,
  isoDateOnly,
  mergeRequiredCatalogRows,
  parseAnnualCatalogRowId,
  parseAnnualWorkingTaxYear,
  isProvenAnnualTaxYear,
  provenYearScopedChecklistFiles,
  resolveCurrentAnnualTaxYear,
  resolveWorkingTaxYear,
  uniqueLinkedFileIds,
  workingDocumentRowsForTaxYear,
  type AnnualFilingYearBoardItem,
  type AnnualOlderTaxYearOption,
  type AnnualYearPresentationFlags,
} from './client-annual-report-tab.pure.js';
import {
  buildAnnualYearFolders,
  buildCapitalRequirementFolders,
  linkedFileKindLabelKey,
  type AnnualCapitalLinkedFile,
  type AnnualYearFolder,
  type CapitalRequirementFolder,
} from './client-operations-annual-capital-operational.pure.js';

const ANNUAL_DOC_COLUMN_HEADER_KEYS: Array<string | null> = [
  'clientOperations.annual.received',
  'clientOperations.annual.documentNameCol',
  'clientOperations.annual.fileCol',
  'clientOperations.annual.statusCol',
  'clientOperations.annual.rowNote',
];

const ANNUAL_SUB_COLUMN_HEADER_KEYS: Array<string | null> = [
  'clientOperations.annual.taxYear',
  'clientOperations.annual.submissionDate',
  'clientOperations.annual.status',
  null,
  null,
];

const BUCKET = 'client-files';
const MAX_B64 = 12_000_000;
const MAX_FILE = 8_000_000;

/** שורות מערכת — מקור יחיד בשרת; לא מוצגות כרשימה בלקוח */
export const ANNUAL_SYSTEM_DOCUMENT_TEMPLATES: ReadonlyArray<{
  system_key: string;
  document_name_he: string;
  sort_order: number;
  required?: boolean;
}> = [
  { system_key: 'form_106_owner_all_jobs', document_name_he: 'טופס 106 בעל מכל מקומות עבודה', sort_order: 10 },
  { system_key: 'form_106_spouse_all_jobs', document_name_he: 'טופס 106 אישה מכל מקומות עבודה', sort_order: 20 },
  {
    system_key: 'annual_short_income_tax_pension_self',
    document_name_he: 'אישור שנתי מקוצר למס הכנסה פנסיות כעצמאי',
    sort_order: 30,
  },
  {
    system_key: 'annual_short_income_tax_training_fund_self',
    document_name_he: 'אישור שנתי מקוצר למס הכנסה קרן השתלמות כעצמאי',
    sort_order: 40,
  },
  { system_key: 'withholding_tax_certificate', document_name_he: 'אישור ניכוי מס במקור', sort_order: 50 },
  {
    system_key: 'withholding_tax_certificate_securities_867',
    document_name_he: 'אישור ניכוי מס במקור מניירות ערך - טופס 867',
    sort_order: 60,
  },
  { system_key: 'inventory_count', document_name_he: 'ספירת מלאי', sort_order: 70 },
  { system_key: 'salary_pricing', document_name_he: 'תמחיר שכר', sort_order: 80 },
  { system_key: 'profit_loss_report', document_name_he: 'דוח רווח והפסד', sort_order: 90 },
  { system_key: 'national_insurance_tax_confirmation', document_name_he: 'אישור למס ביטוח לאומי', sort_order: 100 },
  { system_key: 'national_insurance_pensions_confirmation', document_name_he: 'אישור גמלאות ביטוח לאומי', sort_order: 110 },
  {
    system_key: 'national_insurance_reporting_period_confirmation',
    document_name_he: 'אישור תקופת דיווח ביטוח לאומי',
    sort_order: 120,
  },
  {
    system_key: 'national_insurance_payment_confirmation',
    document_name_he: 'אישור תשלום לביטוח לאומי',
    sort_order: 130,
  },
  { system_key: 'income_tax_137', document_name_he: 'מס הכנסה 137', sort_order: 140 },
  { system_key: 'esna_report', document_name_he: 'דוח ESNA', sort_order: 150 },
  {
    system_key: 'income_expense_receipts_copies',
    document_name_he: 'תיק עם העתקי קבלות/חשבוניות מס בגין הכנסות והעתקי חשבוניות מס בגין הוצאות',
    sort_order: 160,
    required: false,
  },
  {
    system_key: 'form_161_severance_retiree',
    document_name_he: 'לפורש/ת מעבודה – טופס 161 בדבר פיצויים',
    sort_order: 170,
    required: false,
  },
  {
    system_key: 'employee_income_certs_il_abroad',
    document_name_he: 'אישורים בגין הכנסות שכירים מהארץ ומחו״ל',
    sort_order: 180,
    required: false,
  },
  {
    system_key: 'mortgage_life_insurance_cert',
    document_name_he: 'אישור ביטוח חיים למשכנתא',
    sort_order: 190,
    required: false,
  },
  { system_key: 'donations', document_name_he: 'תרומות', sort_order: 200, required: false },
  {
    system_key: 'vehicle_insurance_and_license',
    document_name_he: 'ביטוח רכב: מקיף וחובה, רישיון רכב',
    sort_order: 210,
    required: false,
  },
  {
    system_key: 'frontier_development_residence_cert',
    document_name_he: 'לתושבי יישוב ספר/אזור פיתוח – אישור תקופת המגורים',
    sort_order: 220,
    required: false,
  },
  {
    system_key: 'personal_status_change_notice',
    document_name_he: 'עדכון על כל שינוי במצבכם האישי: ילד חדש, נישואין/גירושין/פרידה',
    sort_order: 230,
    required: false,
  },
  {
    system_key: 'oleh_disability_alimony_first_degree_family_incapacity',
    document_name_he: 'עולה חדש, נכות, תשלום מזונות, זכאות לתואר ראשון אקדמאי, בני משפחה נטולי יכולת',
    sort_order: 240,
    required: false,
  },
];

export type AnnualTabScope = 'annual_report' | 'capital_declaration';

export const CAPITAL_DECLARATION_SYSTEM_DOCUMENT_TEMPLATES: ReadonlyArray<{
  system_key: string;
  document_name_he: string;
  description_he: string;
  sort_order: number;
  required: boolean;
}> = [
  {
    system_key: 'initial_declaration_copy',
    document_name_he: 'העתק הצהרת הון קודמת',
    description_he: 'עותק של הצהרת ההון הקודמת שהוגשה למס הכנסה לצורך השוואה ובדיקה.',
    sort_order: 10,
    required: true,
  },
  {
    system_key: 'bank_accounts_balances',
    document_name_he: 'אישורים על יתרות בבנקים',
    description_he: 'אישור מהבנקים על יתרות כל החשבונות נכון לתאריך הצהרת ההון.',
    sort_order: 20,
    required: true,
  },
  {
    system_key: 'credit_cards',
    document_name_he: 'פירוט כרטיסי אשראי',
    description_he: 'פירוט כרטיסי אשראי כולל יתרות וחיובים לתאריך הצהרת ההון.',
    sort_order: 30,
    required: true,
  },
  {
    system_key: 'savings_plans',
    document_name_he: 'תוכניות חסכון / קופות גמל / ביטוח חיים',
    description_he: 'אישורים על יתרות בתוכניות חסכון, קופות גמל וביטוחים פיננסיים.',
    sort_order: 40,
    required: true,
  },
  {
    system_key: 'securities',
    document_name_he: 'ניירות ערך',
    description_he: 'פירוט אחזקות בניירות ערך, מניות, אג״ח והשקעות פיננסיות.',
    sort_order: 50,
    required: true,
  },
  {
    system_key: 'real_estate',
    document_name_he: 'נכסי מקרקעין',
    description_he: 'פרטי נכסים בבעלות כולל דירות, קרקעות ונכסים נוספים.',
    sort_order: 60,
    required: true,
  },
  {
    system_key: 'loans',
    document_name_he: 'הלוואות והתחייבויות',
    description_he: 'פירוט הלוואות, משכנתאות והתחייבויות כספיות.',
    sort_order: 70,
    required: true,
  },
  {
    system_key: 'vehicles',
    document_name_he: 'כלי רכב',
    description_he: 'פרטי רכבים בבעלות כולל שווי מוערך.',
    sort_order: 80,
    required: true,
  },
  {
    system_key: 'business_assets',
    document_name_he: 'נכסי העסק',
    description_he: 'ציוד, מלאי ונכסים הקשורים לפעילות העסק.',
    sort_order: 90,
    required: true,
  },
  {
    system_key: 'liabilities',
    document_name_he: 'התחייבויות נוספות',
    description_he: 'התחייבויות כספיות נוספות שלא נכללו בסעיפים אחרים.',
    sort_order: 100,
    required: true,
  },
  {
    system_key: 'cash',
    document_name_he: 'מזומן',
    description_he: 'סכומי מזומן המוחזקים נכון לתאריך הצהרת ההון.',
    sort_order: 110,
    required: true,
  },
  {
    system_key: 'other_assets',
    document_name_he: 'נכסים נוספים',
    description_he: 'נכסים נוספים כגון תכשיטים, זהב, אוספים או רכוש יקר ערך.',
    sort_order: 120,
    required: true,
  },
];

export type AnnualDocumentRowStatus = 'missing' | 'checked_only' | 'attached_only' | 'completed';
export type AnnualDocumentRowStyle = 'neutral' | 'warning' | 'success' | 'missing';

export type AnnualDocumentFileDto = {
  state: 'none' | 'attached';
  file_asset_id: string | null;
  file_name: string | null;
};

export type AnnualDocumentRowDto = {
  row_id: string;
  source_type: 'system' | 'custom';
  system_key: string | null;
  code: string | null;
  label_he: string;
  description_he: string | null;
  description_key?: string;
  required: boolean;
  document_name_he: string;
  document_name_key?: string;
  received: boolean;
  row_note: string | null;
  status: AnnualDocumentRowStatus;
  status_label_he: string;
  status_label_key?: string;
  row_style: AnnualDocumentRowStyle;
  receipt_mark?: 'none' | 'cyan_check';
  receipt_hint_key?: string | null;
  show_missing_badge?: boolean;
  badge_class: string;
  file: AnnualDocumentFileDto;
  actions: {
    can_toggle_received: boolean;
    can_attach_file: boolean;
    can_remove_file: boolean;
    can_edit_row_note: boolean;
    can_rename_document: boolean;
    can_remove_row: boolean;
  };
};

export type AnnualSubmissionRowDto = {
  submission_id: string;
  tax_year: number;
  submitted_on: string;
  status: string;
  status_label_he: string;
  status_label_key?: string;
  note: string | null;
  file: AnnualDocumentFileDto;
  actions: { can_edit: boolean; can_remove: boolean; can_attach_file: boolean; can_open_file: boolean };
};

export type AnnualControlStatusCode =
  | 'ready'
  | 'missing_docs'
  | 'attention'
  | 'unassigned'
  | 'collect_docs'
  | 'approaching'
  | 'overdue'
  | 'filed_idle';
export type AnnualControlColor = 'green' | 'yellow' | 'red' | 'neutral';

export type AnnualControlStatusDto = {
  code: AnnualControlStatusCode;
  label_he: string;
  label_key?: string;
  color: AnnualControlColor;
};

export type AnnualDeadlineInfoDto = {
  due_date: string;
  days_left: number;
  is_overdue: boolean;
  label_he: string;
  label_key?: string;
};

/** שורות מוכנות לרינדור בבלוק הבקרה העליון (ללא לוגיקה בצד לקוח) */
export type AnnualControlBlockDto = {
  days_left_caption_he: string;
  progress_caption_he: string;
  /** מחרוזת מוכנה, למשל "5 / 12" */
  progress_received_total_he: string;
};

export type AnnualTabResponse = {
  tab_key: AnnualTabScope;
  tab_title_he: string;
  title_key?: string;
  read_model_version: number;
  permissions: { can_view: boolean; can_edit: boolean };
  /** מצב בקרה — נקבע בשרת בלבד */
  status: AnnualControlStatusDto;
  missing_documents: string[];
  completion_percent: number;
  deadline_info: AnnualDeadlineInfoDto;
  control_block: AnnualControlBlockDto;
  risk_indicator: { label_he: string; label_key?: string };
  missing_documents_section_title_he: string;
  missing_documents_section_title_key?: string;
  /** כותרת כרטיס סטטוס בלוח הבקרה */
  status_card_title_he: string;
  status_card_title_key?: string;
  meta: {
    updated_last_label_he: string;
    updated_last_display_he: string;
    updated_by_label_he: string;
    updated_by_display_he: string;
  };
  visibility: {
    show_documents: boolean;
    show_submissions: boolean;
    show_notes: boolean;
    show_deadline?: boolean;
    show_document_readiness?: boolean;
    show_missing_as_active_problem?: boolean;
    show_filed_confirmation?: boolean;
    show_working_status?: boolean;
    show_legacy_capital_folders?: boolean;
  };
  capital_workspace?: {
    working_panel: {
      title_key: string;
      date_field_label_key: string;
      assigned_due_date: string | null;
      can_assign_due_date: boolean;
      operational_period_key: string;
    };
    history_panel: {
      title_key: string;
      empty_state_key: string;
      entries: CapitalRequirementFolder[];
    };
  };
  assigned_due_date?: string | null;
  actual_submitted_on?: string | null;
  filed_confirmation?: {
    label_key: string;
    submitted_on: string | null;
    archive_folder_key: string | null;
    open_archive_label_key: string;
  } | null;
  documents_table: {
    card_title_he: string;
    card_title_key?: string;
    empty_state_key?: string;
    column_headers_he: string[];
    column_header_keys?: Array<string | null>;
    empty_state_he: string;
    add_custom_label_he: string;
    add_custom_label_key?: string;
    add_custom_enabled: boolean;
    /** Ready-to-render סיכום — נגזר מהשורות באותו aggregate (בשרת בלבד) */
    summary: {
      total_label_he: string;
      total_label_key?: string;
      total_count: number;
      received_label_he: string;
      received_label_key?: string;
      received_count: number;
      unreceived_label_he: string;
      unreceived_label_key?: string;
      unreceived_count: number;
      missing_label_he: string;
      missing_label_key?: string;
      missing_count: number;
      updated_label_he: string;
      updated_label_key?: string;
      updated_display_he: string;
    };
    rows: AnnualDocumentRowDto[];
  };
  submissions_table: {
    card_title_he: string;
    card_title_key?: string;
    empty_state_key?: string;
    column_headers_he: string[];
    column_header_keys?: Array<string | null>;
    empty_state_he: string;
    add_row_label_he: string;
    add_row_label_key?: string;
    add_row_enabled: boolean;
    rows: AnnualSubmissionRowDto[];
  };
  notes_card: {
    card_title_he: string;
    card_title_key?: string;
    notes: string | null;
    placeholder_he: string;
    placeholder_key?: string;
    save_label_he: string;
    save_label_key?: string;
    edit_enabled: boolean;
  };
  workspace_actions: Array<{
    action_key: 'upload_document' | 'copy_previous';
    label_he: string;
    label_key?: string;
    enabled: boolean;
  }>;
  file_open_path_template: string;
  /** TEMPORARY_COUNTRY_PACK_PENDING: UTC calendar year until Country Pack owns the tax-year clock. */
  current_tax_year: number;
  working_tax_year: number;
  document_readiness: AnnualControlStatusDto;
  filing_status: {
    filed: boolean;
    code: 'filed' | 'not_filed';
    label_key: string;
    submitted_on: string | null;
  };
  filing_years: AnnualFilingYearBoardItem[];
  older_tax_years: AnnualOlderTaxYearOption[];
  older_tax_year_select: {
    visible: boolean;
    can_select: boolean;
    label_key: string;
    placeholder_key: string;
  };
  documents_year_heading_label_key: string;
  year_views: AnnualYearViewDto[];
  year_folders: AnnualYearFolder[];
  capital_folders: CapitalRequirementFolder[];
  client_document_list?: AnnualClientDocumentListSection;
  client_received_documents?: ClientReceivedDocumentsSection;
};

export interface AnnualYearViewDto {
  tax_year: number;
  is_current: boolean;
  is_working: boolean;
  can_select: boolean;
  filing_status: AnnualTabResponse['filing_status'];
  filing_tone: 'green' | 'yellow';
  document_readiness: AnnualControlStatusDto;
  status: AnnualControlStatusDto;
  missing_documents: string[];
  completion_percent: number;
  deadline_info: AnnualDeadlineInfoDto;
    visibility: {
      show_working_checklist: boolean;
      show_missing_as_active_problem: boolean;
      show_filed_confirmation: boolean;
      show_document_readiness: boolean;
      show_deadline: boolean;
      show_documents_year_heading: boolean;
    };
    documents_year_heading: {
      visible: boolean;
      label_key: string;
      tax_year: number;
    } | null;
    filed_confirmation: {
    label_key: string;
    submitted_on: string | null;
    archive_folder_key: string | null;
    open_archive_label_key: string;
  } | null;
  documents_table: AnnualTabResponse['documents_table'];
  allowed_actions: {
    can_select: boolean;
    can_edit_checklist: boolean;
  };
};

export type AnnualTabCommandBody = {
  type: string;
  payload?: Record<string, unknown>;
  expected_version: number;
  tab_scope?: AnnualTabScope;
};

export type AnnualAnnualCommandType =
  | 'add_annual_document_row'
  | 'update_annual_document_row'
  | 'remove_annual_document_row'
  | 'toggle_annual_document_received'
  | 'attach_annual_document_file'
  | 'remove_annual_document_file'
  | 'add_annual_submission_date'
  | 'update_annual_submission_date'
  | 'remove_annual_submission_date'
  | 'attach_annual_submission_file'
  | 'update_annual_notes'
  | 'copy_previous_capital_declaration'
  | 'select_annual_working_tax_year'
  | 'set_capital_declaration_operational_target_date'
  | 'set_annual_document_client_list_inclusion'
  | 'generate_client_document_list_pdf'
  | 'send_client_document_list_via_docflow'
  | 'send_client_document_list_via_email'
  | 'begin_annual_document_direct_upload'
  | 'complete_annual_document_direct_upload'
  | 'open_client_secure_document_intake'
  | 'close_client_secure_document_intake'
  | 'ack_client_received_documents'
  | 'assign_client_received_document'
  | typeof AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND
  | typeof REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND;

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

function hasPerm(ctx: RequestContext, code: string): boolean {
  return (ctx.membership?.permissions ?? []).includes(code);
}

function canViewAnnualTab(ctx: RequestContext): boolean {
  return hasPerm(ctx, 'annual_report_tab.view') || hasPerm(ctx, 'client_operations.view');
}

function canEditAnnualTab(ctx: RequestContext): boolean {
  return hasPerm(ctx, 'annual_report_tab.edit') || hasPerm(ctx, 'client_operations.edit');
}

function parseAnnualTabScope(v: unknown): AnnualTabScope {
  return v === 'capital_declaration' ? 'capital_declaration' : 'annual_report';
}

const LEGACY_SCOPE_MARKER: Record<AnnualTabScope, string> = {
  annual_report: '[scope:annual_report]',
  capital_declaration: '[scope:capital_declaration]',
};

function hasLegacyScopeMarker(note: string | null | undefined, scope: AnnualTabScope): boolean {
  return String(note ?? '').startsWith(LEGACY_SCOPE_MARKER[scope]);
}

function stripLegacyScopeMarker(note: string | null | undefined): string | null {
  const s = String(note ?? '');
  if (s.startsWith(LEGACY_SCOPE_MARKER.annual_report)) return s.slice(LEGACY_SCOPE_MARKER.annual_report.length).trim() || null;
  if (s.startsWith(LEGACY_SCOPE_MARKER.capital_declaration)) return s.slice(LEGACY_SCOPE_MARKER.capital_declaration.length).trim() || null;
  return note ?? null;
}

function assertExpectedVersionLoaded(current: number, expected: number): void {
  if (!Number.isFinite(expected) || expected !== current) {
    throw conflict('הנתונים עודכנו; רענן ונסה שוב');
  }
}

function attachLegacyScopeMarker(note: string | null, scope: AnnualTabScope, scoped: boolean): string | null {
  if (scoped) return note;
  const payload = note == null || note === '' ? '' : ` ${note}`;
  return `${LEGACY_SCOPE_MARKER[scope]}${payload}`.trim();
}

let annualScopeSupportCache: boolean | null = null;
let annualScopeSupportPending: Promise<boolean> | null = null;
async function supportsAnnualScopeColumns(): Promise<boolean> {
  if (annualScopeSupportCache != null) return annualScopeSupportCache;
  if (!annualScopeSupportPending) {
    annualScopeSupportPending = (async () => {
      const { error } = await supabaseAdmin.from('client_annual_report_profiles').select('tab_scope').limit(0);
      if (isSupabaseMissingColumnError(error, 'tab_scope')) {
        annualScopeSupportCache = false;
        return false;
      }
      annualScopeSupportCache = true;
      return true;
    })();
  }
  return annualScopeSupportPending;
}

let annualTaxYearSupportCache: boolean | null = null;
let annualTaxYearSupportPending: Promise<boolean> | null = null;
async function supportsAnnualDocumentTaxYearColumns(): Promise<boolean> {
  if (annualTaxYearSupportCache != null) return annualTaxYearSupportCache;
  if (!annualTaxYearSupportPending) {
    annualTaxYearSupportPending = (async () => {
      const { error } = await supabaseAdmin.from('client_annual_document_rows').select('tax_year').limit(0);
      if (isSupabaseMissingColumnError(error, 'tax_year')) {
        annualTaxYearSupportCache = false;
        return false;
      }
      annualTaxYearSupportCache = true;
      return true;
    })();
  }
  return annualTaxYearSupportPending;
}

export { checklistFileIdsForFilingYear, supportsAnnualDocumentTaxYearColumns };

function annualDbError(context: string, error: { message?: string } | null | undefined): AppError {
  console.error('[annual-report]', context, error?.message ?? 'unknown');
  return new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'SUPABASE_ERROR');
}

async function loadAnnualProfile(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
  scoped: boolean,
): Promise<{ id: string; read_model_version: number; working_tax_year: number | null } | null> {
  let existingQuery = supabaseAdmin
    .from('client_annual_report_profiles')
    .select('id, read_model_version')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (scoped) existingQuery = existingQuery.eq('tab_scope', scope);
  const { data: existing, error } = await existingQuery.maybeSingle();
  if (error) throw annualDbError('annual profile read failed', error);
  if (!existing) return null;
  return {
    id: String((existing as { id: string }).id),
    read_model_version: Number((existing as { read_model_version: number }).read_model_version ?? 1),
    working_tax_year: null,
  };
}

function systemTemplatesForScope(
  scope: AnnualTabScope
): ReadonlyArray<{ system_key: string; document_name_he: string; description_he: string | null; sort_order: number; required: boolean }> {
  if (scope === 'capital_declaration') return CAPITAL_DECLARATION_SYSTEM_DOCUMENT_TEMPLATES;
  return ANNUAL_SYSTEM_DOCUMENT_TEMPLATES.map((t) => ({
    system_key: t.system_key,
    document_name_he: t.document_name_he,
    description_he: null,
    sort_order: t.sort_order,
    required: t.required !== false,
  }));
}

async function ensureClientInOrg(orgId: string, clientId: string): Promise<void> {
  if (isCurrentAuthorizedClient(orgId, clientId)) return;
  const { data } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (!data) throw forbidden('Client not found');
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

async function loadUserLabels(userIds: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(userIds.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const { data } = await supabaseAdmin.from('users').select('id, full_name, email').in('id', uniq);
  const m = new Map<string, string>();
  for (const u of (data ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) {
    m.set(u.id, u.full_name?.trim() ? u.full_name.trim() : u.email ?? u.id);
  }
  return m;
}

function formatDateTimeHe(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
}

/** סטטוס וסגנון שורה — רק בשרת */
function computeDocumentRowPresentation(
  received: boolean,
  fileAssetId: string | null
): {
  status: AnnualDocumentRowStatus;
  status_label_he: string;
  status_label_key: string;
  row_style: AnnualDocumentRowStyle;
  receipt_hint_key: string | null;
} {
  const hasFile = Boolean(fileAssetId);
  if (received && hasFile) {
    return {
      status: 'completed',
      status_label_he: 'הושלם',
      status_label_key: ANNUAL_DOC_STATUS_LABEL_KEY.completed,
      row_style: 'success',
      receipt_hint_key: null,
    };
  }
  if (received && !hasFile) {
    return {
      status: 'checked_only',
      status_label_he: 'סומן — חסר קובץ',
      status_label_key: ANNUAL_DOC_STATUS_LABEL_KEY.checked_only,
      row_style: 'warning',
      receipt_hint_key: null,
    };
  }
  if (!received && hasFile) {
    return {
      status: 'attached_only',
      status_label_he: 'קובץ מצורף — לא סומן כהתקבל',
      status_label_key: ANNUAL_DOC_STATUS_LABEL_KEY.attached_only,
      row_style: 'neutral',
      receipt_hint_key: 'clientOperations.annual.fileAttachedNotMarked',
    };
  }
  return {
    status: 'missing',
    status_label_he: 'חסר',
    status_label_key: ANNUAL_DOC_STATUS_LABEL_KEY.missing,
    row_style: 'neutral',
    receipt_hint_key: null,
  };
}

function annualDocumentNameKey(sourceType: string, systemKey: string | null): string | undefined {
  if (sourceType === 'custom' || !systemKey) return undefined;
  return ANNUAL_DOCUMENT_LABEL_KEY[systemKey];
}

function toAnnualDocumentRowDto(
  raw: {
    id: string;
    source_type: string;
    system_key: string | null;
    document_name_he: string;
    description_he: string | null;
    required: boolean | null;
    received: boolean;
    row_note: string | null;
    file_asset_id: string | null;
  },
  fileMetaById: Map<string, AnnualFileAssetMeta>,
  canEdit: boolean,
  scope: AnnualTabScope = 'annual_report',
): AnnualDocumentRowDto {
  const capitalPres =
    scope === 'capital_declaration'
      ? computeCapitalDocumentRowPresentation(Boolean(raw.received), raw.file_asset_id)
      : null;
  const pres = capitalPres ?? computeDocumentRowPresentation(Boolean(raw.received), raw.file_asset_id);
  const fid = raw.file_asset_id ? String(raw.file_asset_id) : null;
  return {
    row_id: String(raw.id),
    source_type: raw.source_type === 'custom' ? 'custom' : 'system',
    system_key: raw.system_key ? String(raw.system_key) : null,
    code: raw.system_key ? String(raw.system_key) : null,
    label_he: String(raw.document_name_he ?? ''),
    description_he: raw.description_he ?? null,
    description_key: raw.system_key ? ANNUAL_DOCUMENT_DESCRIPTION_KEY[String(raw.system_key)] : undefined,
    required: annualCatalogRowRequired({
      source_type: raw.source_type === 'custom' ? 'custom' : 'system',
      system_key: raw.system_key,
      persisted_required: raw.required,
    }),
    document_name_he: String(raw.document_name_he ?? ''),
    document_name_key: annualDocumentNameKey(raw.source_type === 'custom' ? 'custom' : 'system', raw.system_key),
    received: Boolean(raw.received),
    row_note: raw.row_note ?? null,
    status: pres.status,
    status_label_he: pres.status_label_he,
    status_label_key: pres.status_label_key,
    row_style: pres.row_style,
    receipt_mark: capitalPres?.receipt_mark ?? 'none',
    receipt_hint_key: capitalPres?.receipt_hint_key ?? pres.receipt_hint_key ?? null,
    show_missing_badge: capitalPres?.show_missing_badge ?? false,
    badge_class: annualDocumentRowBadgeClass({
      tab_scope: scope,
      status: pres.status,
      receipt_mark: capitalPres?.receipt_mark ?? 'none',
      show_missing_badge: capitalPres?.show_missing_badge ?? false,
    }),
    file: {
      state: fid ? 'attached' : 'none',
      file_asset_id: fid,
      file_name: fid ? fileMetaById.get(fid)?.file_name ?? null : null,
    },
    actions: {
      can_toggle_received: canEdit,
      can_attach_file: canEdit,
      can_remove_file: canEdit && Boolean(fid),
      can_edit_row_note: canEdit,
      can_rename_document: canEdit && raw.source_type === 'custom',
      can_remove_row: canEdit && raw.source_type === 'custom',
    },
  };
}

function projectCatalogDocumentRow(input: {
  scope: AnnualTabScope;
  template: { system_key: string; document_name_he: string; description_he: string | null; required: boolean };
  canEdit: boolean;
  taxYear?: number | null;
}): AnnualDocumentRowDto {
  const capitalMissing =
    input.scope === 'capital_declaration' ? computeCapitalDocumentRowPresentation(false, null) : null;
  const missing = capitalMissing ?? computeDocumentRowPresentation(false, null);
  return {
    row_id: buildAnnualCatalogRowId({
      scope: input.scope,
      systemKey: input.template.system_key,
      taxYear: input.taxYear ?? null,
    }),
    source_type: 'system',
    system_key: input.template.system_key,
    code: input.template.system_key,
    label_he: input.template.document_name_he,
    description_he: input.template.description_he,
    description_key: ANNUAL_DOCUMENT_DESCRIPTION_KEY[input.template.system_key],
    required: input.template.required,
    document_name_he: input.template.document_name_he,
    document_name_key: annualDocumentNameKey('system', input.template.system_key),
    received: false,
    row_note: null,
    status: missing.status,
    status_label_he: missing.status_label_he,
    status_label_key: missing.status_label_key,
    row_style: missing.row_style,
    receipt_mark: capitalMissing?.receipt_mark ?? 'none',
    receipt_hint_key: capitalMissing?.receipt_hint_key ?? missing.receipt_hint_key ?? null,
    show_missing_badge: capitalMissing?.show_missing_badge ?? false,
    badge_class: annualDocumentRowBadgeClass({
      tab_scope: input.scope,
      status: missing.status,
      receipt_mark: capitalMissing?.receipt_mark ?? 'none',
      show_missing_badge: capitalMissing?.show_missing_badge ?? false,
    }),
    file: { state: 'none', file_asset_id: null, file_name: null },
    actions: {
      can_toggle_received: input.canEdit,
      can_attach_file: input.canEdit,
      can_remove_file: false,
      can_edit_row_note: input.canEdit,
      can_rename_document: false,
      can_remove_row: false,
    },
  };
}

function mergeScopeCatalogRows(input: {
  scope: AnnualTabScope;
  persisted: AnnualDocumentRowDto[];
  canEdit: boolean;
  taxYear?: number | null;
}): AnnualDocumentRowDto[] {
  return mergeRequiredCatalogRows({
    templates: systemTemplatesForScope(input.scope),
    persisted: input.persisted,
    projectMissing: (systemKey) => {
      const template = systemTemplatesForScope(input.scope).find((row) => row.system_key === systemKey);
      if (!template) {
        return projectCatalogDocumentRow({
          scope: input.scope,
          template: { system_key: systemKey, document_name_he: systemKey, description_he: null, required: true },
          canEdit: input.canEdit,
          taxYear: input.taxYear,
        });
      }
      return projectCatalogDocumentRow({
        scope: input.scope,
        template,
        canEdit: input.canEdit,
        taxYear: input.taxYear,
      });
    },
  });
}

function scopeAnnualDocumentRows(
  rows: AnnualDocumentRowDto[],
  scope: AnnualTabScope,
  scoped: boolean,
): AnnualDocumentRowDto[] {
  const allowedSystemKeys = new Set(systemTemplatesForScope(scope).map((t) => t.system_key));
  return scoped
    ? rows
    : rows.filter((r) => (r.source_type === 'custom' ? true : Boolean(r.system_key && allowedSystemKeys.has(r.system_key))));
}

const ANNUAL_DOCUMENTS_SUMMARY_LABELS = {
  total_label_he: 'סה״כ מסמכים',
  total_label_key: 'clientOperations.annual.totalDocuments',
  received_label_he: 'התקבלו',
  received_label_key: 'clientOperations.annual.receivedCount',
  unreceived_label_he: 'לא התקבלו',
  unreceived_label_key: 'clientOperations.annual.unreceivedCount',
  missing_label_he: 'חסרים חובה',
  missing_label_key: 'clientOperations.annual.missingRequired',
  updated_label_he: 'עודכן לאחרונה',
  updated_label_key: 'clientOperations.fees.lastUpdated',
} as const;

function buildAnnualDocumentsTable(
  scope: AnnualTabScope,
  rows: AnnualDocumentRowDto[],
  canEdit: boolean,
  updatedDisplayHe: string,
): AnnualTabResponse['documents_table'] {
  return {
    card_title_he: scope === 'capital_declaration' ? 'רשימת מסמכים להצהרת הון' : 'רשימת מסמכים לדוח שנתי',
    card_title_key:
      scope === 'capital_declaration' ? 'clientOperations.annual.capitalDocumentsList' : 'clientOperations.annual.documentsList',
    empty_state_key: 'clientOperations.annual.emptyDocuments',
    column_headers_he: ['התקבל', 'שם מסמך', 'קובץ', 'סטטוס', 'הערת שורה'],
    column_header_keys: ANNUAL_DOC_COLUMN_HEADER_KEYS,
    empty_state_he: 'אין שורות מסמכים',
    add_custom_label_he: 'הוסף מסמך',
    add_custom_label_key: 'clientOperations.annual.addDocument',
    add_custom_enabled: canEdit,
    summary: {
        ...ANNUAL_DOCUMENTS_SUMMARY_LABELS,
        ...annualDocumentSummaryCounts(rows, scope),
        updated_display_he: updatedDisplayHe,
      },
    rows,
  };
}

function buildAnnualYearView(input: {
  board: AnnualFilingYearBoardItem;
  flags: AnnualYearPresentationFlags;
  rows: AnnualDocumentRowDto[];
  scope: AnnualTabScope;
  canEdit: boolean;
  updatedDisplayHe: string;
  serverNow: Date;
}): AnnualYearViewDto {
  const yearCanEdit = input.canEdit && !input.flags.filed;
  const rows = input.rows.map((row) => ({
    ...row,
    actions: {
      can_toggle_received: yearCanEdit && row.actions.can_toggle_received,
      can_attach_file: yearCanEdit && row.actions.can_attach_file,
      can_remove_file: yearCanEdit && row.actions.can_remove_file,
      can_edit_row_note: yearCanEdit && row.actions.can_edit_row_note,
      can_rename_document: yearCanEdit && row.actions.can_rename_document,
      can_remove_row: yearCanEdit && row.actions.can_remove_row,
    },
  }));
  const control = buildAnnualControlState(rows, input.serverNow);
  return {
    tax_year: input.board.tax_year,
    is_current: input.board.is_current,
    is_working: input.board.is_working,
    can_select: input.flags.can_select,
    filing_status: input.board.filing_status,
    filing_tone: input.flags.filing_tone,
    document_readiness: control.status,
    status: control.status,
    missing_documents: control.missing_documents,
    completion_percent: control.completion_percent,
    deadline_info: control.deadline_info,
    visibility: {
      show_working_checklist: input.flags.show_working_checklist,
      show_missing_as_active_problem: input.flags.show_missing_as_active_problem,
      show_filed_confirmation: input.flags.show_filed_confirmation,
      show_document_readiness: input.flags.show_document_readiness,
      show_deadline: input.flags.show_deadline,
      show_documents_year_heading: input.flags.show_documents_year_heading,
    },
    documents_year_heading: input.flags.show_documents_year_heading
      ? {
          visible: true,
          label_key: input.flags.documents_year_heading_label_key,
          tax_year: input.flags.tax_year,
        }
      : null,
    filed_confirmation: input.flags.show_filed_confirmation
      ? {
          label_key: input.flags.filed_confirmation_label_key,
          submitted_on: input.flags.submitted_on,
          archive_folder_key: input.flags.archive_folder_key,
          open_archive_label_key: input.flags.open_archive_label_key,
        }
      : null,
    documents_table: buildAnnualDocumentsTable(input.scope, rows, yearCanEdit, input.updatedDisplayHe),
    allowed_actions: {
      can_select: input.flags.can_select,
      can_edit_checklist: yearCanEdit,
    },
  };
}

function submissionStatusLabelHe(code: string): string {
  const c = String(code ?? '').trim();
  if (c === 'submitted') return 'הוגש';
  if (c === 'late') return 'באיחור';
  if (c === 'extension') return 'בהארכה';
  if (c === 'draft') return 'טיוטה';
  return c || '—';
}

/** הפרש ימים בלוח שנה (UTC, YYYY-MM-DD) — toYmd מינוס fromYmd */
function calendarDaysDiffUtc(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T12:00:00.000Z`).getTime();
  const b = new Date(`${toYmd}T12:00:00.000Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** TEMPORARY_COUNTRY_PACK_PENDING: May 31 UTC from server clock until Country Pack owns the legal due date. */
function buildAnnualDeadlineInfo(serverNow: Date): AnnualDeadlineInfoDto {
  const year = serverNow.getUTCFullYear();
  const due_date = `${year}-05-31`;
  const today = serverNow.toISOString().slice(0, 10);
  const days_left = calendarDaysDiffUtc(today, due_date);
  const is_overdue = today > due_date;
  const label_he = is_overdue ? 'באיחור' : `נותרו ${days_left} ימים להגשה`;
  return { due_date, days_left, is_overdue, label_he };
}

function buildAnnualControlState(
  rows: AnnualDocumentRowDto[],
  serverNow: Date
): {
  status: AnnualControlStatusDto;
  missing_documents: string[];
  completion_percent: number;
  deadline_info: AnnualDeadlineInfoDto;
  risk_indicator: { label_he: string; label_key?: string };
  missing_documents_section_title_he: string;
} {
  const requiredRows = rows.filter((r) => r.required !== false);
  const total_required = requiredRows.length;
  const completed_count = requiredRows.filter((r) => r.status === 'completed').length;
  const missing_documents = requiredRows.filter((r) => r.status !== 'completed').map((r) => r.document_name_he);
  const readiness = annualReadinessFromCounts({ total: total_required, completed: completed_count });
  const completion_percent = readiness.completion_percent;

  const deadline_info = buildAnnualDeadlineInfo(serverNow);
  const all_complete = readiness.all_complete;
  const has_missing = !all_complete;

  let status: AnnualControlStatusDto;
  let risk_label_he: string;

  if (!has_missing) {
    status = {
      code: 'ready',
      label_he: 'מוכן להגשה',
      label_key: ANNUAL_CONTROL_STATUS_LABEL_KEY.ready,
      color: 'green',
    };
    risk_label_he = 'ללא סיכון';
  } else if (deadline_info.is_overdue || deadline_info.days_left <= 7) {
    status = {
      code: 'attention',
      label_he: 'נדרש טיפול דחוף',
      label_key: ANNUAL_CONTROL_STATUS_LABEL_KEY.attention,
      color: 'red',
    };
    risk_label_he = 'סיכון גבוה';
  } else {
    status = {
      code: 'missing_docs',
      label_he: 'חסרים מסמכים',
      label_key: ANNUAL_CONTROL_STATUS_LABEL_KEY.missing_docs,
      color: 'yellow',
    };
    risk_label_he = 'סיכון בינוני';
  }

  return {
    status,
    missing_documents,
    completion_percent,
    deadline_info,
    risk_indicator: {
      label_he: risk_label_he,
      label_key:
        risk_label_he === 'ללא סיכון'
          ? 'clientOperations.annual.riskNone'
          : risk_label_he === 'סיכון גבוה'
            ? 'clientOperations.annual.riskHigh'
            : 'clientOperations.annual.riskMedium',
    },
    missing_documents_section_title_he: 'חסרים מסמכים',
  };
}

function capitalWorkingControlFromFolders(
  rows: AnnualDocumentRowDto[],
  folders: CapitalRequirementFolder[],
  today = new Date(),
) {
  const openFolder = folders.find((folder) => folder.status === 'open') ?? null;
  const lastFiled =
    [...folders]
      .filter((folder) => folder.filed)
      .sort((a, b) => b.sequence_no - a.sequence_no)[0] ?? null;
  return buildCapitalWorkingControlState({
    assignedDueDate: openFolder?.operational_target_date ?? null,
    todayYmd: today.toISOString().slice(0, 10),
    rows,
    lastFiledSubmittedOn: lastFiled?.submitted_on ?? null,
  });
}

function withCapitalControlRows(
  rows: AnnualDocumentRowDto[],
  control: ReturnType<typeof buildCapitalWorkingControlState>,
): AnnualDocumentRowDto[] {
  return applyCapitalDocumentControlPresentation(rows, control.phase === 'assigned_open');
}

function buildCapitalWorkspacePanels(input: {
  control: ReturnType<typeof buildCapitalWorkingControlState>;
  folders: CapitalRequirementFolder[];
  canEdit: boolean;
}): NonNullable<AnnualTabResponse['capital_workspace']> {
  return {
    working_panel: {
      title_key: 'clientOperations.annual.readyForNewCapital',
      date_field_label_key: 'clientOperations.annual.assignCapitalDueDate',
      assigned_due_date: input.control.assigned_due_date,
      can_assign_due_date: input.canEdit,
      operational_period_key: currentUtcOperationalPeriodKey(),
    },
    history_panel: {
      title_key: 'clientOperations.annual.capitalHistory',
      empty_state_key: 'clientOperations.annual.capitalHistoryEmpty',
      entries: buildCapitalHistoryEntries(input.folders),
    },
  };
}

function buildCapitalFallbackReadModel(
  canEdit: boolean,
  folders: CapitalRequirementFolder[] = [],
): AnnualTabResponse {
  const rawRows = mergeScopeCatalogRows({
    scope: 'capital_declaration',
    persisted: [],
    canEdit,
  });
  const control = capitalWorkingControlFromFolders(rawRows, folders);
  const rows = withCapitalControlRows(rawRows, control);
  return {
    tab_key: 'capital_declaration',
    tab_title_he: 'הצהרת הון',
    title_key: ANNUAL_TAB_TITLE_KEY.capital_declaration,
    read_model_version: 1,
    permissions: { can_view: true, can_edit: canEdit },
    status: control.status,
    missing_documents: control.missing_documents,
    completion_percent: control.completion_percent,
    deadline_info: control.deadline_info,
    control_block: {
      days_left_caption_he: 'ימים נותרו להגשה',
      progress_caption_he: 'התקבלו / סה״כ מסמכים',
      progress_received_total_he: `${rows.filter((row) => row.received).length} / ${rows.length}`,
    },
    risk_indicator: control.risk_indicator,
    missing_documents_section_title_he: 'חסרים מסמכים',
    missing_documents_section_title_key: 'clientOperations.annual.missingDocuments',
    status_card_title_he: 'סטטוס הצהרת הון',
    meta: {
      updated_last_label_he: 'עודכן לאחרונה:',
      updated_last_display_he: '—',
      updated_by_label_he: 'מאת:',
      updated_by_display_he: '—',
    },
    visibility: control.visibility,
    assigned_due_date: control.assigned_due_date,
    actual_submitted_on: control.actual_submitted_on,
    filed_confirmation: control.filed_confirmation,
    documents_table: {
      card_title_he: 'רשימת מסמכים להצהרת הון',
      column_headers_he: ['התקבל', 'שם מסמך', 'קובץ', 'סטטוס', 'הערת שורה'],
      column_header_keys: ANNUAL_DOC_COLUMN_HEADER_KEYS,
      empty_state_he: 'אין שורות מסמכים',
      empty_state_key: 'clientOperations.annual.emptyDocuments',
      add_custom_label_he: 'הוסף מסמך',
      add_custom_label_key: 'clientOperations.annual.addDocument',
      add_custom_enabled: canEdit,
      summary: {
        ...ANNUAL_DOCUMENTS_SUMMARY_LABELS,
        ...annualDocumentSummaryCounts(rows, 'capital_declaration'),
        updated_display_he: '—',
      },
      rows,
    },
    submissions_table: {
      card_title_he: 'תאריכי הגשת דוחות שנתיים קודמים',
      column_headers_he: ['שנת מס', 'תאריך הגשה', 'סטטוס', 'דוח', 'פעולות'],
      column_header_keys: ANNUAL_SUB_COLUMN_HEADER_KEYS,
      empty_state_he: 'אין רשומות',
      empty_state_key: 'clientOperations.annual.emptyRecords',
      add_row_label_he: 'הוסף תאריך הגשה',
      add_row_label_key: 'clientOperations.annual.addSubmissionDate',
      add_row_enabled: canEdit,
      rows: [],
    },
    notes_card: {
      card_title_he: 'הערות',
      card_title_key: 'clientOperations.annual.notesCard',
      notes: null,
      placeholder_he: 'הערות כלליות להצהרת הון…',
      placeholder_key: 'clientOperations.annual.capitalNotesPlaceholder',
      save_label_he: 'שמירת הערות',
      save_label_key: 'clientOperations.annual.saveNotes',
      edit_enabled: canEdit,
    },
    workspace_actions: [
      { action_key: 'upload_document', label_he: 'הוסף מסמך', label_key: 'clientOperations.annual.addDocument', enabled: canEdit },
      { action_key: 'copy_previous', label_he: 'העתק הצהרת הון קודמת', label_key: 'clientOperations.annual.copyPreviousCapital', enabled: false },
    ],
    file_open_path_template: `/m/client-operations/clients/{clientId}/annual/files/{fileAssetId}/open`,
    current_tax_year: resolveCurrentAnnualTaxYear(),
    working_tax_year: resolveCurrentAnnualTaxYear(),
    document_readiness: control.status,
    filing_status: control.filing_status,
    filing_years: [],
    older_tax_years: [],
    older_tax_year_select: {
      visible: false,
      can_select: false,
      label_key: 'clientOperations.annual.olderTaxYear',
      placeholder_key: 'clientOperations.annual.selectOlderTaxYear',
    },
    documents_year_heading_label_key: 'clientOperations.annual.documentsForTaxYear',
    year_views: [],
    year_folders: [],
    capital_folders: folders,
    capital_workspace: buildCapitalWorkspacePanels({ control, folders, canEdit }),
    client_document_list: emptyAnnualClientDocumentListSection(
      canEdit,
      rows as unknown as Array<Record<string, unknown>>,
      'capital_declaration',
    ),
  };
}

function buildAnnualFallbackReadModel(canEdit: boolean): AnnualTabResponse {
  const currentTaxYear = resolveCurrentAnnualTaxYear();
  const filing_years = buildAnnualFilingYearBoard({
    currentTaxYear,
    workingTaxYear: currentTaxYear,
    canEdit,
    submissions: [],
  });
  const older_tax_years = buildAnnualOlderTaxYearOptions({
    currentTaxYear,
    workingTaxYear: currentTaxYear,
    canEdit,
    boardYears: filing_years.map((row) => row.tax_year),
  });
  const serverNow = new Date();
  const year_views = filing_years.flatMap((board) => {
    const flags = buildAnnualYearPresentationFlags({
      tax_year: board.tax_year,
      filed: board.filed,
      submitted_on: board.submitted_on,
      canEdit,
    });
    if (!flags) return [];
    const rows = mergeScopeCatalogRows({
      scope: 'annual_report',
      persisted: [],
      canEdit: canEdit && !flags.filed,
      taxYear: board.tax_year,
    });
    return [
      buildAnnualYearView({
        board,
        flags,
        rows,
        scope: 'annual_report',
        canEdit,
        updatedDisplayHe: '—',
        serverNow,
      }),
    ];
  });
  const workingView = year_views.find((view) => view.is_working) ?? year_views[0] ?? null;
  const workingRows = workingView?.documents_table.rows ?? mergeScopeCatalogRows({
    scope: 'annual_report',
    persisted: [],
    canEdit,
    taxYear: currentTaxYear,
  });
  const control = workingView
    ? {
        status: workingView.status,
        missing_documents: workingView.missing_documents,
        completion_percent: workingView.completion_percent,
        deadline_info: workingView.deadline_info,
        risk_indicator: {
          label_he: workingView.status.color === 'green' ? 'ללא סיכון' : workingView.status.color === 'red' ? 'סיכון גבוה' : 'סיכון בינוני',
          label_key:
            workingView.status.color === 'green'
              ? 'clientOperations.annual.riskNone'
              : workingView.status.color === 'red'
                ? 'clientOperations.annual.riskHigh'
                : 'clientOperations.annual.riskMedium',
        },
        missing_documents_section_title_he: 'חסרים מסמכים',
      }
    : buildAnnualControlState(workingRows, serverNow);
  return {
    tab_key: 'annual_report',
    tab_title_he: 'דוח שנתי',
    title_key: ANNUAL_TAB_TITLE_KEY.annual_report,
    read_model_version: 1,
    permissions: { can_view: true, can_edit: canEdit },
    status: control.status,
    missing_documents: control.missing_documents,
    completion_percent: control.completion_percent,
    deadline_info: control.deadline_info,
    control_block: {
      days_left_caption_he: 'ימים נותרו להגשה',
      progress_caption_he: 'התקבלו / סה״כ מסמכים',
      progress_received_total_he: `0 / ${workingRows.length}`,
    },
    risk_indicator: control.risk_indicator,
    missing_documents_section_title_he: control.missing_documents_section_title_he,
    missing_documents_section_title_key: 'clientOperations.annual.missingDocuments',
    status_card_title_he: 'סטטוס דוח שנתי',
    status_card_title_key: 'clientOperations.annual.statusCard',
    meta: {
      updated_last_label_he: 'עודכן לאחרונה:',
      updated_last_display_he: '—',
      updated_by_label_he: 'מאת:',
      updated_by_display_he: '—',
    },
    visibility: { show_documents: true, show_submissions: true, show_notes: true },
    documents_table: buildAnnualDocumentsTable('annual_report', workingRows, canEdit, '—'),
    submissions_table: {
      card_title_he: 'תאריכי הגשת דוחות שנתיים קודמים',
      column_headers_he: ['שנת מס', 'תאריך הגשה', 'סטטוס', 'דוח', 'פעולות'],
      column_header_keys: ANNUAL_SUB_COLUMN_HEADER_KEYS,
      empty_state_he: 'אין רשומות',
      empty_state_key: 'clientOperations.annual.emptyRecords',
      add_row_label_he: 'הוסף תאריך הגשה',
      add_row_label_key: 'clientOperations.annual.addSubmissionDate',
      add_row_enabled: canEdit,
      rows: [],
    },
    notes_card: {
      card_title_he: 'הערות',
      card_title_key: 'clientOperations.annual.notesCard',
      notes: null,
      placeholder_he: 'הערות כלליות לדוח השנתי…',
      placeholder_key: 'clientOperations.annual.notesPlaceholder',
      save_label_he: 'שמירת הערות',
      save_label_key: 'clientOperations.annual.saveNotes',
      edit_enabled: canEdit,
    },
    workspace_actions: [
      { action_key: 'upload_document', label_he: 'הוסף מסמך', label_key: 'clientOperations.annual.addDocument', enabled: canEdit },
    ],
    file_open_path_template: `/m/client-operations/clients/{clientId}/annual/files/{fileAssetId}/open`,
    current_tax_year: currentTaxYear,
    working_tax_year: currentTaxYear,
    document_readiness: control.status,
    filing_status: workingView?.filing_status ?? {
      filed: false,
      code: 'not_filed',
      label_key: 'clientOperations.annual.notFiledStatus',
      submitted_on: null,
    },
    filing_years,
    older_tax_years,
    older_tax_year_select: {
      visible: older_tax_years.length > 0,
      can_select: canEdit && older_tax_years.some((row) => row.can_select),
      label_key: 'clientOperations.annual.olderTaxYear',
      placeholder_key: 'clientOperations.annual.selectOlderTaxYear',
    },
    documents_year_heading_label_key: 'clientOperations.annual.documentsForTaxYear',
    year_views,
    year_folders: [],
    capital_folders: [],
  };
}

function asTabLinkedFile(input: {
  file_asset_id: string;
  file_name: string | null;
  source_kind: AnnualCapitalLinkedFile['source_kind'];
  mime_type?: string | null;
  uploaded_on?: string | null;
}): AnnualCapitalLinkedFile {
  const canOpen = true;
  return {
    file_asset_id: input.file_asset_id,
    file_name: input.file_name,
    source_kind: input.source_kind,
    source_kind_label_key: linkedFileKindLabelKey(input.source_kind),
    can_open: canOpen,
    uploaded_on: isoDateOnly(input.uploaded_on ?? null),
    type_label: fileTypeLabelFromMeta({ file_name: input.file_name, mime_type: input.mime_type ?? null }),
    actions: { can_open: canOpen, can_preview: canOpen },
  };
}

type AnnualFileAssetMeta = { file_name: string | null; mime_type: string | null; created_at: string | null };

export type AnnualTabReadShare = {
  submissionLinkedFilesPromise?: Promise<{
    files: Map<string, AnnualCapitalLinkedFile[]>;
    extraMeta: Map<string, AnnualFileAssetMeta>;
  }>;
  capitalFoldersPromise?: Promise<CapitalRequirementFolder[]>;
  clientEmailPromise?: Promise<string | null>;
  docflowThreadsPromise?: Promise<Array<{ thread_id: string; label: string }>>;
};

/** Start share queries that are not in 245 bags so they overlap case_workspace_facts. */
export function primeAnnualCapitalShare(orgId: string, clientId: string, share: AnnualTabReadShare): void {
  if (!share.submissionLinkedFilesPromise) {
    share.submissionLinkedFilesPromise = fetchSubmissionLinkedFiles({
      orgId,
      clientId,
      submissionIds: null,
      fileMetaById: new Map(),
    });
  }
  if (!share.capitalFoldersPromise) {
    share.capitalFoldersPromise = loadCapitalRequirementFoldersForClient({ orgId, clientId });
  }
  if (!share.clientEmailPromise) {
    share.clientEmailPromise = loadClientEmail(orgId, clientId);
  }
  if (!share.docflowThreadsPromise) {
    share.docflowThreadsPromise = loadDocflowThreads(orgId, clientId);
  }
}

function fileMetaByIdFromAssets(
  assets: Array<{ id: string; file_name: string | null; mime_type?: string | null; created_at?: string | null }> | null | undefined,
): Map<string, AnnualFileAssetMeta> {
  const out = new Map<string, AnnualFileAssetMeta>();
  for (const asset of assets ?? []) {
    out.set(String(asset.id), {
      file_name: asset.file_name ?? null,
      mime_type: asset.mime_type ?? null,
      created_at: asset.created_at ?? null,
    });
  }
  return out;
}

async function loadSharedCapitalFolders(
  share: AnnualTabReadShare | undefined,
  input: { orgId: string; clientId: string },
): Promise<CapitalRequirementFolder[]> {
  if (!share) return loadCapitalRequirementFoldersForClient(input);
  if (!share.capitalFoldersPromise) {
    share.capitalFoldersPromise = loadCapitalRequirementFoldersForClient(input);
  }
  return share.capitalFoldersPromise;
}

async function fetchSubmissionLinkedFiles(input: {
  orgId: string;
  clientId: string;
  submissionIds: string[] | null;
  fileMetaById: Map<string, AnnualFileAssetMeta>;
}): Promise<{
  files: Map<string, AnnualCapitalLinkedFile[]>;
  extraMeta: Map<string, AnnualFileAssetMeta>;
}> {
  const out = new Map<string, AnnualCapitalLinkedFile[]>();
  const extraMeta = new Map<string, AnnualFileAssetMeta>();
  if (input.submissionIds && input.submissionIds.length === 0) return { files: out, extraMeta };
  let query = supabaseAdmin
    .from('client_annual_submission_files')
    .select('submission_id, file_asset_id, source_kind')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId);
  if (input.submissionIds) query = query.in('submission_id', input.submissionIds);
  const { data, error } = await query;
  if (error && (isSupabaseMissingTableError(error) || /client_annual_submission_files/i.test(error.message ?? ''))) {
    return { files: out, extraMeta };
  }
  if (error) throw annualDbError('Failed to load submission files', error);
  const extraIds = [
    ...new Set(
      ((data ?? []) as Array<{ file_asset_id: string }>)
        .map((row) => String(row.file_asset_id))
        .filter((id) => id && !input.fileMetaById.has(id)),
    ),
  ];
  if (extraIds.length) {
    const { data: assets } = await supabaseAdmin
      .from('file_assets')
      .select('id, file_name, mime_type, created_at')
      .eq('organization_id', input.orgId)
      .in('id', extraIds);
    for (const [id, meta] of fileMetaByIdFromAssets(
      assets as Array<{ id: string; file_name: string | null; mime_type?: string | null; created_at?: string | null }>,
    )) {
      input.fileMetaById.set(id, meta);
      extraMeta.set(id, meta);
    }
  }
  for (const raw of data ?? []) {
    const row = raw as { submission_id: string; file_asset_id: string; source_kind: string };
    const submissionId = String(row.submission_id);
    const fileAssetId = String(row.file_asset_id);
    const kind =
      row.source_kind === 'form_1301' || row.source_kind === 'additional' || row.source_kind === 'checklist'
        ? row.source_kind
        : 'additional';
    const list = out.get(submissionId) ?? [];
    if (list.some((file) => file.file_asset_id === fileAssetId)) continue;
    const meta = input.fileMetaById.get(fileAssetId);
    list.push(
      asTabLinkedFile({
        file_asset_id: fileAssetId,
        file_name: meta?.file_name ?? null,
        source_kind: kind,
        mime_type: meta?.mime_type ?? null,
        uploaded_on: meta?.created_at ?? null,
      }),
    );
    out.set(submissionId, list);
  }
  return { files: out, extraMeta };
}

async function loadSubmissionLinkedFiles(input: {
  orgId: string;
  clientId: string;
  submissionIds: string[];
  fileMetaById: Map<string, AnnualFileAssetMeta>;
  share?: AnnualTabReadShare;
}): Promise<Map<string, AnnualCapitalLinkedFile[]>> {
  if (input.share) {
    if (!input.share.submissionLinkedFilesPromise) {
      input.share.submissionLinkedFilesPromise = fetchSubmissionLinkedFiles({
        orgId: input.orgId,
        clientId: input.clientId,
        submissionIds: null,
        fileMetaById: input.fileMetaById,
      });
    }
    const loaded = await input.share.submissionLinkedFilesPromise;
    for (const [id, meta] of loaded.extraMeta) {
      if (!input.fileMetaById.has(id)) input.fileMetaById.set(id, meta);
    }
    if (!input.submissionIds.length) return loaded.files;
    const out = new Map<string, AnnualCapitalLinkedFile[]>();
    for (const id of input.submissionIds) {
      const list = loaded.files.get(id);
      if (list) out.set(id, list);
    }
    return out;
  }
  const loaded = await fetchSubmissionLinkedFiles({
    orgId: input.orgId,
    clientId: input.clientId,
    submissionIds: input.submissionIds,
    fileMetaById: input.fileMetaById,
  });
  return loaded.files;
}

async function loadCapitalFolderInstances(input: {
  orgId: string;
  clientId: string;
}): Promise<
  Array<{
    id: string;
    sequence_no: number;
    status: string;
    operational_target_date: string | null;
  }>
> {
  let { data, error } = await supabaseAdmin
    .from('client_capital_declaration_instances')
    .select('id, sequence_no, status, operational_target_date, opened_at')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .in('status', ['open', 'completed'])
    .order('sequence_no', { ascending: true })
    .order('id', { ascending: true });
  if (error && isSupabaseMissingColumnError(error, 'sequence_no')) {
    const retry = await supabaseAdmin
      .from('client_capital_declaration_instances')
      .select('id, status, operational_target_date, opened_at')
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .in('status', ['open', 'completed'])
      .order('opened_at', { ascending: true })
      .order('id', { ascending: true });
    if (retry.error) throw annualDbError('Failed to load capital declaration folders', retry.error);
    return (
      (retry.data ?? []) as Array<{
        id: string;
        status: string;
        operational_target_date: string | null;
      }>
    ).map((row, index) => ({
      id: String(row.id),
      sequence_no: index + 1,
      status: String(row.status),
      operational_target_date: row.operational_target_date ? String(row.operational_target_date).slice(0, 10) : null,
    }));
  }
  if (error) throw annualDbError('Failed to load capital declaration folders', error);
  return (
    (data ?? []) as Array<{
      id: string;
      sequence_no?: number | null;
      status: string;
      operational_target_date: string | null;
    }>
  ).map((row) => ({
    id: String(row.id),
    sequence_no: Number(row.sequence_no ?? 0) || 1,
    status: String(row.status),
    operational_target_date: row.operational_target_date ? String(row.operational_target_date).slice(0, 10) : null,
  }));
}

/** GET-safe: existing instances only. Does not seed a profile or create instances. */
async function loadCapitalRequirementFoldersForClient(input: {
  orgId: string;
  clientId: string;
}): Promise<CapitalRequirementFolder[]> {
  const instances = await loadCapitalFolderInstances(input);
  if (instances.length === 0) return [];
  const submittedOnByInstance = new Map<string, string>();
  const filesByInstance = new Map<string, AnnualCapitalLinkedFile[]>();
  const { data: capSubs, error: capSubErr } = await supabaseAdmin
    .from('client_annual_submission_rows')
    .select('id, capital_declaration_instance_id, submitted_on, file_asset_id')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', 'capital_declaration');
  if (!(capSubErr && isSupabaseMissingColumnError(capSubErr, 'capital_declaration_instance_id'))) {
    if (capSubErr) throw annualDbError('Failed to load capital submission links', capSubErr);
    const fileMetaById = new Map<string, AnnualFileAssetMeta>();
    const submissionIds: string[] = [];
    const instanceBySubmission = new Map<string, string>();
    for (const raw of capSubs ?? []) {
      const row = raw as {
        id: string;
        capital_declaration_instance_id: string | null;
        submitted_on: string | null;
        file_asset_id: string | null;
      };
      const instanceId = row.capital_declaration_instance_id ? String(row.capital_declaration_instance_id) : '';
      if (!instanceId) continue;
      const submissionId = String(row.id);
      if (row.submitted_on && !submittedOnByInstance.has(instanceId)) {
        submittedOnByInstance.set(instanceId, String(row.submitted_on).slice(0, 10));
      }
      submissionIds.push(submissionId);
      instanceBySubmission.set(submissionId, instanceId);
      if (row.file_asset_id) {
        const list = filesByInstance.get(instanceId) ?? [];
        list.push(
          asTabLinkedFile({
            file_asset_id: String(row.file_asset_id),
            file_name: null,
            source_kind: 'additional',
          }),
        );
        filesByInstance.set(instanceId, list);
      }
    }
    const linked = await loadSubmissionLinkedFiles({
      orgId: input.orgId,
      clientId: input.clientId,
      submissionIds,
      fileMetaById,
    });
    for (const [submissionId, files] of linked) {
      const instanceId = instanceBySubmission.get(submissionId);
      if (!instanceId) continue;
      const list = filesByInstance.get(instanceId) ?? [];
      for (const file of files) {
        if (list.some((existing) => existing.file_asset_id === file.file_asset_id)) continue;
        list.push(file);
      }
      filesByInstance.set(instanceId, list);
    }
    const extraIds = [
      ...new Set(
        [...filesByInstance.values()].flatMap((files) =>
          files.filter((file) => !file.file_name).map((file) => file.file_asset_id),
        ),
      ),
    ];
    if (extraIds.length) {
      const { data: assets } = await supabaseAdmin
        .from('file_assets')
        .select('id, file_name, mime_type, created_at')
        .eq('organization_id', input.orgId)
        .in('id', extraIds);
      for (const [id, meta] of fileMetaByIdFromAssets(
        assets as Array<{ id: string; file_name: string | null; mime_type?: string | null; created_at?: string | null }>,
      )) {
        fileMetaById.set(id, meta);
      }
      for (const [instanceId, files] of filesByInstance) {
        filesByInstance.set(
          instanceId,
          files.map((file) => {
            const meta = fileMetaById.get(file.file_asset_id);
            if (!meta) return file;
            return asTabLinkedFile({
              file_asset_id: file.file_asset_id,
              file_name: meta.file_name,
              source_kind: file.source_kind,
              mime_type: meta.mime_type,
              uploaded_on: meta.created_at,
            });
          }),
        );
      }
    }
  }
  return buildCapitalRequirementFolders({
    instances: instances.map((row) => ({
      id: row.id,
      sequence_no: row.sequence_no,
      status: row.status,
      operational_target_date: row.operational_target_date,
      submitted_on: submittedOnByInstance.get(row.id) ?? null,
      files: filesByInstance.get(row.id) ?? [],
    })),
  });
}

let annualBucketEnsured = false;
async function ensureAnnualBucket(): Promise<void> {
  if (annualBucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
  if (error && !error.message?.toLowerCase().includes('already exists')) {
    console.warn('[annual-report] bucket:', error.message);
  }
  annualBucketEnsured = true;
}

async function ensureProfile(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
  yearColumnSupported = false,
): Promise<{ id: string; read_model_version: number; working_tax_year: number | null }> {
  const scoped = await supportsAnnualScopeColumns();
  let existingQuery = yearColumnSupported
    ? supabaseAdmin
        .from('client_annual_report_profiles')
        .select('id, read_model_version, working_tax_year')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
    : supabaseAdmin
        .from('client_annual_report_profiles')
        .select('id, read_model_version')
        .eq('organization_id', orgId)
        .eq('client_id', clientId);
  if (scoped) existingQuery = existingQuery.eq('tab_scope', scope);
  const { data: existing } = await existingQuery.maybeSingle();
  if (existing) {
    const row = existing as unknown as {
      id: string;
      read_model_version?: number;
      working_tax_year?: number | null;
    };
    return {
      id: String(row.id),
      read_model_version: Number(row.read_model_version ?? 1),
      working_tax_year: yearColumnSupported ? parseAnnualWorkingTaxYear(row.working_tax_year) : null,
    };
  }
  const { data: ins, error } = await supabaseAdmin
    .from('client_annual_report_profiles')
    .insert({
      organization_id: orgId,
      client_id: clientId,
      ...(scoped ? { tab_scope: scope } : {}),
      notes: null,
      read_model_version: 1,
    })
    .select('id, read_model_version')
    .single();
  if (error && isSupabaseUniqueViolation(error)) {
    const raced = await loadAnnualProfile(orgId, clientId, scope, scoped);
    if (raced) return raced;
  }
  if (error || !ins) throw annualDbError('annual profile insert failed', error);
  return {
    id: String((ins as { id: string }).id),
    read_model_version: Number((ins as { read_model_version: number }).read_model_version ?? 1),
    working_tax_year: null,
  };
}

async function ensureSystemDocumentRows(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
  options?: {
    workingTaxYear?: number;
    yearColumnSupported?: boolean;
    onlyRequired?: boolean;
    onlySystemKey?: string;
  },
): Promise<void> {
  const scoped = await supportsAnnualScopeColumns();
  const yearColumnSupported = options?.yearColumnSupported ?? (await supportsAnnualDocumentTaxYearColumns());
  const yearScoped = Boolean(yearColumnSupported && scope === 'annual_report' && Number.isInteger(options?.workingTaxYear));
  const templates = systemTemplatesForScope(scope).filter((t) => {
    if (options?.onlySystemKey) return t.system_key === options.onlySystemKey;
    if (options?.onlyRequired) return t.required !== false;
    return true;
  });
  let existingQ = supabaseAdmin
    .from('client_annual_document_rows')
    .select('system_key')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('source_type', 'system');
  if (scoped) existingQ = existingQ.eq('tab_scope', scope);
  if (yearScoped) existingQ = existingQ.eq('tax_year', options!.workingTaxYear);
  const { data: existingRows, error: readErr } = await existingQ;
  if (readErr) throw new AppError(500, readErr.message ?? 'annual system rows read failed', 'SUPABASE_ERROR');
  const existingKeys = new Set(
    ((existingRows ?? []) as Array<{ system_key: string | null }>)
      .map((r) => (r.system_key ? String(r.system_key) : ''))
      .filter(Boolean)
  );
  const missing = templates.filter((t) => !existingKeys.has(t.system_key));
  if (!missing.length) return;
  const listCols = await supportsAnnualClientListColumns();
  const rows = missing.map((t) => ({
    organization_id: orgId,
    client_id: clientId,
    ...(scoped ? { tab_scope: scope } : {}),
    ...(yearScoped ? { tax_year: options!.workingTaxYear } : {}),
    source_type: 'system' as const,
    system_key: t.system_key,
    document_name_he: t.document_name_he,
    ...(scoped ? { description_he: t.description_he, required: t.required } : {}),
    ...(listCols
      ? {
          include_in_client_list: defaultIncludeInClientList({
            sourceType: 'system',
            tabScope: scope,
            required: t.required,
          }),
        }
      : {}),
    sort_order: t.sort_order,
    received: false,
    row_note: null,
    file_asset_id: null,
  }));
  const { error: insertErr } = await supabaseAdmin.from('client_annual_document_rows').insert(rows);
  if (insertErr && isSupabaseUniqueViolation(insertErr)) return;
  if (insertErr) throw annualDbError('annual system rows insert failed', insertErr);
}

async function loadProfileWorkingTaxYear(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
  scoped: boolean,
  yearColumnSupported: boolean,
): Promise<number | null> {
  if (!yearColumnSupported) return null;
  let q = supabaseAdmin
    .from('client_annual_report_profiles')
    .select('working_tax_year')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (scoped) q = q.eq('tab_scope', scope);
  const { data, error } = await q.maybeSingle();
  if (error && isSupabaseMissingColumnError(error, 'working_tax_year')) return null;
  if (error) throw annualDbError('annual working tax year read failed', error);
  return parseAnnualWorkingTaxYear((data as { working_tax_year?: number | null } | null)?.working_tax_year);
}

async function assertExpectedVersion(orgId: string, clientId: string, expected: number, scope: AnnualTabScope): Promise<void> {
  const scoped = await supportsAnnualScopeColumns();
  let q = supabaseAdmin
    .from('client_annual_report_profiles')
    .select('read_model_version')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (scoped) q = q.eq('tab_scope', scope);
  const { data: row, error } = await q.maybeSingle();
  if (error) throw annualDbError('annual version read failed', error);
  if (!row) throw conflict('הנתונים עודכנו; רענן ונסה שוב');
  const cur = Number((row as { read_model_version?: number }).read_model_version ?? 1);
  if (!Number.isFinite(expected) || expected !== cur) {
    throw conflict('הנתונים עודכנו; רענן ונסה שוב');
  }
}

async function bumpReadModelVersion(orgId: string, clientId: string, expected: number, userId: string, scope: AnnualTabScope): Promise<void> {
  const scoped = await supportsAnnualScopeColumns();
  let q = supabaseAdmin
    .from('client_annual_report_profiles')
    .update({
      read_model_version: expected + 1,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('read_model_version', expected);
  if (scoped) q = q.eq('tab_scope', scope);
  const { data: updated, error } = await q.select('id');
  if (error) throw annualDbError('version bump failed', error);
  if (!updated?.length) throw conflict('הנתונים עודכנו; רענן ונסה שוב');
}

async function auditAnnual(ctx: RequestContext, orgId: string, clientId: string, command: string, payload: Record<string, unknown>): Promise<void> {
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_annual_report',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_ANNUAL_REPORT_UPDATED,
    payload: {
      client_id: clientId,
      workspace_command: command,
      command,
      domain: 'client_annual_report',
      ...payload,
    },
  });
}

/** GET is read-only: catalog rows are projected, never inserted. */
export async function getAnnualTabReadModel(
  ctx: RequestContext,
  clientId: string,
  scopeInput?: AnnualTabScope,
  options?: { readOnly?: boolean; skipClientCheck?: boolean; share?: AnnualTabReadShare }
): Promise<AnnualTabResponse | null> {
  const orgId = assertOrg(ctx);
  const scope = parseAnnualTabScope(scopeInput);
  if (!canViewAnnualTab(ctx)) return null;
  if (!options?.skipClientCheck) {
    await ensureClientInOrg(orgId, clientId);
  }
  const [scoped, yearColumnSupported] = await Promise.all([
    supportsAnnualScopeColumns(),
    supportsAnnualDocumentTaxYearColumns(),
  ]);
  const canEditEarly = canEditAnnualTab(ctx);
  const currentTaxYear = resolveCurrentAnnualTaxYear();
  let prof: { id: string; read_model_version: number; working_tax_year: number | null } | null = null;
  if (!options?.readOnly) {
    prof = await ensureProfile(orgId, clientId, scope, yearColumnSupported);
  }

  const matchesScope = (row: Record<string, unknown>): boolean => {
    if (!scoped) return true;
    const rowScope = String(row.tab_scope ?? 'annual_report');
    return rowScope === scope;
  };
  const annualFacts = options?.readOnly ? await loadAnnualCapitalTabFactsRpc(orgId, clientId) : undefined;
  let profileRow: Record<string, unknown> | null = null;
  let docRows: Record<string, unknown>[] | null = null;
  let subRows: Record<string, unknown>[] | null = null;
  let preloadedFileAssets: Array<{
    id: string;
    file_name: string | null;
    mime_type: string | null;
    created_at: string | null;
  }> | null = null;
  if (annualFacts) {
    profileRow =
      annualFacts.profiles.find((row) => matchesScope(row)) ??
      (scoped ? null : annualFacts.profiles[0] ?? null);
    docRows = annualFacts.documents.filter((row) => matchesScope(row));
    subRows = annualFacts.submissions.filter((row) => matchesScope(row));
    preloadedFileAssets = annualFacts.fileAssets;
  } else {
    let profileQ = supabaseAdmin
      .from('client_annual_report_profiles')
      .select(
        yearColumnSupported
          ? 'id, notes, read_model_version, updated_at, updated_by, working_tax_year'
          : 'id, notes, read_model_version, updated_at, updated_by',
      )
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (scoped) profileQ = profileQ.eq('tab_scope', scope);
    let docQ = supabaseAdmin
      .from('client_annual_document_rows')
      .select('*')
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (scoped) docQ = docQ.eq('tab_scope', scope);
    let subQ = supabaseAdmin
      .from('client_annual_submission_rows')
      .select('id, tax_year, submitted_on, status, note, sort_order, file_asset_id')
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (scoped) subQ = subQ.eq('tab_scope', scope);
    const loaded = await Promise.all([
      options?.readOnly ? profileQ.maybeSingle() : profileQ.single(),
      docQ.order('sort_order', { ascending: true }).order('id', { ascending: true }),
      subQ.order('sort_order', { ascending: true }).order('tax_year', { ascending: false }),
    ]);
    profileRow = (loaded[0].data as Record<string, unknown> | null) ?? null;
    docRows = (loaded[1].data as Record<string, unknown>[] | null) ?? [];
    subRows = (loaded[2].data as Record<string, unknown>[] | null) ?? [];
  }
  const p = profileRow as {
    id?: string;
    notes: string | null;
    read_model_version: number;
    updated_at: string;
    updated_by: string | null;
    working_tax_year?: number | null;
  } | null;
  if (!p) {
    if (options?.readOnly) {
      if (scope === 'capital_declaration') {
        const folders = await loadSharedCapitalFolders(options?.share, { orgId, clientId });
        return buildCapitalFallbackReadModel(canEditEarly, folders);
      }
      return buildAnnualFallbackReadModel(canEditEarly);
    }
    throw annualDbError('annual profile read failed', { message: 'annual profile missing after ensure' });
  }
  if (!prof) {
    prof = {
      id: String(p.id ?? ''),
      read_model_version: Number(p.read_model_version ?? 1),
      working_tax_year: yearColumnSupported ? parseAnnualWorkingTaxYear(p.working_tax_year) : null,
    };
  }
  const workingTaxYear = resolveWorkingTaxYear({
    profileWorkingTaxYear: yearColumnSupported ? parseAnnualWorkingTaxYear(p.working_tax_year) : null,
    currentTaxYear,
  });

  const canEdit = canEditAnnualTab(ctx);
  const workingDocRows = workingDocumentRowsForTaxYear(
    ((docRows ?? []) as Array<Record<string, unknown> & { tax_year?: number | null }>),
    { yearColumnSupported, workingTaxYear, tabScope: scope },
  );

  const fileIds = [
    ...new Set(
      [...workingDocRows, ...(docRows ?? []), ...(subRows ?? [])]
        .map((r) => (r as { file_asset_id?: string | null }).file_asset_id)
        .filter(Boolean),
    ),
  ] as string[];
  const fileMetaById = new Map<string, AnnualFileAssetMeta>();
  const [userLabels, fileAssetsResult] = await Promise.all([
    loadUserLabels([p?.updated_by ?? ''].filter(Boolean)),
    preloadedFileAssets
      ? Promise.resolve({
          data: preloadedFileAssets.filter((asset) => fileIds.includes(asset.id)),
        })
      : fileIds.length > 0
      ? supabaseAdmin
          .from('file_assets')
          .select('id, file_name, mime_type, created_at')
          .eq('organization_id', orgId)
          .in('id', fileIds)
      : Promise.resolve({ data: [] as Array<{ id: string; file_name: string | null; mime_type?: string | null; created_at?: string | null }> }),
  ]);
  for (const [id, meta] of fileMetaByIdFromAssets(
    (fileAssetsResult.data ?? []) as Array<{
      id: string;
      file_name: string | null;
      mime_type?: string | null;
      created_at?: string | null;
    }>,
  )) {
    fileMetaById.set(id, meta);
  }

  const rows: AnnualDocumentRowDto[] = workingDocRows.map((raw) =>
    toAnnualDocumentRowDto(
      raw as {
        id: string;
        source_type: string;
        system_key: string | null;
        document_name_he: string;
        description_he: string | null;
        required: boolean | null;
        received: boolean;
        row_note: string | null;
        file_asset_id: string | null;
      },
      fileMetaById,
      canEdit,
      scope,
    ),
  );
  const scopedRows = mergeScopeCatalogRows({
    scope,
    persisted: scopeAnnualDocumentRows(rows, scope, scoped),
    canEdit,
    taxYear: scope === 'annual_report' ? workingTaxYear : null,
  });

  const scopedSubRows = ((subRows ?? []) as Array<Record<string, unknown>>).filter((raw) => {
    if (scoped) return true;
    const note = (raw.note as string | null | undefined) ?? null;
    if (scope === 'capital_declaration') return hasLegacyScopeMarker(note, 'capital_declaration');
    return !hasLegacyScopeMarker(note, 'capital_declaration');
  });
  const submissions: AnnualSubmissionRowDto[] = scopedSubRows.map((raw) => {
    const s = raw as { id: string; tax_year: number; submitted_on: string; status: string; note: string | null; file_asset_id: string | null };
    const st = String(s.status ?? 'submitted');
    const fid = s.file_asset_id ? String(s.file_asset_id) : null;
    return {
      submission_id: String(s.id),
      tax_year: Number(s.tax_year),
      submitted_on: String(s.submitted_on).slice(0, 10),
      status: st,
      status_label_he: submissionStatusLabelHe(st),
      status_label_key: ANNUAL_SUBMISSION_STATUS_LABEL_KEY[st],
      note: stripLegacyScopeMarker(s.note ?? null),
      file: {
        state: fid ? 'attached' : 'none',
        file_asset_id: fid,
        file_name: fid ? fileMetaById.get(fid)?.file_name ?? null : null,
      },
      actions: { can_edit: canEdit, can_remove: canEdit, can_attach_file: canEdit, can_open_file: Boolean(fid) },
    };
  });

  const linkedFilesBySubmission = await loadSubmissionLinkedFiles({
    orgId,
    clientId,
    submissionIds: submissions.map((row) => row.submission_id),
    fileMetaById,
    share: options?.share,
  });
  const filesForSubmission = (row: AnnualSubmissionRowDto): AnnualCapitalLinkedFile[] => {
    const files: AnnualCapitalLinkedFile[] = [];
    if (row.file.file_asset_id) {
      const meta = fileMetaById.get(row.file.file_asset_id);
      files.push(
        asTabLinkedFile({
          file_asset_id: row.file.file_asset_id,
          file_name: row.file.file_name,
          source_kind: 'additional',
          mime_type: meta?.mime_type ?? null,
          uploaded_on: meta?.created_at ?? null,
        }),
      );
    }
    for (const file of linkedFilesBySubmission.get(row.submission_id) ?? []) {
      if (files.some((existing) => existing.file_asset_id === file.file_asset_id)) continue;
      files.push(file);
    }
    return files;
  };
  const submissionYears = submissions.map((row) => ({ tax_year: row.tax_year, submitted_on: row.submitted_on }));
  const filing_years =
    scope === 'annual_report'
      ? buildAnnualFilingYearBoard({
          currentTaxYear,
          workingTaxYear,
          canEdit,
          submissions: submissionYears,
        })
      : [];
  const knownDocumentYears = ((docRows ?? []) as Array<{ tax_year?: number | null }>)
    .map((row) => row.tax_year)
    .filter(isProvenAnnualTaxYear)
    .map((tax_year) => ({ tax_year, submitted_on: null as string | null }));
  const older_tax_years =
    scope === 'annual_report'
      ? buildAnnualOlderTaxYearOptions({
          currentTaxYear,
          workingTaxYear,
          canEdit,
          boardYears: filing_years.map((row) => row.tax_year),
          knownYears: [...submissionYears, ...knownDocumentYears],
        })
      : [];
  const updatedDisplayHe = p?.updated_at ? formatDateTimeHe(p.updated_at) : '—';
  const filedOnByYear = annualFilingSubmittedOnByYear(submissionYears);
  const year_views: AnnualYearViewDto[] =
    scope === 'annual_report'
      ? annualTabViewTaxYears({
          boardYears: filing_years.map((row) => row.tax_year),
          olderYears: older_tax_years.map((row) => row.tax_year),
          workingTaxYear,
        }).flatMap((taxYear) => {
          const board =
            filing_years.find((row) => row.tax_year === taxYear) ??
            buildAnnualFilingYearItem({
              tax_year: taxYear,
              currentTaxYear,
              workingTaxYear,
              canEdit,
              submitted_on: filedOnByYear.get(taxYear) ?? null,
            });
          if (!board) return [];
          const flags = buildAnnualYearPresentationFlags({
            tax_year: board.tax_year,
            filed: board.filed,
            submitted_on: board.submitted_on,
            canEdit,
          });
          if (!flags) return [];
          const yearRaw = workingDocumentRowsForTaxYear(
            ((docRows ?? []) as Array<Record<string, unknown> & { tax_year?: number | null }>),
            { yearColumnSupported, workingTaxYear: board.tax_year, tabScope: scope },
          );
          const yearRows = mergeScopeCatalogRows({
            scope,
            persisted: scopeAnnualDocumentRows(
              yearRaw.map((raw) =>
                toAnnualDocumentRowDto(
                  raw as {
                    id: string;
                    source_type: string;
                    system_key: string | null;
                    document_name_he: string;
                    description_he: string | null;
                    required: boolean | null;
                    received: boolean;
                    row_note: string | null;
                    file_asset_id: string | null;
                  },
                  fileMetaById,
                  canEdit && !flags.filed,
                  scope,
                ),
              ),
              scope,
              scoped,
            ),
            canEdit: canEdit && !flags.filed,
            taxYear: board.tax_year,
          });
          return [
            buildAnnualYearView({
              board,
              flags,
              rows: yearRows,
              scope,
              canEdit,
              updatedDisplayHe,
              serverNow: new Date(),
            }),
          ];
        })
      : [];
  const workingYearBoard = filing_years.find((row) => row.tax_year === workingTaxYear) ?? null;
  const latestSubmitted = [...submissions]
    .filter((row) => row.submitted_on)
    .sort((a, b) => String(b.submitted_on).localeCompare(String(a.submitted_on)))[0] ?? null;
  let filing_status =
    scope === 'annual_report'
      ? workingYearBoard?.filing_status ?? {
          filed: false,
          code: 'not_filed' as const,
          label_key: 'clientOperations.annual.notFiledStatus',
          submitted_on: null,
        }
      : {
          filed: Boolean(latestSubmitted),
          code: latestSubmitted ? ('filed' as const) : ('not_filed' as const),
          label_key: latestSubmitted ? 'clientOperations.annual.filedStatus' : 'clientOperations.annual.notFiledStatus',
          submitted_on: latestSubmitted?.submitted_on ?? null,
        };
  const yearScopedChecklistByYear = new Map<number, AnnualCapitalLinkedFile[]>();
  if (yearColumnSupported && scope === 'annual_report') {
    const proven = (docRows ?? []) as Array<{ tax_year?: number | null; file_asset_id: string | null }>;
    const years = [...new Set(proven.map((row) => row.tax_year).filter(isProvenAnnualTaxYear))];
    for (const taxYear of years) {
      const files = uniqueLinkedFileIds(
        provenYearScopedChecklistFiles(proven, taxYear).flatMap((row) => {
          const id = String(row.file_asset_id ?? '');
          if (!id) return [];
          const meta = fileMetaById.get(id);
          return [
            asTabLinkedFile({
              file_asset_id: id,
              file_name: meta?.file_name ?? null,
              source_kind: 'checklist',
              mime_type: meta?.mime_type ?? null,
              uploaded_on: meta?.created_at ?? null,
            }),
          ];
        }),
      );
      if (files.length) yearScopedChecklistByYear.set(taxYear, files);
    }
  }
  const year_folders =
    scope === 'annual_report'
      ? buildAnnualYearFolders({
          submissions: submissions.map((row) => ({
            submission_id: row.submission_id,
            tax_year: row.tax_year,
            submitted_on: row.submitted_on,
            files: uniqueLinkedFileIds([
              ...filesForSubmission(row),
              ...(yearScopedChecklistByYear.get(row.tax_year) ?? []),
            ]),
          })),
        })
      : [];
  const capital_folders =
    scope === 'capital_declaration'
      ? await loadSharedCapitalFolders(options?.share, { orgId, clientId })
      : [];

  const serverNow = new Date();
  const capitalWorking =
    scope === 'capital_declaration' ? capitalWorkingControlFromFolders(scopedRows, capital_folders, serverNow) : null;
  const documentRows =
    capitalWorking ? withCapitalControlRows(scopedRows, capitalWorking) : scopedRows;
  const control = capitalWorking
    ? {
        status: capitalWorking.status,
        missing_documents: capitalWorking.missing_documents,
        completion_percent: capitalWorking.completion_percent,
        deadline_info: capitalWorking.deadline_info,
        risk_indicator: capitalWorking.risk_indicator,
        missing_documents_section_title_he: 'חסרים מסמכים',
      }
    : buildAnnualControlState(scopedRows, serverNow);
  if (capitalWorking) filing_status = capitalWorking.filing_status;

  const summary = {
    ...ANNUAL_DOCUMENTS_SUMMARY_LABELS,
    ...annualDocumentSummaryCounts(documentRows, capitalWorking ? 'capital_declaration' : scope),
    updated_display_he: p?.updated_at ? formatDateTimeHe(p.updated_at) : '—',
  };

  const control_block: AnnualControlBlockDto = {
    days_left_caption_he: 'ימים נותרו להגשה',
    progress_caption_he: `${summary.received_label_he} / ${summary.total_label_he}`,
    progress_received_total_he: `${summary.received_count} / ${summary.total_count}`,
  };
  const hasPreviousDeclarationFile =
    scope === 'capital_declaration' && submissions.some((s) => s.file.state === 'attached' && Boolean(s.file.file_asset_id));

  return {
    tab_key: scope,
    tab_title_he: scope === 'capital_declaration' ? 'הצהרת הון' : 'דוח שנתי',
    title_key: ANNUAL_TAB_TITLE_KEY[scope],
    read_model_version: Number(p?.read_model_version ?? prof.read_model_version ?? 1),
    permissions: { can_view: true, can_edit: canEdit },
    status: control.status,
    missing_documents: control.missing_documents,
    completion_percent: control.completion_percent,
    deadline_info: control.deadline_info,
    control_block,
    risk_indicator: control.risk_indicator,
    missing_documents_section_title_he: control.missing_documents_section_title_he,
    missing_documents_section_title_key: 'clientOperations.annual.missingDocuments',
    status_card_title_he: scope === 'capital_declaration' ? 'סטטוס הצהרת הון' : 'סטטוס דוח שנתי',
    status_card_title_key:
      scope === 'capital_declaration' ? 'clientOperations.annual.capitalStatusCard' : 'clientOperations.annual.statusCard',
    meta: {
      updated_last_label_he: 'עודכן לאחרונה:',
      updated_last_display_he: p?.updated_at ? formatDateTimeHe(p.updated_at) : '—',
      updated_by_label_he: 'מאת:',
      updated_by_display_he: p?.updated_by ? userLabels.get(p.updated_by) ?? '—' : '—',
    },
    visibility: capitalWorking?.visibility ?? { show_documents: true, show_submissions: true, show_notes: true },
    assigned_due_date: capitalWorking?.assigned_due_date ?? null,
    actual_submitted_on: capitalWorking?.actual_submitted_on ?? null,
    filed_confirmation: capitalWorking?.filed_confirmation ?? null,
    documents_table: {
      card_title_he: scope === 'capital_declaration' ? 'רשימת מסמכים להצהרת הון' : 'רשימת מסמכים לדוח שנתי',
      card_title_key:
        scope === 'capital_declaration' ? 'clientOperations.annual.capitalDocumentsList' : 'clientOperations.annual.documentsList',
      empty_state_key: 'clientOperations.annual.emptyDocuments',
      column_headers_he: ['התקבל', 'שם מסמך', 'קובץ', 'סטטוס', 'הערת שורה'],
      column_header_keys: ANNUAL_DOC_COLUMN_HEADER_KEYS,
      empty_state_he: 'אין שורות מסמכים',
      add_custom_label_he: 'הוסף מסמך',
      add_custom_label_key: 'clientOperations.annual.addDocument',
      add_custom_enabled: canEdit,
      summary,
      rows: documentRows,
    },
    submissions_table: {
      card_title_he: scope === 'capital_declaration' ? 'תאריכי הגשת הצהרות הון קודמות' : 'תאריכי הגשת דוחות שנתיים קודמים',
      card_title_key:
        scope === 'capital_declaration'
          ? 'clientOperations.annual.capitalSubmissionsCard'
          : 'clientOperations.annual.submissionsCard',
      empty_state_key: 'clientOperations.annual.emptyRecords',
      column_headers_he: ['שנת מס', 'תאריך הגשה', 'סטטוס', 'דוח', 'פעולות'],
      column_header_keys: ANNUAL_SUB_COLUMN_HEADER_KEYS,
      empty_state_he: 'אין רשומות',
      add_row_label_he: 'הוסף תאריך הגשה',
      add_row_label_key: 'clientOperations.annual.addSubmissionDate',
      add_row_enabled: canEdit,
      rows: submissions,
    },
    notes_card: {
      card_title_he: 'הערות',
      card_title_key: 'clientOperations.annual.notesCard',
      notes: p?.notes ?? null,
      placeholder_he: scope === 'capital_declaration' ? 'הערות כלליות להצהרת הון…' : 'הערות כלליות לדוח השנתי…',
      placeholder_key:
        scope === 'capital_declaration'
          ? 'clientOperations.annual.capitalNotesPlaceholder'
          : 'clientOperations.annual.notesPlaceholder',
      save_label_he: 'שמירת הערות',
      save_label_key: 'clientOperations.annual.saveNotes',
      edit_enabled: canEdit,
    },
    workspace_actions:
      scope === 'capital_declaration'
        ? [
            { action_key: 'upload_document', label_he: 'הוסף מסמך', label_key: 'clientOperations.annual.addDocument', enabled: canEdit },
            {
              action_key: 'copy_previous',
              label_he: 'העתק הצהרת הון קודמת',
              label_key: 'clientOperations.annual.copyPreviousCapital',
              enabled: canEdit && hasPreviousDeclarationFile,
            },
          ]
        : [{ action_key: 'upload_document', label_he: 'הוסף מסמך', label_key: 'clientOperations.annual.addDocument', enabled: canEdit }],
    file_open_path_template: `/m/client-operations/clients/{clientId}/annual/files/{fileAssetId}/open`,
    current_tax_year: currentTaxYear,
    working_tax_year: workingTaxYear,
    document_readiness: control.status,
    filing_status,
    filing_years,
    older_tax_years,
    older_tax_year_select: {
      visible: older_tax_years.length > 0,
      can_select: canEdit && older_tax_years.some((row) => row.can_select),
      label_key: 'clientOperations.annual.olderTaxYear',
      placeholder_key: 'clientOperations.annual.selectOlderTaxYear',
    },
    documents_year_heading_label_key: 'clientOperations.annual.documentsForTaxYear',
    year_views,
    year_folders,
    capital_folders,
    capital_workspace:
      scope === 'capital_declaration' && capitalWorking
        ? buildCapitalWorkspacePanels({ control: capitalWorking, folders: capital_folders, canEdit })
        : undefined,
    ...(await (async () => {
      const [client_document_list, client_received_documents] = await Promise.all([
        buildAnnualClientDocumentListSection({
          orgId,
          clientId,
          scope,
          canEdit,
          documentRows: mergeClientDocumentListCatalogRows({
            templates: systemTemplatesForScope(scope),
            persisted: workingDocRows.map((row) => asDocumentListInput(row as Record<string, unknown>)),
            tabScope: scope,
            taxYear: scope === 'annual_report' ? workingTaxYear : null,
          }) as unknown as Array<Record<string, unknown>>,
          clientEmailPromise: options?.share?.clientEmailPromise,
          docflowThreadsPromise: options?.share?.docflowThreadsPromise,
          lang: ctx.user.uiLanguage,
        }),
        loadClientReceivedDocumentsSection({
          ctx,
          orgId,
          clientId,
          scope,
          taxYear: scope === 'annual_report' ? workingTaxYear : null,
          capitalInstanceId:
            scope === 'capital_declaration'
              ? (capital_folders.find((folder) => folder.status === 'open')?.instance_id ?? null)
              : null,
          canEdit,
          assignTargets: documentRows
            .filter((row) => !row.file.file_asset_id)
            .map((row) => ({
              row_id: row.row_id,
              label: row.document_name_he,
            })),
        }),
      ]);
      return { client_document_list, client_received_documents };
    })()),
  };
}

async function fetchDocumentRow(orgId: string, clientId: string, rowId: string, scope: AnnualTabScope): Promise<Record<string, unknown> | null> {
  const scoped = await supportsAnnualScopeColumns();
  let q = supabaseAdmin
    .from('client_annual_document_rows')
    .select('id, source_type, system_key, file_asset_id, received')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', rowId);
  if (scoped) q = q.eq('tab_scope', scope);
  const { data } = await q.maybeSingle();
  return (data as Record<string, unknown>) ?? null;
}

async function resolveWritableAnnualDocumentRowId(input: {
  orgId: string;
  clientId: string;
  rowId: string;
  scope: AnnualTabScope;
  workingTaxYear: number;
  yearColumnSupported: boolean;
}): Promise<string> {
  const rowId = String(input.rowId ?? '').trim();
  if (!rowId) throw badRequest('row_id נדרש');
  const catalog = parseAnnualCatalogRowId(rowId);
  if (!catalog) return rowId;
  if (catalog.scope !== input.scope) throw badRequest('שורה לא נמצאה');
  const taxYear = catalog.taxYear ?? input.workingTaxYear;
  const scoped = await supportsAnnualScopeColumns();
  const lookup = async () => {
    let q = supabaseAdmin
      .from('client_annual_document_rows')
      .select('id')
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .eq('source_type', 'system')
      .eq('system_key', catalog.systemKey);
    if (scoped) q = q.eq('tab_scope', input.scope);
    if (input.yearColumnSupported && input.scope === 'annual_report' && isProvenAnnualTaxYear(catalog.taxYear)) {
      q = q.eq('tax_year', catalog.taxYear);
    }
    const { data, error } = await q.maybeSingle();
    if (error) throw annualDbError('catalog row resolve failed', error);
    return data ? String((data as { id: string }).id) : '';
  };
  const existingId = await lookup();
  if (existingId) return existingId;
  await ensureSystemDocumentRows(input.orgId, input.clientId, input.scope, {
    workingTaxYear: taxYear,
    yearColumnSupported: input.yearColumnSupported,
    onlySystemKey: catalog.systemKey,
  });
  const seededId = await lookup();
  if (!seededId) throw badRequest('שורה לא נמצאה');
  return seededId;
}

export async function assertAnnualReportFileOpenAllowed(
  orgId: string,
  clientId: string,
  fileAssetId: string,
  scope: AnnualTabScope = 'annual_report'
): Promise<void> {
  const scoped = await supportsAnnualScopeColumns();
  let linkedQ = supabaseAdmin
    .from('client_annual_document_rows')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('file_asset_id', fileAssetId)
    .limit(1);
  if (scoped) linkedQ = linkedQ.eq('tab_scope', scope);
  const { data: linked } = await linkedQ.maybeSingle();
  if (linked) return;
  let subQ = supabaseAdmin
    .from('client_annual_submission_rows')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('file_asset_id', fileAssetId)
    .limit(1);
  if (scoped) subQ = subQ.eq('tab_scope', scope);
  if (!scoped && scope === 'capital_declaration') subQ = subQ.like('note', `${LEGACY_SCOPE_MARKER.capital_declaration}%`);
  const { data: linkedSubmission } = await subQ.maybeSingle();
  if (linkedSubmission) return;
  const { data: linkedFilingFile, error: linkedFilingError } = await supabaseAdmin
    .from('client_annual_submission_files')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('file_asset_id', fileAssetId)
    .limit(1)
    .maybeSingle();
  if (
    linkedFilingError &&
    !(isSupabaseMissingTableError(linkedFilingError) || /client_annual_submission_files/i.test(linkedFilingError.message ?? ''))
  ) {
    throw annualDbError('Failed to authorize submission file', linkedFilingError);
  }
  if (linkedFilingFile) return;
  const { data: receivedFile, error: receivedError } = await supabaseAdmin
    .from('client_secure_document_received_files')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('file_asset_id', fileAssetId)
    .limit(1)
    .maybeSingle();
  if (
    receivedError &&
    !(isSupabaseMissingTableError(receivedError) || /client_secure_document_received_files/i.test(receivedError.message ?? ''))
  ) {
    throw annualDbError('Failed to authorize received file', receivedError);
  }
  if (receivedFile) return;
  const { data: fileAsset, error } = await supabaseAdmin
    .from('file_assets')
    .select('organization_id, storage_key')
    .eq('id', fileAssetId)
    .single();
  if (error || !fileAsset) throw forbidden('File not found');
  const fa = fileAsset as { organization_id: string; storage_key: string };
  if (fa.organization_id !== orgId) throw forbidden('File not found');
  const annualPrefix = `${orgId}/annual-report/${clientId}/`;
  const capitalPrefix = `${orgId}/capital-declaration/${clientId}/`;
  const expectedPrefix = scope === 'capital_declaration' ? capitalPrefix : annualPrefix;
  if (!String(fa.storage_key).startsWith(expectedPrefix)) throw forbidden('File not linked to this client annual report');
}

async function fetchSubmissionRow(orgId: string, clientId: string, submissionId: string, scope: AnnualTabScope): Promise<Record<string, unknown> | null> {
  const scoped = await supportsAnnualScopeColumns();
  let q = supabaseAdmin
    .from('client_annual_submission_rows')
    .select('id, note')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', submissionId);
  if (scoped) q = q.eq('tab_scope', scope);
  const { data } = await q.maybeSingle();
  const row = (data as Record<string, unknown>) ?? null;
  if (!row) return null;
  if (!scoped) {
    const note = (row.note as string | null | undefined) ?? null;
    if (scope === 'capital_declaration' && !hasLegacyScopeMarker(note, 'capital_declaration')) return null;
    if (scope === 'annual_report' && hasLegacyScopeMarker(note, 'capital_declaration')) return null;
  }
  return row;
}

export async function uploadAnnualReportDocument(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  body: { file_base64?: string; file_name?: string; mime_type?: string | null; tab_scope?: AnnualTabScope }
): Promise<{ file_asset_id: string; file_name: string }> {
  const scope = parseAnnualTabScope(body.tab_scope);
  const scoped = await supportsAnnualScopeColumns();
  const fileName = String(body.file_name ?? '').trim();
  if (!fileName) throw badRequest('file_name is required');
  const b64 = body.file_base64;
  if (typeof b64 !== 'string' || !b64.length) throw badRequest('file_base64 is required');
  if (b64.length > MAX_B64) throw badRequest('File too large');

  const { data: client } = await supabaseAdmin.from('clients').select('id').eq('id', clientId).eq('organization_id', orgId).single();
  if (!client) throw forbidden('Client not found');

  await ensureAnnualBucket();
  const buf = Buffer.from(b64, 'base64');
  const guarded = await requireGuardedUpload({
    buf,
    fileName,
    claimedMime: body.mime_type,
    maxBytes: MAX_FILE,
  });
  const storageScope = scope === 'capital_declaration' ? 'capital-declaration' : 'annual-report';
  const storageKey = `${orgId}/${storageScope}/${clientId}/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { error: upErr } = await supabaseAdmin.storage.from(BUCKET).upload(storageKey, buf, {
    contentType: guarded.mime,
    upsert: false,
  });
  if (upErr) throw annualDbError('upload failed', upErr);

  const { data: asset, error: faErr } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_key: storageKey,
      file_name: guarded.fileName,
      mime_type: guarded.mime,
      file_size: buf.length,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      scan_status: guarded.scanStatus,
    })
    .select('id, file_name')
    .single();
  if (faErr || !asset) throw annualDbError('file_assets insert failed', faErr);

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_annual_report_file',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_FILE_ATTACHED,
    payload: { client_id: clientId, file_asset_id: (asset as { id: string }).id, context: 'annual_report_upload' },
  });

  return { file_asset_id: String((asset as { id: string }).id), file_name: String((asset as { file_name?: string }).file_name ?? fileName) };
}

function annualClientStoragePrefix(orgId: string, clientId: string, scope: AnnualTabScope): string {
  const storageScope = scope === 'capital_declaration' ? 'capital-declaration' : 'annual-report';
  return `${orgId}/${storageScope}/${clientId}/`;
}

function assertAnnualDirectUploadStorageKey(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
  storageKey: string,
): string {
  const key = String(storageKey ?? '').trim();
  const prefix = annualClientStoragePrefix(orgId, clientId, scope);
  if (!key || key.includes('..') || key.includes('\\') || key.includes('//') || key !== key.replace(/^\//, '')) {
    throw forbidden('File not linked to this client annual report');
  }
  if (!key.startsWith(prefix) || key.slice(prefix.length).includes('/')) {
    throw forbidden('File not linked to this client annual report');
  }
  return key;
}

export type AnnualDirectUploadBeginResponse = {
  signed_url: string;
  token: string;
  storage_key: string;
  path: string;
  method: 'PUT';
  max_bytes: number;
  upload_session_id: string;
  /** Current OCC token; begin does not bump it. Complete must send this value. */
  read_model_version: number;
};

function annualUploadSessionChecksum(input: { rowId?: string; submissionId?: string }): string {
  const rowId = String(input.rowId ?? '').trim();
  const submissionId = String(input.submissionId ?? '').trim();
  if (rowId) return `annual_row:${rowId}`;
  if (submissionId) return `annual_submission:${submissionId}`;
  throw badRequest('row_id וקובץ נדרשים');
}

function parseAnnualUploadSessionChecksum(checksum: string | null | undefined): {
  rowId: string | null;
  submissionId: string | null;
} {
  const raw = String(checksum ?? '').trim();
  if (raw.startsWith('annual_row:')) return { rowId: raw.slice('annual_row:'.length), submissionId: null };
  if (raw.startsWith('annual_submission:')) {
    return { rowId: null, submissionId: raw.slice('annual_submission:'.length) };
  }
  return { rowId: null, submissionId: null };
}

async function beginAnnualDocumentDirectUpload(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  fileName: string;
  fileSize: number;
  claimedMime: string | null;
  rowId?: string;
  submissionId?: string;
}): Promise<Omit<AnnualDirectUploadBeginResponse, 'read_model_version'>> {
  const fileName = sanitizeDocumentUploadFileName(input.fileName);
  if (!fileName) throw badRequest('file_name is required');
  const fileSize = Number(input.fileSize);
  if (!Number.isFinite(fileSize) || fileSize <= 0) throw badRequest('file_size is required');
  if (fileSize > MAX_FILE) throw badRequest('File too large');
  const checksum = annualUploadSessionChecksum({ rowId: input.rowId, submissionId: input.submissionId });
  await ensureAnnualBucket();
  const sessionId = randomUUID();
  const storageKey = `${annualClientStoragePrefix(input.orgId, input.clientId, input.scope)}${sessionId}`;
  const expiresAt = new Date(Date.now() + DOCUMENT_DIRECT_UPLOAD_TTL_MS).toISOString();
  const { error: sessionErr } = await supabaseAdmin.from('document_upload_sessions').insert({
    id: sessionId,
    organization_id: input.orgId,
    actor_user_id: input.ctx.user.id,
    client_id: input.clientId,
    document_id: null,
    kind: 'create',
    bucket: BUCKET,
    storage_key: storageKey,
    file_name: fileName,
    claimed_mime: input.claimedMime,
    declared_size: fileSize,
    reserved_bytes: 0,
    status: 'pending_upload',
    checksum,
    expires_at: expiresAt,
  });
  if (sessionErr) throw annualDbError('Failed to create upload session', sessionErr);
  const signed = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(storageKey, { upsert: false });
  if (signed.error || !signed.data?.signedUrl) {
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'failed', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('organization_id', input.orgId);
    throw annualDbError('Failed to create signed upload URL', signed.error);
  }
  return {
    signed_url: signed.data.signedUrl,
    token: String(signed.data.token ?? ''),
    storage_key: storageKey,
    path: String(signed.data.path ?? storageKey),
    method: 'PUT',
    max_bytes: MAX_FILE,
    upload_session_id: sessionId,
  };
}

async function insertAnnualFileAssetFromBuffer(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  storageKey: string;
  fileName: string;
  claimedMime: string | null | undefined;
  buf: Buffer;
  auditContext: string;
}): Promise<{ file_asset_id: string; file_name: string }> {
  const guarded = await requireGuardedUpload({
    buf: input.buf,
    fileName: input.fileName,
    claimedMime: input.claimedMime,
    maxBytes: MAX_FILE,
  });
  const { data: asset, error: faErr } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: input.orgId,
      storage_provider: 'supabase',
      storage_key: input.storageKey,
      file_name: guarded.fileName,
      mime_type: guarded.mime,
      file_size: input.buf.length,
      uploaded_by: input.ctx.user.id,
      access_level: 'organization',
      scan_status: guarded.scanStatus,
    })
    .select('id, file_name')
    .single();
  if (faErr && isSupabaseUniqueViolation(faErr)) {
    const { data: existing } = await supabaseAdmin
      .from('file_assets')
      .select('id, file_name')
      .eq('organization_id', input.orgId)
      .eq('storage_key', input.storageKey)
      .maybeSingle();
    if (existing) {
      return {
        file_asset_id: String((existing as { id: string }).id),
        file_name: String((existing as { file_name?: string }).file_name ?? guarded.fileName),
      };
    }
  }
  if (faErr || !asset) throw annualDbError('file_assets insert failed', faErr);
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_annual_report_file',
    entityId: input.clientId,
    action: AUDIT_ACTIONS.CLIENT_FILE_ATTACHED,
    payload: {
      client_id: input.clientId,
      file_asset_id: (asset as { id: string }).id,
      context: input.auditContext,
    },
  });
  return {
    file_asset_id: String((asset as { id: string }).id),
    file_name: String((asset as { file_name?: string }).file_name ?? guarded.fileName),
  };
}

async function loadAnnualUploadSession(
  orgId: string,
  clientId: string,
  sessionId: string,
): Promise<{
  id: string;
  organization_id: string;
  actor_user_id: string;
  client_id: string | null;
  bucket: string;
  storage_key: string;
  file_name: string;
  claimed_mime: string | null;
  declared_size: number;
  status: string;
  checksum: string | null;
  file_asset_id: string | null;
  expires_at: string;
} | null> {
  const { data } = await supabaseAdmin
    .from('document_upload_sessions')
    .select(
      'id, organization_id, actor_user_id, client_id, bucket, storage_key, file_name, claimed_mime, declared_size, status, checksum, file_asset_id, expires_at',
    )
    .eq('id', sessionId)
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  return (data as {
    id: string;
    organization_id: string;
    actor_user_id: string;
    client_id: string | null;
    bucket: string;
    storage_key: string;
    file_name: string;
    claimed_mime: string | null;
    declared_size: number;
    status: string;
    checksum: string | null;
    file_asset_id: string | null;
    expires_at: string;
  } | null) ?? null;
}

async function markAnnualUploadSessionCompleted(input: {
  orgId: string;
  sessionId: string;
  fileAssetId: string;
}): Promise<void> {
  await supabaseAdmin
    .from('document_upload_sessions')
    .update({
      status: 'completed',
      file_asset_id: input.fileAssetId,
      reserved_bytes: 0,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.sessionId)
    .eq('organization_id', input.orgId);
}

async function completeAnnualDocumentDirectUpload(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  storageKey: string;
  fileName: string;
  claimedMime: string | null | undefined;
  uploadSessionId?: string;
  rowId?: string;
  submissionId?: string;
}): Promise<{ file_asset_id: string; file_name: string; rowId: string | null; submissionId: string | null }> {
  const sessionId = String(input.uploadSessionId ?? '').trim();
  if (!sessionId) throw badRequest('upload_session_id is required');
  const session = await loadAnnualUploadSession(input.orgId, input.clientId, sessionId);
  if (!session) throw forbidden('Upload session not found');
  if (session.actor_user_id !== input.ctx.user.id) throw forbidden('Upload session belongs to another user');
  if (session.client_id !== input.clientId) throw forbidden('Upload session belongs to another client');
  if (session.bucket !== BUCKET) throw forbidden('Upload session is not an annual-report upload');
  const bound = parseAnnualUploadSessionChecksum(session.checksum);
  const rowId = String(input.rowId ?? '').trim() || bound.rowId;
  const submissionId = String(input.submissionId ?? '').trim() || bound.submissionId;
  if (bound.rowId && rowId !== bound.rowId) throw forbidden('Upload session is bound to another document row');
  if (bound.submissionId && submissionId !== bound.submissionId) {
    throw forbidden('Upload session is bound to another document row');
  }
  if (!rowId && !submissionId) throw badRequest('row_id וקובץ נדרשים');
  const storageKey = assertAnnualDirectUploadStorageKey(
    input.orgId,
    input.clientId,
    input.scope,
    input.storageKey || session.storage_key,
  );
  const gate = canCompleteDocumentUploadSession({
    status: session.status,
    expiresAt: session.expires_at,
    nowMs: Date.now(),
    requestedOrganizationId: input.orgId,
    sessionOrganizationId: session.organization_id,
    requestedStorageKey: storageKey,
    sessionStorageKey: session.storage_key,
  });
  if (!gate.ok) throw badRequest(gate.reason, gate.code);
  const fileName = sanitizeDocumentUploadFileName(input.fileName || session.file_name);
  if (session.file_asset_id) {
    return {
      file_asset_id: session.file_asset_id,
      file_name: fileName,
      rowId,
      submissionId,
    };
  }
  const { data: existing } = await supabaseAdmin
    .from('file_assets')
    .select('id, file_name')
    .eq('organization_id', input.orgId)
    .eq('storage_key', storageKey)
    .maybeSingle();
  if (existing) {
    const fileAssetId = String((existing as { id: string }).id);
    await markAnnualUploadSessionCompleted({ orgId: input.orgId, sessionId: session.id, fileAssetId });
    return {
      file_asset_id: fileAssetId,
      file_name: String((existing as { file_name?: string }).file_name ?? fileName),
      rowId,
      submissionId,
    };
  }
  const downloaded = await supabaseAdmin.storage.from(BUCKET).download(storageKey);
  if (downloaded.error || !downloaded.data) {
    throw badRequest('הקובץ לא הועלה');
  }
  const buf = Buffer.from(await downloaded.data.arrayBuffer());
  if (
    !objectSizeWithinDeclaredLimit({
      objectSize: buf.length,
      declaredSize: Number(session.declared_size),
      maxBytes: MAX_FILE,
    })
  ) {
    await supabaseAdmin.storage.from(BUCKET).remove([storageKey]);
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'rejected', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', session.id)
      .eq('organization_id', input.orgId)
      .is('file_asset_id', null);
    throw badRequest('Uploaded object exceeds the declared size', 'OBJECT_SIZE_MISMATCH');
  }
  try {
    const asset = await insertAnnualFileAssetFromBuffer({
      ctx: input.ctx,
      orgId: input.orgId,
      clientId: input.clientId,
      storageKey,
      fileName,
      claimedMime: input.claimedMime ?? session.claimed_mime,
      buf,
      auditContext: 'annual_report_direct_upload',
    });
    await markAnnualUploadSessionCompleted({
      orgId: input.orgId,
      sessionId: session.id,
      fileAssetId: asset.file_asset_id,
    });
    return { ...asset, rowId, submissionId };
  } catch (err) {
    const { data: registered } = await supabaseAdmin
      .from('file_assets')
      .select('id')
      .eq('organization_id', input.orgId)
      .eq('storage_key', storageKey)
      .maybeSingle();
    if (!registered) {
      await supabaseAdmin.storage.from(BUCKET).remove([storageKey]);
      await supabaseAdmin
        .from('document_upload_sessions')
        .update({ status: 'failed', reserved_bytes: 0, updated_at: new Date().toISOString() })
        .eq('id', session.id)
        .eq('organization_id', input.orgId)
        .is('file_asset_id', null);
    }
    throw err;
  }
}

const SIGNED_URL_SEC = 120;

export async function getAnnualReportDocumentFileOpenUrl(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  fileAssetId: string,
  scope: AnnualTabScope = 'annual_report'
): Promise<{ url: string }> {
  await assertAnnualReportFileOpenAllowed(orgId, clientId, fileAssetId, scope);
  const { data: fileAsset, error } = await supabaseAdmin
    .from('file_assets')
    .select('storage_key, organization_id, scan_status')
    .eq('id', fileAssetId)
    .single();
  if (error || !fileAsset || (fileAsset as { organization_id?: string }).organization_id !== orgId) {
    throw forbidden('File not found');
  }
  const scanStatus = (fileAsset as { scan_status?: string | null }).scan_status;
  if (!isFileAssetDownloadable(scanStatus, documentScanRequired())) {
    const { data: received } = await supabaseAdmin
      .from('client_secure_document_received_files')
      .select('id')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('file_asset_id', fileAssetId)
      .limit(1)
      .maybeSingle();
    if (
      !receivedIntakeFileMayOpen({
        orgId,
        scanStatus,
        receivedFile: Boolean(received),
      })
    ) {
      assertFileAssetDownloadable(scanStatus);
    }
  }
  await ensureAnnualBucket();
  const { data: signed, error: se } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrl((fileAsset as { storage_key: string }).storage_key, SIGNED_URL_SEC);
  if (se || !signed?.signedUrl) throw annualDbError('signed url failed', se);
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_annual_report_file',
    entityId: clientId,
    action: AUDIT_ACTIONS.FILE_OPENED,
    payload: { client_id: clientId, file_asset_id: fileAssetId },
  });
  return { url: signed.signedUrl };
}

export type AnnualTabCommandResult = {
  /** Mapping retry is scheduler-owned; persist already completed inside the command. */
  workEngineSync: Promise<void> | null;
  /** HTTP 200 waits on persist (done in the command) plus refreshed case, not on mapping. */
  awaitWorkEngine: boolean;
  /** begin_annual_document_direct_upload returns a signed PUT session instead of the case. */
  directUploadBegin?: AnnualDirectUploadBeginResponse;
};

export async function executeAnnualTabCommand(
  ctx: RequestContext,
  clientId: string,
  body: AnnualTabCommandBody,
): Promise<AnnualTabCommandResult> {
  const started = Date.now();
  const stage_timings: Record<string, number> = {};
  const mark = (name: string, from: number) => {
    stage_timings[name] = Date.now() - from;
  };
  const orgId = assertOrg(ctx);
  const scope = parseAnnualTabScope(body?.tab_scope);
  const bootMs = Date.now();
  const [scoped, yearColumnSupported] = await Promise.all([
    supportsAnnualScopeColumns(),
    supportsAnnualDocumentTaxYearColumns(),
  ]);
  if (!canEditAnnualTab(ctx)) throw forbidden('Insufficient permission');
  await ensureClientInOrg(orgId, clientId);
  mark('pre_command_db', bootMs);

  if (body == null || typeof body.type !== 'string') throw badRequest('פקודה לא תקינה');
  const expected = Number(body.expected_version);
  if (!Number.isFinite(expected)) throw badRequest('גרסה לא תקינה');
  const payload = asObj(body.payload);
  const cmd = body.type as AnnualAnnualCommandType;

  return runExclusiveByKey(`annual-tab-cmd:${orgId}:${clientId}:${scope}`, async () => {
  const profileMs = Date.now();
  const profile = await ensureProfile(orgId, clientId, scope, yearColumnSupported);
  const currentTaxYear = resolveCurrentAnnualTaxYear();
  const workingTaxYear = resolveWorkingTaxYear({
    profileWorkingTaxYear: yearColumnSupported ? profile.working_tax_year : null,
    currentTaxYear,
  });
  mark('ensure_profile', profileMs);
  const resolveRowId = (rowId: string) =>
    resolveWritableAnnualDocumentRowId({
      orgId,
      clientId,
      rowId,
      scope,
      workingTaxYear,
      yearColumnSupported,
    });
  let skipVersionBump = cmd === 'begin_annual_document_direct_upload';
  let skipWorkEngine = skipVersionBump;
  let mutation: AnnualDocumentCommandMutation | null = null;
  let directUploadBegin: AnnualDirectUploadBeginResponse | undefined;
  if (!skipVersionBump) {
    const versionMs = Date.now();
    assertExpectedVersionLoaded(profile.read_model_version, expected);
    mark('assert_expected_version', versionMs);
  }

  switch (cmd) {
    case 'add_annual_document_row': {
      const name = String(payload.document_name_he ?? '').trim();
      if (!name) throw badRequest('שם מסמך נדרש');
      const sortOrder = payload.sort_order != null ? Number(payload.sort_order) : 9990;
      const payloadYear = parseAnnualWorkingTaxYear(payload.tax_year);
      const rowTaxYear = payloadYear ?? workingTaxYear;
      if (payloadYear != null) {
        await ensureSystemDocumentRows(orgId, clientId, scope, {
          workingTaxYear: payloadYear,
          yearColumnSupported,
          onlyRequired: true,
        });
      }
      mutation = {
        kind: 'insert_document_row',
        row: {
          source_type: 'custom',
          system_key: null,
          document_name_he: name,
          description_he: null,
          required: false,
          include_in_client_list: defaultIncludeInClientList({ sourceType: 'custom', tabScope: scope }),
          sort_order: Number.isFinite(sortOrder) ? sortOrder : 9990,
          received: false,
          row_note: null,
          file_asset_id: null,
          ...(yearColumnSupported && scope === 'annual_report' ? { tax_year: rowTaxYear } : {}),
        },
      };
      await auditAnnual(ctx, orgId, clientId, cmd, { document_name_he: name });
      break;
    }
    case 'update_annual_document_row': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      const isCustom = String(row.source_type) === 'custom';
      const patch: Record<string, unknown> = {};
      if (payload.document_name_he !== undefined) {
        if (!isCustom) throw badRequest('לא ניתן לערוך שם לשורת מערכת');
        const n = String(payload.document_name_he ?? '').trim();
        if (!n) throw badRequest('שם מסמך ריק');
        patch.document_name_he = n;
      }
      if (payload.row_note !== undefined) patch.row_note = payload.row_note == null || payload.row_note === '' ? null : String(payload.row_note);
      if (payload.sort_order !== undefined) {
        if (!isCustom) throw badRequest('לא ניתן לשנות סדר לשורת מערכת');
        const so = Number(payload.sort_order);
        if (Number.isFinite(so)) patch.sort_order = so;
      }
      if (payload.include_in_client_list !== undefined && (await supportsAnnualClientListColumns())) {
        patch.include_in_client_list = Boolean(payload.include_in_client_list);
      }
      if (Object.keys(patch).length === 0) throw badRequest('אין שדות לעדכון');
      mutation = { kind: 'update_document_row', row_id: rowId, set: patch };
      await auditAnnual(ctx, orgId, clientId, cmd, { row_id: rowId, keys: Object.keys(patch) });
      break;
    }
    case 'remove_annual_document_row': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      if (String(row.source_type) !== 'custom') throw badRequest('לא ניתן למחוק שורת מערכת');
      mutation = { kind: 'delete_document_row', row_id: rowId, require_custom: true };
      await auditAnnual(ctx, orgId, clientId, cmd, { row_id: rowId });
      break;
    }
    case 'toggle_annual_document_received': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const received = payload.received === true || payload.received === 'yes' || payload.received === 'כן';
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      if (Boolean(row.received) === received) {
        skipVersionBump = true;
        skipWorkEngine = true;
        break;
      }
      mutation = { kind: 'update_document_row', row_id: rowId, set: { received } };
      await auditAnnual(ctx, orgId, clientId, cmd, { row_id: rowId, received });
      break;
    }
    case 'attach_annual_document_file': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const fileAssetId = String(payload.file_asset_id ?? '');
      if (!fileAssetId) throw badRequest('row_id וקובץ נדרשים');
      await assertAnnualReportFileOpenAllowed(orgId, clientId, fileAssetId, scope);
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      if (String(row.file_asset_id ?? '') === fileAssetId) {
        skipVersionBump = true;
        skipWorkEngine = true;
        break;
      }
      mutation = { kind: 'update_document_row', row_id: rowId, set: { file_asset_id: fileAssetId } };
      await auditAnnual(ctx, orgId, clientId, cmd, { row_id: rowId, file_asset_id: fileAssetId });
      break;
    }
    case 'remove_annual_document_file': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      if (!row.file_asset_id) {
        skipVersionBump = true;
        skipWorkEngine = true;
        break;
      }
      mutation = {
        kind: 'update_document_row',
        row_id: rowId,
        set: { file_asset_id: null },
        require_existing_file: true,
      };
      await auditAnnual(ctx, orgId, clientId, cmd, { row_id: rowId });
      break;
    }
    case 'begin_annual_document_direct_upload': {
      const rowIdRaw = String(payload.row_id ?? '').trim();
      const submissionId = String(payload.submission_id ?? '').trim();
      let rowId: string | undefined;
      if (rowIdRaw) {
        rowId = await resolveRowId(rowIdRaw);
        const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
        if (!row) throw badRequest('שורה לא נמצאה');
      } else if (submissionId) {
        const row = await fetchSubmissionRow(orgId, clientId, submissionId, scope);
        if (!row) throw badRequest('רשומת הגשה לא נמצאה');
      } else {
        throw badRequest('row_id וקובץ נדרשים');
      }
      const beginSession = await beginAnnualDocumentDirectUpload({
        ctx,
        orgId,
        clientId,
        scope,
        fileName: String(payload.file_name ?? ''),
        fileSize: Number(payload.file_size),
        claimedMime: payload.mime_type == null ? null : String(payload.mime_type),
        rowId,
        submissionId: rowId ? undefined : submissionId,
      });
      const versionRow = await loadAnnualProfile(orgId, clientId, scope, scoped);
      directUploadBegin = {
        ...beginSession,
        read_model_version: versionRow?.read_model_version ?? expected,
      };
      await auditAnnual(ctx, orgId, clientId, cmd, {
        file_name: String(payload.file_name ?? ''),
        file_size: Number(payload.file_size),
        row_id: rowId ?? null,
        submission_id: rowId ? null : submissionId || null,
      });
      break;
    }
    case 'complete_annual_document_direct_upload': {
      const completeMs = Date.now();
      const rowIdRaw = String(payload.row_id ?? '').trim();
      const asset = await completeAnnualDocumentDirectUpload({
        ctx,
        orgId,
        clientId,
        scope,
        storageKey: String(payload.storage_key ?? ''),
        fileName: String(payload.file_name ?? ''),
        claimedMime: payload.mime_type == null ? null : String(payload.mime_type),
        uploadSessionId: String(payload.upload_session_id ?? ''),
        rowId: rowIdRaw ? await resolveRowId(rowIdRaw) : undefined,
        submissionId: String(payload.submission_id ?? '').trim() || undefined,
      });
      mark('direct_upload_complete_storage', completeMs);
      if (asset.rowId) {
        mutation = {
          kind: 'update_document_row',
          row_id: asset.rowId,
          set: { file_asset_id: asset.file_asset_id },
        };
        await auditAnnual(ctx, orgId, clientId, cmd, {
          row_id: asset.rowId,
          file_asset_id: asset.file_asset_id,
        });
      } else if (asset.submissionId) {
        const row = await fetchSubmissionRow(orgId, clientId, asset.submissionId, scope);
        if (!row) throw badRequest('רשומת הגשה לא נמצאה');
        mutation = {
          kind: 'update_submission_row',
          row_id: asset.submissionId,
          set: { file_asset_id: asset.file_asset_id },
        };
        await auditAnnual(ctx, orgId, clientId, cmd, {
          submission_id: asset.submissionId,
          file_asset_id: asset.file_asset_id,
        });
      } else {
        throw badRequest('row_id וקובץ נדרשים');
      }
      break;
    }
    case 'add_annual_submission_date': {
      const taxYear = Number(payload.tax_year);
      if (!Number.isFinite(taxYear) || taxYear < 1900 || taxYear > 2200) throw badRequest('שנת מס לא תקינה');
      const submittedOn = String(payload.submitted_at ?? payload.submitted_on ?? '').trim().slice(0, 10);
      if (!submittedOn) throw badRequest('תאריך הגשה נדרש');
      const status = payload.status != null ? String(payload.status).trim() || 'submitted' : 'submitted';
      const cleanNote = payload.note == null || payload.note === '' ? null : String(payload.note);
      const note = attachLegacyScopeMarker(cleanNote, scope, scoped);
      mutation = {
        kind: 'insert_submission_row',
        row: {
          tax_year: taxYear,
          submitted_on: submittedOn,
          status,
          note,
          sort_order: 0,
        },
      };
      await auditAnnual(ctx, orgId, clientId, cmd, { tax_year: taxYear, submitted_on: submittedOn });
      break;
    }
    case 'update_annual_submission_date': {
      const submissionId = String(payload.submission_id ?? '');
      if (!submissionId) throw badRequest('submission_id נדרש');
      const patch: Record<string, unknown> = {};
      if (payload.tax_year !== undefined) {
        const ty = Number(payload.tax_year);
        if (!Number.isFinite(ty)) throw badRequest('שנת מס לא תקינה');
        patch.tax_year = ty;
      }
      if (payload.submitted_at !== undefined || payload.submitted_on !== undefined) {
        const d = String(payload.submitted_at ?? payload.submitted_on ?? '').trim().slice(0, 10);
        if (!d) throw badRequest('תאריך ריק');
        patch.submitted_on = d;
      }
      if (payload.status !== undefined) patch.status = String(payload.status ?? 'submitted').trim() || 'submitted';
      if (payload.note !== undefined) {
        const cleanNote = payload.note == null || payload.note === '' ? null : String(payload.note);
        patch.note = attachLegacyScopeMarker(cleanNote, scope, scoped);
      }
      if (Object.keys(patch).length === 0) throw badRequest('אין שדות לעדכון');
      mutation = { kind: 'update_submission_row', row_id: submissionId, set: patch };
      await auditAnnual(ctx, orgId, clientId, cmd, { submission_id: submissionId, keys: Object.keys(patch) });
      break;
    }
    case 'remove_annual_submission_date': {
      const submissionId = String(payload.submission_id ?? '');
      if (!submissionId) throw badRequest('submission_id נדרש');
      mutation = { kind: 'delete_submission_row', row_id: submissionId };
      await auditAnnual(ctx, orgId, clientId, cmd, { submission_id: submissionId });
      break;
    }
    case 'attach_annual_submission_file': {
      const submissionId = String(payload.submission_id ?? '');
      const fileAssetId = String(payload.file_asset_id ?? '');
      if (!submissionId || !fileAssetId) throw badRequest('submission_id וקובץ נדרשים');
      const row = await fetchSubmissionRow(orgId, clientId, submissionId, scope);
      if (!row) throw badRequest('רשומת הגשה לא נמצאה');
      await assertAnnualReportFileOpenAllowed(orgId, clientId, fileAssetId, scope);
      mutation = {
        kind: 'update_submission_row',
        row_id: submissionId,
        set: { file_asset_id: fileAssetId },
      };
      await auditAnnual(ctx, orgId, clientId, cmd, { submission_id: submissionId, file_asset_id: fileAssetId });
      break;
    }
    case 'update_annual_notes': {
      const notes = payload.notes == null ? null : String(payload.notes);
      mutation = { kind: 'update_profile', set: { notes } };
      await auditAnnual(ctx, orgId, clientId, cmd, { notes_len: notes?.length ?? 0 });
      break;
    }
    case 'copy_previous_capital_declaration': {
      if (scope !== 'capital_declaration') throw badRequest('פקודה זו זמינה רק בהצהרת הון');
      let prevQ = supabaseAdmin
        .from('client_annual_submission_rows')
        .select('id, file_asset_id, tax_year, submitted_on')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .not('file_asset_id', 'is', null);
      if (scoped) prevQ = prevQ.eq('tab_scope', scope);
      if (!scoped) prevQ = prevQ.like('note', `${LEGACY_SCOPE_MARKER.capital_declaration}%`);
      const targetQ = supabaseAdmin
        .from('client_annual_document_rows')
        .select('id')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('source_type', 'system')
        .eq('system_key', 'initial_declaration_copy')
        .match(scoped ? { tab_scope: scope } : {})
        .limit(1);
      const [prevRes, targetRes] = await Promise.all([
        prevQ.order('tax_year', { ascending: false }).order('submitted_on', { ascending: false }).limit(1),
        targetQ,
      ]);
      if (prevRes.error) throw new AppError(500, prevRes.error.message ?? 'previous declaration read failed', 'SUPABASE_ERROR');
      const prev = (prevRes.data?.[0] ?? null) as { id: string; file_asset_id: string | null; tax_year: number; submitted_on: string } | null;
      if (!prev?.file_asset_id) throw badRequest('לא נמצאה הצהרת הון קודמת עם מסמך');
      const targetRows = targetRes.data;
      const targetErr = targetRes.error;
      if (targetErr) throw new AppError(500, targetErr.message ?? 'target document row read failed', 'SUPABASE_ERROR');
      const targetRowId = String((targetRows?.[0] as { id?: string } | undefined)?.id ?? '');
      if (!targetRowId) throw badRequest('שורת יעד לא נמצאה');

      mutation = {
        kind: 'update_document_row',
        row_id: targetRowId,
        set: {
          file_asset_id: prev.file_asset_id,
          received: true,
          row_note: `הועתק מהצהרה קודמת (${prev.tax_year})`,
        },
      };
      await auditAnnual(ctx, orgId, clientId, cmd, { from_submission_id: prev.id, target_row_id: targetRowId });
      break;
    }
    case 'set_capital_declaration_operational_target_date': {
      if (scope !== 'capital_declaration') throw badRequest('פקודה זו זמינה רק בהצהרת הון');
      const { setCapitalDeclarationOperationalTargetDate } = await import(
        './client-operations-annual-capital-operational.service.js'
      );
      const periodKey = String(payload.operational_period_key ?? '').trim() || currentUtcOperationalPeriodKey();
      await setCapitalDeclarationOperationalTargetDate({
        ctx,
        clientId,
        operationalPeriodKey: periodKey,
        operationalTargetDate: payload.operational_target_date,
      });
      mutation = { kind: 'bump_only' };
      await auditAnnual(ctx, orgId, clientId, cmd, {
        operational_period_key: periodKey,
        operational_target_date: payload.operational_target_date ?? null,
      });
      break;
    }
    case 'set_annual_document_client_list_inclusion': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      mutation = {
        kind: 'update_document_row',
        row_id: rowId,
        set: { include_in_client_list: Boolean(payload.include_in_client_list) },
      };
      await auditAnnual(ctx, orgId, clientId, cmd, {
        row_id: rowId,
        include_in_client_list: Boolean(payload.include_in_client_list),
      });
      break;
    }
    case 'generate_client_document_list_pdf': {
      skipVersionBump = true;
      skipWorkEngine = true;
      const ensureMs = Date.now();
      const officeP = Promise.all([
        supabaseAdmin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
        supabaseAdmin
          .from('organization_settings')
          .select(
            'organization_name, display_name_on_documents, phone, display_phone_on_documents, email, display_email_on_documents, logo_file_asset_id, display_logo_on_documents, display_logo_on_emails, whatsapp_number',
          )
          .eq('organization_id', orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('clients')
          .select('display_name')
          .eq('id', clientId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      ]);
      await ensureSystemDocumentRows(orgId, clientId, scope, {
        workingTaxYear,
        yearColumnSupported,
      });
      mark('ensure_catalog', ensureMs);
      const listReadMs = Date.now();
      let listDocQ = supabaseAdmin
        .from('client_annual_document_rows')
        .select('*')
        .eq('organization_id', orgId)
        .eq('client_id', clientId);
      if (scoped) listDocQ = listDocQ.eq('tab_scope', scope);
      const [{ data: listDocRows, error: listDocErr }, office] = await Promise.all([listDocQ, officeP]);
      if (listDocErr) throw annualDbError('client document list read failed', listDocErr);
      const listWorkingRows = workingDocumentRowsForTaxYear(
        ((listDocRows ?? []) as Array<Record<string, unknown> & { tax_year?: number | null }>),
        { yearColumnSupported, workingTaxYear, tabScope: scope },
      );
      const selectedRowIds = Array.isArray(payload.selected_row_ids)
        ? payload.selected_row_ids.map((id) => String(id ?? '').trim()).filter(Boolean)
        : null;
      const persistedListRows = listWorkingRows.map((row) => asDocumentListInput(row as Record<string, unknown>));
      const remappedSelected = selectedRowIds
        ? remapSelectedClientDocumentListRowIds(selectedRowIds, persistedListRows)
        : null;
      const workingIds = persistedListRows.map((row) => row.row_id).filter(Boolean);
      mark('list_read', listReadMs);
      const applyP = remappedSelected
        ? applyAnnualDocumentClientListSelection({
            orgId,
            clientId,
            tabScope: scope,
            rowIds: workingIds,
            selectedRowIds: remappedSelected,
          })
        : Promise.resolve();
      const generateMs = Date.now();
      await Promise.all([
        applyP,
        generateAnnualClientDocumentListPdf({
          ctx,
          orgId,
          clientId,
          scope,
          documentRows: persistedListRows as unknown as Array<Record<string, unknown>>,
          workingTaxYear,
          assignedDueDate: scope === 'capital_declaration' ? String(payload.declaration_date ?? '').trim() || null : null,
          selectedRowIds: remappedSelected,
          officePreload: {
            org: (office[0].data as { name?: string | null } | null) ?? null,
            settings: (office[1].data as Record<string, unknown> | null) ?? null,
            client: (office[2].data as { display_name?: string | null } | null) ?? null,
          },
        }),
      ]);
      mark('generate_pdf', generateMs);
      const auditMs = Date.now();
      await auditAnnual(ctx, orgId, clientId, cmd, {
        tab_scope: scope,
        working_tax_year: workingTaxYear,
        selected_count: selectedRowIds?.length ?? null,
      });
      mark('audit', auditMs);
      break;
    }
    case 'send_client_document_list_via_docflow': {
      skipVersionBump = true;
      skipWorkEngine = true;
      await sendAnnualClientDocumentListViaDocflow({
        ctx,
        orgId,
        clientId,
        scope,
        threadId: String(payload.thread_id ?? ''),
        sendId: payload.send_id != null ? String(payload.send_id) : null,
      });
      await auditAnnual(ctx, orgId, clientId, cmd, { thread_id: String(payload.thread_id ?? ''), tab_scope: scope });
      break;
    }
    case 'send_client_document_list_via_email': {
      skipVersionBump = true;
      skipWorkEngine = true;
      await sendAnnualClientDocumentListViaEmail({
        ctx,
        orgId,
        clientId,
        scope,
        sendId: payload.send_id != null ? String(payload.send_id) : null,
      });
      await auditAnnual(ctx, orgId, clientId, cmd, { tab_scope: scope, channel: 'email' });
      break;
    }
    case 'open_client_secure_document_intake': {
      skipVersionBump = true;
      skipWorkEngine = true;
      await setClientSecureDocumentIntakeOpen({
        ctx,
        orgId,
        clientId,
        scope,
        taxYear: scope === 'annual_report' ? workingTaxYear : null,
        open: true,
      });
      await auditAnnual(ctx, orgId, clientId, cmd, { tab_scope: scope, intake: 'open' });
      break;
    }
    case 'close_client_secure_document_intake': {
      skipVersionBump = true;
      skipWorkEngine = true;
      await setClientSecureDocumentIntakeOpen({
        ctx,
        orgId,
        clientId,
        scope,
        taxYear: scope === 'annual_report' ? workingTaxYear : null,
        open: false,
      });
      await auditAnnual(ctx, orgId, clientId, cmd, { tab_scope: scope, intake: 'closed' });
      break;
    }
    case 'ack_client_received_documents': {
      skipVersionBump = true;
      skipWorkEngine = true;
      await ackClientReceivedDocuments({
        ctx,
        orgId,
        folderId: String(payload.folder_id ?? ''),
        viewedThroughAt: String(payload.viewed_through_at ?? ''),
        viewedThroughId: String(payload.viewed_through_id ?? ''),
      });
      break;
    }
    case AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND: {
      skipVersionBump = true;
      skipWorkEngine = true;
      await setOwnerAuthorizedIntakeTestClient({ ctx, orgId, clientId, authorized: true });
      await auditAnnual(ctx, orgId, clientId, cmd, { owner_authorized_intake_test: true });
      break;
    }
    case REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND: {
      skipVersionBump = true;
      skipWorkEngine = true;
      await setOwnerAuthorizedIntakeTestClient({ ctx, orgId, clientId, authorized: false });
      await auditAnnual(ctx, orgId, clientId, cmd, { owner_authorized_intake_test: false });
      break;
    }
    case 'assign_client_received_document': {
      const rowId = await resolveRowId(String(payload.row_id ?? ''));
      const received = await loadReceivedFileAssetForAssign({
        orgId,
        clientId,
        receivedFileId: String(payload.received_file_id ?? ''),
      });
      const row = await fetchDocumentRow(orgId, clientId, rowId, scope);
      if (!row) throw badRequest('שורה לא נמצאה');
      if (row.file_asset_id) throw badRequest('Document row already has a file');
      mutation = { kind: 'update_document_row', row_id: rowId, set: { file_asset_id: received.file_asset_id } };
      skipWorkEngine = true;
      await auditAnnual(ctx, orgId, clientId, cmd, {
        row_id: rowId,
        file_asset_id: received.file_asset_id,
        received_file_id: String(payload.received_file_id ?? ''),
      });
      break;
    }
    case 'select_annual_working_tax_year': {
      if (scope !== 'annual_report') throw badRequest('פקודה זו זמינה רק בדוח שנתי');
      const taxYear = parseAnnualWorkingTaxYear(payload.tax_year);
      if (taxYear == null) throw badRequest('שנת מס לא תקינה');
      if (!yearColumnSupported) {
        await auditAnnual(ctx, orgId, clientId, cmd, { tax_year: taxYear, persisted: false });
        break;
      }
      await ensureSystemDocumentRows(orgId, clientId, scope, {
        workingTaxYear: taxYear,
        yearColumnSupported,
        onlyRequired: true,
      });
      mutation = { kind: 'update_profile', set: { working_tax_year: taxYear } };
      await auditAnnual(ctx, orgId, clientId, cmd, { tax_year: taxYear, persisted: true });
      break;
    }
    default:
      throw badRequest('סוג פקודה לא מוכר');
  }

  const skipRegistryInvalidate =
    cmd === 'set_annual_document_client_list_inclusion' ||
    cmd === 'generate_client_document_list_pdf' ||
    cmd === 'send_client_document_list_via_docflow' ||
    cmd === 'send_client_document_list_via_email' ||
    cmd === 'open_client_secure_document_intake' ||
    cmd === 'close_client_secure_document_intake' ||
    cmd === 'ack_client_received_documents' ||
    cmd === AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND ||
    cmd === REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND;

  if (!skipVersionBump) {
    const persistWorkEvent = Boolean(orgId) && !skipWorkEngine && !skipRegistryInvalidate;
    const atomicMutation: AnnualDocumentCommandMutation | null =
      mutation ?? (persistWorkEvent ? { kind: 'bump_only' } : null);
    if (atomicMutation) {
      const persistMs = Date.now();
      const atomic = await applyAnnualDocumentCommandAtomic({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        clientId,
        tabScope: scope,
        expectedVersion: expected,
        mutation: atomicMutation,
        persistWorkEvent,
      });
      mark('atomic_document_command', persistMs);
      if (atomic.work_event_id) {
        if (atomic.work_event_inserted) {
          await writeAudit({
            organizationId: orgId,
            actorUserId: ctx.user.id,
            moduleCode: 'work_engine',
            entityType: 'work_event',
            entityId: atomic.work_event_id,
            action: AUDIT_ACTIONS.WORK_EVENT_RECEIVED,
            payload: {
              persist_for_scheduler: true,
              source_module: 'client_operations',
              work_event_id: atomic.work_event_id,
            },
          });
        }
        scheduleAnnualWorkEventMapping(orgId);
      }
    } else {
      const bumpMs = Date.now();
      await bumpReadModelVersion(orgId, clientId, expected, ctx.user.id, scope);
      mark('bump_version', bumpMs);
    }
  }
  logClientOperationsTiming({
    event: 'annual_tab_named_command',
    command: cmd,
    duration_ms: Date.now() - started,
    stage_timings,
    organization_id: orgId,
  });
  return {
    workEngineSync: null,
    /** Document write, OCC bump and Work Engine persist committed in one RPC. */
    awaitWorkEngine: false,
    directUploadBegin,
  };
  });
}
