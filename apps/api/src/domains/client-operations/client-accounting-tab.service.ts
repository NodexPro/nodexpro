import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { isCurrentAuthorizedClient } from './client-operations-authorized-client.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import { isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import {
  assertClientDataEncryptionConfigured,
  decryptJson,
  encryptJson,
} from '../../shared/field-encryption.js';
import { sanitizeSoftwareAccessWrite } from './client-software-credential.pure.js';
import {
  SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH,
  sanitizeSoftwareBusinessIdentifier,
} from './software-business-identifier.pure.js';
import { safeExternalHttpUrl } from '../../shared/safe-http-url.pure.js';
import {
  loadVehicleFleet,
  mapVehicleFleetFacts,
  type VehicleBlockActionDto,
  type VehicleFleetRow,
  type VehicleListItemDto,
  type VehiclesYesNoFieldDto,
  vehicleFleetRowSummaryFields,
} from './client-vehicle-fleet.service.js';
import { loadAccountingWorkspaceFactsRpc } from './client-operations-tab-facts.rpc.js';
import {
  EXPENSE_MGMT_CUSTOM_FIELD_MAX_TOTAL,
  EXPENSE_MGMT_CUSTOM_FIELD_OPTIONS_MAX,
  applyExpenseMgmtCustomFieldValuesFromBody,
  createExpenseMgmtCustomField,
  deleteExpenseMgmtCustomField,
  formatExpenseMgmtCustomFieldSummary,
  loadExpenseMgmtCustomFields,
  normalizeExpenseMgmtFieldType,
  parseExpenseMgmtOptionsJson,
  parseExpenseMgmtSelectedJson,
  type CreateExpenseMgmtCustomFieldInput,
  type ExpenseMgmtCustomFieldRow,
} from './client-expense-mgmt-custom-fields.service.js';
import {
  INCOME_CUSTOM_FIELD_MAX_TOTAL,
  INCOME_CUSTOM_FIELD_OPTIONS_MAX,
  SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC,
  applyIncomeCustomFieldValuesFromBody,
  createIncomeCustomField,
  deleteIncomeCustomField,
  incomeCustomFieldValuesPayload,
  loadIncomeCustomFields,
  type CreateIncomeCustomFieldInput,
  type IncomeCustomFieldRow,
} from './client-income-custom-fields.service.js';
import {
  ACCOUNTING_ADDITIONAL_BUSINESS_LABEL_KEY,
  ACCOUNTING_BLOCK_LABEL_KEY,
  ACCOUNTING_DOC_DELIVERY_LABEL_KEY,
  ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY,
  ACCOUNTING_EXPENSE_LABEL_KEY,
  ACCOUNTING_FIELD_LABEL_KEY,
  ACCOUNTING_INCOME_LABEL_KEY,
  ACCOUNTING_ORDER_LABEL_KEY,
  ACCOUNTING_UPLOADED_BY_LABEL_KEY,
  CO_UI,
} from './client-operations-ui-labels.pure.js';

export type { CreateExpenseMgmtCustomFieldInput } from './client-expense-mgmt-custom-fields.service.js';

type BlockKey = 'expenses' | 'income' | 'expense_management' | 'documents' | 'vehicles';

type Option = { value: string | number | boolean; label: string; label_key?: string };
type FieldType =
  | 'text'
  | 'textarea'
  | 'enum_single'
  | 'enum_multi'
  | 'boolean'
  | 'integer'
  | 'numeric'
  | 'secure_text'
  | 'vehicle_fleet';

type FieldSchema = {
  key: string;
  label: string;
  label_key?: string;
  type: FieldType;
  value: unknown;
  options?: Option[];
  required: boolean;
  visible: boolean;
  editable: boolean;
  depends_on?: string;
  depends_on_value?: unknown;
  placeholder?: string;
  max_length?: number;
  min?: number;
  max?: number;
  /** True when an encrypted secret exists. Never send the plaintext in this model. */
  secret_saved?: boolean;
  /** type === vehicle_fleet: ownership enum options (server-defined). */
  fleet_ownership_options?: Option[];
  fleet_vehicle_class_options?: Option[];
  /** type === vehicle_fleet: shallow clone for “add row” / placeholder row. */
  fleet_default_row?: Record<string, unknown>;
  /** type === vehicle_fleet: minimum rows before “remove” is allowed. */
  fleet_minimum_row_count?: number;
  fleet_manufacture_year_min?: number;
  fleet_manufacture_year_max?: number;
  /** Ready-to-render http(s) href for software link fields. Never javascript:/data:. */
  href?: string | null;
};

function normalizeSafeSoftwareOpenLink(raw: string | null, field: string): string | null {
  if (!raw) return null;
  if (raw.length > 1000) throw badRequest(`${field} too long`);
  const href = safeExternalHttpUrl(raw);
  if (!href) {
    throw badRequest('קישור חיצוני חייב להיות כתובת http או https בטוחה', 'UNSAFE_EXTERNAL_URL');
  }
  return href;
}

function softwareOpenLinkPresentation(raw: string | null): {
  value: string;
  display: BlockSummaryDisplay;
  href?: string;
} {
  if (!raw) return { value: '', display: 'text' };
  const href = safeExternalHttpUrl(raw);
  if (!href) return { value: raw, display: 'text' };
  return { value: raw, display: 'link', href };
}

type BlockSummaryDisplay = 'text' | 'link' | 'password_saved';

type BlockSummaryItem = {
  label: string;
  label_key?: string;
  value: string;
  value_key?: string;
  display?: BlockSummaryDisplay;
  href?: string;
};

/** Server-built 2-column excel-style grid for expense_management summary card */
export type AccountingExcelGridCell = {
  field_key: string;
  label: string;
  label_key?: string;
  value: string;
  value_key?: string;
  display?: BlockSummaryDisplay;
  href?: string;
  visible: boolean;
};

export type AccountingExcelGridRow = {
  left: AccountingExcelGridCell;
  right: AccountingExcelGridCell;
  /** רכבים: מזהה רכב בשורה הראשונה של זוג שורות (לכפתור עריכה) */
  vehicle_id?: string;
};

const SUMMARY_EMPTY_STATE_HE = 'לא הוגדר';

export type AccountingSummaryPrimaryEntry = {
  text_he: string;
  label_he?: string;
  label_key?: string;
  type_he?: string | null;
  type_key?: string | null;
  suffix?: string | null;
  amount_display?: string | null;
  fill_key?: string;
  fill_params?: Record<string, string | number>;
};

function formatAmountIls(amount: number, round = true): string {
  const n = round ? Math.round(amount) : Number(amount);
  return `₪${n.toLocaleString('he-IL')}`;
}

function composeSummaryTextHe(input: {
  labelHe: string;
  typeHe?: string | null;
  suffix?: string | null;
  amountDisplay?: string | null;
}): string {
  const inner = [input.typeHe, input.suffix].filter((part) => part && String(part).trim()).join(' / ');
  const core = inner ? `${input.labelHe} (${inner})` : input.labelHe;
  return input.amountDisplay ? `${core} ${input.amountDisplay}` : core;
}

function summaryPrimaryEntry(input: {
  labelHe: string;
  labelKey?: string;
  typeHe?: string | null;
  typeKey?: string | null;
  suffix?: string | null;
  amount?: number | null;
  roundAmount?: boolean;
  fillKey?: string;
  fillParams?: Record<string, string | number>;
}): AccountingSummaryPrimaryEntry {
  const amountDisplay =
    input.amount != null && Number.isFinite(input.amount)
      ? formatAmountIls(input.amount, input.roundAmount !== false)
      : null;
  const text_he = input.fillKey
    ? composeSummaryTextHe({ labelHe: input.labelHe })
    : composeSummaryTextHe({
        labelHe: input.labelHe,
        typeHe: input.typeHe,
        suffix: input.suffix,
        amountDisplay,
      });
  return {
    text_he,
    label_he: input.labelHe,
    label_key: input.labelKey,
    type_he: input.typeHe ?? null,
    type_key: input.typeKey ?? null,
    suffix: input.suffix ?? null,
    amount_display: amountDisplay,
    fill_key: input.fillKey,
    fill_params: input.fillParams,
  };
}

function clipSummaryEntries(entries: AccountingSummaryPrimaryEntry[], maxInline: number): AccountingSummaryPrimaryEntry[] {
  if (entries.length <= maxInline) return entries;
  const extra = entries.length - maxInline;
  return [
    ...entries.slice(0, maxInline),
    summaryPrimaryEntry({
      labelHe: `+${extra}`,
      fillKey: 'clientOperations.accounting.moreCount',
      fillParams: { n: extra },
    }),
  ];
}

function summaryLinesFromParts(parts: string[], maxInline: number): string[] {
  if (parts.length === 0) return [];
  if (parts.length <= maxInline) return [...parts];
  return [...parts.slice(0, maxInline), `+${parts.length - maxInline}`];
}

export type AccountingBlockCard = {
  block_key: BlockKey;
  block_label: string;
  block_label_key?: string;
  /** Legacy one-line join; prefer summary_primary_rows for display */
  summary_text: string;
  /** Left column rows for income/expenses cards (server-built; never parse `|` in UI) */
  summary_primary_rows: string[];
  /** Ready-to-localize system chrome for income/expense summary rows. Amounts and user data stay in params. */
  summary_primary_entries?: AccountingSummaryPrimaryEntry[];
  /** When summary_primary_rows is empty, show this in the left column */
  summary_empty_state_text: string;
  /** When non-null, right column (expenses) is a single placeholder row */
  summary_secondary_empty_message: string | null;
  summary_items: BlockSummaryItem[];
  can_edit: boolean;
  edit_action: { type: 'open_modal'; modal_key: string };
  version: number;
  /** רכבים: האם מסומן שיש רכבים (לכרטיסייה עם רשימה נפתחת) */
  has_vehicles?: boolean;
  /** רכבים: שאלת כן/לא מהשרת (רדיו) */
  vehicles_yes_no?: VehiclesYesNoFieldDto;
  /** רכבים: פריטי רשימה עם שורות סיכום מוכנות לתצוגה */
  vehicle_items?: VehicleListItemDto[];
  /** רכבים: פעולות (הוספת רכב וכו׳) */
  vehicle_block_actions?: VehicleBlockActionDto[];
  /** כרטיסיית ניהול הוצאות (מסלול מסמכים) — רשת דו-עמודתית מהשרת */
  excel_grid?: {
    column_headers: [string, string];
    column_header_keys?: [string, string];
    rows: AccountingExcelGridRow[];
  };
  /** ניהול הוצאות: עמודת ליבה אנכית (4 שדות בסדר) + קבוצת גישה לתוכנה בנפרד */
  expense_management_zones?: {
    access: AccountingExcelGridCell[];
    main_column: AccountingExcelGridCell[];
  };
};

export type AccountingTabResponse = {
  tab_key: 'accounting_settings';
  tab_label: string;
  tab_label_key?: string;
  layout: { type: 'grid'; columns: 2 };
  blocks: AccountingBlockCard[];
  /** Ready-to-render block editors — opening a card uses this, not a second GET. */
  block_modals: Record<BlockKey, AccountingBlockModalResponse>;
};

export type AccountingBlockModalResponse = {
  modal_key: string;
  modal_label: string;
  modal_label_key?: string;
  block_key: BlockKey;
  version: number;
  can_edit: boolean;
  /** Server-computed: whether each field key is shown in the modal (single source of truth). */
  field_visibility?: Record<string, boolean>;
  fields: FieldSchema[];
  /** ניהול הוצאות: מטא-נתונים לשדות מותאמים */
  expense_management_modal_meta?: {
    custom_field_capacity: number;
    custom_field_count: number;
    custom_field_type_default: string | null;
    custom_field_type_placeholder_he: string;
    custom_field_type_placeholder_key?: string;
    custom_field_type_options: Option[];
    custom_field_types_requiring_options: string[];
    /** Max rows for רשימה / צ'קבוקס when defining options in הוספת שדה */
    custom_field_options_max_count?: number;
    custom_field_options_count_label_he?: string;
    custom_field_options_count_label_key?: string;
    custom_field_option_value_label_he?: string;
    custom_field_option_value_label_key?: string;
  };
  /** עריכת הכנסות: אותה מטא-מודל כמו ניהול הוצאות, טבלה נפרדת */
  income_modal_meta?: AccountingBlockModalResponse['expense_management_modal_meta'];
};

type ExpenseValueKind = 'percent' | 'amount';

