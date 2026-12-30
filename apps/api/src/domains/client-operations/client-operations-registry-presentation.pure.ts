/**
 * Client Operations registry — presentation contract (columns + toolbar capabilities).
 * System columns plus organization-owned custom column presentation helpers.
 */

import { businessMonthKey } from '../../shared/business-time.js';
import {
  buildRegistryRowCellLabelKeys,
  registryColumnLabelKey,
  toolbarCapabilityLabelKey,
  CO_UI,
} from './client-operations-ui-labels.pure.js';
import {
  compareReportingPriorityRows,
  isClientOperationsReportingFilterId,
  rowMatchesReportingKpiFilter,
  type ClientOperationsReportingRowPresentation,
  type ReportingKpiClientFacts,
} from './client-operations-reporting-dashboard.pure.js';
import { compareInactiveOfficeClientsLast } from './client-operations-office-status.pure.js';
import { isIncomeTaxAdvanceExternalHandling } from './client-operations-income-tax-advance-handling.pure.js';

export type RegistryColumnCellKind = 'folder' | 'text' | 'notes' | 'custom' | 'checkbox' | 'operational_date';
export type ClientOperationsCustomColumnDataType = 'text' | 'number' | 'date' | 'boolean';

export const CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_MIN = 48;
export const CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_DEFAULT = 160;
export const CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_MAX = 480;

export function clampClientOperationsCustomColumnWidth(width: unknown): number {
  const n = typeof width === 'number' ? width : typeof width === 'string' ? Number(width) : NaN;
  if (!Number.isFinite(n)) return CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_DEFAULT;
  return Math.min(
    CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_MAX,
    Math.max(CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_MIN, Math.round(n)),
  );
}

