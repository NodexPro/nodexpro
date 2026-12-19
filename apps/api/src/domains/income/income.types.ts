import type { IncomeDocumentDetailsStep } from './income-document-details-step.builders.js';
import type { IncomeRecipientSearchModel } from './income-recipient.service.js';
import { INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT } from './income-document-tax-invoice-credit.pure.js';
export { INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT };

export const INCOME_CONTEXT_AGGREGATE_KEY = 'income_workspace_context_aggregate' as const;
export const INCOME_WORKSPACE_AGGREGATE_KEY = 'income_workspace_aggregate' as const;

export const INCOME_COMMAND_SELECT_ISSUER = 'select_income_issuer_context' as const;
export const INCOME_COMMAND_CREATE_CUSTOMER = 'create_income_customer' as const;
export const INCOME_COMMAND_CREATE_CUSTOMER_FOR_ISSUER = 'create_income_customer_for_issuer' as const;
export const INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER = 'update_income_customer_for_issuer' as const;
export const INCOME_COMMAND_CREATE_ONE_TIME_CUSTOMER = 'create_one_time_income_customer' as const;
export const INCOME_COMMAND_CREATE_ITEM = 'create_income_item' as const;
export const INCOME_COMMAND_CREATE_DRAFT = 'create_income_document_draft' as const;
export const INCOME_COMMAND_UPDATE_DRAFT = 'update_income_document_draft' as const;
export const INCOME_COMMAND_CANCEL_DRAFT = 'cancel_income_document_draft' as const;
export const INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT =
  'convert_income_document_to_draft' as const;
export const INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT =
  'cancel_income_preliminary_document' as const;
export const INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT =
  'begin_edit_income_preliminary_document' as const;
export const INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT =
  'reopen_income_preliminary_document' as const;
export const INCOME_COMMAND_ISSUE_DOCUMENT = 'issue_income_document' as const;
export const INCOME_COMMAND_ISSUE_AND_SEND_DOCUMENT = 'issue_and_send_income_document' as const;
export const INCOME_COMMAND_SEARCH_RECIPIENTS = 'search_income_recipients' as const;
export const INCOME_COMMAND_SELECT_RECIPIENT = 'select_income_recipient' as const;
export const INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT = 'set_income_recipient_snapshot' as const;
export const INCOME_COMMAND_SAVE_RECIPIENT_FOR_FUTURE = 'save_income_recipient_for_future' as const;
export const INCOME_COMMAND_RETRY_ACCOUNTING_POSTING = 'retry_income_document_accounting_posting' as const;
export const INCOME_COMMAND_RETRY_PDF_RENDER = 'retry_income_document_pdf_render' as const;
export const INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL = 'send_income_document_by_email' as const;
export const INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW = 'send_income_document_by_docflow' as const;
export const INCOME_COMMAND_BEGIN_WIZARD_DRAFT = 'begin_income_wizard_document_draft' as const;
export const INCOME_COMMAND_ADD_LINE = 'add_income_document_line' as const;
export const INCOME_COMMAND_UPDATE_LINE = 'update_income_document_line' as const;
export const INCOME_COMMAND_DELETE_LINE = 'delete_income_document_line' as const;
export const INCOME_COMMAND_REORDER_LINES = 'reorder_income_document_lines' as const;
export const INCOME_COMMAND_UPDATE_DRAFT_SETTINGS = 'update_income_document_draft_settings' as const;
export const INCOME_COMMAND_UPDATE_NOTES = 'update_income_document_notes' as const;
export const INCOME_COMMAND_UPDATE_DELIVERY_CONTACT = 'update_income_document_delivery_contact' as const;
export const INCOME_COMMAND_UPDATE_ALLOCATION_NUMBER =
  'update_income_document_allocation_number' as const;
export const INCOME_COMMAND_SAVE_DRAFT = 'save_income_document_draft' as const;
export const INCOME_COMMAND_RESUME_DRAFT = 'resume_income_document_draft' as const;
export const INCOME_COMMAND_GENERATE_PREVIEW = 'generate_income_document_preview' as const;
export const INCOME_COMMAND_UPDATE_DISCOUNT = 'update_income_document_discount' as const;
export {
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT,
  INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO,
  INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE,
} from './income-document-branding.types.js';
import {
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT,
  INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO,
  INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE,
} from './income-document-branding.types.js';
import { INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT } from './income-document-payment.pure.js';
export { INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT };

export type { IncomeDocumentDetailsStep } from './income-document-details-step.builders.js';
export type {
  IncomeDocumentBrandingProfileAggregate,
  IncomeDocumentBrandingSettingsEntrypoint,
  IncomeBrandingPreviewDraftCommandResponse,
  IncomeDocumentBrandingStudioPreviewDraftResult,
} from './income-document-branding.types.js';

export const INCOME_MODULE_CODE = 'income' as const;

export type IncomeActingMode = 'self' | 'office_representative';

export type IncomeDocumentType =
  | 'receipt'
  | 'tax_invoice'
  | 'tax_invoice_receipt'
  | 'credit_tax_invoice'
  | 'deal_invoice'
  | 'quote';

export type IncomeItemType = 'service' | 'product';