const EXPENSE_TYPES: Array<{ code: string; label: string; label_key: string; value_kind: ExpenseValueKind }> = [
  { code: 'rent', label: 'שכירות', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.rent, value_kind: 'amount' },
  { code: 'electricity', label: 'חשמל', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.electricity, value_kind: 'percent' },
  { code: 'water', label: 'מים', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.water, value_kind: 'percent' },
  { code: 'arnona', label: 'ארנונה', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.arnona, value_kind: 'percent' },
  { code: 'internet', label: 'אינטרנט', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.internet, value_kind: 'percent' },
  { code: 'phone', label: 'טלפון', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.phone, value_kind: 'amount' },
  { code: 'insurance', label: 'ביטוחים', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.insurance, value_kind: 'amount' },
  { code: 'software_subscriptions', label: 'תוכנות / מנויים', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.software_subscriptions, value_kind: 'amount' },
  { code: 'bank_fees', label: 'עמלות בנק', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.bank_fees, value_kind: 'amount' },
  { code: 'clearing_fees', label: 'עמלות סליקה', label_key: ACCOUNTING_EXPENSE_LABEL_KEY.clearing_fees, value_kind: 'amount' },
];

const INCOME_SOURCES: Array<{ code: string; label: string; label_key: string }> = [
  { code: 'business', label: 'עסק', label_key: ACCOUNTING_INCOME_LABEL_KEY.business },
  { code: 'salary', label: 'משכורת', label_key: ACCOUNTING_INCOME_LABEL_KEY.salary },
  { code: 'pension', label: 'פנסיה', label_key: ACCOUNTING_INCOME_LABEL_KEY.pension },
  { code: 'allowance', label: 'קצבה', label_key: ACCOUNTING_INCOME_LABEL_KEY.allowance },
  { code: 'other', label: 'אחר', label_key: ACCOUNTING_INCOME_LABEL_KEY.other },
];

const DOC_DELIVERY: Array<{ code: string; label: string; label_key: string }> = [
  { code: 'email', label: 'מייל', label_key: ACCOUNTING_DOC_DELIVERY_LABEL_KEY.email },
  { code: 'whatsapp', label: 'וואטסאפ', label_key: ACCOUNTING_DOC_DELIVERY_LABEL_KEY.whatsapp },
  { code: 'upload', label: 'העלאה למערכת', label_key: ACCOUNTING_DOC_DELIVERY_LABEL_KEY.upload },
  { code: 'manual', label: 'ידני', label_key: ACCOUNTING_DOC_DELIVERY_LABEL_KEY.manual },
  { code: 'mixed', label: 'מעורב', label_key: ACCOUNTING_DOC_DELIVERY_LABEL_KEY.mixed },
];

/** קבלת הוצאות — סקציית ניהול הוצאות (מסלול aggregate בלבד; לא מסמכי מס הכנסה כללית) */
const EXPENSE_DELIVERY_METHODS: Array<{ code: string; label: string; label_key: string }> = [
  { code: 'external_software', label: 'תוכנה חיצונית', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.external_software },
  { code: 'email', label: 'מייל', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.email },
  { code: 'whatsapp', label: 'וואטסאפ', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.whatsapp },
  { code: 'nodex_inbox', label: 'Nodex Inbox', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.nodex_inbox },
  { code: 'nodexpro_upload', label: 'העלאה ל־NodexPro', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.nodexpro_upload },
  { code: 'physical_manual', label: 'פיזי / ידני', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.physical_manual },
  { code: 'mixed', label: 'מעורב', label_key: ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY.mixed },
];

const EXPENSE_UPLOADED_BY_OPTS: Array<{ code: string; label: string; label_key: string }> = [
  { code: 'client', label: 'הלקוח', label_key: ACCOUNTING_UPLOADED_BY_LABEL_KEY.client },
  { code: 'office', label: 'המשרד', label_key: ACCOUNTING_UPLOADED_BY_LABEL_KEY.office },
  { code: 'both', label: 'גם הלקוח וגם המשרד', label_key: ACCOUNTING_UPLOADED_BY_LABEL_KEY.both },
  { code: 'system_auto', label: 'אוטומטי ממערכת', label_key: ACCOUNTING_UPLOADED_BY_LABEL_KEY.system_auto },
  { code: 'unknown', label: 'לא ידוע', label_key: ACCOUNTING_UPLOADED_BY_LABEL_KEY.unknown },
];

const EXPENSE_DOCS_ORDER_OPTS: Array<{ code: string; label: string; label_key: string }> = [
  { code: 'organized', label: 'מסודר', label_key: ACCOUNTING_ORDER_LABEL_KEY.organized },
  { code: 'partial', label: 'חלקית מסודר', label_key: ACCOUNTING_ORDER_LABEL_KEY.partial },
  { code: 'messy', label: 'לא מסודר', label_key: ACCOUNTING_ORDER_LABEL_KEY.messy },
];

const YES_NO_OPTIONS: Option[] = [
  { value: true, label: 'כן', label_key: CO_UI.yes },
  { value: false, label: 'לא', label_key: CO_UI.no },
];

const EMPTY_STATE_KEY = 'clientOperations.accounting.notSet';
const PASSWORD_SAVED_KEY = 'clientOperations.accounting.passwordSaved';

/** When a percent-type expense is newly selected, server applies this default (single source of truth). */
const DEFAULT_SELECTED_BUSINESS_PERCENT = 100;

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

async function ensureClientInOrg(orgId: string, clientId: string): Promise<void> {
  if (isCurrentAuthorizedClient(orgId, clientId)) return;
  const { data } = await supabaseAdmin.from('clients').select('id').eq('organization_id', orgId).eq('id', clientId).maybeSingle();
  if (!data) throw forbidden('Client not found');
}

async function loadMainBusinessType(orgId: string, clientId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('business_type')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_operational_profiles read failed', 'SUPABASE_ERROR');
  return (data as any)?.business_type ?? null;
}

function additionalBusinessTypeOptionsByMain(mainBusinessType: string | null): Option[] {
  const t = (mainBusinessType ?? '').trim();
  if (t === 'חברה') {
    return [
      { value: 'osek_murshe', label: 'מורשה', label_key: ACCOUNTING_ADDITIONAL_BUSINESS_LABEL_KEY.osek_murshe },
      { value: 'osek_patur', label: 'פטור', label_key: ACCOUNTING_ADDITIONAL_BUSINESS_LABEL_KEY.osek_patur },
    ];
  }
  if (t === 'עוסק מורשה' || t === 'עוסק פטור') {
    return [{ value: 'company', label: 'חברה', label_key: ACCOUNTING_ADDITIONAL_BUSINESS_LABEL_KEY.company }];
  }
  return [];
}

function additionalBusinessType(code: string | null | undefined): { label: string; key: string } | null {
  if (!code) return null;
  const key = ACCOUNTING_ADDITIONAL_BUSINESS_LABEL_KEY[code];
  if (!key) return null;
  if (code === 'company') return { label: 'חברה', key };
  if (code === 'osek_murshe') return { label: 'מורשה', key };
  if (code === 'osek_patur') return { label: 'פטור', key };
  return null;
}

function normalizeExpenseItemsForClientDraft(items: unknown[]): Array<Record<string, unknown>> {
  const byCode = new Map<string, Record<string, unknown>>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, unknown>;
    const c = String(it.expense_type_code ?? '');
    if (c) byCode.set(c, it);
  }
  return EXPENSE_TYPES.map((meta) => {
    const it = byCode.get(meta.code) ?? {};
    const selected = Boolean(it.selected);
    if (!selected) {
      return {
        expense_type_code: meta.code,
        expense_type_label_he: meta.label,
        expense_type_label_key: meta.label_key,
        value_kind: meta.value_kind,
        selected: false,
        business_percent: null,
        monthly_amount_ils: null,
      };
    }
    if (meta.value_kind === 'percent') {
      const raw = it.business_percent;
      const useDefault = raw == null || raw === '';
      return {
        expense_type_code: meta.code,
        expense_type_label_he: meta.label,
        expense_type_label_key: meta.label_key,
        value_kind: meta.value_kind,
        selected: true,
        monthly_amount_ils: null,
        business_percent: useDefault ? DEFAULT_SELECTED_BUSINESS_PERCENT : raw,
      };
    }
    return {
      expense_type_code: meta.code,
      expense_type_label_he: meta.label,
      expense_type_label_key: meta.label_key,
      value_kind: meta.value_kind,
      selected: true,
      business_percent: null,
      monthly_amount_ils: it.monthly_amount_ils ?? null,
    };
  });
}

function normalizeIncomeSourceItemsForClientDraft(
  items: unknown[],
  mainBusinessType: string | null
): Array<Record<string, unknown>> {
  const byCode = new Map<string, Record<string, unknown>>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, unknown>;
    const c = String(it.source_code ?? '');
    if (c) byCode.set(c, it);
  }

  return INCOME_SOURCES.map((src) => {
    const it = byCode.get(src.code) ?? {};
    const selected = Boolean(it.selected);
    const opts = src.code === 'business' ? additionalBusinessTypeOptionsByMain(mainBusinessType) : [];
    if (!selected) {
      return {
        source_code: src.code,
        source_label_he: src.label,
        source_label_key: src.label_key,
        selected: false,
        monthly_amount: null,
        additional_business_type: null,
        additional_business_tax_id: null,
        additional_business_type_options: opts,
        workplace_name: null,
        employment_scope: null,
        source_details: null,
      };
    }
    return {
      source_code: src.code,
      source_label_he: src.label,
      source_label_key: src.label_key,
      selected: true,
      monthly_amount: it.monthly_amount ?? null,
      additional_business_type: src.code === 'business' ? toStrOrNull(it.additional_business_type) : null,
      additional_business_tax_id:
        src.code === 'business'
          ? typeof it.additional_business_tax_id === 'string'
            ? it.additional_business_tax_id
            : it.additional_business_tax_id != null
              ? String(it.additional_business_tax_id)
              : null
          : null,
      additional_business_type_options: opts,
      workplace_name: src.code === 'salary' ? (it.workplace_name ?? null) : null,
      employment_scope: src.code === 'salary' ? (it.employment_scope ?? null) : null,
      source_details:
        src.code === 'allowance' || src.code === 'other' ? (it.source_details ?? null) : null,
    };
  });
}

export async function normalizeAccountingBlockDraft(
  ctx: RequestContext,
  clientId: string,
  blockKey: BlockKey,
  body: Record<string, unknown>
): Promise<{
  expense_items?: unknown[];
  income_source_items?: unknown[];
  field_visibility?: Record<string, boolean>;
}> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canViewTab(ctx)) throw forbidden('Insufficient permission');

  if (blockKey === 'expenses') {
    const raw = body.expense_items;
    if (!Array.isArray(raw)) throw badRequest('expense_items array required');
    const expense_items = normalizeExpenseItemsForClientDraft(raw);
    return {
      expense_items,
      field_visibility: computeAccountingModalFieldVisibility('expenses', { expense_items }),
    };
  }
  if (blockKey === 'income') {
    const raw = body.income_source_items;
    if (!Array.isArray(raw)) throw badRequest('income_source_items array required');
    const mainBusinessType = await loadMainBusinessType(orgId, clientId);
    const income_source_items = normalizeIncomeSourceItemsForClientDraft(raw, mainBusinessType);
    return {
      income_source_items,
      field_visibility: computeAccountingModalFieldVisibility('income', { income_source_items }),
    };
  }
  throw badRequest('normalize-draft only supports expenses or income');
}

function incomeSourceSelectedInDraft(draft: Record<string, unknown>, code: string): boolean {
  const items = draft.income_source_items;
  if (!Array.isArray(items)) return false;
  return items.some((x) => {
    if (!x || typeof x !== 'object') return false;
    const o = x as Record<string, unknown>;
    return String(o.source_code ?? '') === code && Boolean(o.selected);
  });
}

/** Visibility for accounting block modals — derived only from current draft; no client-side rules. */
export function computeAccountingModalFieldVisibility(
  blockKey: BlockKey,
  draft: Record<string, unknown>
): Record<string, boolean> {
  if (blockKey === 'expenses') {
    return { expense_items: true };
  }
  if (blockKey === 'documents') {
    return {
      document_delivery_method: true,
      documents_due_day: true,
      expense_management_system: true,
      expense_system_username: true,
      expense_system_password: true,
      income_management_system: true,
      income_system_username: true,
      income_system_password: true,
      access_notes: true,
    };
  }
  if (blockKey === 'income') {
    const vis: Record<string, boolean> = {
      income_source_items: true,
      has_additional_income: false,
      number_of_workplaces: incomeSourceSelectedInDraft(draft, 'salary'),
      other_income_details: incomeSourceSelectedInDraft(draft, 'other'),
      income_management_system: true,
      income_software_business_identifier: true,
      income_user_code: true,
      income_password: true,
      income_software_open_link: true,
      income_management_notes: true,
    };
    for (const k of Object.keys(draft)) {
      if (k.startsWith('inc_cf_')) vis[k] = true;
    }
    return vis;
  }
  if (blockKey === 'expense_management') {
    const base: Record<string, boolean> = {
      expense_delivery_method: true,
      expense_software_name: true,
      expense_software_business_identifier: true,
      expense_software_username: true,
      expense_software_password: true,
      expense_software_url: true,
      expense_uploaded_by: true,
      expense_documents_order_level: true,
      expense_management_notes: true,
    };
    for (const k of Object.keys(draft)) {
      if (k.startsWith('em_cf_')) base[k] = true;
    }
    return base;
  }
  if (blockKey === 'vehicles') {
    return { has_vehicles: true };
  }
  return {};
}