export type ClientOperationsRegistryColumn = {
  key: string;
  label: string;
  /** Owner Languages / I18nProvider key. Custom/user columns omit this. */
  label_key?: string;
  cell_kind: RegistryColumnCellKind;
  /** Field on the row used for legacy/WE compatibility; null for action columns. */
  value_field: string | null;
  data_type?: ClientOperationsCustomColumnDataType;
  custom_column_id?: string;
  default_width_px?: number;
  visible: boolean;
  system: boolean;
  editable: boolean;
  freeze_default: boolean;
  align: 'right' | 'center' | 'left';
  /** User-column settings gear (backend-owned). */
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

/** Fixed system columns — labels match the live Client Operations registry. */
export const CLIENT_OPERATIONS_REGISTRY_COLUMNS: ClientOperationsRegistryColumn[] = [
  {
    key: 'folder',
    label: '📁',
    cell_kind: 'folder',
    value_field: null,
    visible: true,
    system: true,
    editable: false,
    freeze_default: true,
    align: 'center',
  },
  {
    key: 'client_name',
    label: 'שם לקוח',
    cell_kind: 'text',
    value_field: 'client_name',
    visible: true,
    system: true,
    editable: false,
    freeze_default: true,
    align: 'right',
  },
  {
    key: 'tax_id',
    label: 'ח.פ',
    cell_kind: 'text',
    value_field: 'tax_id',
    visible: false,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
  },
  {
    key: 'business_type',
    label: 'סוג עסק',
    cell_kind: 'text',
    value_field: 'business_type',
    visible: false,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
  },
  {
    key: 'payroll',
    label: 'שכר',
    cell_kind: 'text',
    value_field: 'payroll_flag',
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
    default_width_px: 56,
  },
  {
    key: 'material_brought',
    label: 'חומר',
    cell_kind: 'checkbox',
    value_field: 'material_brought_flag',
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'center',
    default_width_px: 120,
  },
  {
    key: 'pcn',
    label: 'PCN',
    cell_kind: 'text',
    value_field: 'pcn_display',
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'center',
    default_width_px: 52,
  },
  {
    key: 'vat',
    label: 'מע״מ',
    cell_kind: 'text',
    value_field: 'vat_status',
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
    default_width_px: 72,
  },
  {
    key: 'vat_due',
    label: 'יום יעד דיווח מע״מ',
    cell_kind: 'text',
    value_field: 'vat_due_registry_display_he',
    visible: false,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
  },
  {
    key: 'income_tax_advance',
    label: 'מה״כ',
    cell_kind: 'text',
    value_field: 'income_tax_advance_status',
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
    default_width_px: 72,
  },
  {
    key: 'national_insurance',
    label: 'ביטוח לאומי',
    cell_kind: 'text',
    value_field: 'national_insurance_status',
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
    default_width_px: 72,
  },
  {
    key: 'national_insurance_deductions',
    label: 'ב״ל ניכויים',
    cell_kind: 'checkbox',
    value_field: 'national_insurance_deductions_status',
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'center',
    // Same compact multi-checkbox footprint as חומר (102 / 100 / 126).
    default_width_px: 120,
  },
  {
    key: 'income_tax_deductions',
    label: 'מ״ה ניכויים',
    cell_kind: 'checkbox',
    value_field: 'income_tax_deductions_status',
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'center',
    default_width_px: 96,
  },
  {
    key: 'annual_report',
    label: 'דוח שנתי',
    cell_kind: 'operational_date',
    value_field: null,
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'center',
    default_width_px: 138,
  },
  {
    key: 'capital_declaration',
    label: 'הצהרת הון',
    cell_kind: 'operational_date',
    value_field: null,
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'center',
    default_width_px: 138,
  },
  {
    key: 'handler',
    label: 'מטפל בתיק',
    cell_kind: 'text',
    value_field: null,
    visible: true,
    system: true,
    editable: false,
    freeze_default: false,
    align: 'right',
  },
  {
    key: 'notes',
    label: 'הערות',
    cell_kind: 'notes',
    value_field: 'notes_cell_text_he',
    visible: true,
    system: true,
    editable: true,
    freeze_default: false,
    align: 'right',
  },
];

for (const column of CLIENT_OPERATIONS_REGISTRY_COLUMNS) {
  const labelKey = registryColumnLabelKey(column.key);
  if (labelKey) column.label_key = labelKey;
}

const SYSTEM_COLUMN_KEYS = new Set(CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((c) => c.key));
export const CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX = 10;

/** Stable keys for Excel-like unused user slots (never collide with system keys). */
export const CLIENT_OPERATIONS_USER_SLOT_KEY_PREFIX = 'user_slot_';

export function clientOperationsUserSlotKey(slotIndex1Based: number): string {
  const n = Math.trunc(slotIndex1Based);
  if (n < 1 || n > CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX) {
    throw new Error(`user slot index out of range: ${slotIndex1Based}`);
  }
  return `${CLIENT_OPERATIONS_USER_SLOT_KEY_PREFIX}${String(n).padStart(2, '0')}`;
}

export function isClientOperationsUserSlotKey(key: string): boolean {
  return /^user_slot_(0[1-9]|10)$/.test(String(key ?? ''));
}

/** Blank / unused slot header stored as whitespace (DB label CHECK requires length >= 1). */
export function isBlankCustomColumnLabel(label: string | null | undefined): boolean {
  return !String(label ?? '').trim();
}

export function displayCustomColumnHeaderLabel(label: string | null | undefined): string {
  return isBlankCustomColumnLabel(label) ? '' : String(label).trim();
}

/**
 * How many new `user_slot_XX` keys to insert to reach max 10, without touching existing keys.
 * Existing custom columns (any key) occupy capacity; only missing capacity is filled.
 */
export function planClientOperationsUserSlotKeysToCreate(
  existingKeys: readonly string[],
  max: number = CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX,
): string[] {
  const used = new Set(existingKeys.map((k) => String(k ?? '').trim()).filter(Boolean));
  const needed = Math.max(0, max - used.size);
  if (needed === 0) return [];
  const out: string[] = [];
  for (let i = 1; i <= max && out.length < needed; i += 1) {
    const key = clientOperationsUserSlotKey(i);
    if (!used.has(key)) out.push(key);
  }
  return out;
}

export function isSystemRegistryColumnKey(key: string): boolean {
  return SYSTEM_COLUMN_KEYS.has(key);
}

/** A stable, URL/column-safe key seed. Untransliterable labels use `custom_column`. */
export function slugifyCustomColumnKey(label: string): string {
  const slug = String(label ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return slug || 'custom_column';
}

export function assertNotSystemColumnKey(key: string): void {
  if (isSystemRegistryColumnKey(key)) {
    throw new Error(`Custom column key collides with system column: ${key}`);
  }
}

export function buildCustomColumnsCapability({
  current,
  canEdit,
  userSlotsReady,
}: {
  current: number;
  canEdit: boolean;
  userSlotsReady?: boolean;
}) {
  return {
    max: CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX,
    current: Math.max(0, current),
    can_create: canEdit && current < CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX,
    user_slots_ready: userSlotsReady === true,
  };
}

function boolHe(v: boolean | null | undefined): string {
  if (v === true) return 'כן';
  if (v === false) return 'לא';
  return '—';
}

function textHe(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
}

export type AssignedFileEmployeeDisplay = {
  display: string | null;
  names: string[];
  additional_count: number;
};

/** Compact מטפל בתיק label from the client-file handler and file grants. */
export function formatAssignedFileEmployeesDisplay(input: {
  handlerUserId: string | null | undefined;
  handlerName: string | null | undefined;
  grantedUserIds: readonly string[];
  nameByUserId: ReadonlyMap<string, string | null>;
}): AssignedFileEmployeeDisplay {
  const seen = new Set<string>();
  const people: Array<{ userId: string; name: string }> = [];
  const push = (userId: string | null | undefined, preferredName?: string | null) => {
    const id = String(userId ?? '').trim();
    if (!id || seen.has(id)) return;
    const name = String(preferredName ?? input.nameByUserId.get(id) ?? '').trim();
    if (!name) return;
    seen.add(id);
    people.push({ userId: id, name });
  };
  const handlerId = String(input.handlerUserId ?? '').trim();
  const handlerName = String(input.handlerName ?? '').trim();
  if (handlerId && handlerName) push(handlerId, handlerName);
  const grants = [...input.grantedUserIds].filter(Boolean).sort((a, b) => {
    const an = input.nameByUserId.get(a) ?? '';
    const bn = input.nameByUserId.get(b) ?? '';
    const byName = an.localeCompare(bn, 'he');
    return byName !== 0 ? byName : a.localeCompare(b);
  });
  for (const userId of grants) push(userId);
  const primary = people[0]?.name ?? null;
  const additional = Math.max(0, people.length - 1);
  return {
    display: primary == null ? null : additional > 0 ? `${primary} +${additional}` : primary,
    names: people.map((person) => person.name),
    additional_count: additional,
  };
}

/**
 * Registry column «מה״כ» — ready-to-render reporting frequency (same style as מע״מ).
 * Backend owns the Hebrew label; React must not map monthly/bi_monthly.
 * Returns null → presentation renders «—». Never returns כן/לא.
 */
export function formatIncomeTaxAdvanceRegistryFrequencyDisplayHe(input: {
  enabled: boolean | null | undefined;
  frequency: string | null | undefined;
  handling?: string | null | undefined;
}): string | null {
  if (input.enabled !== true) return null;
  if (isIncomeTaxAdvanceExternalHandling(input.handling)) return null;
  if (input.frequency === 'monthly') return 'חודשי';
  if (input.frequency === 'bi_monthly') return 'דו-חודשי';
  return null;
}

export function formatCustomCellDisplayHe(
  dataType: ClientOperationsCustomColumnDataType,
  values: {
    value_text?: string | null;
    value_number?: number | string | null;
    value_date?: string | null;
    value_bool?: boolean | null;
  }
): string {
  if (dataType === 'text') return textHe(values.value_text);
  if (dataType === 'boolean') return boolHe(values.value_bool);
  if (dataType === 'date') {
    const raw = values.value_date;
    if (!raw) return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : textHe(raw);
  }
  const value = values.value_number;
  if (value === null || value === undefined || value === '') return '—';
  const numberValue = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numberValue) ? new Intl.NumberFormat('he-IL', { maximumFractionDigits: 6 }).format(numberValue) : textHe(value);
}

export function mergeCustomCellsIntoRow<T extends { cells: Record<string, string>; client_id: string }>(
  row: T,
  customColumns: Array<{ key: string; id: string; data_type: ClientOperationsCustomColumnDataType }>,
  valuesByClientAndColumn: Map<
    string,
    { value_text?: string | null; value_number?: number | string | null; value_date?: string | null; value_bool?: boolean | null }
  >
): T {
  const cells = { ...row.cells };
  for (const column of customColumns) {
    const value = valuesByClientAndColumn.get(`${row.client_id}:${column.id}`);
    cells[column.key] = formatCustomCellDisplayHe(column.data_type, value ?? {});
  }
  return { ...row, cells };
}

/** Format national-insurance amount display the same way the prior FE helper did (visual only). */
export function formatNationalInsuranceCellDisplayHe(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v).trim();
  if (s.includes('₪')) return s;
  if (s === 'לא עונה להגדרות') return s;
  if (/^[\d\u00A0\s,\u2009\u202F.]+$/.test(s)) {
    return `${s}\u00A0₪`;
  }
  return s;
}