export const INCOME_PERMISSIONS = {
  view: 'income.view',
  edit: 'income.edit',
  issue: 'income.issue',
  issueOnBehalf: 'income.issue_on_behalf',
} as const;

export interface IncomeWorkspaceWarning {
  code: string;
  message: string;
}

export interface IncomeAllowedActingMode {
  mode: IncomeActingMode;
  label: string;
  enabled: boolean;
  reason: string | null;
}

export interface IncomeIssuerOption {
  issuer_business_id: string;
  acting_mode: IncomeActingMode;
  label: string;
  represented_client_id: string | null;
}

export interface IncomeWorkspacePermissions {
  view: boolean;
  edit: boolean;
  issue: boolean;
  issue_on_behalf: boolean;
}

export type IncomeClientDocumentManagementActionIconKey =
  | 'settings'
  | 'end_customers'
  | 'reports'
  | 'ledger'
  | 'retainer'
  | 'at'
  | 'more'
  | 'plus';

export interface IncomeClientDocumentManagementRowAction {
  key: string;
  label: string;
  icon_key: IncomeClientDocumentManagementActionIconKey;
  command: string | null;
  command_payload: Record<string, unknown>;
  enabled: boolean;
  disabled_reason: string | null;
}

export type IncomeClientDocumentTypeCounterKey =
  | 'quote'
  | 'deal_invoice'
  | 'tax_invoice'
  | 'tax_invoice_receipt'
  | 'receipt'
  | 'credit_tax_invoice'
  | 'draft';

export interface IncomeClientDocumentTypeCounter {
  key: IncomeClientDocumentTypeCounterKey;
  label: string;
  count: number;
  tone: string;
  tooltip_label: string;
  action_key: 'open_documents_by_type';
  /** Backend-ready open context; FE must not invent parent/customer linkage. */
  action_params?: {
    represented_client_id: string;
    income_customer_id: string | null;
  };
}

export const INCOME_DOCUMENT_EMAIL_HISTORY_AGGREGATE_KEY =
  'income_document_email_history_aggregate' as const;
export const INCOME_REPRESENTED_CLIENT_EMAIL_HISTORY_AGGREGATE_KEY =
  'income_represented_client_email_history_aggregate' as const;
export const INCOME_DOCUMENT_DOCFLOW_SEND_AGGREGATE_KEY =
  'income_document_docflow_send_aggregate' as const;

export interface IncomeDocumentDocflowDeliveryAction {
  key: 'open_docflow_send';
  icon_key: 'docflow';
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
  send_aggregate_key: typeof INCOME_DOCUMENT_DOCFLOW_SEND_AGGREGATE_KEY;
  send_aggregate_params: { income_document_id: string };
}

export interface IncomeDocumentDocflowDeliveryBlock {
  attempt_count: number;
  status_label: string;
  send_enabled: boolean;
  send_disabled_reason: string | null;
  action: IncomeDocumentDocflowDeliveryAction;
}

export interface IncomeDocumentDocflowHistoryAttemptRow {
  attempt_id: string;
  sent_at_display: string | null;
  result: 'pending' | 'sent' | 'failed';
  result_label: string;
  failure_reason: string | null;
  docflow_thread_id: string | null;
  docflow_message_id: string | null;
  body_preview: string | null;
}

export type IncomeDocumentPdfSendStatusKey =
  | 'pdf_pending'
  | 'pdf_failed'
  | 'pdf_ready'
  | 'pdf_unavailable';

export interface IncomeDocumentPdfSendReadinessView {
  status_key: IncomeDocumentPdfSendStatusKey;
  status_label: string;
  /** User-facing detail when not ready; null when PDF gate passes. */
  message: string | null;
}

export interface IncomeDocumentDocflowSendForm {
  visible: boolean;
  command: typeof INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW;
  income_document_id: string;
  idempotency_key: string;
  confirm_label: string;
  fields: [];
  enabled: boolean;
  disabled_reason: string | null;
  disabled_reason_key: string | null;
}

export interface IncomeDocumentDocflowSendAggregate {
  aggregate_key: typeof INCOME_DOCUMENT_DOCFLOW_SEND_AGGREGATE_KEY;
  income_document_id: string;
  document_number: string;
  document_type_label: string;
  represented_client_id: string | null;
  client_display_name: string | null;
  pdf_send_readiness: IncomeDocumentPdfSendReadinessView;
  table_columns: Array<{ key: string; label: string }>;
  rows: IncomeDocumentDocflowHistoryAttemptRow[];
  send_form: IncomeDocumentDocflowSendForm;
  allowed_actions: string[];
  empty_state: { visible: boolean; title: string; description: string | null };
}

export interface IncomeDocumentEmailDeliveryAction {
  key: 'open_email_history';
  icon_key: 'at';
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
  history_aggregate_key: typeof INCOME_DOCUMENT_EMAIL_HISTORY_AGGREGATE_KEY;
  history_aggregate_params: { income_document_id: string };
}

export interface IncomeDocumentEmailDeliveryBlock {
  attempt_count: number;
  status_label: string;
  send_enabled: boolean;
  send_disabled_reason: string | null;
  action: IncomeDocumentEmailDeliveryAction;
}