function applyVisibilityToModalFields(fields: FieldSchema[], visibility: Record<string, boolean>): FieldSchema[] {
  return fields.map((f) => {
    const { depends_on: _d, depends_on_value: _dv, ...rest } = f;
    void _d;
    void _dv;
    const vis = visibility[f.key];
    return { ...rest, visible: vis !== undefined ? vis : rest.visible };
  });
}

export async function evaluateAccountingModalFieldVisibility(
  ctx: RequestContext,
  clientId: string,
  blockKey: BlockKey,
  draft: Record<string, unknown>
): Promise<{ field_visibility: Record<string, boolean> }> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canViewTab(ctx)) throw forbidden('Insufficient permission');
  if (!['expenses', 'income', 'expense_management', 'documents', 'vehicles'].includes(blockKey)) {
    throw badRequest('modal-visibility invalid blockKey');
  }
  return { field_visibility: computeAccountingModalFieldVisibility(blockKey, draft) };
}

function hasPermission(ctx: RequestContext, p: string): boolean {
  return (ctx.membership?.permissions ?? []).includes(p);
}

function canViewTab(ctx: RequestContext): boolean {
  return hasPermission(ctx, 'accounting_settings_tab.view') || hasPermission(ctx, 'client_operations.view');
}

export function canEditBlock(ctx: RequestContext, block: BlockKey): boolean {
  const fallback = hasPermission(ctx, 'client_operations.edit');
  if (block === 'expenses') return hasPermission(ctx, 'accounting_settings_expenses.edit') || fallback;
  if (block === 'income') return hasPermission(ctx, 'accounting_settings_income.edit') || fallback;
  if (block === 'expense_management') {
    return hasPermission(ctx, 'accounting_settings_expense_management.edit') || fallback;
  }
  if (block === 'documents') return hasPermission(ctx, 'accounting_settings_documents.edit') || fallback;
  return hasPermission(ctx, 'accounting_settings_vehicles.edit') || fallback;
}

const SOFTWARE_SECRET_FIELDS: Record<string, { block: BlockKey; column: string }> = {
  income_password: { block: 'income', column: 'income_password_encrypted' },
  expense_software_password: { block: 'expense_management', column: 'expense_software_password_encrypted' },
  expense_system_password: { block: 'documents', column: 'expense_system_password_encrypted' },
  income_system_password: { block: 'documents', column: 'income_system_password_encrypted' },
};

function secretFieldMeta(encrypted: unknown): { value: null; secret_saved: boolean } {
  return { value: null, secret_saved: Boolean(toStrOrNull(encrypted)) };
}

/** Reveal one stored third-party software secret. Never include this value in aggregates. */
export async function revealAccountingSoftwareSecret(
  ctx: RequestContext,
  clientId: string,
  fieldKey: string,
): Promise<{ value: string }> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  const spec = SOFTWARE_SECRET_FIELDS[String(fieldKey ?? '').trim()];
  if (!spec) throw badRequest('Invalid software secret field');
  if (!canEditBlock(ctx, spec.block)) throw forbidden('Insufficient permission');
  assertClientDataEncryptionConfigured();
  const { data: secretRow, error: secretErr } = await supabaseAdmin
    .from('client_accounting_settings')
    .select(spec.column)
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (secretErr) {
    throw new AppError(500, secretErr.message ?? 'client_accounting_settings read failed', 'SUPABASE_ERROR');
  }
  if (!secretRow) throw forbidden('Accounting settings not found');
  const enc = toStrOrNull((secretRow as unknown as Record<string, unknown>)[spec.column]);
  if (!enc) throw badRequest('No software secret on file');
  const raw = decryptJson<{ password?: unknown }>(enc);
  const value = typeof raw.password === 'string' ? raw.password : '';
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: `accounting_settings_${spec.block}`,
    entityId: clientId,
    action: AUDIT_ACTIONS.ACCOUNTING_SOFTWARE_SECRET_REVEALED,
    payload: { client_id: clientId, block_key: spec.block, field_key: String(fieldKey).trim() },
  });
  return { value };
}

async function loadAccountingParent(orgId: string, clientId: string): Promise<Record<string, unknown> | null> {
  const { data: row, error } = await supabaseAdmin
    .from('client_accounting_settings')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_accounting_settings read failed', 'SUPABASE_ERROR');
  return (row as Record<string, unknown> | null) ?? null;
}

function emptyAccountingParent(orgId: string, clientId: string, userId: string): Record<string, unknown> {
  return {
    organization_id: orgId,
    client_id: clientId,
    has_vehicles: false,
    has_business_vehicles: false,
    is_seasonal_business: false,
    created_by: userId,
    updated_by: userId,
  };
}

async function getOrCreateParent(orgId: string, clientId: string, userId: string): Promise<Record<string, unknown>> {
  const existing = await loadAccountingParent(orgId, clientId);
  if (existing) return existing;

  const { data: created, error: insErr } = await supabaseAdmin
    .from('client_accounting_settings')
    .insert({
      organization_id: orgId,
      client_id: clientId,
      has_vehicles: false,
      has_business_vehicles: false,
      is_seasonal_business: false,
      created_by: userId,
      updated_by: userId,
    })
    .select('*')
    .single();
  if (insErr || !created) throw new AppError(500, insErr?.message ?? 'client_accounting_settings insert failed', 'SUPABASE_ERROR');
  return created as Record<string, unknown>;
}

function mapByCode<T extends { code: string; label: string }>(arr: T[]): Map<string, string> {
  return new Map(arr.map((x) => [x.code, x.label]));
}

function toIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

/** Expense line: whole percent 0–100; rounds input, clamps to range; null if empty/invalid. */
function toBusinessPercentIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** Monthly expense amount in ₪; non-negative, max 2 decimal places. */
function toMonthlyAmountIlsOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  const rounded = Math.round(n * 100) / 100;
  if (rounded > 99_999_999.99) return null;
  return rounded;
}

function toNumOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n;
}

function toStrOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s : null;
}

async function loadExpenses(
  orgId: string,
  clientId: string
): Promise<Array<{ expense_type_code: string; business_percent: number | null; monthly_amount_ils: number | null }>> {
  const { data, error } = await supabaseAdmin
    .from('client_accounting_expense_items')
    .select('expense_type_code, business_percent, monthly_amount_ils, sort_order')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .order('sort_order', { ascending: true });
  if (error) throw new AppError(500, error.message ?? 'client_accounting_expense_items read failed', 'SUPABASE_ERROR');
  return (data ?? []) as Array<{ expense_type_code: string; business_percent: number | null; monthly_amount_ils: number | null }>;
}

async function loadIncomeSources(
  orgId: string,
  clientId: string
): Promise<Array<{ source_code: string; monthly_amount: number | null; workplace_name: string | null; employment_scope: string | null; source_details: string | null }>> {
  const { data, error } = await supabaseAdmin
    .from('client_accounting_income_sources')
    .select('source_code, monthly_amount, workplace_name, employment_scope, source_details, sort_order')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .order('sort_order', { ascending: true });
  if (error) throw new AppError(500, error.message ?? 'client_accounting_income_sources read failed', 'SUPABASE_ERROR');
  return (data ?? []).map((r: any) => ({
    source_code: String(r.source_code),
    monthly_amount: r.monthly_amount == null ? null : Number(r.monthly_amount),
    workplace_name: r.workplace_name == null ? null : String(r.workplace_name),
    employment_scope: r.employment_scope == null ? null : String(r.employment_scope),
    source_details: r.source_details == null ? null : String(r.source_details),
  }));
}

function expenseKind(code: string): ExpenseValueKind | null {
  const m = EXPENSE_TYPES.find((e) => e.code === code);
  return m ? m.value_kind : null;
}

function buildExpensesCard(
  parent: Record<string, unknown>,
  rows: Array<{ expense_type_code: string; business_percent: number | null; monthly_amount_ils: number | null }>,
  canEdit: boolean
): AccountingBlockCard {
  const dict = mapByCode(EXPENSE_TYPES);
  const allowedExpense = new Set(EXPENSE_TYPES.map((e) => e.code));
  /** מפת כרטיסייה כמו הכנסות: עמודת סכומים (שורות מחוברות ב־|) + עמודת אחוזים (summary_items). */
  const amountEntries: AccountingSummaryPrimaryEntry[] = [];
  const percentItems: BlockSummaryItem[] = [];
  for (const r of rows.filter((x) => allowedExpense.has(x.expense_type_code))) {
    const label = dict.get(r.expense_type_code) ?? r.expense_type_code;
    const kind = expenseKind(r.expense_type_code);
    if (kind === 'amount') {
      const a = r.monthly_amount_ils;
      if (a != null && Number.isFinite(Number(a))) {
        amountEntries.push(
          summaryPrimaryEntry({
            labelHe: label,
            labelKey: ACCOUNTING_EXPENSE_LABEL_KEY[r.expense_type_code],
            amount: Number(a),
            roundAmount: false,
          }),
        );
      }
    } else if (kind === 'percent') {
      const p = r.business_percent;
      if (p != null) {
        percentItems.push({
          label,
          label_key: ACCOUNTING_EXPENSE_LABEL_KEY[r.expense_type_code],
          value: `${p}%`,
        });
      }
    }
  }
  const empty = SUMMARY_EMPTY_STATE_HE;
  const amountLines = amountEntries.map((entry) => entry.text_he);
  return {
    block_key: 'expenses',
    block_label: 'הוצאות קבועות',
    block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.expenses,
    summary_text: amountLines.length ? amountLines.join(' | ') : empty,
    summary_primary_rows: amountLines,
    summary_primary_entries: amountEntries,
    summary_empty_state_text: empty,
    summary_secondary_empty_message: percentItems.length === 0 ? empty : null,
    summary_items: percentItems.map((x) => ({ ...x, display: 'text' as const })),
    can_edit: canEdit,
    edit_action: { type: 'open_modal', modal_key: 'accounting_settings_expenses' },
    version: Number(parent.expenses_version ?? 0),
  };
}

function buildIncomeCard(
  parent: Record<string, unknown>,
  sources: Array<{ source_code: string; monthly_amount: number | null; workplace_name: string | null; employment_scope: string | null; source_details: string | null }>,
  canEdit: boolean
): AccountingBlockCard {
  const dict = mapByCode(INCOME_SOURCES);
  const sourceCodes = sources.map((s) => s.source_code);
  const sourceEntries = sources.map((s) => {
    const base = dict.get(s.source_code) ?? s.source_code;
    const labelKey = ACCOUNTING_INCOME_LABEL_KEY[s.source_code];
    const amt = s.monthly_amount;
    if (s.source_code === 'business') {
      const addType = additionalBusinessType(toStrOrNull(parent.additional_business_type));
      const addTax = toStrOrNull(parent.additional_business_tax_id);
      return summaryPrimaryEntry({
        labelHe: base,
        labelKey,
        typeHe: addType?.label,
        typeKey: addType?.key,
        suffix: addTax,
        amount: amt,
      });
    }
    if (s.source_code === 'salary') {
      const salaryMeta = [toStrOrNull(s.workplace_name), toStrOrNull(s.employment_scope)].filter(Boolean).join(' / ');
      return summaryPrimaryEntry({
        labelHe: base,
        labelKey,
        suffix: salaryMeta || null,
        amount: amt,
      });
    }
    if (s.source_code === 'allowance' || s.source_code === 'other') {
      return summaryPrimaryEntry({
        labelHe: base,
        labelKey,
        suffix: toStrOrNull(s.source_details),
        amount: amt,
      });
    }
    return summaryPrimaryEntry({
      labelHe: base,
      labelKey,
      amount: amt,
    });
  });

  const extraEntries: AccountingSummaryPrimaryEntry[] = [];
  if (sourceCodes.includes('salary') && Number(parent.number_of_workplaces ?? 0) > 0) {
    const n = Number(parent.number_of_workplaces);
    extraEntries.push(
      summaryPrimaryEntry({
        labelHe: `${n} מקומות עבודה`,
        fillKey: 'clientOperations.accounting.workplacesCount',
        fillParams: { n },
      }),
    );
  }
  if (Boolean(parent.has_additional_income)) {
    extraEntries.push(
      summaryPrimaryEntry({
        labelHe: 'הכנסה נוספת',
        labelKey: 'clientOperations.accounting.additionalIncome',
      }),
    );
  }

  const summaryEntries = clipSummaryEntries([...sourceEntries, ...extraEntries], 4);
  const leftRows = summaryEntries.map((entry) => entry.text_he);
  const detailsItems: BlockSummaryItem[] = [];
  const incomeSystem = toStrOrNull(parent.income_management_system);
  const incomeUserCode = toStrOrNull(parent.income_user_code);
  const incomeLink = toStrOrNull(parent.income_software_open_link);
  if (incomeSystem) {
    detailsItems.push({
      label: 'תוכנה',
      label_key: ACCOUNTING_FIELD_LABEL_KEY.income_management_system,
      value: incomeSystem,
      display: 'text',
    });
  }
  if (incomeUserCode) {
    detailsItems.push({
      label: 'קוד משתמש',
      label_key: ACCOUNTING_FIELD_LABEL_KEY.income_user_code,
      value: incomeUserCode,
      display: 'text',
    });
  }
  if (incomeLink) {
    const linkPres = softwareOpenLinkPresentation(incomeLink);
    detailsItems.push({
      label: 'לינק',
      label_key: ACCOUNTING_FIELD_LABEL_KEY.income_software_open_link,
      value: linkPres.value,
      display: linkPres.display,
      ...(linkPres.href ? { href: linkPres.href } : {}),
    });
  }
  const incomeNotes = toStrOrNull(parent.income_management_notes);
  if (incomeNotes) {
    detailsItems.push({
      label: 'הערות',
      label_key: ACCOUNTING_FIELD_LABEL_KEY.income_management_notes,
      value: incomeNotes,
      display: 'text',
    });
  }

  if (canEdit && toStrOrNull(parent.income_password_encrypted)) {
    detailsItems.push({
      label: 'סיסמה',
      label_key: ACCOUNTING_FIELD_LABEL_KEY.income_password,
      value: 'שמורה',
      value_key: PASSWORD_SAVED_KEY,
      display: 'password_saved',
    });
  }

  const empty = SUMMARY_EMPTY_STATE_HE;
  return {
    block_key: 'income',
    block_label: 'הכנסות',
    block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.income,
    summary_text: leftRows.length ? leftRows.join(' | ') : empty,
    summary_primary_rows: leftRows,
    summary_primary_entries: summaryEntries,
    summary_empty_state_text: empty,
    summary_secondary_empty_message: null,
    summary_items: detailsItems,
    can_edit: canEdit,
    edit_action: { type: 'open_modal', modal_key: 'accounting_settings_income' },
    version: Number(parent.income_version ?? 0),
  };
}