/** Canonical מיסים vat_due_type → PCN column display (empty when not PCN). */
export function formatPcnRegistryDisplay(vatDueType: string | null | undefined): string {
  return String(vatDueType ?? '').trim().toLowerCase() === 'pcn' ? 'PCN' : '';
}

/**
 * PCN registry cell — configured from vat_due_type, active only when periodic מע״מ
 * is due on this operational tab. No separate PCN cadence or legal due invention.
 */
export type PcnRegistryCell = {
  configured: boolean;
  applicable: boolean;
  display: string;
};

export function resolvePcnRegistryCell(input: {
  vat_due_type: string | null | undefined;
  vat_applicable: boolean;
}): PcnRegistryCell {
  const configured = String(input.vat_due_type ?? '').trim().toLowerCase() === 'pcn';
  return {
    configured,
    applicable: configured && input.vat_applicable === true,
    display: configured ? 'PCN' : '',
  };
}

export function buildRegistryRowCells(input: {
  client_name: string | null;
  tax_id: string | null;
  business_type: string | null;
  payroll_flag: boolean | null;
  material_brought_flag: boolean | null;
  pcn_display?: string | null;
  vat_status: string | null;
  vat_due_registry_display_he: string | null;
  income_tax_advance_status: string | null;
  national_insurance_status: string | null;
  national_insurance_deductions_status: string | null;
  income_tax_deductions_status: string | null;
  assigned_handler_display_he: string | null;
  notes_cell_text_he: string | null;
  annual_report_display_he?: string | null;
  capital_declaration_display_he?: string | null;
}): Record<string, string> {
  return {
    client_name: textHe(input.client_name),
    tax_id: textHe(input.tax_id),
    business_type: textHe(input.business_type),
    payroll: boolHe(input.payroll_flag),
    material_brought: boolHe(input.material_brought_flag),
    pcn: String(input.pcn_display ?? ''),
    vat: textHe(input.vat_status),
    vat_due: textHe(input.vat_due_registry_display_he),
    income_tax_advance: textHe(input.income_tax_advance_status),
    national_insurance: formatNationalInsuranceCellDisplayHe(input.national_insurance_status),
    national_insurance_deductions: textHe(input.national_insurance_deductions_status),
    income_tax_deductions: textHe(input.income_tax_deductions_status),
    handler: textHe(input.assigned_handler_display_he),
    notes: input.notes_cell_text_he == null || input.notes_cell_text_he === '' ? '' : String(input.notes_cell_text_he),
    annual_report: textHe(input.annual_report_display_he),
    capital_declaration: textHe(input.capital_declaration_display_he),
  };
}