export interface IncomeDocumentEmailHistoryAttemptRow {
  attempt_id: string;
  sent_at_display: string | null;
  recipient_email: string | null;
  result: 'pending' | 'sent' | 'failed';
  result_label: string;
  failure_reason: string | null;
  provider_message_id: string | null;
  subject_preview: string | null;
}

export interface IncomeDocumentEmailSendFormField {
  key: string;
  label: string;
  required: boolean;
  type: 'email';
  default_value?: string | null;
}

export interface IncomeDocumentEmailSendForm {
  visible: boolean;
  command: typeof INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL;
  income_document_id: string;
  idempotency_key: string;
  fields: IncomeDocumentEmailSendFormField[];
  enabled: boolean;
  disabled_reason: string | null;
  disabled_reason_key: string | null;
}

/** Ready-to-render Send Invoice view. Frontend must not infer sender/recipient/PDF meaning. */
export interface IncomeDocumentEmailSendView {
  title: string;
  sender_label: string;
  sender_display_name: string;
  recipient_name_label: string;
  recipient_display_name: string;
  document_label: string;
  document_display: string;
  attachment_filename: string | null;
  attachment_ready: boolean;
  email_label: string;
  email_editable: boolean;
  send_button_label: string;
  send_disabled_user_message: string | null;
  history_toggle_label: string;
  history_available: boolean;
}

export interface IncomeDocumentEmailHistoryAggregate {
  aggregate_key: typeof INCOME_DOCUMENT_EMAIL_HISTORY_AGGREGATE_KEY;
  income_document_id: string;
  document_number: string;
  document_type_label: string;
  represented_client_id: string | null;
  /** New-send recipient default from invoice customer contact (same as send_form default_value). */
  recipient_email_default: string | null;
  pdf_send_readiness: IncomeDocumentPdfSendReadinessView;
  table_columns: Array<{ key: string; label: string }>;
  rows: IncomeDocumentEmailHistoryAttemptRow[];
  send_form: IncomeDocumentEmailSendForm;
  send_view: IncomeDocumentEmailSendView;
  allowed_actions: string[];
  empty_state: { visible: boolean; title: string; description: string | null };
}

export interface IncomeRepresentedClientEmailHistoryAttemptRow {
  attempt_id: string;
  income_document_id: string;
  document_number: string | null;
  document_type_label: string | null;
  sent_at_display: string | null;
  recipient_email: string | null;
  result: 'pending' | 'sent' | 'failed';
  result_label: string;
  failure_reason: string | null;
  subject_preview: string | null;
}

export interface IncomeRepresentedClientEmailHistoryAggregate {
  aggregate_key: typeof INCOME_REPRESENTED_CLIENT_EMAIL_HISTORY_AGGREGATE_KEY;
  represented_client_id: string;
  /** Present when history is scoped to a single end customer. */
  income_customer_id?: string | null;
  /**
   * Primary identity for the modal title.
   * Recipient display name when income_customer_id is scoped; otherwise issuer/client.
   */
  client_display_name: string;
  /**
   * Ready-to-render secondary issuer line when history is recipient-scoped
   * (e.g. "מנפיק: Test3"). Null for issuer-level history.
   */
  issuer_context_label: string | null;
  table_columns: Array<{ key: string; label: string }>;
  rows: IncomeRepresentedClientEmailHistoryAttemptRow[];
  allowed_actions: string[];
  empty_state: { visible: boolean; title: string; description: string | null };
}

export const WORK_ENGINE_INVOICES_CLIENT_DOCUMENTS_BY_TYPE_AGGREGATE_KEY =
  'work_engine_invoices_client_documents_by_type_aggregate' as const;

export interface IncomeDocumentRecordPaymentFormField {
  key: string;
  label: string;
  type: 'number' | 'date' | 'text' | 'select' | 'textarea' | 'hidden';
  required: boolean;
  options?: Array<{ value: string; label: string }>;
  default_value?: string | null;
}

export interface IncomeDocumentRecordPaymentForm {
  visible: boolean;
  enabled: boolean;
  disabled_reason: string | null;
  command: 'record_income_document_payment';
  income_document_id: string;
  title: 'רישום תשלום';
  fields: IncomeDocumentRecordPaymentFormField[];
  additional_payment: {
    required: boolean;
    confirmation: {
      visible: true;
      title: string;
      message: string;
      confirm_label: string;
      cancel_label: string;
      command_field: 'additional_payment_confirmed';
    } | null;
  };
}

export const INCOME_ISSUED_DOCUMENT_VIEW_AGGREGATE_KEY =
  'income_issued_document_view_aggregate' as const;

/** Visual issued document view — independent of PDF binary readiness. */
export type IncomeIssuedDocumentViewAction = {
  action_key: 'open_document';
  label: string;
  enabled: boolean;
  view_mode: 'issued_html';
  income_document_id: string;
  view_aggregate_key: typeof INCOME_ISSUED_DOCUMENT_VIEW_AGGREGATE_KEY;
  view_aggregate_params: { income_document_id: string };
  disabled_reason: string | null;
};