function expenseMgmtSummaryLabel(dict: Map<string, string>, code: string | null, emptyFallback: string): string {
  if (!code) return emptyFallback;
  return dict.get(code) ?? code;
}

function buildExpenseManagementCard(
  parent: Record<string, unknown>,
  canEdit: boolean,
  emCustomFields: ExpenseMgmtCustomFieldRow[]
): AccountingBlockCard {
  const methodDict = mapByCode(EXPENSE_DELIVERY_METHODS);
  const upDict = mapByCode(EXPENSE_UPLOADED_BY_OPTS);
  const ordDict = mapByCode(EXPENSE_DOCS_ORDER_OPTS);
  const methodCode = toStrOrNull(parent.expense_delivery_method);
  const empty = SUMMARY_EMPTY_STATE_HE;

  const methodLabel = expenseMgmtSummaryLabel(methodDict, methodCode, empty);
  const nameVal = toStrOrNull(parent.expense_software_name);
  const userVal = toStrOrNull(parent.expense_software_username);
  const urlVal = toStrOrNull(parent.expense_software_url);
  const uploadedLabel = expenseMgmtSummaryLabel(upDict, toStrOrNull(parent.expense_uploaded_by), empty);
  const orderLabel = expenseMgmtSummaryLabel(ordDict, toStrOrNull(parent.expense_documents_order_level), empty);
  const notesVal = toStrOrNull(parent.expense_management_notes);
  const passSaved = Boolean(toStrOrNull(parent.expense_software_password_encrypted));

  const cell = (
    field_key: string,
    labelHe: string,
    val: string,
    display: BlockSummaryDisplay | undefined,
    visible: boolean,
    value_key?: string,
    href?: string
  ): AccountingExcelGridCell => ({
    field_key,
    label: labelHe,
    label_key: ACCOUNTING_FIELD_LABEL_KEY[field_key],
    value: val,
    value_key,
    display,
    ...(href ? { href } : {}),
    visible,
  });

  /** תמיד מציגים עמודת גישה בכרטיס (אותו layout דו-עמודתי) */
  const access: AccountingExcelGridCell[] = [
    cell(
      'expense_software_name',
      'שם תוכנת הוצאות',
      nameVal ?? empty,
      'text',
      true,
      nameVal ? undefined : EMPTY_STATE_KEY
    ),
    cell(
      'expense_software_username',
      'קוד משתמש למערכת הוצאות',
      userVal ?? empty,
      'text',
      true,
      userVal ? undefined : EMPTY_STATE_KEY
    ),
    cell(
      'expense_software_password',
      'סיסמה למערכת הוצאות',
      passSaved ? 'שמורה' : empty,
      passSaved ? 'password_saved' : 'text',
      true,
      passSaved ? PASSWORD_SAVED_KEY : EMPTY_STATE_KEY
    ),
    cell(
      'expense_software_url',
      'קישור למערכת הוצאות',
      urlVal ?? empty,
      urlVal ? softwareOpenLinkPresentation(urlVal).display : 'text',
      true,
      urlVal ? undefined : EMPTY_STATE_KEY,
      urlVal ? softwareOpenLinkPresentation(urlVal).href : undefined
    ),
  ];

  const methodValueKey = methodCode ? ACCOUNTING_EXPENSE_DELIVERY_LABEL_KEY[methodCode] : EMPTY_STATE_KEY;
  const uploadedCode = toStrOrNull(parent.expense_uploaded_by);
  const uploadedValueKey = uploadedCode ? ACCOUNTING_UPLOADED_BY_LABEL_KEY[uploadedCode] : EMPTY_STATE_KEY;
  const orderCode = toStrOrNull(parent.expense_documents_order_level);
  const orderValueKey = orderCode ? ACCOUNTING_ORDER_LABEL_KEY[orderCode] : EMPTY_STATE_KEY;

  const mainColumn: AccountingExcelGridCell[] = [
    cell('expense_delivery_method', 'קבלת הוצאות', methodLabel, 'text', true, methodValueKey),
    cell('expense_uploaded_by', 'מי מעלה את ההוצאות', uploadedLabel, 'text', true, uploadedValueKey),
    cell('expense_documents_order_level', 'רמת סדר של מסמכי הוצאות', orderLabel, 'text', true, orderValueKey),
    cell(
      'expense_management_notes',
      'הערות על ניהול הוצאות',
      notesVal ?? empty,
      'text',
      true,
      notesVal ? undefined : EMPTY_STATE_KEY
    ),
    ...[...emCustomFields]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((cf) => {
        const summary = formatExpenseMgmtCustomFieldSummary(cf, empty);
        return {
          field_key: cf.field_key,
          label: cf.label_he,
          value: summary,
          value_key: summary === empty ? EMPTY_STATE_KEY : undefined,
          display: 'text' as const,
          visible: true,
        };
      }),
  ];

  return {
    block_key: 'expense_management',
    block_label: 'הוצאות',
    block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.expense_management,
    summary_text: '',
    summary_primary_rows: [],
    summary_empty_state_text: empty,
    summary_secondary_empty_message: null,
    summary_items: [],
    expense_management_zones: {
      access,
      main_column: mainColumn,
    },
    can_edit: canEdit,
    edit_action: { type: 'open_modal', modal_key: 'accounting_settings_expense_management' },
    version: Number(parent.expense_management_version ?? 0),
  };
}

function buildDocumentsCard(parent: Record<string, unknown>, canEdit: boolean): AccountingBlockCard {
  const dd = mapByCode(DOC_DELIVERY);
  const deliveryLabel = parent.document_delivery_method ? dd.get(String(parent.document_delivery_method)) : null;
  const dueDay = toIntOrNull(parent.documents_due_day);
  const mainSystem =
    toStrOrNull(parent.expense_management_system) ??
    toStrOrNull(parent.documents_income_management_system) ??
    toStrOrNull(parent.income_management_system);
  const parts = [
    deliveryLabel,
    dueDay != null ? `עד ${dueDay} בחודש` : null,
    mainSystem,
  ].filter(Boolean) as string[];
  const empty = SUMMARY_EMPTY_STATE_HE;
  const truncated = parts.slice(0, 4);
  return {
    block_key: 'documents',
    block_label: 'מסמכים',
    block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.documents,
    summary_text: parts.length ? parts.join(' | ') : empty,
    summary_primary_rows: [],
    summary_empty_state_text: empty,
    summary_secondary_empty_message: null,
    summary_items: truncated.map((p) => ({ label: p, value: '', display: 'text' as const })),
    can_edit: canEdit,
    edit_action: { type: 'open_modal', modal_key: 'accounting_settings_documents' },
    version: Number(parent.documents_version ?? 0),
  };
}

function buildVehiclesCard(parent: Record<string, unknown>, fleet: VehicleFleetRow[], canEdit: boolean): AccountingBlockCard {
  /** בלוק רכבים נשלט ב־has_vehicles (שמירת כן/לא כאן); לא למשוך כן מפרופיל עסק בלי בחירה מפורשת. */
  const hasVehicles = Boolean(parent.has_vehicles);
  const empty = SUMMARY_EMPTY_STATE_HE;
  const vehicles_yes_no: VehiclesYesNoFieldDto = {
    field_key: 'has_vehicles',
    label: 'יש רכבים?',
    label_key: 'clientOperations.accounting.hasVehicles',
    value: hasVehicles ? 'yes' : 'no',
    options: [
      { value: 'no', label: 'לא', label_key: CO_UI.no },
      { value: 'yes', label: 'כן', label_key: CO_UI.yes },
    ],
  };
  if (!hasVehicles) {
    return {
      block_key: 'vehicles',
      block_label: 'רכבים',
      block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.vehicles,
      summary_text: 'אין רכבים',
      summary_primary_rows: [],
      summary_empty_state_text: empty,
      summary_secondary_empty_message: null,
      summary_items: [],
      has_vehicles: false,
      vehicles_yes_no,
      vehicle_items: [],
      vehicle_block_actions: [],
      can_edit: canEdit,
      edit_action: { type: 'open_modal', modal_key: 'accounting_settings_vehicles' },
      version: Number(parent.vehicles_version ?? 0),
    };
  }
  const vehicleCell = (
    field_key: string,
    labelHe: string,
    val: string,
    visible: boolean
  ): AccountingExcelGridCell => ({
    field_key,
    label: labelHe,
    label_key: ACCOUNTING_FIELD_LABEL_KEY[field_key],
    value: val,
    visible,
  });

  const excelRows: AccountingExcelGridRow[] = [];
  const vehicle_items: VehicleListItemDto[] = [];
  for (const r of fleet) {
    const f = vehicleFleetRowSummaryFields(r);
    excelRows.push({
      left: vehicleCell('license_plate', 'מספר רישוי', f.license_plate, true),
      right: vehicleCell('ownership_kind', 'סוג בעלות', f.ownership_label, true),
      vehicle_id: r.id,
    });
    excelRows.push({
      left: vehicleCell('assigned_to', 'למי משויך הרכב', f.assigned_label, true),
      right: vehicleCell('fuel_vat', 'שיעור קיזוז מע״מ על דלק', f.fuel_vat_label, true),
    });
    vehicle_items.push({
      vehicle_id: r.id,
      summary_lines: [],
      edit_action: { label: 'עריכה', label_key: CO_UI.edit, enabled: canEdit },
    });
  }

  const vehicle_block_actions: VehicleBlockActionDto[] = [];
  if (canEdit) {
    vehicle_block_actions.push({
      action_key: 'add_vehicle',
      label: 'הוסף רכב',
      label_key: 'clientOperations.accounting.addVehicle',
      enabled: true,
    });
  }
  const summary_text = fleet.length === 0 ? '' : `${fleet.length} רכבים`;
  return {
    block_key: 'vehicles',
    block_label: 'רכבים',
    block_label_key: ACCOUNTING_BLOCK_LABEL_KEY.vehicles,
    summary_text,
    summary_primary_rows: [],
    summary_empty_state_text: empty,
    summary_secondary_empty_message: null,
    summary_items: [],
    has_vehicles: true,
    vehicles_yes_no,
    vehicle_items,
    vehicle_block_actions,
    excel_grid: {
      column_headers: ['פרטי רכב', 'מס וניכויים'],
      column_header_keys: [
        'clientOperations.accounting.headings.vehicleDetails',
        'clientOperations.accounting.headings.taxDeductions',
      ],
      rows: fleet.length > 0 ? excelRows : [],
    },
    can_edit: canEdit,
    edit_action: { type: 'open_modal', modal_key: 'accounting_settings_vehicles' },
    version: Number(parent.vehicles_version ?? 0),
  };
}

type AccountingWorkspaceFacts = {
  parent: Record<string, unknown>;
  expenseRows: Awaited<ReturnType<typeof loadExpenses>>;
  incomeSources: Awaited<ReturnType<typeof loadIncomeSources>>;
  vehicleFleet: VehicleFleetRow[];
  emCustomFields: ExpenseMgmtCustomFieldRow[];
  incomeCustomFields: IncomeCustomFieldRow[];
  mainBusinessType: string | null;
};