export { buildRegistryRowCellLabelKeys };

export function buildClientOperationsToolbarCapabilities(opts: {
  can_create_custom_column?: boolean;
  can_create_reason_he?: string | null;
} = {}): ClientOperationsToolbarCapability[] {
  const capabilities: ClientOperationsToolbarCapability[] = [
    {
      id: 'undo',
      label_he: 'בטל',
      available: true,
      reason_he: null,
      group: 'history',
    },
    {
      id: 'redo',
      label_he: 'בצע שוב',
      available: true,
      reason_he: null,
      group: 'history',
    },
    {
      id: 'search',
      label_he: 'חיפוש',
      available: true,
      reason_he: null,
      group: 'query',
    },
    {
      id: 'filter',
      label_he: 'סינון',
      available: false,
      reason_he: 'סינון מתקדם דורש מודל שאילתה בשרת שטרם הוגדר',
      group: 'query',
    },
    {
      id: 'sort_asc',
      label_he: 'מיון עולה',
      available: true,
      reason_he: null,
      group: 'query',
    },
    {
      id: 'sort_desc',
      label_he: 'מיון יורד',
      available: true,
      reason_he: null,
      group: 'query',
    },
    {
      id: 'align_right',
      label_he: 'יישור לימין',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'align_center',
      label_he: 'יישור למרכז',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'align_left',
      label_he: 'יישור לשמאל',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'wrap_text',
      label_he: 'גלישת טקסט',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'bold',
      label_he: 'מודגש',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'italic',
      label_he: 'נטוי',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'underline',
      label_he: 'קו תחתון',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'text_color',
      label_he: 'צבע טקסט',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'fill_color',
      label_he: 'צבע רקע',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'number_format',
      label_he: 'פורמט מספר',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'borders',
      label_he: 'גבולות',
      available: true,
      reason_he: null,
      group: 'format',
    },
    {
      id: 'freeze_columns',
      label_he: 'הקפאת עמודות',
      available: true,
      reason_he: null,
      group: 'structure',
    },
    {
      id: 'toggle_columns',
      label_he: 'הצג / הסתר עמודות',
      available: true,
      reason_he: null,
      group: 'structure',
    },
    {
      id: 'fullscreen',
      label_he: 'מסך מלא',
      available: true,
      reason_he: null,
      group: 'structure',
    },
    {
      id: 'add_column',
      label_he: '+ עמודה',
      available: opts.can_create_custom_column === true,
      reason_he:
        opts.can_create_custom_column === true
          ? null
          : (opts.can_create_reason_he ?? 'אין הרשאה להוספת עמודה מותאמת אישית או שהגעת למגבלת העמודות'),
      group: 'structure',
    },
  ];
  return capabilities.map((capability) => ({
    ...capability,
    label_key: toolbarCapabilityLabelKey(capability.id),
    reason_key:
      capability.id === 'filter'
        ? CO_UI.toolbar.filterUnavailable
        : capability.id === 'add_column' && capability.available !== true
          ? CO_UI.toolbar.addColumnUnavailable
          : null,
  }));
}