/** Binary PDF download / print / email attachment capability. */
export type IncomeIssuedDocumentPdfAction = {
  action_key: 'download_pdf';
  label: string;
  enabled: boolean;
  income_document_id: string;
  pdf_download_path: string | null;
  pdf_status_key: 'pdf_pending' | 'pdf_failed' | 'pdf_ready' | 'pdf_unavailable';
  pdf_status_label: string;
  disabled_reason: string | null;
  retry_command: typeof INCOME_COMMAND_RETRY_PDF_RENDER | null;
};

export interface IncomeIssuedDocumentViewAggregate {
  aggregate_key: typeof INCOME_ISSUED_DOCUMENT_VIEW_AGGREGATE_KEY;
  income_document_id: string;
  document_number: string;
  document_type_label: string;
  title: string;
  read_only: true;
  view_mode: 'issued_html';
  /** Unified issued HTML body — same contract as PDF print HTML body. */
  document_html: string;
  /** Same descriptor as retainer/wizard preview — edit when policy.editable_after_issue. */
  allocation_number_field: import('./income-document-allocation-number.pure.js').IncomeDocumentAllocationNumberField;
  pdf_action: IncomeIssuedDocumentPdfAction;
  email_delivery: IncomeDocumentEmailDeliveryBlock;
  docflow_delivery: IncomeDocumentDocflowDeliveryBlock;
  allowed_actions: string[];
}

export interface WorkEngineDocumentConvertTargetOption {
  document_type: 'deal_invoice' | 'tax_invoice' | 'tax_invoice_receipt';
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
}

export interface WorkEngineDocumentConvertAction {
  enabled: boolean;
  label: string;
  command: typeof INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT;
  targets: WorkEngineDocumentConvertTargetOption[];
}

export interface WorkEngineDocumentCancelAction {
  enabled: boolean;
  label: string;
  command: typeof INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT;
  reason_required: boolean;
  confirmation_title: string;
  confirmation_body: string;
  disabled_reason: string | null;
}

export interface WorkEngineDocumentReopenAction {
  enabled: boolean;
  label: string;
  command: typeof INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT;
  reason_required: true;
  confirmation_title: string;
  confirmation_body: string;
  disabled_reason: string | null;
}

export interface WorkEngineDocumentEditAction {
  enabled: boolean;
  label: string;
  command: typeof INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT;
  disabled_reason: string | null;
}

export interface WorkEngineDocumentCreditAction {
  visible: true;
  enabled: boolean;
  label: string;
  command: typeof INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT;
  disabled_reason: string | null;
  modes: Array<{ key: 'full' | 'partial'; label: string }>;
  reason_options: Array<{ key: string; label: string }>;
  reason_required: true;
}

export interface WorkEngineInvoicesClientDocumentsByTypeRow {
  row_id: string;
  document_number: string | null;
  document_type_label: string | null;
  issue_date_display: string | null;
  created_at_display: string | null;
  customer_display_name: string | null;
  amount_display: string;
  due_date_display: string | null;
  status_label: string;
  payment_state_key: 'unpaid' | 'partial' | 'paid' | null;
  payment_state_label: string | null;
  payment_state_tone: 'danger' | 'warning' | 'success' | null;
  payment_state_icon: 'check' | null;
  document_id: string | null;
  draft_id: string | null;
  can_view_document: boolean;
  can_edit_draft: boolean;
  pdf_download_path: string | null;
  view_action: IncomeIssuedDocumentViewAction | null;
  pdf_action: IncomeIssuedDocumentPdfAction | null;
  email_delivery: IncomeDocumentEmailDeliveryBlock | null;
  docflow_delivery: IncomeDocumentDocflowDeliveryBlock | null;
  record_payment_form: IncomeDocumentRecordPaymentForm | null;
  /** Backend-owned edit for active quote / deal_invoice (opens same-type draft in wizard). */
  edit_action: WorkEngineDocumentEditAction | null;
  /** Backend-owned conversion menu for quote / deal_invoice rows. */
  convert_action: WorkEngineDocumentConvertAction | null;
  /** Backend-owned cancel for quote / deal_invoice only (never tax). */
  cancel_action: WorkEngineDocumentCancelAction | null;
  /** Backend-owned reopen for closed quote / deal_invoice only. */
  reopen_action: WorkEngineDocumentReopenAction | null;
  /** Backend-owned tax-invoice credit (new credit_tax_invoice). Never mutates the invoice. */
  credit_action: WorkEngineDocumentCreditAction | null;
  conversion_state_key: 'active' | 'converted' | 'partially_converted' | 'cancelled' | null;
  /** Preliminary lifecycle (quote/deal only). Null for tax/receipt/credit/drafts. */
  lifecycle_state: 'open' | 'closed' | null;
  lifecycle_label: string | null;
  status_detail: string | null;
  linked_document: {
    document_id: string;
    document_number: string;
    document_type: string;
    document_type_label: string;
  } | null;
  /** Backend visual hint for closed preliminary rows (do not infer on FE). */
  row_visual_state: 'muted' | null;
  allowed_actions: string[];
}

export interface WorkEngineInvoicesClientDocumentsByTypeAggregate {
  aggregate_key: typeof WORK_ENGINE_INVOICES_CLIENT_DOCUMENTS_BY_TYPE_AGGREGATE_KEY;
  represented_client_id: string;
  client_display_name: string;
  document_type_key: IncomeClientDocumentTypeCounterKey;
  document_type_label: string;
  selected_year: number;
  available_years: number[];
  is_draft_mode: boolean;
  table_columns: Array<{ key: string; label: string }>;
  rows: WorkEngineInvoicesClientDocumentsByTypeRow[];
  allowed_actions: string[];
  empty_state: { visible: boolean; title: string; description: string | null };
}