async function loadAccountingWorkspaceFacts(
  ctx: RequestContext,
  clientId: string,
  options?: { readOnly?: boolean },
): Promise<AccountingWorkspaceFacts> {
  const orgId = assertOrg(ctx);
  const rpc = await loadAccountingWorkspaceFactsRpc(orgId, clientId);
  if (rpc) {
    let parent = rpc.parent;
    if (!parent) {
      parent = options?.readOnly
        ? emptyAccountingParent(orgId, clientId, ctx.user.id)
        : await getOrCreateParent(orgId, clientId, ctx.user.id);
    }
    const incomeCustomFields =
      rpc.incomeCustomFields !== undefined
        ? (rpc.incomeCustomFields as IncomeCustomFieldRow[])
        : await loadIncomeCustomFields(orgId, clientId);
    return {
      parent,
      expenseRows: rpc.expenses,
      incomeSources: rpc.incomeSources,
      vehicleFleet: mapVehicleFleetFacts(rpc.vehicles),
      emCustomFields: rpc.emCustomFields as ExpenseMgmtCustomFieldRow[],
      incomeCustomFields,
      mainBusinessType: rpc.mainBusinessType,
    };
  }
  const parent = options?.readOnly
    ? ((await loadAccountingParent(orgId, clientId)) ?? emptyAccountingParent(orgId, clientId, ctx.user.id))
    : await getOrCreateParent(orgId, clientId, ctx.user.id);
  const [expenseRows, incomeSources, vehicleFleet, emCustomFields, incomeCustomFields, mainBusinessType] =
    await Promise.all([
      loadExpenses(orgId, clientId),
      loadIncomeSources(orgId, clientId),
      loadVehicleFleet(orgId, clientId),
      loadExpenseMgmtCustomFields(orgId, clientId),
      loadIncomeCustomFields(orgId, clientId),
      loadMainBusinessType(orgId, clientId),
    ]);
  return { parent, expenseRows, incomeSources, vehicleFleet, emCustomFields, incomeCustomFields, mainBusinessType };
}

function buildAccountingTabResponse(
  ctx: RequestContext,
  facts: AccountingWorkspaceFacts,
): AccountingTabResponse {
  const { parent, expenseRows, incomeSources, vehicleFleet, emCustomFields } = facts;
  return {
    tab_key: 'accounting_settings',
    tab_label: 'הגדרות הנה״ח',
    tab_label_key: 'clientOperations.tabs.accounting',
    layout: { type: 'grid', columns: 2 },
    blocks: [
      buildIncomeCard(parent, incomeSources, canEditBlock(ctx, 'income')),
      buildExpenseManagementCard(parent, canEditBlock(ctx, 'expense_management'), emCustomFields),
      buildExpensesCard(parent, expenseRows, canEditBlock(ctx, 'expenses')),
      buildDocumentsCard(parent, canEditBlock(ctx, 'documents')),
      buildVehiclesCard(parent, vehicleFleet, canEditBlock(ctx, 'vehicles')),
    ],
    block_modals: {
      expenses: buildAccountingBlockModalFromFacts(ctx, 'expenses', facts),
      income: buildAccountingBlockModalFromFacts(ctx, 'income', facts),
      expense_management: buildAccountingBlockModalFromFacts(ctx, 'expense_management', facts),
      documents: buildAccountingBlockModalFromFacts(ctx, 'documents', facts),
      vehicles: buildAccountingBlockModalFromFacts(ctx, 'vehicles', facts),
    },
  };
}

/**
 * Read model for הגדרות הנה״ח cards (same builder as GET accounting-settings/tab).
 * Returns null when the user lacks tab view permission — omit from workspace aggregate in that case.
 */
export async function getAccountingSettingsTabReadModel(
  ctx: RequestContext,
  clientId: string,
  options?: { readOnly?: boolean }
): Promise<AccountingTabResponse | null> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canViewTab(ctx)) return null;

  const facts = await loadAccountingWorkspaceFacts(ctx, clientId, options);
  return buildAccountingTabResponse(ctx, facts);
}

export async function getAccountingSettingsTab(ctx: RequestContext, clientId: string): Promise<AccountingTabResponse> {
  const out = await getAccountingSettingsTabReadModel(ctx, clientId, { readOnly: true });
  if (!out) throw forbidden('Insufficient permission');
  return out;
}

export async function getAccountingBlockModal(
  ctx: RequestContext,
  clientId: string,
  blockKey: BlockKey
): Promise<AccountingBlockModalResponse> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canViewTab(ctx)) throw forbidden('Insufficient permission');
  const facts = await loadAccountingWorkspaceFacts(ctx, clientId, { readOnly: true });
  return buildAccountingBlockModalFromFacts(ctx, blockKey, facts);
}

