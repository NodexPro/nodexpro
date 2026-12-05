/**
 * Registry chrome RPC mapper. Raw facts only — no I/O.
 */
import { toClientOperationsUserCellFormattingMap } from './client-operations-cell-presentation.pure.js';
import type { ClientOperationsCellPresentation } from './client-operations-cell-presentation.pure.js';
import {
  formatClientOperationsManualRowSlot,
  isClientOperationsManualFreeTextColumnKey,
} from './client-operations-manual-rows.pure.js';
import { buildAvailableOperationalPeriods } from './client-operations-operational-period.pure.js';
import {
  CLIENT_OPERATIONS_REGISTRY_COLUMNS,
  clampClientOperationsCustomColumnWidth,
} from './client-operations-registry-presentation.pure.js';
import { formatClientsAddedGeneration } from './client-operations-reporting-setup-gaps.pure.js';
import { buildUserPeriodDataCopySourcePeriods } from './client-operations-user-period-data-copy.pure.js';
import {
  sanitizeClientOperationsHiddenColumnKeys,
  sanitizeClientOperationsSystemColumnWidths,
} from './client-operations-user-sheet-layout.pure.js';

/** Same permission codes as HANDLER_ELIGIBILITY_PERMISSION_CODES. */
export const CHROME_HANDLER_ELIGIBILITY_PERMISSION_CODES = [
  'client_operations.edit',
  'edit_clients',
] as const;

export type ChromeCustomColumn = {
  id: string;
  organization_id: string;
  key: string;
  label: string;
  data_type: 'text' | 'number' | 'date' | 'boolean';
  position: number;
  visible: boolean;
  width_px?: number;
  auto_extend_to_future: boolean;
  auto_extend_from_period_key: string | null;
  legacy_baseline_period_key: string | null;
  legacy_baseline_completed_at: string | null;
};

export type ChromeUserColumnFacts = {
  visibilityIds: Set<string>;
  visibilityByColumn: Map<string, string[]>;
  setupComplete: boolean;
  unbaselinedLegacyMeaningful: Set<string>;
  periodMeaningful: Set<string>;
  legacyMeaningful: Set<string>;
};

export type ClientOperationsRegistryChromeFacts = {
  usedRpc: true;
  noteTypes: Array<{
    code: string;
    label_he: string;
    sort_order: number;
    allows_reminder: boolean;
  }>;
  customColumns: ChromeCustomColumn[];
  knownPeriodKeys: string[];
  protectedWorkingPeriodKeys: string[];
  workStartPeriodKey: string | null;
  copySourcePeriods: string[];
  handlerFilterOptions: Array<{ user_id: string; display_name: string }>;
  manualRowsSetupComplete: boolean;
  manualRowValuesBySlotColumn: Map<string, string>;
  userColumnFacts: ChromeUserColumnFacts;
  cellFormatting: Record<string, ClientOperationsCellPresentation>;
  sheetLayout: {
    hidden_column_keys: string[];
    system_column_widths: Record<string, number>;
    setup_warning_dismissed_clients_added_token: string;
  };
  clientsAddedGeneration: string;
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

function uuidList(value: unknown): string[] {
  return asArray(value).map((item) => str(item)).filter(Boolean);
}

function periodKeyList(value: unknown): string[] {
  return asArray(value)
    .map((item) => str(item))
    .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key));
}

const DATA_TYPES = new Set(['text', 'number', 'date', 'boolean']);
const SYSTEM_COLUMN_KEYS = new Set(CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((column) => column.key));

function mapUserColumnFacts(raw: unknown): ChromeUserColumnFacts {
  const root = asObject(raw) ?? {};
  const visibilityByColumn = new Map<string, string[]>();
  for (const item of asArray(root.visibility_rows)) {
    const row = asObject(item);
    if (!row) continue;
    const columnId = str(row.column_id);
    const periodKey = str(row.operational_period_key);
    if (!columnId || !periodKey) continue;
    const list = visibilityByColumn.get(columnId) ?? [];
    list.push(periodKey);
    visibilityByColumn.set(columnId, list);
  }
  for (const [id, list] of visibilityByColumn) visibilityByColumn.set(id, list.sort());
  return {
    visibilityIds: new Set(uuidList(root.visibility_column_ids)),
    visibilityByColumn,
    setupComplete: Boolean(root.setup_complete),
    unbaselinedLegacyMeaningful: new Set(uuidList(root.unbaselined_legacy_meaningful)),
    periodMeaningful: new Set(uuidList(root.period_meaningful)),
    legacyMeaningful: new Set(uuidList(root.legacy_meaningful)),
  };
}