export type RegistryQueryInput = {
  q?: string | null;
  sort_by?: string | null;
  sort_dir?: 'asc' | 'desc' | null;
  operational_period_key?: string | null;
  /** Business filters — READ/query params only (not write commands). */
  filter_operational_reporting?: string | null;
  filter_material?: string | null;
  filter_payroll?: string | null;
  filter_reporting_type?: string | null;
  filter_business_type?: string | null;
  filter_handler?: string | null;
  /** Stage 4 workspace projection — authorized by backend (never trust raw). */
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
  /** KPI chip filter — READ/query only (not a write). */
  filter_reporting_kpi?: string | null;
  /** Independent annual KPI tax year — READ/query only (not a write). */
  annual_kpi_tax_year?: number | string | null;
};

/** Canonical created month from `clients.created_at` (Asia/Jerusalem). */
export function clientCreatedOperationalPeriodKey(
  createdAt: string | Date | null | undefined,
): string | null {
  if (!createdAt) return null;
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  return businessMonthKey(created);
}

/**
 * Default CO registry order for a selected period:
 * - clients created in this period go last (created_at ASC, then client_id)
 * - everyone else is alphabetical (he), then client_id
 * From the next month the created-this-period bucket is empty, so they join A–Z.
 */
export function compareRegistryRowsForOperationalPeriod<
  T extends { client_id: string; client_name: string | null; created_at?: string | null },
>(a: T, b: T, operationalPeriodKey: string): number {
  const aNew = clientCreatedOperationalPeriodKey(a.created_at) === operationalPeriodKey;
  const bNew = clientCreatedOperationalPeriodKey(b.created_at) === operationalPeriodKey;
  if (aNew !== bNew) return aNew ? 1 : -1;
  if (aNew && bNew) {
    const at = String(a.created_at ?? '');
    const bt = String(b.created_at ?? '');
    const byCreated = at.localeCompare(bt);
    if (byCreated !== 0) return byCreated;
    return a.client_id.localeCompare(b.client_id);
  }
  const byName = String(a.client_name ?? '').localeCompare(String(b.client_name ?? ''), 'he');
  if (byName !== 0) return byName;
  return a.client_id.localeCompare(b.client_id);
}