export const INCOME_CLIENT_DOCUMENT_MANAGEMENT_PANEL_AGGREGATE_KEY =
  'income_client_document_management_panel' as const;

export type IncomeClientDocumentManagementPopulationKey =
  | 'office_client'
  | 'office_client_customer';

export interface IncomeClientDocumentManagementRowContext {
  population_key: IncomeClientDocumentManagementPopulationKey;
  acting_mode: 'office_representative';
  issuer_business_id: string;
  represented_client_id: string;
  /** Null for direct office-client rows; set for end-customer population. */
  income_customer_id: string | null;
}

/** Ready-to-render Client Quick Card (Work Engine invoices tab). */
export interface IncomeClientQuickCardRow {
  key: string;
  label: string;
  display_value: string;
  copy_value: string | null;
  copy_enabled: boolean;
}

export interface IncomeClientQuickCardAction {
  action_key: string;
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
  state_key: string | null;
  command: string | null;
  command_payload: Record<string, unknown>;
}

export interface IncomeClientQuickCard {
  enabled: boolean;
  client_id: string;
  population_key: IncomeClientDocumentManagementPopulationKey;
  rows: IncomeClientQuickCardRow[];
  actions: IncomeClientQuickCardAction[];
}

export interface IncomeClientDocumentManagementRow {
  population_key: IncomeClientDocumentManagementPopulationKey;
  represented_client_id: string;
  /** End customer id when population_key = office_client_customer; otherwise null. */
  income_customer_id: string | null;
  /** Explicit parent office client for end-customer rows; null for office-client rows. */
  parent_represented_client_id: string | null;
  parent_client_display_name: string | null;
  client_display_name: string;
  client_logo_url: string | null;
  client_initials: string;
  tax_id: string | null;
  email: string | null;
  total_documents_count: number;
  quote_count: number;
  deal_count: number;
  tax_invoice_count: number;
  receipt_count: number;
  credit_count: number;
  document_type_counters: IncomeClientDocumentTypeCounter[];
  unpaid_amount_reference: number | null;
  unpaid_amount_display: string;
  last_document_date: string | null;
  last_document_date_display: string;
  last_activity_at: string | null;
  last_activity_display: string;
  status_label: string;
  actions: IncomeClientDocumentManagementRowAction[];
  row_context: IncomeClientDocumentManagementRowContext;
  /**
   * Work Engine invoices tab only: compact identity + actions popover contract.
   * Null/absent on /m/income panel builds.
   */
  client_quick_card?: IncomeClientQuickCard | null;
}

export interface IncomeClientDocumentManagementReportItem {
  key: string;
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
}

export interface IncomeClientDocumentManagementCustomerGroup {
  parent_represented_client_id: string;
  parent_client_display_name: string;
  total_customers: number;
  rows: IncomeClientDocumentManagementRow[];
  /**
   * Issuer-level actions for this parent (document settings / customers / reports).
   * Backend-owned; not derived on the frontend from population or row position.
   */
  actions: IncomeClientDocumentManagementRowAction[];
}

export interface IncomeClientDocumentManagementSectionPage {
  /** Backend-owned page size (P4.1). Never null — FE must not invent limits. */
  limit: number;
  offset: number;
  /** Backend-owned continuation truth (limit+1 pattern). FE must not infer. */
  has_more: boolean;
}

export interface IncomeClientDocumentManagementSection {
  section_key: 'office_clients' | 'office_client_customers';
  title: string;
  total_count: number;
  rows: IncomeClientDocumentManagementRow[];
  /** Present for end-customer section; null for office-clients section. */
  groups: IncomeClientDocumentManagementCustomerGroup[] | null;
  page: IncomeClientDocumentManagementSectionPage;
  /**
   * Backend-owned population header actions (WE invoices office_clients).
   * Empty when the surface has no header actions. FE must not invent these.
   */
  header_actions: IncomeClientDocumentManagementRowAction[];
  empty_state: {
    visible: boolean;
    title: string;
    description: string | null;
  };
}

export interface IncomeClientDocumentManagementPanel {
  aggregate_key: typeof INCOME_CLIENT_DOCUMENT_MANAGEMENT_PANEL_AGGREGATE_KEY;
  visible: boolean;
  title: string;
  description: string | null;
  columns: Array<{ key: string; label: string }>;
  /**
   * Backward-compatible flat list = office_clients_section.rows only.
   * FE split must use the explicit sections (next task).
   */
  rows: IncomeClientDocumentManagementRow[];
  office_clients_section: IncomeClientDocumentManagementSection;
  office_client_customers_section: IncomeClientDocumentManagementSection;
  report_catalog: IncomeClientDocumentManagementReportItem[];
  empty_state: {
    visible: boolean;
    title: string;
    description: string | null;
  };
}

export const INCOME_CLIENT_INCOME_LEDGER_CARD_AGGREGATE_KEY =
  'income_client_income_ledger_card_aggregate' as const;