function buildAccountingBlockModalFromFacts(
  ctx: RequestContext,
  blockKey: BlockKey,
  facts: AccountingWorkspaceFacts,
): AccountingBlockModalResponse {
  const { parent, mainBusinessType } = facts;
  const canEdit = canEditBlock(ctx, blockKey);

  if (blockKey === 'expenses') {
    const rows = facts.expenseRows;
    const byCode = new Map(rows.map((r) => [r.expense_type_code, r]));
    const value = EXPENSE_TYPES.map((e) => {
      const row = byCode.get(e.code);
      const selected = Boolean(row);
      return {
        expense_type_code: e.code,
        expense_type_label_he: e.label,
        expense_type_label_key: e.label_key,
        value_kind: e.value_kind,
        selected,
        business_percent: selected && e.value_kind === 'percent' ? row!.business_percent : null,
        monthly_amount_ils: selected && e.value_kind === 'amount' ? row!.monthly_amount_ils : null,
      };
    });
    const expenseDraft: Record<string, unknown> = { expense_items: value };
    const expenseVis = computeAccountingModalFieldVisibility('expenses', expenseDraft);
    return {
      modal_key: 'accounting_settings_expenses',
      modal_label: 'עריכת הוצאות קבועות',
      block_key: 'expenses',
      version: Number(parent.expenses_version ?? 0),
      can_edit: canEdit,
      field_visibility: expenseVis,
      fields: applyVisibilityToModalFields(
        [
          {
            key: 'expense_items',
            label: 'סוגי הוצאות קבועות',
            type: 'enum_multi',
            value,
            required: false,
            visible: true,
            editable: canEdit,
          },
        ],
        expenseVis
      ),
    };
  }

  if (blockKey === 'income') {
    const selectedRows = facts.incomeSources;
    const selectedCodes = selectedRows.map((s) => s.source_code);
    const selectedMap = new Map(selectedRows.map((s) => [s.source_code, s]));
    const addTypeOptions = additionalBusinessTypeOptionsByMain(mainBusinessType);
    const sourceItems = INCOME_SOURCES.map((x) => ({
      source_code: x.code,
      source_label_he: x.label,
      source_label_key: x.label_key,
      selected: selectedCodes.includes(x.code),
      monthly_amount: selectedMap.get(x.code)?.monthly_amount ?? null,
      additional_business_type:
        x.code === 'business' ? toStrOrNull(parent.additional_business_type) : null,
      additional_business_tax_id:
        x.code === 'business' ? toStrOrNull(parent.additional_business_tax_id) : null,
      additional_business_type_options:
        x.code === 'business' ? addTypeOptions : [],
      workplace_name:
        x.code === 'salary' ? toStrOrNull(selectedMap.get(x.code)?.workplace_name) : null,
      employment_scope:
        x.code === 'salary' ? toStrOrNull(selectedMap.get(x.code)?.employment_scope) : null,
      source_details:
        x.code === 'allowance' || x.code === 'other'
          ? toStrOrNull(selectedMap.get(x.code)?.source_details)
          : null,
    }));
    const incomeCustomFields = facts.incomeCustomFields;
    const incomeLinkRaw = toStrOrNull(parent.income_software_open_link);
    const incomeLinkPres = softwareOpenLinkPresentation(incomeLinkRaw);
    const incomeDraft: Record<string, unknown> = {
      income_source_items: sourceItems,
      has_additional_income: false,
      number_of_workplaces: toIntOrNull(parent.number_of_workplaces),
      other_income_details: toStrOrNull(parent.other_income_details),
      income_management_system: toStrOrNull(parent.income_management_system),
      income_software_business_identifier: toStrOrNull(parent.income_software_business_identifier),
      income_user_code: toStrOrNull(parent.income_user_code),
      income_password: null,
      income_software_open_link: incomeLinkRaw,
      income_management_notes: toStrOrNull(parent.income_management_notes),
    };
    for (const cf of incomeCustomFields) {
      const ft = normalizeExpenseMgmtFieldType(cf.field_type);
      if (ft === 'text') incomeDraft[cf.field_key] = cf.value_text;
      else if (ft === 'enum_single') incomeDraft[cf.field_key] = cf.value_enum;
      else if (ft === 'enum_multi') incomeDraft[cf.field_key] = parseExpenseMgmtSelectedJson(cf.value_selected_json);
      else incomeDraft[cf.field_key] = cf.value_bool;
    }
    const incomeVis = computeAccountingModalFieldVisibility('income', incomeDraft);
    const incomeCustomFieldSchemas: FieldSchema[] = incomeCustomFields.map((cf) => {
      const ft = normalizeExpenseMgmtFieldType(cf.field_type);
      if (ft === 'text') {
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'text' as const,
          value: cf.value_text,
          required: false,
          visible: true,
          editable: canEdit,
          max_length: 2000,
        };
      }
      if (ft === 'enum_single') {
        const opts = parseExpenseMgmtOptionsJson(cf.options_json);
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'enum_single' as const,
          value: cf.value_enum,
          options: opts.map((o) => ({ value: o, label: o })),
          required: false,
          visible: true,
          editable: canEdit,
        };
      }
      if (ft === 'enum_multi') {
        const opts = parseExpenseMgmtOptionsJson(cf.options_json);
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'enum_multi' as const,
          value: parseExpenseMgmtSelectedJson(cf.value_selected_json),
          options: opts.map((o) => ({ value: o, label: o })),
          required: false,
          visible: true,
          editable: canEdit,
        };
      }
      return {
        key: cf.field_key,
        label: cf.label_he,
        type: 'boolean' as const,
        value: cf.value_bool,
        options: YES_NO_OPTIONS,
        required: false,
        visible: true,
        editable: canEdit,
      };
    });
    return {
      modal_key: 'accounting_settings_income',
      modal_label: 'עריכת הכנסות',
      block_key: 'income',
      version: Number(parent.income_version ?? 0),
      can_edit: canEdit,
      field_visibility: incomeVis,
      fields: applyVisibilityToModalFields(
        [
          {
            key: 'income_source_items',
            label: 'מקורות הכנסה',
            type: 'enum_multi',
            value: sourceItems,
            required: false,
            visible: true,
            editable: canEdit,
          },
          {
            key: 'has_additional_income',
            label: 'יש הכנסה נוספת',
            type: 'boolean',
            value: false,
            options: YES_NO_OPTIONS,
            required: false,
            visible: false,
            editable: false,
          },
          {
            key: 'number_of_workplaces',
            label: 'מספר מקומות עבודה',
            type: 'integer',
            value: toIntOrNull(parent.number_of_workplaces),
            required: false,
            visible: true,
            editable: canEdit,
            min: 1,
          },
          {
            key: 'other_income_details',
            label: 'פירוט הכנסה אחרת',
            type: 'text',
            value: toStrOrNull(parent.other_income_details),
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 500,
          },
          {
            key: 'income_management_system',
            label: 'מערכת ניהול הכנסה',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_management_system,
            type: 'text',
            value: toStrOrNull(parent.income_management_system),
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 200,
          },
          {
            key: 'income_software_business_identifier',
            label: 'מזהה עסק',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_software_business_identifier,
            type: 'text',
            value: toStrOrNull(parent.income_software_business_identifier),
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 200,
          },
          {
            key: 'income_user_code',
            label: 'קוד משתמש',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_user_code,
            type: 'text',
            value: toStrOrNull(parent.income_user_code),
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 200,
          },
          {
            key: 'income_password',
            label: 'סיסמה',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_password,
            type: 'secure_text',
            ...secretFieldMeta(parent.income_password_encrypted),
            required: false,
            visible: true,
            editable: canEdit,
            placeholder: '***',
          },
          {
            key: 'income_software_open_link',
            label: 'לינק לפתיחת תוכנה',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_software_open_link,
            type: 'text',
            value: incomeLinkRaw,
            href: incomeLinkPres.href ?? null,
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 1000,
          },
          {
            key: 'income_management_notes',
            label: 'הערות על ניהול הכנסות',
            label_key: ACCOUNTING_FIELD_LABEL_KEY.income_management_notes,
            type: 'textarea',
            value: toStrOrNull(parent.income_management_notes),
            required: false,
            visible: true,
            editable: canEdit,
            max_length: 2000,
          },
          ...incomeCustomFieldSchemas,
        ],
        incomeVis
      ),
      income_modal_meta: {
        custom_field_capacity: INCOME_CUSTOM_FIELD_MAX_TOTAL,
        custom_field_count: incomeCustomFields.length,
        custom_field_type_default: null,
        custom_field_type_placeholder_he: 'בחר',
        custom_field_type_placeholder_key: 'clientOperations.choose',
        custom_field_type_options: [
          { value: 'text', label: 'שדה טקסט', label_key: 'clientOperations.accounting.customFieldText' },
          { value: 'enum_single', label: 'רשימה', label_key: 'clientOperations.accounting.customFieldList' },
          { value: 'enum_multi', label: "צ'קבוקס", label_key: 'clientOperations.accounting.customFieldCheckbox' },
        ],
        custom_field_types_requiring_options: ['enum_single', 'enum_multi'],
        custom_field_options_max_count: INCOME_CUSTOM_FIELD_OPTIONS_MAX,
        custom_field_options_count_label_he: 'מספר שורות / אפשרויות',
        custom_field_options_count_label_key: 'clientOperations.accounting.optionsCount',
        custom_field_option_value_label_he: 'שם אפשרות',
        custom_field_option_value_label_key: 'clientOperations.accounting.optionName',
      },
    };
  }

  if (blockKey === 'expense_management') {
    const customFields = facts.emCustomFields;
    const emDraft: Record<string, unknown> = {
      expense_delivery_method: toStrOrNull(parent.expense_delivery_method),
      expense_software_name: toStrOrNull(parent.expense_software_name),
      expense_software_business_identifier: toStrOrNull(parent.expense_software_business_identifier),
      expense_software_username: toStrOrNull(parent.expense_software_username),
      expense_software_password: null,
      expense_software_url: toStrOrNull(parent.expense_software_url),
      expense_uploaded_by: toStrOrNull(parent.expense_uploaded_by),
      expense_documents_order_level: toStrOrNull(parent.expense_documents_order_level),
      expense_management_notes: toStrOrNull(parent.expense_management_notes),
    };
    for (const cf of customFields) {
      const ft = normalizeExpenseMgmtFieldType(cf.field_type);
      if (ft === 'text') emDraft[cf.field_key] = cf.value_text;
      else if (ft === 'enum_single') emDraft[cf.field_key] = cf.value_enum;
      else if (ft === 'enum_multi') emDraft[cf.field_key] = parseExpenseMgmtSelectedJson(cf.value_selected_json);
      else emDraft[cf.field_key] = cf.value_bool;
    }
    const emVis = computeAccountingModalFieldVisibility('expense_management', emDraft);

    const coreFields: FieldSchema[] = [
      {
        key: 'expense_delivery_method',
        label: 'קבלת הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_delivery_method,
        type: 'enum_single',
        value: toStrOrNull(parent.expense_delivery_method),
        options: EXPENSE_DELIVERY_METHODS.map((x) => ({ value: x.code, label: x.label, label_key: x.label_key })),
        required: false,
        visible: true,
        editable: canEdit,
      },
      {
        key: 'expense_software_name',
        label: 'שם תוכנת הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_software_name,
        type: 'text',
        value: toStrOrNull(parent.expense_software_name),
        required: false,
        visible: true,
        editable: canEdit,
        max_length: 200,
      },
      {
        key: 'expense_software_business_identifier',
        label: 'מזהה עסק',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_software_business_identifier,
        type: 'text',
        value: toStrOrNull(parent.expense_software_business_identifier),
        required: false,
        visible: true,
        editable: canEdit,
        max_length: 200,
      },
      {
        key: 'expense_software_username',
        label: 'קוד משתמש למערכת הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_software_username,
        type: 'text',
        value: toStrOrNull(parent.expense_software_username),
        required: false,
        visible: true,
        editable: canEdit,
        max_length: 200,
      },
      {
        key: 'expense_software_password',
        label: 'סיסמה למערכת הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_software_password,
        type: 'secure_text',
        ...secretFieldMeta(parent.expense_software_password_encrypted),
        required: false,
        visible: true,
        editable: canEdit,
        placeholder: '***',
      },
      {
        key: 'expense_software_url',
        label: 'קישור למערכת הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_software_url,
        type: 'text',
        value: toStrOrNull(parent.expense_software_url),
        href: softwareOpenLinkPresentation(toStrOrNull(parent.expense_software_url)).href ?? null,
        required: false,
        visible: true,
        editable: canEdit,
        max_length: 1000,
      },
      {
        key: 'expense_uploaded_by',
        label: 'מי מעלה את ההוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_uploaded_by,
        type: 'enum_single',
        value: toStrOrNull(parent.expense_uploaded_by),
        options: EXPENSE_UPLOADED_BY_OPTS.map((x) => ({ value: x.code, label: x.label, label_key: x.label_key })),
        required: false,
        visible: true,
        editable: canEdit,
      },
      {
        key: 'expense_documents_order_level',
        label: 'רמת סדר של מסמכי הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_documents_order_level,
        type: 'enum_single',
        value: toStrOrNull(parent.expense_documents_order_level),
        options: EXPENSE_DOCS_ORDER_OPTS.map((x) => ({ value: x.code, label: x.label, label_key: x.label_key })),
        required: false,
        visible: true,
        editable: canEdit,
      },
      {
        key: 'expense_management_notes',
        label: 'הערות על ניהול הוצאות',
        label_key: ACCOUNTING_FIELD_LABEL_KEY.expense_management_notes,
        type: 'textarea',
        value: toStrOrNull(parent.expense_management_notes),
        required: false,
        visible: true,
        editable: canEdit,
        max_length: 2000,
      },
    ];

    const customFieldSchemas: FieldSchema[] = customFields.map((cf) => {
      const ft = normalizeExpenseMgmtFieldType(cf.field_type);
      if (ft === 'text') {
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'text',
          value: cf.value_text,
          required: false,
          visible: true,
          editable: canEdit,
          max_length: 2000,
        };
      }
      if (ft === 'enum_single') {
        const opts = parseExpenseMgmtOptionsJson(cf.options_json);
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'enum_single',
          value: cf.value_enum,
          options: opts.map((o) => ({ value: o, label: o })),
          required: false,
          visible: true,
          editable: canEdit,
        };
      }
      if (ft === 'enum_multi') {
        const opts = parseExpenseMgmtOptionsJson(cf.options_json);
        return {
          key: cf.field_key,
          label: cf.label_he,
          type: 'enum_multi',
          value: parseExpenseMgmtSelectedJson(cf.value_selected_json),
          options: opts.map((o) => ({ value: o, label: o })),
          required: false,
          visible: true,
          editable: canEdit,
        };
      }
      return {
        key: cf.field_key,
        label: cf.label_he,
        type: 'boolean',
        value: cf.value_bool,
        options: YES_NO_OPTIONS,
        required: false,
        visible: true,
        editable: canEdit,
      };
    });

    return {
      modal_key: 'accounting_settings_expense_management',
      modal_label: 'עריכת ניהול הוצאות',
      block_key: 'expense_management',
      version: Number(parent.expense_management_version ?? 0),
      can_edit: canEdit,
      field_visibility: emVis,
      fields: applyVisibilityToModalFields([...coreFields, ...customFieldSchemas], emVis),
      expense_management_modal_meta: {
        custom_field_capacity: EXPENSE_MGMT_CUSTOM_FIELD_MAX_TOTAL,
        custom_field_count: customFields.length,
        custom_field_type_default: null,
        custom_field_type_placeholder_he: 'בחר',
        custom_field_type_placeholder_key: 'clientOperations.choose',
        custom_field_type_options: [
          { value: 'text', label: 'שדה טקסט', label_key: 'clientOperations.accounting.customFieldText' },
          { value: 'enum_single', label: 'רשימה', label_key: 'clientOperations.accounting.customFieldList' },
          { value: 'enum_multi', label: "צ'קבוקס", label_key: 'clientOperations.accounting.customFieldCheckbox' },
        ],
        custom_field_types_requiring_options: ['enum_single', 'enum_multi'],
        custom_field_options_max_count: EXPENSE_MGMT_CUSTOM_FIELD_OPTIONS_MAX,
        custom_field_options_count_label_he: 'מספר שורות / אפשרויות',
        custom_field_options_count_label_key: 'clientOperations.accounting.optionsCount',
        custom_field_option_value_label_he: 'שם אפשרות',
        custom_field_option_value_label_key: 'clientOperations.accounting.optionName',
      },
    };
  }

  if (blockKey === 'documents') {
    const documentsDraft: Record<string, unknown> = {
      document_delivery_method: toStrOrNull(parent.document_delivery_method),
      documents_due_day: toIntOrNull(parent.documents_due_day),
      expense_management_system: toStrOrNull(parent.expense_management_system),
      expense_system_username: toStrOrNull(parent.expense_system_username),
      income_management_system: toStrOrNull(parent.documents_income_management_system),
      income_system_username: toStrOrNull(parent.income_system_username),
      access_notes: toStrOrNull(parent.access_notes),
    };
    const documentsVis = computeAccountingModalFieldVisibility('documents', documentsDraft);
    return {
      modal_key: 'accounting_settings_documents',
      modal_label: 'עריכת מסמכים',
      block_key: 'documents',
      version: Number(parent.documents_version ?? 0),
      can_edit: canEdit,
      field_visibility: documentsVis,
      fields: applyVisibilityToModalFields(
        [
          {
            key: 'document_delivery_method',
            label: 'שיטת מסירת מסמכים',
            type: 'enum_single',
            value: toStrOrNull(parent.document_delivery_method),
            options: DOC_DELIVERY.map((x) => ({ value: x.code, label: x.label, label_key: x.label_key })),
            required: false,
            visible: true,
            editable: canEdit,
          },
          {
            key: 'documents_due_day',
            label: 'יום יעד למסמכים',
            type: 'integer',
            value: toIntOrNull(parent.documents_due_day),
            required: false,
            visible: true,
            editable: canEdit,
            min: 1,
            max: 31,
          },
          { key: 'expense_management_system', label: 'מערכת ניהול הוצאות', type: 'text', value: toStrOrNull(parent.expense_management_system), required: false, visible: true, editable: canEdit, max_length: 200 },
          { key: 'expense_system_username', label: 'שם משתמש מערכת הוצאות', type: 'text', value: toStrOrNull(parent.expense_system_username), required: false, visible: true, editable: canEdit, max_length: 200 },
          { key: 'expense_system_password', label: 'סיסמת מערכת הוצאות', type: 'secure_text', ...secretFieldMeta(parent.expense_system_password_encrypted), required: false, visible: true, editable: canEdit, placeholder: '***' },
          { key: 'income_management_system', label: 'מערכת ניהול הכנסות', type: 'text', value: toStrOrNull(parent.documents_income_management_system), required: false, visible: true, editable: canEdit, max_length: 200 },
          { key: 'income_system_username', label: 'שם משתמש מערכת הכנסות', type: 'text', value: toStrOrNull(parent.income_system_username), required: false, visible: true, editable: canEdit, max_length: 200 },
          { key: 'income_system_password', label: 'סיסמת מערכת הכנסות', type: 'secure_text', ...secretFieldMeta(parent.income_system_password_encrypted), required: false, visible: true, editable: canEdit, placeholder: '***' },
          { key: 'access_notes', label: 'הערות גישה', type: 'textarea', value: toStrOrNull(parent.access_notes), required: false, visible: true, editable: canEdit, max_length: 1000 },
        ],
        documentsVis
      ),
    };
  }

  return {
    modal_key: 'accounting_settings_vehicles',
    modal_label: 'רכבים',
    modal_label_key: ACCOUNTING_BLOCK_LABEL_KEY.vehicles,
    block_key: 'vehicles',
    version: Number(parent.vehicles_version ?? 0),
    can_edit: false,
    field_visibility: {},
    fields: [],
  };
}

async function writeBlockAudit(ctx: RequestContext, clientId: string, block: BlockKey, changed: string[]): Promise<void> {
  const orgId = assertOrg(ctx);
  const action =
    block === 'expenses'
      ? AUDIT_ACTIONS.ACCOUNTING_SETTINGS_EXPENSES_UPDATED
      : block === 'income'
        ? AUDIT_ACTIONS.ACCOUNTING_SETTINGS_INCOME_UPDATED
        : block === 'expense_management'
          ? AUDIT_ACTIONS.ACCOUNTING_SETTINGS_EXPENSE_MANAGEMENT_UPDATED
          : block === 'documents'
            ? AUDIT_ACTIONS.ACCOUNTING_SETTINGS_DOCUMENTS_UPDATED
            : AUDIT_ACTIONS.ACCOUNTING_SETTINGS_VEHICLES_UPDATED;

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: `accounting_settings_${block}`,
    entityId: clientId,
    action,
    payload: { client_id: clientId, changed_fields_summary: changed },
  });
}