/** Digits only. Compare-only — does not rewrite stored תעודת זהות. */
export function registryTaxIdSearchDigits(value: string): string {
  return String(value ?? '').replace(/\D/g, '');
}

/** Leading zeros stripped for search comparison only. All-zeros → `0`. */
export function registryTaxIdSearchDigitsWithoutLeadingZeros(value: string): string {
  const digits = registryTaxIdSearchDigits(value);
  if (!digits) return '';
  return digits.replace(/^0+/, '') || '0';
}

/**
 * Tax-ID search compare: raw substring, digit substring, then leading-zero-insensitive
 * digit substring. Never mutates stored tax_id / uniqueness / validation.
 */
export function registryTaxIdMatchesSearchQuery(taxId: string | null | undefined, query: string): boolean {
  const hay = String(taxId ?? '').toLowerCase();
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return false;
  if (hay.includes(q)) return true;
  const hayDigits = registryTaxIdSearchDigits(hay);
  const qDigits = registryTaxIdSearchDigits(q);
  if (!hayDigits || !qDigits) return false;
  if (hayDigits.includes(qDigits)) return true;
  return registryTaxIdSearchDigitsWithoutLeadingZeros(hayDigits).includes(
    registryTaxIdSearchDigitsWithoutLeadingZeros(qDigits),
  );
}

/** Distinct needles for the existing tax_id ilike query (original + digit + stripped). */
export function registryTaxIdSearchNeedles(query: string): string[] {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    out.push(value);
  };
  add(q);
  add(registryTaxIdSearchDigits(q));
  add(registryTaxIdSearchDigitsWithoutLeadingZeros(q));
  return out;
}

export function applyRegistryQueryToRows<
  T extends {
    client_id: string;
    cells: Record<string, string>;
    client_name: string | null;
    created_at?: string | null;
    office_status?: string | null;
    row_work_state?: string | null;
    work_cells_enabled?: boolean;
    row_tone?: string | null;
    reporting?: ClientOperationsReportingRowPresentation | null;
    reporting_kpi?: ReportingKpiClientFacts | null;
  },
>(rows: T[], query: RegistryQueryInput): T[] {
  let out = rows;
  const q = (query.q ?? '').trim().toLowerCase();
  if (q) {
    out = out.filter((r) => {
      if ((r.client_name ?? '').toLowerCase().includes(q)) return true;
      if (registryTaxIdMatchesSearchQuery(r.cells.tax_id, q)) return true;
      return Object.values(r.cells).some((v) => v.toLowerCase().includes(q));
    });
  }
  const kpiFilter = query.filter_reporting_kpi?.trim() || null;
  if (isClientOperationsReportingFilterId(kpiFilter)) {
    out = out.filter((r) => rowMatchesReportingKpiFilter(r, kpiFilter));
  }
  const sortBy = query.sort_by?.trim() || 'priority';
  const withInactiveLast = (inner: (a: T, b: T) => number) => (a: T, b: T) => {
    const status = compareInactiveOfficeClientsLast(a, b);
    if (status !== 0) return status;
    return inner(a, b);
  };
  if (sortBy === 'priority') {
    return [...out].sort(withInactiveLast((a, b) => compareReportingPriorityRows(a, b)));
  }
  if (sortBy !== 'folder' && sortBy !== 'period_created') {
    const dir = query.sort_dir === 'desc' ? -1 : 1;
    out = [...out].sort(
      withInactiveLast((a, b) => {
        const av = (a.cells[sortBy] ?? '').localeCompare(b.cells[sortBy] ?? '', 'he');
        if (av !== 0) return av * dir;
        return a.client_id.localeCompare(b.client_id) * dir;
      }),
    );
    return out;
  }
  const periodKey = query.operational_period_key?.trim() || null;
  if (periodKey) {
    out = [...out].sort(
      withInactiveLast((a, b) => compareRegistryRowsForOperationalPeriod(a, b, periodKey)),
    );
  } else {
    out = [...out].sort(withInactiveLast(() => 0));
  }
  return out;
}