export function mapClientOperationsRegistryChromeFactsJson(
  raw: unknown,
): ClientOperationsRegistryChromeFacts {
  const root = asObject(raw) ?? {};
  const customColumns: ChromeCustomColumn[] = [];
  for (const item of asArray(root.custom_columns)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const organizationId = str(row.organization_id);
    const key = str(row.key);
    const dataType = str(row.data_type);
    if (!id || !organizationId || !key || !DATA_TYPES.has(dataType)) continue;
    customColumns.push({
      id,
      organization_id: organizationId,
      key,
      label: row.label == null ? '' : String(row.label),
      data_type: dataType as ChromeCustomColumn['data_type'],
      position: Number(row.position ?? 0),
      visible: Boolean(row.visible),
      width_px: clampClientOperationsCustomColumnWidth(row.width_px as number | undefined),
      auto_extend_to_future: Boolean(row.auto_extend_to_future),
      auto_extend_from_period_key: row.auto_extend_from_period_key
        ? str(row.auto_extend_from_period_key)
        : null,
      legacy_baseline_period_key: row.legacy_baseline_period_key
        ? str(row.legacy_baseline_period_key)
        : null,
      legacy_baseline_completed_at: row.legacy_baseline_completed_at
        ? String(row.legacy_baseline_completed_at)
        : null,
    });
  }

  const noteTypes: ClientOperationsRegistryChromeFacts['noteTypes'] = [];
  for (const item of asArray(root.note_types)) {
    const row = asObject(item);
    if (!row) continue;
    const code = str(row.code);
    if (!code) continue;
    noteTypes.push({
      code,
      label_he: row.label_he == null ? '' : String(row.label_he),
      sort_order: Number(row.sort_order ?? 0),
      allows_reminder: Boolean(row.allows_reminder),
    });
  }

  const eligibleRoles = new Set<string>();
  for (const item of asArray(root.handler_role_permissions)) {
    const row = asObject(item);
    if (!row) continue;
    const permission = str(row.permission_code);
    if (!(CHROME_HANDLER_ELIGIBILITY_PERMISSION_CODES as readonly string[]).includes(permission)) {
      continue;
    }
    const role = str(row.role_code);
    if (role) eligibleRoles.add(role);
  }
  if (!eligibleRoles.size) {
    eligibleRoles.add('owner');
    eligibleRoles.add('admin');
    eligibleRoles.add('staff');
  }
  const handlerFilterOptions: Array<{ user_id: string; display_name: string }> = [];
  for (const item of asArray(root.active_memberships)) {
    const row = asObject(item);
    if (!row) continue;
    const userId = str(row.user_id);
    const role = str(row.role_code);
    if (!userId || !eligibleRoles.has(role)) continue;
    const email = str(row.email);
    const fullName = str(row.full_name);
    const display_name = fullName || email;
    if (!email || !display_name) continue;
    handlerFilterOptions.push({ user_id: userId, display_name });
  }
  handlerFilterOptions.sort((a, b) => a.display_name.localeCompare(b.display_name, 'he'));

  const manualRowValuesBySlotColumn = new Map<string, string>();
  for (const item of asArray(root.manual_row_values)) {
    const row = asObject(item);
    if (!row) continue;
    const columnKey = str(row.column_key);
    if (!isClientOperationsManualFreeTextColumnKey(columnKey)) continue;
    let slot: ReturnType<typeof formatClientOperationsManualRowSlot>;
    try {
      slot = formatClientOperationsManualRowSlot(Number(row.manual_row_slot));
    } catch {
      continue;
    }
    manualRowValuesBySlotColumn.set(`${slot}:${columnKey}`, String(row.value_text ?? ''));
  }

  const eligibleHidden = new Set<string>([
    ...CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((column) => column.key),
    ...customColumns.map((column) => column.key),
  ]);
  const prefs = asObject(root.sheet_preferences);
  let hidden_column_keys: string[] = [];
  try {
    hidden_column_keys = sanitizeClientOperationsHiddenColumnKeys(
      prefs?.hidden_column_keys ?? [],
      eligibleHidden,
    );
  } catch {
    hidden_column_keys = [];
  }

  const cellRows: Array<{
    row_kind: string;
    row_id: string;
    column_key: string;
    presentation: unknown;
  }> = [];
  for (const item of asArray(root.cell_presentations)) {
    const row = asObject(item);
    if (!row) continue;
    cellRows.push({
      row_kind: str(row.row_kind),
      row_id: str(row.row_id),
      column_key: str(row.column_key),
      presentation: row.presentation,
    });
  }

  return {
    usedRpc: true,
    noteTypes,
    customColumns,
    knownPeriodKeys: buildAvailableOperationalPeriods({
      default_period_key: '',
      known_period_keys: periodKeyList(root.known_period_keys),
    }),
    protectedWorkingPeriodKeys: [
      ...new Set(periodKeyList(root.protected_working_period_keys)),
    ].sort(),
    workStartPeriodKey: (() => {
      const key = str(root.work_start_period_key);
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(key) ? key : null;
    })(),
    copySourcePeriods: buildUserPeriodDataCopySourcePeriods({
      customPeriodKeys: periodKeyList(root.copy_custom_period_keys),
      manualPeriodKeys: periodKeyList(root.copy_manual_period_keys),
    }),
    handlerFilterOptions,
    manualRowsSetupComplete: Boolean(root.manual_rows_setup_complete),
    manualRowValuesBySlotColumn,
    userColumnFacts: mapUserColumnFacts(root.user_column_facts),
    cellFormatting: toClientOperationsUserCellFormattingMap(cellRows),
    sheetLayout: {
      hidden_column_keys,
      system_column_widths: sanitizeClientOperationsSystemColumnWidths(
        prefs?.system_column_widths ?? {},
        SYSTEM_COLUMN_KEYS,
      ),
      setup_warning_dismissed_clients_added_token: str(
        prefs?.setup_warning_dismissed_clients_added_token,
      ),
    },
    clientsAddedGeneration: formatClientsAddedGeneration(root.clients_added_generation),
  };
}