export interface IncomeClientIncomeLedgerCardEndCustomerOption {
  end_customer_id: string;
  display_name: string;
  tax_id: string | null;
  email: string | null;
  open_balance_display: string;
  open_balance_reference: number;
  open_invoice_count: number;
  currency: string;
}

export interface IncomeClientIncomeLedgerCardPaymentChild {
  payment_id: string;
  allocation_id: string;
  cashbox_display: string;
  payment_date_display: string;
  amount_display: string;
}

export interface IncomeClientIncomeLedgerCardInvoiceGroup {
  income_document_id: string;
  document_type_label: string;
  document_number: string;
  issue_date_display: string;
  original_amount_display: string;
  remaining_balance_display: string;
  remaining_balance_tone: 'open' | 'zero';
  view_action: IncomeIssuedDocumentViewAction | null;
  payments: IncomeClientIncomeLedgerCardPaymentChild[];
}

export interface IncomeClientIncomeLedgerCardRenderRow {
  row_id: string;
  transaction_id: string;
  row_kind: 'invoice' | 'payment' | 'credit_note';
  transaction_date: string;
  transaction_date_display: string;
  transaction_type_key: string;
  transaction_type_label: string;
  document_id: string | null;
  document_number: string;
  /** Backend-owned Credit Note → source invoice lineage (null for invoice/payment). */
  source_document_id: string | null;
  source_document_number: string | null;
  payment_document_id: string | null;
  payment_document_number: string;
  debit_amount_display: string;
  credit_amount_display: string;
  credit_amount_tone: 'emphasis' | 'none';
  running_balance_display: string;
  view_action: IncomeIssuedDocumentViewAction | null;
  allowed_actions: string[];
}

export interface IncomeClientIncomeLedgerCardTopAction {
  key: string;
  label: string;
  icon_key: 'print' | 'email' | 'docflow';
  enabled: boolean;
  disabled_reason: string | null;
  income_document_id: string | null;
  open_action_key: 'open_email_history' | 'open_docflow_send' | null;
}

export interface IncomeClientIncomeLedgerCardDeliveryAction {
  key: 'send_by_email' | 'send_by_docflow';
  label: string;
  icon_key: 'email' | 'docflow';
  enabled: boolean;
  disabled_reason: string | null;
  income_document_id: string | null;
  open_action_key: 'open_email_history' | 'open_docflow_send';
}

export interface IncomeClientIncomeLedgerCardAggregate {
  aggregate_key: typeof INCOME_CLIENT_INCOME_LEDGER_CARD_AGGREGATE_KEY;
  financial_source: 'accounting_base';
  title: string;
  ledger_customer: {
    id: string | null;
    display_name: string;
    tax_id: string | null;
    tax_id_label: string;
  };
  issuer_context: {
    issuer_business_id: string;
    display_name: string;
    represented_client_id: string;
    acting_mode: IncomeActingMode;
    label: string;
  };
  period: {
    from_date: string;
    to_date: string;
    from_label: string;
    to_label: string;
  };
  represented_client_id: string;
  represented_client_display_name: string;
  selected_end_customer_id: string | null;
  selected_end_customer_display_name: string | null;
  selected_year: number;
  available_years: number[];
  end_customer_options: IncomeClientIncomeLedgerCardEndCustomerOption[];
  show_customer_picker: boolean;
  customer_picker_label: string;
  customer_picker_placeholder: string;
  user_notice: string | null;
  summary: {
    total_debit_display: string;
    total_credit_display: string;
    open_balance_display: string;
    invoice_count: number;
    payment_count: number;
    currency: string;
  };
  totals: {
    total_debit_display: string;
    total_credit_display: string;
    current_balance_display: string;
    total_debit_label: string;
    total_credit_label: string;
    current_balance_label: string;
  };
  customer_credit: {
    visible: boolean;
    label: string;
    amount_display: string;
    amount_reference: number;
    status_label: string;
    financial_source: 'accounting_base';
  };
  table_columns: Array<{ key: string; label: string }>;
  documents: IncomeClientIncomeLedgerCardInvoiceGroup[];
  rows: IncomeClientIncomeLedgerCardRenderRow[];
  allowed_actions: string[];
  delivery_actions: IncomeClientIncomeLedgerCardDeliveryAction[];
  top_actions: IncomeClientIncomeLedgerCardTopAction[];
  empty_state: {
    visible: boolean;
    title: string;
    description: string | null;
  };
  document_download_path_template: string;
}

export interface IncomeWorkspaceContextAggregate {
  aggregate_key: typeof INCOME_CONTEXT_AGGREGATE_KEY;
  org_id: string;
  actor_user_id: string;
  acting_mode: IncomeActingMode;
  active_issuer_business_id: string;
  represented_client_id: string | null;
  issuer_label: string;
  represented_client_label: string | null;
  allowed_acting_modes: IncomeAllowedActingMode[];
  issuer_options: IncomeIssuerOption[];
  permissions: IncomeWorkspacePermissions;
  allowed_actions: string[];
  warnings: IncomeWorkspaceWarning[];
  client_document_management_panel: IncomeClientDocumentManagementPanel;
}

export interface IncomeIssuerContextSummary {
  acting_mode: IncomeActingMode;
  active_issuer_business_id: string;
  represented_client_id: string | null;
  issuer_label: string;
  represented_client_label: string | null;
}