async function maybeRebuildAccountingTab(
  ctx: RequestContext,
  clientId: string,
  rebuildTab: boolean | undefined,
): Promise<AccountingTabResponse | null> {
  if (rebuildTab === false) return null;
  return getAccountingSettingsTab(ctx, clientId);
}

type IncomeBlockSourceRow = {
  source_code: string;
  monthly_amount: number | null;
  workplace_name: string | null;
  employment_scope: string | null;
  source_details: string | null;
  sort_order: number;
};

type IncomeBlockSettingsPersist = {
  number_of_workplaces: number | null;
  other_income_details: string | null;
  additional_business_type: string | null;
  additional_business_tax_id: string | null;
  income_management_system: string | null;
  income_software_business_identifier: string | null;
  income_user_code: string | null;
  income_software_open_link: string | null;
  income_management_notes: string | null;
  writeNotes: boolean;
  passwordMode: 'keep' | 'set' | 'clear';
  income_password_encrypted: string | null;
};

async function persistIncomeBlockSequential(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  currentVersion: number,
  sourceRows: IncomeBlockSourceRow[],
  settings: IncomeBlockSettingsPersist,
  body: Record<string, unknown>,
): Promise<void> {
  const { error: delErr } = await supabaseAdmin
    .from('client_accounting_income_sources')
    .delete()
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (delErr) throw new AppError(500, delErr.message ?? 'Delete income sources failed', 'SUPABASE_ERROR');
  if (sourceRows.length) {
    const rows = sourceRows.map((s) => ({
      organization_id: orgId,
      client_id: clientId,
      source_code: s.source_code,
      monthly_amount: s.monthly_amount,
      workplace_name: s.workplace_name,
      employment_scope: s.employment_scope,
      source_details: s.source_details,
      sort_order: s.sort_order,
    }));
    const { error: insErr } = await supabaseAdmin.from('client_accounting_income_sources').insert(rows);
    if (insErr) throw new AppError(500, insErr.message ?? 'Insert income sources failed', 'SUPABASE_ERROR');
  }

  const { error: updErr } = await supabaseAdmin
    .from('client_accounting_settings')
    .update({
      has_additional_income: false,
      number_of_workplaces: settings.number_of_workplaces,
      estimated_monthly_income: null,
      estimated_income_source_code: null,
      other_income_details: settings.other_income_details,
      additional_business_type: settings.additional_business_type,
      additional_business_tax_id: settings.additional_business_tax_id,
      income_management_system: settings.income_management_system,
      ...(Object.prototype.hasOwnProperty.call(body, 'income_software_business_identifier')
        ? { income_software_business_identifier: settings.income_software_business_identifier }
        : {}),
      income_user_code: settings.income_user_code,
      income_software_open_link: settings.income_software_open_link,
      ...(settings.writeNotes ? { income_management_notes: settings.income_management_notes } : {}),
      ...(settings.passwordMode === 'clear'
        ? { income_password_encrypted: null }
        : settings.passwordMode === 'set'
          ? { income_password_encrypted: settings.income_password_encrypted }
          : {}),
      income_version: currentVersion + 1,
      updated_by: ctx.user.id,
    })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('income_version', currentVersion);
  if (updErr) throw new AppError(500, updErr.message ?? 'Update income failed', 'SUPABASE_ERROR');
  await applyIncomeCustomFieldValuesFromBody(ctx, orgId, clientId, body);
}

async function persistIncomeBlock(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  currentVersion: number,
  sourceRows: IncomeBlockSourceRow[],
  settings: IncomeBlockSettingsPersist,
  body: Record<string, unknown>,
): Promise<void> {
  const { error } = await supabaseAdmin.rpc(SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC, {
    p_organization_id: orgId,
    p_client_id: clientId,
    p_updated_by: ctx.user.id,
    p_expected_income_version: currentVersion,
    p_sources: sourceRows,
    p_settings: {
      number_of_workplaces: settings.number_of_workplaces,
      other_income_details: settings.other_income_details,
      additional_business_type: settings.additional_business_type,
      additional_business_tax_id: settings.additional_business_tax_id,
      income_management_system: settings.income_management_system,
      ...(Object.prototype.hasOwnProperty.call(body, 'income_software_business_identifier')
        ? { income_software_business_identifier: settings.income_software_business_identifier }
        : {}),
      income_user_code: settings.income_user_code,
      income_software_open_link: settings.income_software_open_link,
      income_management_notes: settings.income_management_notes,
      notes_mode: settings.writeNotes ? 'set' : 'keep',
      password_mode: settings.passwordMode,
      ...(settings.passwordMode === 'set'
        ? { income_password_encrypted: settings.income_password_encrypted }
        : {}),
    },
    p_custom_field_values: incomeCustomFieldValuesPayload(body),
  });
  if (!error) return;
  if (isSupabaseMissingRpcError(error, SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC)) {
    await persistIncomeBlockSequential(ctx, orgId, clientId, currentVersion, sourceRows, settings, body);
    return;
  }
  const message = String(error.message ?? '');
  if (/INCOME_BLOCK_VERSION_CONFLICT/i.test(message)) {
    throw conflict('Version mismatch', 'VERSION_CONFLICT');
  }
  if (/ערך/.test(message)) throw badRequest(message);
  throw new AppError(500, message || 'Update income failed', 'SUPABASE_ERROR');
}