export interface IncomeWorkspaceCard {
  key: string;
  label: string;
  count: number | null;
  allowed_actions: string[];
  disabled?: boolean;
  disabled_reason?: string | null;
}

export interface IncomeTableColumn {
  key: string;
  label: string;
}

export interface IncomeCustomerEditorField {
  key: string;
  label: string;
  input_type: 'text' | 'select';
  required: boolean;
  options?: { value: string; label: string }[];
  default_value?: string | null;
}

export interface IncomeCustomersTableRow {
  customer_id: string;
  display_name: string;
  phone: string | null;
  email: string | null;
  tax_id: string | null;
  default_payment_terms: string;
  default_payment_terms_label: string;
  is_one_time: boolean;
  status: string;
  status_label: string;
  created_at: string;
}

export interface IncomeItemsTableRow {
  item_id: string;
  item_type: IncomeItemType;
  item_type_label: string;
  name: string;
  description: string | null;
  default_unit_price_reference: number | null;
  currency: string | null;
  active: boolean;
  created_at: string;
}

export interface IncomeDraftsTableRow {
  draft_id: string;
  document_type: IncomeDocumentType | null;
  document_type_label: string | null;
  status: string;
  status_label: string;
  income_customer_id: string | null;
  customer_display_name: string | null;
  line_count: number;
  updated_at: string;
  allowed_actions: string[];
}

export interface IncomeIssuedDocumentsTableRow {
  document_id: string;
  document_number: string;
  document_type: IncomeDocumentType;
  document_type_label: string;
  document_status: string;
  document_status_label: string;
  customer_display_name: string | null;
  issue_date: string;
  currency: string;
  line_count: number;
  source_draft_id: string | null;
  created_at: string;
  accounting_posting_status: string;
  accounting_status_label: string;
  accounting_display_status: string;
  accounting_entry_id: string | null;
  accounting_entry_reference: string | null;
  pdf_render_status: string;
  pdf_status_label: string;
  pdf_asset_id: string | null;
  pdf_download_path: string | null;
  /** Backend view contract for clickable document number (issued HTML viewer). */
  view_action: IncomeIssuedDocumentViewAction;
  /** Binary PDF download / retry — independent of visual view. */
  pdf_action: IncomeIssuedDocumentPdfAction;
  email_delivery: IncomeDocumentEmailDeliveryBlock;
  docflow_delivery: IncomeDocumentDocflowDeliveryBlock;
  allowed_actions: string[];
}

export interface IncomeTableModel<T> {
  columns: IncomeTableColumn[];
  rows: T[];
  empty_state: { visible: boolean; title: string; description: string | null };
  editor_fields?: IncomeCustomerEditorField[];
}

export type IncomeDocumentTypeSource = 'country_pack' | 'fallback_il';

export interface IncomeAvailableDocumentType {
  key: IncomeDocumentType;
  label: string;
  enabled: boolean;
  disabled_reason: string | null;
  requires_payment_received: boolean;
  requires_due_date: boolean;
  allows_credit: boolean;
  source: IncomeDocumentTypeSource;
  country_code: string;
  ruleset_id: string | null;
  legal_hint: string | null;
}

export interface IncomeDocumentCreationStep {
  key: string;
  label: string;
  required: boolean | 'depends_on_document_type';
}

export interface IncomeDocumentCreationSchema {
  steps: IncomeDocumentCreationStep[];
  allowed_actions: string[];
}

export interface IncomeWorkspaceAggregate {
  aggregate_key: typeof INCOME_WORKSPACE_AGGREGATE_KEY;
  org_id: string;
  actor_user_id: string;
  issuer_context: IncomeIssuerContextSummary;
  available_document_types: IncomeAvailableDocumentType[];
  document_creation_schema: IncomeDocumentCreationSchema;
  cards: IncomeWorkspaceCard[];
  customers_table_model: IncomeTableModel<IncomeCustomersTableRow>;
  items_table_model: IncomeTableModel<IncomeItemsTableRow>;
  drafts_table_model: IncomeTableModel<IncomeDraftsTableRow>;
  issued_documents_table_model: IncomeTableModel<IncomeIssuedDocumentsTableRow>;
  issued_documents_count: number;
  recipient_search: IncomeRecipientSearchModel;
  /** Present while Work Engine income wizard has an active draft on document_details step. */
  document_details_step: IncomeDocumentDetailsStep | null;
  /**
   * Present when the active wizard draft is a preliminary-document in-place edit session.
   * Mirrored from document_details_step.edit_mode for footer/session consumers.
   */
  edit_mode?: import('./income-document-conversion.pure.js').PreliminaryDocumentEditMode | null;
  /** Work Engine wizard — backend-owned start step key when resuming. */
  wizard_starting_step_key?: string | null;
  active_wizard_draft_id: string | null;
  document_branding_profile: import('./income-document-branding.types.js').IncomeDocumentBrandingProfileAggregate | null;
  document_branding_settings_entrypoint: import('./income-document-branding.types.js').IncomeDocumentBrandingSettingsEntrypoint | null;
  allowed_actions: string[];
  warnings: IncomeWorkspaceWarning[];
}

export type IncomeCommandType =
  | typeof INCOME_COMMAND_SELECT_ISSUER
  | typeof INCOME_COMMAND_CREATE_CUSTOMER
  | typeof INCOME_COMMAND_CREATE_CUSTOMER_FOR_ISSUER
  | typeof INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER
  | typeof INCOME_COMMAND_CREATE_ONE_TIME_CUSTOMER
  | typeof INCOME_COMMAND_CREATE_ITEM
  | typeof INCOME_COMMAND_CREATE_DRAFT
  | typeof INCOME_COMMAND_UPDATE_DRAFT
  | typeof INCOME_COMMAND_CANCEL_DRAFT
  | typeof INCOME_COMMAND_ISSUE_DOCUMENT
  | typeof INCOME_COMMAND_ISSUE_AND_SEND_DOCUMENT
  | typeof INCOME_COMMAND_SEARCH_RECIPIENTS
  | typeof INCOME_COMMAND_SELECT_RECIPIENT
  | typeof INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT
  | typeof INCOME_COMMAND_SAVE_RECIPIENT_FOR_FUTURE
  | typeof INCOME_COMMAND_RETRY_ACCOUNTING_POSTING
  | typeof INCOME_COMMAND_RETRY_PDF_RENDER
  | typeof INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL
  | typeof INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW
  | typeof INCOME_COMMAND_BEGIN_WIZARD_DRAFT
  | typeof INCOME_COMMAND_ADD_LINE
  | typeof INCOME_COMMAND_UPDATE_LINE
  | typeof INCOME_COMMAND_DELETE_LINE
  | typeof INCOME_COMMAND_REORDER_LINES
  | typeof INCOME_COMMAND_UPDATE_DRAFT_SETTINGS
  | typeof INCOME_COMMAND_UPDATE_NOTES
  | typeof INCOME_COMMAND_UPDATE_DELIVERY_CONTACT
  | typeof INCOME_COMMAND_UPDATE_ALLOCATION_NUMBER
  | typeof INCOME_COMMAND_SAVE_DRAFT
  | typeof INCOME_COMMAND_RESUME_DRAFT
  | typeof INCOME_COMMAND_GENERATE_PREVIEW
  | typeof INCOME_COMMAND_UPDATE_DISCOUNT
  | typeof INCOME_COMMAND_UPDATE_BRANDING_PROFILE
  | typeof INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT
  | typeof INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO
  | typeof INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE
  | typeof INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT
  | typeof INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT
  | typeof INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT
  | typeof INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT
  | typeof INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT
  | typeof INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT;

export interface IncomeCommandResponseMeta {
  idempotent_replay?: boolean;
  income_document_id?: string;
  converted_draft_id?: string;
  edited_draft_id?: string;
  pdf_render_status?: 'pending' | 'rendered' | 'failed';
  delivery_attempt_id?: string;
  delivery_result?: 'sent' | 'failed';
  provider_message_id?: string | null;
  docflow_thread_id?: string | null;
  docflow_message_id?: string | null;
  failure_reason?: string | null;
  /** `wizard_patch` = lightweight aggregate for Work Engine wizard line/settings edits. */
  workspace_aggregate_mode?: 'full' | 'wizard_patch';
  command_timings?: import('./income-command-timings.pure.js').IncomeCommandTimings;
}

export interface IncomeCommandResponse {
  ok: true;
  command: IncomeCommandType;
  income_workspace_aggregate: IncomeWorkspaceAggregate;
  income_workspace_context_aggregate?: IncomeWorkspaceContextAggregate;
  income_document_payment_case?: import('./income-document-payment-case.read.js').IncomeDocumentPaymentCaseAggregate;
  income_issued_document_view_aggregate?: IncomeIssuedDocumentViewAggregate;
  work_engine_recurring_cycle_draft_review_aggregate?: import('../work-engine/work-engine-invoice-retainer.types.js').WorkEngineRecurringCycleDraftReviewAggregate;
  work_engine_invoice_retainer_setup_aggregate?: import('../work-engine/work-engine-invoice-retainer.types.js').WorkEngineInvoiceRetainerSetupAggregate;
  work_engine_invoices_tab_aggregate?: import('../work-engine/work-engine-invoices-tab.read-model.service.js').WorkEngineInvoicesTabAggregate;
  work_engine_invoices_client_documents_by_type_aggregate?: WorkEngineInvoicesClientDocumentsByTypeAggregate;
  income_document_email_history_aggregate?: IncomeDocumentEmailHistoryAggregate;
  income_document_docflow_send_aggregate?: IncomeDocumentDocflowSendAggregate;
  issue_result?: import('./income-document-issue-result.pure.js').IncomeIssueResult;
  meta?: IncomeCommandResponseMeta & {
    payment_id?: string;
    allocation_id?: string;
    receipt_document_id?: string;
  };
}

/** INC-1b + INC-2: select issuer returns both refreshed aggregates. */
export interface SelectIncomeIssuerContextCommandResponse {
  ok: true;
  command: typeof INCOME_COMMAND_SELECT_ISSUER;
  income_workspace_context_aggregate: IncomeWorkspaceContextAggregate;
  income_workspace_aggregate: IncomeWorkspaceAggregate;
}