export async function saveAccountingBlock(
  ctx: RequestContext,
  clientId: string,
  blockKey: BlockKey,
  body: Record<string, unknown>,
  options?: { rebuildTab?: boolean },
): Promise<AccountingTabResponse | null> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canEditBlock(ctx, blockKey)) throw forbidden('Insufficient permission');

  const parentP = getOrCreateParent(orgId, clientId, ctx.user.id);
  const mainBusinessTypeP =
    blockKey === 'income' ? loadMainBusinessType(orgId, clientId) : Promise.resolve<string | null>(null);
  const parent = await parentP;

  const expectedVersion = toIntOrNull(body.expected_version);
  const currentVersion = Number(
    blockKey === 'expenses'
      ? parent.expenses_version ?? 0
      : blockKey === 'income'
        ? parent.income_version ?? 0
        : blockKey === 'expense_management'
          ? parent.expense_management_version ?? 0
          : blockKey === 'documents'
            ? parent.documents_version ?? 0
            : parent.vehicles_version ?? 0
  );
  if (expectedVersion == null) throw badRequest('expected_version required');
  if (expectedVersion !== currentVersion) throw conflict('Version mismatch', 'VERSION_CONFLICT');

  if (blockKey === 'expenses') {
    const items = Array.isArray(body.expense_items) ? body.expense_items : [];
    const allowed = new Set(EXPENSE_TYPES.map((x) => x.code));
    const seen = new Set<string>();
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as Record<string, unknown>;
      const code = String(it.expense_type_code ?? '');
      const selected = Boolean(it.selected);
      if (!allowed.has(code)) throw badRequest('Invalid expense type');
      if (seen.has(code)) throw badRequest('Duplicate expense type');
      seen.add(code);
      if (!selected) continue;
      const meta = EXPENSE_TYPES.find((x) => x.code === code);
      if (!meta) throw badRequest('Invalid expense type');
      if (meta.value_kind === 'percent') {
        const p = toBusinessPercentIntOrNull(it.business_percent);
        if (p == null) throw badRequest('נא להזין אחוז עסקי שלם בין 0 ל-100');
        rows.push({
          organization_id: orgId,
          client_id: clientId,
          expense_type_code: code,
          business_percent: p,
          monthly_amount_ils: null,
          sort_order: i,
        });
      } else {
        const amt = toMonthlyAmountIlsOrNull(it.monthly_amount_ils);
        if (amt == null) throw badRequest('נא להזין סכום חודשי בשקלים');
        rows.push({
          organization_id: orgId,
          client_id: clientId,
          expense_type_code: code,
          business_percent: null,
          monthly_amount_ils: amt,
          sort_order: i,
        });
      }
    }

    const { error: delErr } = await supabaseAdmin
      .from('client_accounting_expense_items')
      .delete()
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (delErr) throw new AppError(500, delErr.message ?? 'Delete expenses failed', 'SUPABASE_ERROR');
    if (rows.length) {
      const { error: insErr } = await supabaseAdmin.from('client_accounting_expense_items').insert(rows);
      if (insErr) throw new AppError(500, insErr.message ?? 'Insert expenses failed', 'SUPABASE_ERROR');
    }
    const { data: updatedParent, error: updErr } = await supabaseAdmin
      .from('client_accounting_settings')
      .update({ expenses_version: currentVersion + 1, updated_by: ctx.user.id })
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('expenses_version', currentVersion)
      .select('*')
      .single();
    if (updErr || !updatedParent) throw new AppError(500, updErr?.message ?? 'Update expenses version failed', 'SUPABASE_ERROR');

    await writeBlockAudit(ctx, clientId, 'expenses', ['expense_items']);
    void updatedParent;
    return maybeRebuildAccountingTab(ctx, clientId, options?.rebuildTab);
  } else if (blockKey === 'income') {
    const sourceItems = Array.isArray(body.income_source_items) ? body.income_source_items : [];
    const allowed = new Set(INCOME_SOURCES.map((x) => x.code));
    const seen = new Set<string>();
    const unique: string[] = [];
    const amountsByCode = new Map<string, number>();
    const salaryByCode = new Map<string, { workplace_name: string; employment_scope: string }>();
    const detailsByCode = new Map<string, string>();
    let additionalBusinessType: string | null = null;
    let additionalBusinessTaxId: string | null = null;
    const mainBusinessType = await mainBusinessTypeP;
    const allowedAdditionalType = new Set(additionalBusinessTypeOptionsByMain(mainBusinessType).map((o) => String(o.value)));
    for (let i = 0; i < sourceItems.length; i++) {
      const it = sourceItems[i] as Record<string, unknown>;
      const code = String(it.source_code ?? '');
      const selected = Boolean(it.selected);
      if (!allowed.has(code)) throw badRequest('Invalid income source');
      if (seen.has(code)) throw badRequest('Duplicate income source');
      seen.add(code);
      if (!selected) continue;
      const amt = toNumOrNull(it.monthly_amount);
      if (amt == null || amt < 0) throw badRequest('monthly_amount required and must be non-negative for selected income source');
      unique.push(code);
      amountsByCode.set(code, amt);

      if (code === 'business') {
        additionalBusinessType = toStrOrNull(it.additional_business_type);
        additionalBusinessTaxId = toStrOrNull(it.additional_business_tax_id);
        if (!additionalBusinessType || !allowedAdditionalType.has(additionalBusinessType)) {
          throw badRequest('additional_business_type is required and must match business type rules');
        }
        if (!additionalBusinessTaxId) throw badRequest('additional_business_tax_id is required when business source selected');
        if (additionalBusinessTaxId.length > 50) throw badRequest('additional_business_tax_id too long');
      }
      if (code === 'salary') {
        const workplaceName = toStrOrNull(it.workplace_name);
        const employmentScope = toStrOrNull(it.employment_scope);
        if (!workplaceName) throw badRequest('workplace_name is required when salary source selected');
        if (!employmentScope) throw badRequest('employment_scope is required when salary source selected');
        if (workplaceName.length > 200) throw badRequest('workplace_name too long');
        if (employmentScope.length > 100) throw badRequest('employment_scope too long');
        salaryByCode.set(code, { workplace_name: workplaceName, employment_scope: employmentScope });
      }
      if (code === 'allowance' || code === 'other') {
        const details = toStrOrNull(it.source_details);
        if (!details) throw badRequest('source_details is required when allowance/other selected');
        if (details.length > 500) throw badRequest('source_details too long');
        detailsByCode.set(code, details);
      }
    }
    const numberOfWorkplaces = toIntOrNull(body.number_of_workplaces);
    if (!unique.includes('salary') && numberOfWorkplaces != null) throw badRequest('number_of_workplaces allowed only with salary');
    if (unique.includes('salary') && numberOfWorkplaces != null && numberOfWorkplaces < 1) throw badRequest('number_of_workplaces must be >=1');
    const otherDetails = toStrOrNull(body.other_income_details);
    if (!unique.includes('other') && otherDetails) throw badRequest('other_income_details allowed only with other');
    if (otherDetails && otherDetails.length > 500) throw badRequest('other_income_details too long');
    const incomeAccess = sanitizeSoftwareAccessWrite({
      incomingUsername: toStrOrNull(body.income_user_code),
      incomingPassword: toStrOrNull(body.income_password),
      clearPassword: body.income_password_clear === true,
    });
    const incomeUserCode = incomeAccess.username;
    if (incomeUserCode && incomeUserCode.length > 200) throw badRequest('income_user_code too long');
    const incomeOpenLink = normalizeSafeSoftwareOpenLink(
      toStrOrNull(body.income_software_open_link),
      'income_software_open_link'
    );
    const incomeBizId = sanitizeSoftwareBusinessIdentifier(
      toStrOrNull(body.income_software_business_identifier)
    );
    if (incomeBizId && incomeBizId.length > SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH) {
      throw badRequest('income_software_business_identifier too long');
    }
    const incomeNotes = toStrOrNull(body.income_management_notes);
    if (incomeNotes && incomeNotes.length > 2000) throw badRequest('income_management_notes too long');
    const incomePassword = incomeAccess.password;

    await persistIncomeBlock(
      ctx,
      orgId,
      clientId,
      currentVersion,
      unique.map((s, idx) => ({
        source_code: s,
        monthly_amount: amountsByCode.get(s) ?? null,
        workplace_name: s === 'salary' ? salaryByCode.get(s)?.workplace_name ?? null : null,
        employment_scope: s === 'salary' ? salaryByCode.get(s)?.employment_scope ?? null : null,
        source_details: s === 'allowance' || s === 'other' ? detailsByCode.get(s) ?? null : null,
        sort_order: idx,
      })),
      {
        number_of_workplaces: unique.includes('salary') ? numberOfWorkplaces : null,
        other_income_details: unique.includes('other') ? otherDetails : null,
        additional_business_type: unique.includes('business') ? additionalBusinessType : null,
        additional_business_tax_id: unique.includes('business') ? additionalBusinessTaxId : null,
        income_management_system: toStrOrNull(body.income_management_system),
        income_software_business_identifier: incomeBizId,
        income_user_code: incomeUserCode,
        income_software_open_link: incomeOpenLink,
        income_management_notes: incomeNotes,
        writeNotes: Object.prototype.hasOwnProperty.call(parent, 'income_management_notes'),
        passwordMode: incomeAccess.clearPassword ? 'clear' : incomePassword != null ? 'set' : 'keep',
        income_password_encrypted:
          incomeAccess.clearPassword || incomePassword == null ? null : encryptJson({ password: incomePassword }),
      },
      body,
    );
    await writeBlockAudit(ctx, clientId, 'income', [
      'income_sources',
      'has_additional_income',
      'number_of_workplaces',
      'income_sources_monthly_amount',
      'other_income_details',
      'income_management_system',
      ...(Object.prototype.hasOwnProperty.call(body, 'income_software_business_identifier')
        ? ['income_software_business_identifier']
        : []),
      'income_user_code',
      ...(incomeAccess.clearPassword
        ? ['income_password_cleared']
        : incomePassword != null
          ? ['income_password_changed']
          : []),
      'income_software_open_link',
      'income_management_notes',
      ...(Object.keys(body).some((k) => k.startsWith('inc_cf_')) ? ['income_custom_field_values'] : []),
    ]);
  } else if (blockKey === 'documents') {
    const delivery = toStrOrNull(body.document_delivery_method);
    if (delivery && !DOC_DELIVERY.some((x) => x.code === delivery)) throw badRequest('Invalid document_delivery_method');
    const dueDay = toIntOrNull(body.documents_due_day);
    if (dueDay != null && (dueDay < 1 || dueDay > 31)) throw badRequest('documents_due_day must be 1-31');

    const expenseAccess = sanitizeSoftwareAccessWrite({
      incomingUsername: toStrOrNull(body.expense_system_username),
      incomingPassword: toStrOrNull(body.expense_system_password),
      clearPassword: body.expense_system_password_clear === true,
    });
    const incomeSysAccess = sanitizeSoftwareAccessWrite({
      incomingUsername: toStrOrNull(body.income_system_username),
      incomingPassword: toStrOrNull(body.income_system_password),
      clearPassword: body.income_system_password_clear === true,
    });
    const expUser = expenseAccess.username;
    const incUser = incomeSysAccess.username;
    if (expUser && expUser.length > 200) throw badRequest('expense_system_username too long');
    if (incUser && incUser.length > 200) throw badRequest('income_system_username too long');
    const notes = toStrOrNull(body.access_notes);
    if (notes && notes.length > 1000) throw badRequest('access_notes too long');

    const expensePass = expenseAccess.password;
    const incomePass = incomeSysAccess.password;

    const patch: Record<string, unknown> = {
      document_delivery_method: delivery,
      documents_due_day: dueDay,
      expense_management_system: toStrOrNull(body.expense_management_system),
      expense_system_username: expUser,
      documents_income_management_system: toStrOrNull(body.income_management_system),
      income_system_username: incUser,
      access_notes: notes,
      documents_version: currentVersion + 1,
      updated_by: ctx.user.id,
    };
    if (expenseAccess.clearPassword) patch.expense_system_password_encrypted = null;
    else if (expensePass != null) patch.expense_system_password_encrypted = encryptJson({ password: expensePass });
    if (incomeSysAccess.clearPassword) patch.income_system_password_encrypted = null;
    else if (incomePass != null) patch.income_system_password_encrypted = encryptJson({ password: incomePass });

    const { error: updErr } = await supabaseAdmin
      .from('client_accounting_settings')
      .update(patch)
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('documents_version', currentVersion);
    if (updErr) throw new AppError(500, updErr.message ?? 'Update documents failed', 'SUPABASE_ERROR');
    await writeBlockAudit(ctx, clientId, 'documents', [
      'document_delivery_method',
      'documents_due_day',
      'expense_management_system',
      'expense_system_username',
      ...(expenseAccess.clearPassword
        ? ['expense_system_password_cleared']
        : expensePass != null
          ? ['expense_system_password_changed']
          : []),
      'income_management_system',
      'income_system_username',
      ...(incomeSysAccess.clearPassword
        ? ['income_system_password_cleared']
        : incomePass != null
          ? ['income_system_password_changed']
          : []),
      'access_notes',
    ]);
  } else if (blockKey === 'expense_management') {
    const deliveryMethod = toStrOrNull(body.expense_delivery_method);
    if (deliveryMethod && !EXPENSE_DELIVERY_METHODS.some((x) => x.code === deliveryMethod)) {
      throw badRequest('Invalid expense_delivery_method');
    }
    const uploadedBy = toStrOrNull(body.expense_uploaded_by);
    if (uploadedBy && !EXPENSE_UPLOADED_BY_OPTS.some((x) => x.code === uploadedBy)) {
      throw badRequest('Invalid expense_uploaded_by');
    }
    const orderLvl = toStrOrNull(body.expense_documents_order_level);
    if (orderLvl && !EXPENSE_DOCS_ORDER_OPTS.some((x) => x.code === orderLvl)) {
      throw badRequest('Invalid expense_documents_order_level');
    }
    const name = toStrOrNull(body.expense_software_name);
    const writeExpenseBizId = Object.prototype.hasOwnProperty.call(
      body,
      'expense_software_business_identifier'
    );
    const expenseBizId = writeExpenseBizId
      ? sanitizeSoftwareBusinessIdentifier(toStrOrNull(body.expense_software_business_identifier))
      : null;
    if (expenseBizId && expenseBizId.length > SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH) {
      throw badRequest('expense_software_business_identifier too long');
    }
    const expenseSwAccess = sanitizeSoftwareAccessWrite({
      incomingUsername: toStrOrNull(body.expense_software_username),
      incomingPassword: toStrOrNull(body.expense_software_password),
      clearPassword: body.expense_software_password_clear === true,
    });
    const user = expenseSwAccess.username;
    const url = normalizeSafeSoftwareOpenLink(toStrOrNull(body.expense_software_url), 'expense_software_url');
    const notes = toStrOrNull(body.expense_management_notes);
    if (name && name.length > 200) throw badRequest('expense_software_name too long');
    if (user && user.length > 200) throw badRequest('expense_software_username too long');
    if (notes && notes.length > 2000) throw badRequest('expense_management_notes too long');

    const pass = expenseSwAccess.password;
    const patch: Record<string, unknown> = {
      expense_delivery_method: deliveryMethod,
      expense_software_name: name,
      ...(writeExpenseBizId ? { expense_software_business_identifier: expenseBizId } : {}),
      expense_software_username: user,
      expense_software_url: url,
      expense_uploaded_by: uploadedBy,
      expense_documents_order_level: orderLvl,
      expense_management_notes: notes,
      expense_management_version: currentVersion + 1,
      updated_by: ctx.user.id,
    };
    if (expenseSwAccess.clearPassword) patch.expense_software_password_encrypted = null;
    else if (pass != null) patch.expense_software_password_encrypted = encryptJson({ password: pass });

    const { error: updErr } = await supabaseAdmin
      .from('client_accounting_settings')
      .update(patch)
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('expense_management_version', currentVersion);
    if (updErr) throw new AppError(500, updErr.message ?? 'Update expense management failed', 'SUPABASE_ERROR');

    await applyExpenseMgmtCustomFieldValuesFromBody(ctx, orgId, clientId, body);

    const customKeys = Object.keys(body).filter((k) => k.startsWith('em_cf_'));
    await writeBlockAudit(ctx, clientId, 'expense_management', [
      'expense_delivery_method',
      'expense_software_name',
      ...(writeExpenseBizId ? ['expense_software_business_identifier'] : []),
      'expense_software_username',
      ...(expenseSwAccess.clearPassword
        ? ['expense_software_password_cleared']
        : pass != null
          ? ['expense_software_password_changed']
          : []),
      'expense_software_url',
      'expense_uploaded_by',
      'expense_documents_order_level',
      'expense_management_notes',
      ...(customKeys.length ? ['expense_mgmt_custom_field_values'] : []),
    ]);
  } else {
    const hasVehicles = Boolean(body.has_vehicles);

    const { data: updatedParent, error: updErr } = await supabaseAdmin
      .from('client_accounting_settings')
      .update({
        has_business_vehicles: hasVehicles,
        has_vehicles: hasVehicles,
        vehicles_version: currentVersion + 1,
        updated_by: ctx.user.id,
      })
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('vehicles_version', currentVersion)
      .select('*')
      .single();
    if (updErr || !updatedParent) throw new AppError(500, updErr?.message ?? 'Update vehicles failed', 'SUPABASE_ERROR');

    await writeBlockAudit(ctx, clientId, 'vehicles', ['has_vehicles']);
    void updatedParent;
    return maybeRebuildAccountingTab(ctx, clientId, options?.rebuildTab);
  }

  return maybeRebuildAccountingTab(ctx, clientId, options?.rebuildTab);
}

export async function addExpenseManagementCustomFieldApi(
  ctx: RequestContext,
  clientId: string,
  input: Record<string, unknown>
): Promise<AccountingBlockModalResponse> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canEditBlock(ctx, 'expense_management')) throw forbidden('Insufficient permission');
  const parent = await getOrCreateParent(orgId, clientId, ctx.user.id);
  const v = Number(parent.expense_management_version ?? 0);
  const body: CreateExpenseMgmtCustomFieldInput = {
    label_he: String(input.label_he ?? ''),
    field_type: String(input.field_type ?? ''),
    options_lines: input.options_lines != null ? String(input.options_lines) : undefined,
  };
  await createExpenseMgmtCustomField(ctx, orgId, clientId, body, v);
  return getAccountingBlockModal(ctx, clientId, 'expense_management');
}

export async function removeExpenseManagementCustomFieldApi(
  ctx: RequestContext,
  clientId: string,
  fieldId: string
): Promise<AccountingBlockModalResponse> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canEditBlock(ctx, 'expense_management')) throw forbidden('Insufficient permission');
  const parent = await getOrCreateParent(orgId, clientId, ctx.user.id);
  const v = Number(parent.expense_management_version ?? 0);
  await deleteExpenseMgmtCustomField(ctx, orgId, clientId, fieldId, v);
  return getAccountingBlockModal(ctx, clientId, 'expense_management');
}

export async function addIncomeCustomFieldApi(
  ctx: RequestContext,
  clientId: string,
  input: Record<string, unknown>
): Promise<void> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canEditBlock(ctx, 'income')) throw forbidden('Insufficient permission');
  const parent = await getOrCreateParent(orgId, clientId, ctx.user.id);
  const v = Number(parent.income_version ?? 0);
  const body: CreateIncomeCustomFieldInput = {
    label_he: String(input.label_he ?? ''),
    field_type: String(input.field_type ?? ''),
    options_lines: input.options_lines != null ? String(input.options_lines) : undefined,
  };
  await createIncomeCustomField(ctx, orgId, clientId, body, v);
  await writeBlockAudit(ctx, clientId, 'income', ['income_custom_field_added']);
}

export async function removeIncomeCustomFieldApi(
  ctx: RequestContext,
  clientId: string,
  fieldId: string
): Promise<void> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  if (!canEditBlock(ctx, 'income')) throw forbidden('Insufficient permission');
  const parent = await getOrCreateParent(orgId, clientId, ctx.user.id);
  const v = Number(parent.income_version ?? 0);
  await deleteIncomeCustomField(ctx, orgId, clientId, fieldId, v);
  await writeBlockAudit(ctx, clientId, 'income', ['income_custom_field_removed']);
}

