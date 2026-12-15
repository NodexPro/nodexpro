import type { ReactNode } from 'react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiJson, userFacingApiMessage } from '../api/client';
import { safeExternalHttpUrl } from '../lib/safe-http-url.pure';
import { useI18n } from '../i18n/I18nProvider';
import {
  fillI18n,
  formatAccountingSummaryPrimaryEntry,
  localizeSystemLabel,
  type AccountingSummaryPrimaryEntry,
} from '../lib/co-display-label.pure';
import {
  moduleClientOperationsAccountingCommands,
  moduleClientOperationsAccountingVehicleFleetFileOpen,
  moduleClientOperationsAccountingVehicleFleetUpload,
  moduleClientOperationsAccountingSettingsBlockModal,
  moduleClientOperationsAccountingSettingsBlockNormalizeDraft,
  moduleClientOperationsAccountingSettingsModalVisibility,
  moduleClientOperationsAccountingRevealSoftwareSecret,
  moduleClientOperationsVehicleFleetItemModal,
  moduleClientOperationsVehicleFleetItemModalVisibility,
} from '../api/endpoints';
import type { ClientOperationsCaseResponse } from './ClientWorkspacePanel';
import { ClientOperationsConfirmDialog } from './client-operations/ClientOperationsChromeDialogs';
import {
  ClientSoftwareCredentialAutofillTrap,
  ClientSoftwareCredentialField,
} from './client-operations/ClientSoftwareCredentialField';
import { WorkspaceNestedDialogClose } from './WorkspaceNestedDialogClose';
import {
  clientSoftwareSecretClearKey,
  isClientSoftwareSecretKey,
  isClientSoftwareUsernameKey,
  sanitizeClientSoftwareUsernameForSave,
} from '../lib/client-software-credential-field.pure';
import '../styles/nx-workspace-accounting-tab.css';

type VehicleFleetUploadApiResponse = {
  file_asset_id: string;
  file_name: string;
  client_operations_case: ClientOperationsCaseResponse;
};

type BlockKey = 'expenses' | 'income' | 'expense_management' | 'documents' | 'vehicles';

/** Custom field types that require per-option names (aligned with server enum_single / enum_multi). */
const EM_ADD_FIELD_TYPES_NEED_OPTIONS = ['enum_single', 'enum_multi'] as const;

const EM_ADD_OPTIONS_MAX_FALLBACK = 8;

function expenseMgmtAddFieldNeedsOptions(fieldType: string): boolean {
  return (EM_ADD_FIELD_TYPES_NEED_OPTIONS as readonly string[]).includes(fieldType);
}

function emptyEmOptionRows(count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, () => '');
}

type Option = { value: string | number | boolean; label: string; label_key?: string };

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? '');
      const b64 = s.includes('base64,') ? (s.split('base64,')[1] ?? '') : s;
      resolve(b64);
    };
    r.onerror = () => reject(new Error('read failed'));
    r.readAsDataURL(file);
  });
}

function vehicleFileDisplayNameKey(assetFieldKey: string): string {
  if (assetFieldKey === 'license_file_asset_id') return 'license_file_name';
  if (assetFieldKey === 'comprehensive_insurance_file_asset_id') return 'comprehensive_insurance_file_name';
  return 'compulsory_insurance_file_name';
}

type FieldSchema = {
  key: string;
  label: string;
  label_key?: string;
  type:
    | 'text'
    | 'textarea'
    | 'enum_single'
    | 'enum_multi'
    | 'boolean'
    | 'integer'
    | 'numeric'
    | 'secure_text'
    | 'date'
    | 'vehicle_file';
  value: unknown;
  options?: Option[];
  required: boolean;
  visible: boolean;
  editable: boolean;
  placeholder?: string;
  max_length?: number;
  min?: number;
  max?: number;
  group_label?: string;
  display_as?: 'radio';
  secret_saved?: boolean;
  href?: string | null;
};

/** Modal API returns nested `value` for vehicle_file; draft + save expect flat asset id + file name keys. */
function draftFromVehicleModalFields(fields: FieldSchema[]): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.type === 'vehicle_file') {
      const obj = (f.value as { asset_id?: string | null; display_name?: string | null }) ?? {};
      d[f.key] = obj.asset_id ?? null;
      d[vehicleFileDisplayNameKey(f.key)] = obj.display_name ?? null;
    } else {
      d[f.key] = f.value;
    }
  }
  return d;
}

/** מודאל ניהול הוצאות: שמאל — גישה לתוכנה בלבד; ימין — שדות תפעול (כולל רמת סדר) + שדות מותאמים */
const EXPENSE_MANAGEMENT_MODAL_LEFT_KEYS: readonly string[] = [
  'expense_software_name',
  'expense_software_username',
  'expense_software_password',
  'expense_software_url',
];
const INCOME_SOFTWARE_ACCESS_KEYS: readonly string[] = [
  'income_management_system',
  'income_user_code',
  'income_password',
  'income_software_open_link',
];
const SOFTWARE_OPEN_LINK_KEYS = new Set(['income_software_open_link', 'expense_software_url']);

function SoftwareExternalLinkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M14 3h7v7h-2V6.41l-9.29 9.3-1.42-1.42 9.3-9.29H14V3zM5 5h6v2H7v10h10v-4h2v6H5V5z"
      />
    </svg>
  );
}
const EXPENSE_MANAGEMENT_MODAL_RIGHT_KEYS: readonly string[] = [
  'expense_delivery_method',
  'expense_uploaded_by',
  'expense_documents_order_level',
  'expense_management_notes',
];

type BlockSummaryDisplay = 'text' | 'link' | 'password_saved';

type VehiclesYesNoFieldDto = {
  field_key: 'has_vehicles';
  label: string;
  label_key?: string;
  value: 'yes' | 'no';
  options: { value: 'yes' | 'no'; label: string; label_key?: string }[];
};

type VehicleListItemDto = {
  vehicle_id: string;
  summary_lines: string[];
  edit_action?: { label: string; label_key?: string; enabled: boolean };
};

type VehicleBlockActionDto = {
  action_key: 'add_vehicle' | 'edit_vehicle';
  label: string;
  label_key?: string;
  enabled: boolean;
  vehicle_id?: string;
};

type VehicleFleetItemModalResponse = {
  modal_key: 'accounting_settings_vehicle_item';
  modal_label: string;
  modal_label_key?: string;
  block_key: 'vehicles';
  vehicle_id: string | null;
  parent_vehicles_version: number;
  can_edit: boolean;
  field_visibility: Record<string, boolean>;
  fields: FieldSchema[];
};

type AccountingExcelGridCell = {
  field_key: string;
  label: string;
  label_key?: string;
  value: string;
  value_key?: string;
  display?: BlockSummaryDisplay;
  href?: string;
  visible: boolean;
};

type AccountingExcelGridRow = {
  left: AccountingExcelGridCell;
  right: AccountingExcelGridCell;
  vehicle_id?: string;
};

type AccountingBlockCard = {
  block_key: BlockKey;
  block_label: string;
  block_label_key?: string;
  summary_text: string;
  summary_primary_rows: string[];
  summary_primary_entries?: AccountingSummaryPrimaryEntry[];
  summary_empty_state_text: string;
  summary_secondary_empty_message: string | null;
  summary_items: Array<{
    label: string;
    label_key?: string;
    value: string;
    value_key?: string;
    display?: BlockSummaryDisplay;
    href?: string;
  }>;
  can_edit: boolean;
  edit_action: { type: 'open_modal'; modal_key: string };
  version: number;
  has_vehicles?: boolean;
  vehicles_yes_no?: VehiclesYesNoFieldDto;
  vehicle_items?: VehicleListItemDto[];
  vehicle_block_actions?: VehicleBlockActionDto[];
  excel_grid?: {
    column_headers: [string, string];
    column_header_keys?: [string, string];
    rows: AccountingExcelGridRow[];
  };
  expense_management_zones?: {
    access: AccountingExcelGridCell[];
    main_column: AccountingExcelGridCell[];
  };
};

function AccountingSummaryItemValue({ it }: { it: AccountingBlockCard['summary_items'][number] }) {
  const { t } = useI18n();
  if (!it.value && it.display !== 'password_saved') return <span>—</span>;
  if (it.display === 'link') {
    const href = it.href ?? safeExternalHttpUrl(String(it.value ?? ''));
    if (!href) return <span>{String(it.value)}</span>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {t('clientOperations.accounting.openSoftware')}
      </a>
    );
  }
  if (it.display === 'password_saved') {
    return <span>{localizeSystemLabel(t, it.value_key, it.value || t('clientOperations.accounting.passwordSaved'))}</span>;
  }
  return <span>{localizeSystemLabel(t, it.value_key, it.value)}</span>;
}

function ExcelGridCellValue({ cell }: { cell: AccountingExcelGridCell | undefined }) {
  const { t } = useI18n();
  if (!cell || !cell.visible) return <span>{t('clientOperations.accounting.notSet')}</span>;
  return (
    <AccountingSummaryItemValue
      it={{
        label: '',
        label_key: cell.label_key,
        value: cell.value,
        value_key: cell.value_key,
        display: cell.display,
        href: cell.href,
      }}
    />
  );
}

function excelCellLabel(t: (key: string) => string, c: AccountingExcelGridCell | undefined): string {
  if (!c || !c.visible) return t('clientOperations.accounting.notSet');
  return localizeSystemLabel(t, c.label_key, c.label);
}

function accountingSummaryPrimaryDisplayRows(t: (key: string) => string, block: AccountingBlockCard): string[] {
  const entries = block.summary_primary_entries;
  if (entries && entries.length > 0) {
    return entries.map((entry) => formatAccountingSummaryPrimaryEntry(t, entry));
  }
  return block.summary_primary_rows ?? [];
}

function ExpenseManagementZonesPanel({
  zones,
}: {
  zones: NonNullable<AccountingBlockCard['expense_management_zones']>;
}) {
  const { t } = useI18n();
  const hasAccess = zones.access.length > 0;

  return (
    <div className={hasAccess ? 'nx-em-two-col' : 'nx-em-two-col nx-em-two-col--right-only'}>
      {hasAccess ? (
        <div className="nx-em-col nx-em-col-access">
          <div className="nx-income-table">
            {zones.access.map((c) => (
              <div key={c.field_key} className="nx-income-table-row nx-income-table-row-split">
                <span>{excelCellLabel(t, c)}</span>
                <ExcelGridCellValue cell={c} />
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <div className="nx-em-col nx-em-col-ops">
        <div className="nx-income-table">
          {zones.main_column.map((c) => (
            <div key={c.field_key} className="nx-income-table-row nx-income-table-row-split">
              <span>{excelCellLabel(t, c)}</span>
              <ExcelGridCellValue cell={c} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export type AccountingTabResponse = {
  tab_key: 'accounting_settings';
  tab_label: string;
  layout: { type: 'grid'; columns: 2 };
  blocks: AccountingBlockCard[];
  block_modals?: Partial<Record<BlockKey, AccountingBlockModalResponse>>;
};

type AccountingBlockModalResponse = {
  modal_key: string;
  modal_label: string;
  modal_label_key?: string;
  block_key: BlockKey;
  version: number;
  can_edit: boolean;
  field_visibility?: Record<string, boolean>;
  fields: FieldSchema[];
  expense_management_modal_meta?: {
    custom_field_capacity: number;
    custom_field_count: number;
    custom_field_type_default: string | null;
    custom_field_type_placeholder_he: string;
    custom_field_type_placeholder_key?: string;
    custom_field_type_options: Option[];
    custom_field_types_requiring_options: string[];
    custom_field_options_max_count?: number;
    custom_field_options_count_label_he?: string;
    custom_field_options_count_label_key?: string;
    custom_field_option_value_label_he?: string;
    custom_field_option_value_label_key?: string;
  };
  income_modal_meta?: AccountingBlockModalResponse['expense_management_modal_meta'];
};

/** Merge server field_visibility with per-field flags so keys never disappear (custom em_cf_* included). */
function visibilityFromModal(m: AccountingBlockModalResponse): Record<string, boolean> {
  const fromFields = Object.fromEntries(m.fields.map((f) => [f.key, f.visible]));
  return { ...fromFields, ...(m.field_visibility ?? {}) };
}

function buildDraftFromModal(out: AccountingBlockModalResponse): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  for (const f of out.fields) d[f.key] = f.value;
  return d;
}

function harnessExpenseModalSeed(): AccountingBlockModalResponse | null {
  const seeded = (globalThis as { __NX_HARNESS_EXPENSE_MODAL__?: AccountingBlockModalResponse })
    .__NX_HARNESS_EXPENSE_MODAL__;
  return seeded?.block_key === 'expense_management' ? seeded : null;
}

function harnessShouldAutopenExpenseEditor(): boolean {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('dump') === 'expense-editor';
  } catch {
    return false;
  }
}

export function ClientAccountingSettingsTab({
  clientId,
  initialAccountingTab,
  onAccountingCaseUpdated,
}: {
  clientId: string;
  /** Workspace aggregate read model; null = no view permission. */
  initialAccountingTab: AccountingTabResponse | null;
  /** After accounting command — full case replace (NodexPro truth flow). */
  onAccountingCaseUpdated: (next: ClientOperationsCaseResponse) => void;
}) {
  const { t, lang } = useI18n();
  const editorDir = lang === 'he' ? 'rtl' : 'ltr';
  const gridHeader = (grid: NonNullable<AccountingBlockCard['excel_grid']>, index: 0 | 1) =>
    localizeSystemLabel(t, grid.column_header_keys?.[index], grid.column_headers[index]);
  const seededExpenseModal = harnessExpenseModalSeed();
  const autopenExpenseEditor = Boolean(seededExpenseModal) && harnessShouldAutopenExpenseEditor();
  const fieldLbl = (f: { label: string; label_key?: string }) => localizeSystemLabel(t, f.label_key, f.label);
  const optLbl = (o: { label: string; label_key?: string }) => localizeSystemLabel(t, o.label_key, o.label);
  const blockLbl = (b: { block_label: string; block_label_key?: string }) =>
    localizeSystemLabel(t, b.block_label_key, b.block_label);
  const [tab, setTab] = useState<AccountingTabResponse | null>(() => initialAccountingTab);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmDlg, setConfirmDlg] = useState<
    | { kind: 'vehicle'; vehicleId: string; plateRaw: string; message: string }
    | { kind: 'field'; fieldKey: string; message: string }
    | null
  >(null);
  const [modal, setModal] = useState<AccountingBlockModalResponse | null>(() =>
    autopenExpenseEditor ? seededExpenseModal : null,
  );
  const [draft, setDraft] = useState<Record<string, unknown>>(() =>
    autopenExpenseEditor && seededExpenseModal ? buildDraftFromModal(seededExpenseModal) : {},
  );
  const [modalOpen, setModalOpen] = useState(autopenExpenseEditor);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalTitle, setModalTitle] = useState(
    autopenExpenseEditor
      ? seededExpenseModal?.modal_label ?? t('clientOperations.edit')
      : t('clientOperations.edit')
  );
  const [modalSaving, setModalSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [fieldVisibility, setFieldVisibility] = useState<Record<string, boolean> | null>(() =>
    autopenExpenseEditor && seededExpenseModal ? visibilityFromModal(seededExpenseModal) : null,
  );
  const [revealedSecretValues, setRevealedSecretValues] = useState<Record<string, string>>({});
  const [revealSecretBusy, setRevealSecretBusy] = useState<Record<string, boolean>>({});

  const [vehicleItemOpen, setVehicleItemOpen] = useState(false);
  const [vehicleItemLoading, setVehicleItemLoading] = useState(false);
  const [vehicleItemModal, setVehicleItemModal] = useState<VehicleFleetItemModalResponse | null>(null);
  const [vehicleItemDraft, setVehicleItemDraft] = useState<Record<string, unknown>>({});
  const [vehicleItemVis, setVehicleItemVis] = useState<Record<string, boolean> | null>(null);
  const [vehicleItemError, setVehicleItemError] = useState('');

  const [emAddFieldOpen, setEmAddFieldOpen] = useState(false);
  const [customFieldOwner, setCustomFieldOwner] = useState<'expense_management' | 'income'>('expense_management');
  const overlayCustomMeta =
    customFieldOwner === 'income' ? modal?.income_modal_meta : modal?.expense_management_modal_meta;
  const [emAddLabel, setEmAddLabel] = useState('');
  const [emAddFieldType, setEmAddFieldType] = useState<string>('');
  /** How many list/checkbox items (1..max from server). */
  const [emAddOptionRowCount, setEmAddOptionRowCount] = useState(1);
  /** Fixed length = server max; only first emAddOptionRowCount are submitted. */
  const [emAddOptionRows, setEmAddOptionRows] = useState<string[]>(() => emptyEmOptionRows(EM_ADD_OPTIONS_MAX_FALLBACK));
  const [emAddSaving, setEmAddSaving] = useState(false);
  /** Shown inside “הוספת שדה” only — parent modal errors stay under this overlay and were invisible. */
  const [emAddFieldError, setEmAddFieldError] = useState('');

  const [vehiclesYesNoBusy, setVehiclesYesNoBusy] = useState(false);

  /** Modal payloads loaded on demand (עריכה); cache avoids refetch for same block version. */
  const modalCacheRef = useRef<Partial<Record<BlockKey, AccountingBlockModalResponse>>>(
    seededExpenseModal ? { expense_management: seededExpenseModal } : {},
  );
  const modalInflightRef = useRef<Partial<Record<BlockKey, Promise<AccountingBlockModalResponse>>>>({});
  /** מסך הוספת רכב — טופס מלא כשגרסת כרטיס רכבים תואמת (ללא המתנה ל-HTTP בפתיחה). */
  const vehicleFleetAddModalCacheRef = useRef<{ version: number; payload: VehicleFleetItemModalResponse } | null>(null);
  /** עריכת רכב לפי vehicle_id — מול אותה גרסת vehicles_version כמו בכרטיס. */
  const vehicleFleetEditModalCacheRef = useRef<Map<string, { version: number; payload: VehicleFleetItemModalResponse }>>(
    new Map()
  );
  const vehiclesYesNoInFlightRef = useRef(false);
  const vehicleDeleteInFlightRef = useRef(false);
  const [vehicleDeleteBusy, setVehicleDeleteBusy] = useState(false);
  const [vehicleFileUploadKey, setVehicleFileUploadKey] = useState<string | null>(null);

  const loadBlockModal = useCallback(
    async (blockKey: BlockKey): Promise<AccountingBlockModalResponse> => {
      const inflight = modalInflightRef.current[blockKey];
      if (inflight) return inflight;

      const p = apiJson<AccountingBlockModalResponse>(
        moduleClientOperationsAccountingSettingsBlockModal(clientId, blockKey)
      )
        .then((out) => {
          modalCacheRef.current[blockKey] = out;
          return out;
        })
        .finally(() => {
          delete modalInflightRef.current[blockKey];
        });

      modalInflightRef.current[blockKey] = p;
      return p;
    },
    [clientId]
  );

  /** Edit-layer schema for the vehicle modal only. Card/list truth stays `accounting_settings_tab` from the client case aggregate. */
  const fetchVehicleItemModal = useCallback(
    (vehicleId: string | null) =>
      apiJson<VehicleFleetItemModalResponse>(
        moduleClientOperationsVehicleFleetItemModal(clientId, vehicleId ?? undefined)
      ),
    [clientId]
  );

  const applyVehicleItemModal = (m: VehicleFleetItemModalResponse) => {
    setVehicleItemModal(m);
    setVehicleItemDraft(draftFromVehicleModalFields(m.fields));
    setVehicleItemVis(m.field_visibility);
    setVehicleItemLoading(false);
  };

  const openVehicleItemModal = async (vehicleId: string | null) => {
    setError('');
    setVehicleItemError('');
    setVehicleItemOpen(true);

    const vb = tab?.blocks?.find((b) => b.block_key === 'vehicles');
    const v = vb != null ? Number(vb.version) : NaN;
    if (vehicleId != null) {
      const hit = vehicleFleetEditModalCacheRef.current.get(vehicleId);
      if (vb && Number.isFinite(v) && hit?.version === v) {
        applyVehicleItemModal({ ...hit.payload, parent_vehicles_version: v });
        return;
      }
    } else {
      const hit = vehicleFleetAddModalCacheRef.current;
      if (vb && Number.isFinite(v) && hit?.version === v) {
        applyVehicleItemModal(hit.payload);
        return;
      }
    }

    setVehicleItemLoading(true);
    setVehicleItemModal(null);
    try {
      const m = await fetchVehicleItemModal(vehicleId);
      applyVehicleItemModal(m);
      if (vb && Number.isFinite(v)) {
        const payload = { ...m, parent_vehicles_version: v };
        if (vehicleId == null) vehicleFleetAddModalCacheRef.current = { version: v, payload };
        else vehicleFleetEditModalCacheRef.current.set(vehicleId, { version: v, payload });
      }
    } catch (e) {
      setVehicleItemError(userFacingApiMessage(e));
      setVehicleItemLoading(false);
    }
  };

  const refreshVehicleItemVisibility = async (draft: Record<string, unknown>) => {
    try {
      const out = await apiJson<{ field_visibility: Record<string, boolean> }>(
        moduleClientOperationsVehicleFleetItemModalVisibility(clientId),
        { method: 'POST', body: JSON.stringify(draft) }
      );
      setVehicleItemVis(out.field_visibility);
    } catch {
      /* keep previous */
    }
  };

  const patchVehicleItemDraft = (patch: Record<string, unknown>) => {
    setVehicleItemDraft((d) => {
      const merged = { ...d, ...patch };
      void refreshVehicleItemVisibility(merged);
      return merged;
    });
  };

  const saveVehicleItem = async () => {
    if (!vehicleItemModal) return;
    const snapModal = vehicleItemModal;
    const snapDraft = { ...vehicleItemDraft };
    const body = { ...snapDraft, expected_vehicles_version: snapModal.parent_vehicles_version };
    setVehicleItemError('');
    setVehicleItemOpen(false);
    setVehicleItemModal(null);
    delete modalCacheRef.current.vehicles;
    vehicleFleetAddModalCacheRef.current = null;
    vehicleFleetEditModalCacheRef.current.clear();
    try {
      const fullCase = snapModal.vehicle_id
        ? await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
            method: 'POST',
            body: JSON.stringify({
              type: 'update_vehicle_fleet_item',
              payload: { vehicle_id: snapModal.vehicle_id, ...body },
            }),
          })
        : await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
            method: 'POST',
            body: JSON.stringify({
              type: 'create_vehicle_fleet_item',
              payload: body,
            }),
          });
      setTab(fullCase.accounting_settings_tab ?? null);
      onAccountingCaseUpdated(fullCase);
    } catch (e) {
      setError(userFacingApiMessage(e));
    }
  };

  const requestDeleteVehicleItem = (vehicleId: string, plateRaw: string) => {
    const block = tab?.blocks?.find((x) => x.block_key === 'vehicles');
    if (!block || !tab) return;
    if (vehicleDeleteInFlightRef.current) return;
    const plateForMsg = plateRaw && plateRaw !== '—' ? plateRaw : t('clientOperations.accounting.noPlate');
    setConfirmDlg({
      kind: 'vehicle',
      vehicleId,
      plateRaw,
      message: fillI18n(t('clientOperations.accounting.deleteVehicleConfirm'), { plate: plateForMsg }),
    });
  };

  const executeDeleteVehicleItem = async (vehicleId: string) => {
    const block = tab?.blocks?.find((x) => x.block_key === 'vehicles');
    if (!block || !tab) return;
    if (vehicleDeleteInFlightRef.current) return;
    const editingSnap = vehicleItemModal;
    const snapVersion = block.version;
    vehicleDeleteInFlightRef.current = true;
    setVehicleDeleteBusy(true);
    setError('');
    vehicleFleetEditModalCacheRef.current.delete(vehicleId);
    if (editingSnap?.vehicle_id === vehicleId) {
      setVehicleItemOpen(false);
      setVehicleItemModal(null);
    }
    try {
      const fullCase = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type: 'delete_vehicle_fleet_item',
          payload: { vehicle_id: vehicleId, expected_vehicles_version: snapVersion },
        }),
      });
      setTab(fullCase.accounting_settings_tab ?? null);
      onAccountingCaseUpdated(fullCase);
      delete modalCacheRef.current.vehicles;
      vehicleFleetAddModalCacheRef.current = null;
      vehicleFleetEditModalCacheRef.current.clear();
    } catch (e) {
      setError(userFacingApiMessage(e));
    } finally {
      vehicleDeleteInFlightRef.current = false;
      setVehicleDeleteBusy(false);
    }
  };

  const patchHasVehicles = async (has: boolean) => {
    if (vehiclesYesNoInFlightRef.current) return;
    const block = tab?.blocks?.find((x) => x.block_key === 'vehicles');
    if (!block) return;
    vehiclesYesNoInFlightRef.current = true;
    setVehiclesYesNoBusy(true);
    setError('');
    if (!has) {
      setVehicleItemOpen(false);
      setVehicleItemModal(null);
    }
    try {
      if (has) {
        setVehicleItemError('');
        const applyHasYesResult = (
          out: AccountingTabResponse,
          mr:
            | { ok: true; m: Awaited<ReturnType<typeof fetchVehicleItemModal>> }
            | { ok: false; err: string }
        ) => {
          const vehBlock = out.blocks?.find((x) => x.block_key === 'vehicles');
          const nextVersion =
            vehBlock != null && Number.isFinite(Number(vehBlock.version)) ? Number(vehBlock.version) : undefined;
          setTab(out);
          delete modalCacheRef.current.vehicles;
          if (!mr.ok) {
            setVehicleItemModal(null);
            setVehicleItemVis(null);
            setVehicleItemDraft({});
            setVehicleItemError(mr.err);
            setVehicleItemOpen(true);
          } else {
            const mSynced = nextVersion !== undefined ? { ...mr.m, parent_vehicles_version: nextVersion } : mr.m;
            setVehicleItemModal(mSynced);
            setVehicleItemDraft(draftFromVehicleModalFields(mSynced.fields));
            setVehicleItemVis(mSynced.field_visibility);
            setVehicleItemOpen(true);
            if (nextVersion !== undefined) {
              vehicleFleetAddModalCacheRef.current = { version: nextVersion, payload: mSynced };
            }
          }
        };

        const modalReq = fetchVehicleItemModal(null).then((m) => ({ ok: true as const, m })).catch((e) => ({
          ok: false as const,
          err: userFacingApiMessage(e),
        }));

        const [pr, mr] = await Promise.all([
          apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
            method: 'POST',
            body: JSON.stringify({
              type: 'save_accounting_vehicles_block',
              payload: { expected_version: block.version, has_vehicles: true },
            }),
          }).then((c) => ({ ok: true as const, c })).catch((e) => ({ ok: false as const, err: userFacingApiMessage(e) })),
          modalReq,
        ]);
        if (!pr.ok) {
          setError(pr.err);
        } else {
          const fullCase = pr.c;
          const out = fullCase.accounting_settings_tab;
          if (out) applyHasYesResult(out, mr);
          onAccountingCaseUpdated(fullCase);
        }
      } else {
        const fullCase = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
          method: 'POST',
          body: JSON.stringify({
            type: 'save_accounting_vehicles_block',
            payload: { expected_version: block.version, has_vehicles: false },
          }),
        });
        setTab(fullCase.accounting_settings_tab ?? null);
        onAccountingCaseUpdated(fullCase);
        delete modalCacheRef.current.vehicles;
      }
    } catch (e) {
      setError(userFacingApiMessage(e));
      if (has) {
        setVehicleItemOpen(false);
        setVehicleItemModal(null);
      }
    } finally {
      vehiclesYesNoInFlightRef.current = false;
      setVehiclesYesNoBusy(false);
    }
  };

  useEffect(() => {
    modalCacheRef.current = {};
    modalInflightRef.current = {};
    vehicleFleetAddModalCacheRef.current = null;
    vehicleFleetEditModalCacheRef.current.clear();
  }, [clientId]);

  useEffect(() => {
    setTab(initialAccountingTab ?? null);
    setLoading(false);
    setError('');
  }, [clientId, initialAccountingTab]);

  /** `documents` מוסתר בכוונה — יוצג במקום אחר; לא לשנות אגרגט */
  const blockOrder: BlockKey[] = ['income', 'expense_management', 'expenses', 'vehicles'];
  const blocks = useMemo(() => {
    const by = new Map((tab?.blocks ?? []).map((b) => [b.block_key, b]));
    return blockOrder.map((k) => by.get(k)).filter(Boolean) as AccountingBlockCard[];
  }, [tab]);

  useEffect(() => {
    if (!tab) return;
    const prefetchKeys: BlockKey[] = ['income', 'expense_management', 'expenses', 'vehicles', 'documents'];
    for (const key of prefetchKeys) {
      const block = tab.blocks.find((b) => b.block_key === key);
      if (!block) continue;
      const fromTab = tab.block_modals?.[key];
      if (fromTab && fromTab.version === block.version) {
        modalCacheRef.current[key] = fromTab;
      }
    }
  }, [tab]);

  const applyBlockModal = (out: AccountingBlockModalResponse) => {
    setModal(out);
    setDraft(buildDraftFromModal(out));
    setFieldVisibility(visibilityFromModal(out));
    setModalLoading(false);
  };

  const openModal = async (block: AccountingBlockCard) => {
    setError('');
    setModalError('');
    setModalTitle(fillI18n(t('clientOperations.accounting.editBlock'), { label: blockLbl(block) }));
    setModalOpen(true);
    setRevealedSecretValues({});
    setRevealSecretBusy({});

    const fromTab = tab?.block_modals?.[block.block_key];
    if (fromTab && fromTab.version === block.version) {
      modalCacheRef.current[block.block_key] = fromTab;
      applyBlockModal(fromTab);
      return;
    }

    const cached = modalCacheRef.current[block.block_key];
    if (cached && cached.version === block.version) {
      applyBlockModal(cached);
      return;
    }

    setModalLoading(true);
    setModal(null);
    try {
      const out = await loadBlockModal(block.block_key);
      applyBlockModal(out);
    } catch (e) {
      setModalError(userFacingApiMessage(e));
      setModalLoading(false);
    }
  };

  const saveModal = async () => {
    if (!modal) return;
    setModalSaving(true);
    setModalError('');
    try {
      const payload: Record<string, unknown> = { expected_version: modal.version, ...draft };
      for (const key of Object.keys(payload)) {
        if (isClientSoftwareUsernameKey(key)) {
          payload[key] = sanitizeClientSoftwareUsernameForSave(payload[key] as string | null);
        }
        if (isClientSoftwareSecretKey(key) && !String(payload[key] ?? '').trim()) {
          delete payload[key];
        }
        if (key.endsWith('_clear') && payload[key] !== true) {
          delete payload[key];
        }
      }
      const commandType =
        modal.block_key === 'income'
          ? 'save_accounting_income_block'
          : modal.block_key === 'expense_management'
            ? 'save_accounting_expense_management_block'
            : modal.block_key === 'expenses'
              ? 'save_accounting_fixed_expenses_block'
              : 'save_accounting_vehicles_block';
      const fullCase = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type: commandType,
          payload,
        }),
      });
      const nextTab = fullCase.accounting_settings_tab ?? null;
      setTab(nextTab);
      const refreshedModal = nextTab?.block_modals?.[modal.block_key];
      if (refreshedModal) modalCacheRef.current[modal.block_key] = refreshedModal;
      else delete modalCacheRef.current[modal.block_key];
      onAccountingCaseUpdated(fullCase);
      setModalOpen(false);
      setModal(null);
      setFieldVisibility(null);
      setRevealedSecretValues({});
      setRevealSecretBusy({});
    } catch (e) {
      setModalError(userFacingApiMessage(e));
    } finally {
      setModalSaving(false);
    }
  };

  const deleteEmCustomField = async (fieldKey: string) => {
    const id = fieldKey.replace(/^(?:em_cf_|inc_cf_)/, '');
    if (!id) return;
    setConfirmDlg({
      kind: 'field',
      fieldKey,
      message: t('clientOperations.accounting.deleteFieldConfirm'),
    });
  };

  const executeDeleteEmCustomField = async (fieldKey: string) => {
    const isIncome = fieldKey.startsWith('inc_cf_');
    const id = fieldKey.replace(/^(?:em_cf_|inc_cf_)/, '');
    if (!id) return;
    const blockKey = isIncome ? 'income' : 'expense_management';
    setModalError('');
    try {
      const fullCase = await apiJson<ClientOperationsCaseResponse>(
        moduleClientOperationsAccountingCommands(clientId),
        {
          method: 'POST',
          body: JSON.stringify({
            type: isIncome ? 'remove_income_custom_field' : 'remove_expense_management_custom_field',
            payload: { field_id: id },
          }),
        }
      );
      setTab(fullCase.accounting_settings_tab ?? null);
      onAccountingCaseUpdated(fullCase);
      const refreshed = fullCase.accounting_settings_tab?.block_modals?.[blockKey];
      if (refreshed) {
        modalCacheRef.current[blockKey] = refreshed;
        applyBlockModal(refreshed);
      } else {
        delete modalCacheRef.current[blockKey];
        applyBlockModal(await loadBlockModal(blockKey));
      }
    } catch (e) {
      setModalError(userFacingApiMessage(e));
    }
  };

  const submitEmAddField = async () => {
    setEmAddSaving(true);
    setEmAddFieldError('');
    try {
      const meta =
        customFieldOwner === 'income'
          ? modal?.income_modal_meta
          : modal?.expense_management_modal_meta;
      const reqTypes = meta?.custom_field_types_requiring_options ?? [...EM_ADD_FIELD_TYPES_NEED_OPTIONS];
      const needsOptions =
        expenseMgmtAddFieldNeedsOptions(emAddFieldType) ||
        (emAddFieldType ? reqTypes.includes(emAddFieldType) : false);
      const optCap = meta?.custom_field_options_max_count ?? EM_ADD_OPTIONS_MAX_FALLBACK;
      let options_lines: string | undefined;
      if (needsOptions) {
        const n = Math.min(Math.max(1, emAddOptionRowCount), optCap);
        const parts = emAddOptionRows.slice(0, n).map((s) => String(s).trim());
        if (parts.length !== n || parts.some((p) => !p)) {
          setEmAddFieldError(t('clientOperations.accounting.needOptionNames'));
          setEmAddSaving(false);
          return;
        }
        options_lines = parts.join('\n');
      }
      const fullCase = await apiJson<ClientOperationsCaseResponse>(
        moduleClientOperationsAccountingCommands(clientId),
        {
          method: 'POST',
          body: JSON.stringify({
            type:
              customFieldOwner === 'income'
                ? 'add_income_custom_field'
                : 'add_expense_management_custom_field',
            payload: {
              label_he: emAddLabel.trim(),
              field_type: emAddFieldType,
              ...(needsOptions && options_lines != null ? { options_lines } : {}),
            },
          }),
        }
      );
      setTab(fullCase.accounting_settings_tab ?? null);
      onAccountingCaseUpdated(fullCase);
      const addBlockKey = customFieldOwner === 'income' ? 'income' : 'expense_management';
      const refreshed = fullCase.accounting_settings_tab?.block_modals?.[addBlockKey];
      if (refreshed) {
        modalCacheRef.current[addBlockKey] = refreshed;
        applyBlockModal(refreshed);
      } else {
        delete modalCacheRef.current[addBlockKey];
        applyBlockModal(await loadBlockModal(addBlockKey));
      }
      setEmAddFieldOpen(false);
      setEmAddLabel('');
      setEmAddFieldType('');
      const capNext =
        (addBlockKey === 'income'
          ? refreshed?.income_modal_meta?.custom_field_options_max_count
          : refreshed?.expense_management_modal_meta?.custom_field_options_max_count) ??
        EM_ADD_OPTIONS_MAX_FALLBACK;
      setEmAddOptionRowCount(1);
      setEmAddOptionRows(emptyEmOptionRows(capNext));
    } catch (e) {
      setEmAddFieldError(userFacingApiMessage(e));
    } finally {
      setEmAddSaving(false);
    }
  };

  const revealStoredSecret = async (fieldKey: string) => {
    setRevealSecretBusy((s) => ({ ...s, [fieldKey]: true }));
    try {
      const out = await apiJson<{ value: string }>(moduleClientOperationsAccountingRevealSoftwareSecret(clientId), {
        method: 'POST',
        body: JSON.stringify({ field_key: fieldKey }),
      });
      setRevealedSecretValues((s) => ({ ...s, [fieldKey]: out.value }));
    } catch (e) {
      setModalError(userFacingApiMessage(e));
    } finally {
      setRevealSecretBusy((s) => ({ ...s, [fieldKey]: false }));
    }
  };

  const copySecretValue = async (value: string): Promise<boolean> => {
    if (!value) return false;
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  };

  const renderAccountingTextOrSecretField = (
    f: FieldSchema,
    disabled: boolean,
    withKey: boolean,
    inAccessRow = false,
  ): ReactNode => {
    const isSecure = f.type === 'secure_text' || isClientSoftwareSecretKey(f.key);
    const isUsername = isClientSoftwareUsernameKey(f.key);
    if (isSecure) {
      return (
        <div
          className={`client-field nx-co-software-secret-field${inAccessRow ? '' : ' client-field-full'}`}
          key={withKey ? f.key : undefined}
        >
          <div className="client-field-label">{fieldLbl(f)}</div>
          <ClientSoftwareCredentialField
            kind="secret"
            clientId={clientId}
            fieldKey={f.key}
            draftValue={(draft[f.key] as string | null | undefined) ?? ''}
            secretSaved={Boolean(f.secret_saved)}
            disabled={disabled}
            maxLength={f.max_length}
            revealedValue={revealedSecretValues[f.key] ?? null}
            revealBusy={Boolean(revealSecretBusy[f.key])}
            onDraft={(next) =>
              setDraft((d) => {
                const nextDraft = { ...d, [f.key]: next };
                delete nextDraft[clientSoftwareSecretClearKey(f.key)];
                return nextDraft;
              })
            }
            onReveal={() => void revealStoredSecret(f.key)}
            onHideReveal={() =>
              setRevealedSecretValues((s) => {
                const next = { ...s };
                delete next[f.key];
                return next;
              })
            }
            onCopy={(value) => copySecretValue(value)}
            onClear={() =>
              setDraft((d) => ({
                ...d,
                [f.key]: '',
                [clientSoftwareSecretClearKey(f.key)]: true,
              }))
            }
          />
        </div>
      );
    }
    return (
      <div className={`client-field${isUsername ? ' nx-co-software-username-field' : ''}`} key={withKey ? f.key : undefined}>
        <div className="client-field-label">{fieldLbl(f)}</div>
        <div className="client-field-box">
          {isUsername ? (
            <ClientSoftwareCredentialField
              kind="username"
              clientId={clientId}
              fieldKey={f.key}
              value={(draft[f.key] as string | null | undefined) ?? ''}
              disabled={disabled}
              maxLength={f.max_length}
              onValue={(next) => setDraft((d) => ({ ...d, [f.key]: next }))}
            />
          ) : (
            <>
              <input
                type="text"
                value={(draft[f.key] as string | null | undefined) ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                disabled={disabled}
                placeholder={f.placeholder}
                maxLength={f.max_length}
                autoComplete="off"
                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
              />
              {SOFTWARE_OPEN_LINK_KEYS.has(f.key)
                ? (() => {
                    const href = safeExternalHttpUrl(String(draft[f.key] ?? f.href ?? ''));
                    if (!href) return null;
                    const openLabel = t('clientOperations.accounting.openSoftware');
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="nx-co-software-open-link"
                        title={openLabel}
                        aria-label={openLabel}
                      >
                        <SoftwareExternalLinkIcon />
                      </a>
                    );
                  })()
                : null}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderExpenseManagementModalField = (f: FieldSchema): ReactNode => {
    if (!modal) return null;
    const disabled = !f.editable || !modal.can_edit || modalSaving;

    if (f.type === 'text' || f.type === 'secure_text') {
      return renderAccountingTextOrSecretField(
        f,
        disabled,
        false,
        (EXPENSE_MANAGEMENT_MODAL_LEFT_KEYS as readonly string[]).includes(f.key),
      );
    }

    if (f.type === 'textarea') {
      return (
        <div className="client-field client-field-full">
          <div className="client-field-label">{fieldLbl(f)}</div>
          <textarea
            value={(draft[f.key] as string | null | undefined) ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
            disabled={disabled}
            maxLength={f.max_length}
            rows={4}
            style={{ width: '100%', border: '1px solid #dbe3ee', borderRadius: 10, padding: 10 }}
          />
        </div>
      );
    }

    if (f.type === 'enum_single') {
      return (
        <div className="client-field">
          <div className="client-field-label">{fieldLbl(f)}</div>
          <div className="client-field-box">
            <select
              dir={editorDir}
              value={(draft[f.key] as string | null | undefined) ?? ''}
              onChange={(e) => {
                const next = e.target.value ? e.target.value : null;
                setDraft((d) => {
                  const merged = { ...d, [f.key]: next };
                  if (f.key === 'expense_delivery_method') {
                    void (async () => {
                      try {
                        const out = await apiJson<{ field_visibility: Record<string, boolean> }>(
                          moduleClientOperationsAccountingSettingsModalVisibility(clientId, 'expense_management'),
                          { method: 'POST', body: JSON.stringify(merged) }
                        );
                        setFieldVisibility(out.field_visibility);
                      } catch {
                        /* keep map */
                      }
                    })();
                  }
                  return merged;
                });
              }}
              disabled={disabled}
              style={{
                border: 'none',
                background: 'transparent',
                width: '100%',
                outline: 'none',
                font: 'inherit',
                appearance: 'none',
              }}
            >
              <option value="">{t('clientOperations.choose')}</option>
              {(f.options ?? []).map((o) => (
                <option key={String(o.value)} value={String(o.value)}>
                  {optLbl(o)}
                </option>
              ))}
            </select>
          </div>
        </div>
      );
    }

    if (f.type === 'enum_multi') {
      const raw = draft[f.key];
      const selected = Array.isArray(raw) ? (raw as unknown[]).map(String) : [];
      return (
        <div className="client-field client-field-full">
          <div className="client-field-label">{fieldLbl(f)}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {(f.options ?? []).map((o) => {
              const checked = selected.includes(String(o.value));
              return (
                <label key={String(o.value)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(String(o.value));
                      else next.delete(String(o.value));
                      setDraft((d) => ({ ...d, [f.key]: Array.from(next) }));
                    }}
                  />
                  <span>{optLbl(o)}</span>
                </label>
              );
            })}
          </div>
        </div>
      );
    }

    if (f.type === 'boolean') {
      const raw = draft[f.key];
      let sel = '';
      if (raw === true || raw === 'true') sel = 'true';
      else if (raw === false || raw === 'false') sel = 'false';
      return (
        <div className="client-field">
          <div className="client-field-label">{fieldLbl(f)}</div>
          <div className="client-field-box">
            <select
              dir={editorDir}
              value={sel}
              onChange={(e) => {
                const v = e.target.value;
                setDraft((d) => ({
                  ...d,
                  [f.key]: v === '' ? null : v === 'true',
                }));
              }}
              disabled={disabled}
              style={{
                border: 'none',
                background: 'transparent',
                width: '100%',
                outline: 'none',
                font: 'inherit',
                appearance: 'none',
              }}
            >
              <option value="">{t('clientOperations.choose')}</option>
              <option value="true">{t('clientOperations.yes')}</option>
              <option value="false">{t('clientOperations.no')}</option>
            </select>
          </div>
        </div>
      );
    }

    return null;
  };

  if (loading) return <div className="nx-accounting-section-root">{t('clientOperations.loading')}</div>;
  if (!tab && initialAccountingTab === null) {
    return (
      <div className="nx-accounting-section-root" style={{ color: '#6b7280', fontWeight: 600 }}>
        {t('clientOperations.accounting.noPermission')}
      </div>
    );
  }

  return (
    <div className="nx-accounting-section-root">
      {error ? (
        <div
          className="nx-accounting-tab-error-banner"
          role="alert"
          style={{
            marginBottom: 12,
            padding: '10px 12px',
            borderRadius: 8,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontWeight: 600,
            fontSize: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ flex: '1 1 12rem' }}>{error}</span>
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
            onClick={() => setError('')}
          >
            {t('clientOperations.close')}
          </button>
        </div>
      ) : null}
      <div className="nx-accounting-cards-grid">
        {blocks.map((b) => (
          <div key={b.block_key} className="nx-ws-accounting-card" data-block-key={b.block_key}>
            <div className="nx-ws-accounting-card__head">
              <h3 className="nx-ws-accounting-card__title">{blockLbl(b)}</h3>
              {b.block_key !== 'vehicles' && b.can_edit ? (
                <button
                  type="button"
                  className="nx-taxes-section-edit-btn"
                  onClick={() => void openModal(b)}
                  aria-label={fillI18n(t('clientOperations.accounting.editBlock'), { label: blockLbl(b) })}
                  title={fillI18n(t('clientOperations.accounting.editBlock'), { label: blockLbl(b) })}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                  </svg>
                </button>
              ) : null}
            </div>
            {b.block_key === 'expense_management' && b.expense_management_zones ? (
              <ExpenseManagementZonesPanel zones={b.expense_management_zones} />
            ) : b.excel_grid && b.block_key !== 'vehicles' ? (
              <div className="nx-income-excel">
                <div className="nx-income-excel-header-row">
                  <div className="nx-income-excel-header-cell">{gridHeader(b.excel_grid, 0)}</div>
                  <div className="nx-income-excel-header-cell">{gridHeader(b.excel_grid, 1)}</div>
                </div>
                <div className="nx-income-excel-body">
                  <div className="nx-income-table nx-income-table-stretch">
                    {b.excel_grid.rows.map((r, idx) => (
                      <div key={`em-l-${idx}`} className="nx-income-table-row nx-income-table-row-split">
                        <span>{excelCellLabel(t, r.left)}</span>
                        <ExcelGridCellValue cell={r.left} />
                      </div>
                    ))}
                  </div>
                  <div className="nx-income-table nx-income-table-stretch">
                    {b.excel_grid.rows.map((r, idx) => (
                      <div key={`em-r-${idx}`} className="nx-income-table-row nx-income-table-row-split">
                        <span>{excelCellLabel(t, r.right)}</span>
                        <ExcelGridCellValue cell={r.right} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : b.block_key === 'income' ? (
              <div className="nx-em-two-col">
                <div className="nx-em-col nx-em-col-access">
                  <div className="nx-income-table">
                    <div className="nx-fe-fixed-exp-colhead">{t('clientOperations.accounting.headings.incomeSystem')}</div>
                    {(b.summary_items ?? []).map((it, idx) => (
                      <div key={`income-right-${idx}`} className="nx-income-table-row nx-income-table-row-split">
                        <span>{localizeSystemLabel(t, it.label_key, it.label)}</span>
                        <AccountingSummaryItemValue it={it} />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="nx-em-col nx-em-col-ops">
                  <div className="nx-income-table">
                    <div className="nx-fe-fixed-exp-colhead">{t('clientOperations.accounting.headings.additionalIncome')}</div>
                    {accountingSummaryPrimaryDisplayRows(t, b).length > 0
                      ? accountingSummaryPrimaryDisplayRows(t, b).map((row, idx) => (
                          <div key={`income-left-${idx}`} className="nx-income-table-row">
                            <span>{row}</span>
                          </div>
                        ))
                      : (
                          <div className="nx-income-table-row">
                            <span>{t('clientOperations.accounting.notSet')}</span>
                          </div>
                        )}
                  </div>
                </div>
              </div>
            ) : b.block_key === 'expenses' ? (
              <div className="nx-em-two-col">
                <div className="nx-em-col nx-em-col-access">
                  <div className="nx-income-table">
                    <div className="nx-fe-fixed-exp-colhead">{t('clientOperations.accounting.headings.monthlyAmounts')}</div>
                    {accountingSummaryPrimaryDisplayRows(t, b).length > 0
                      ? accountingSummaryPrimaryDisplayRows(t, b).map((row, idx) => (
                          <div key={`exp-amt-${idx}`} className="nx-income-table-row">
                            <span>{row}</span>
                          </div>
                        ))
                      : (
                          <div className="nx-income-table-row">
                            <span>{t('clientOperations.accounting.notSet')}</span>
                          </div>
                        )}
                  </div>
                </div>
                <div className="nx-em-col nx-em-col-ops">
                  <div className="nx-income-table">
                    <div className="nx-fe-fixed-exp-colhead">{t('clientOperations.accounting.headings.recognizedExpensePercent')}</div>
                    {b.summary_secondary_empty_message != null ? (
                      <div className="nx-income-table-row">
                        <span>{t('clientOperations.accounting.notSet')}</span>
                      </div>
                    ) : (
                      (b.summary_items ?? []).map((it, idx) => (
                        <div key={`exp-pct-${idx}`} className="nx-income-table-row nx-income-table-row-split">
                          <span>{localizeSystemLabel(t, it.label_key, it.label)}</span>
                          <span>{it.value || '—'}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : b.block_key === 'vehicles' ? (
              <>
                {(() => {
                  const vehiclesFleetRows =
                    b.has_vehicles &&
                    b.excel_grid &&
                    (b.vehicle_items?.length ?? 0) > 0 &&
                    (b.excel_grid.rows?.length ?? 0) > 0;
                  const vehiclesEmptyFleetShell =
                    b.has_vehicles &&
                    b.excel_grid &&
                    (b.vehicle_items?.length ?? 0) === 0;
                  return (
                    <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 8 }}>
                  {b.vehicles_yes_no ? (
                    <div role="radiogroup" aria-label={localizeSystemLabel(t, b.vehicles_yes_no.label_key, b.vehicles_yes_no.label)}>
                      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                        {localizeSystemLabel(t, b.vehicles_yes_no.label_key, b.vehicles_yes_no.label)}
                      </div>
                      {(() => {
                        const yesNoVal = b.vehicles_yes_no!.value;
                        const disabled = !b.can_edit || vehiclesYesNoBusy;
                        return (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
                            {b.vehicles_yes_no!.options.map((o) => (
                              <label
                                key={o.value}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  cursor: disabled ? 'default' : 'pointer',
                                  opacity: vehiclesYesNoBusy ? 0.75 : 1,
                                }}
                              >
                                <input
                                  type="radio"
                                  name={`vehicles-yesno-${b.version}`}
                                  value={o.value}
                                  checked={yesNoVal === o.value}
                                  disabled={disabled}
                                  onChange={() => {
                                    if (disabled) return;
                                    if (yesNoVal === o.value) return;
                                    if (o.value === 'yes') void patchHasVehicles(true);
                                    else void patchHasVehicles(false);
                                  }}
                                />
                                <span>{optLbl(o)}</span>
                              </label>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  ) : null}
                  {b.can_edit ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {(b.vehicle_block_actions ?? [])
                        .filter((a) => a.enabled && a.action_key === 'add_vehicle')
                        .map((a) => (
                          <button
                            key={a.action_key}
                            type="button"
                            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                            onClick={() => void openVehicleItemModal(null)}
                          >
                            {localizeSystemLabel(t, a.label_key, a.label)}
                          </button>
                        ))}
                    </div>
                  ) : null}
                </div>

                {(b.vehicle_items?.length ?? 0) > 0 ? (
                  <div className="nx-accounting-card-summary" style={{ marginBottom: 8 }}>
                    {fillI18n(t('clientOperations.accounting.vehicleCount'), { n: b.vehicle_items?.length ?? 0 })}
                  </div>
                ) : null}

                {vehiclesFleetRows
                  ? (b.vehicle_items ?? []).map((it, vIdx) => {
                      const secRows = b.excel_grid!.rows.slice(vIdx * 2, vIdx * 2 + 2);
                      if (secRows.length === 0) return null;
                      const r0 = secRows[0];
                      const plateRaw = r0?.left?.visible ? String(r0.left.value ?? '').trim() : '';
                      const sectionTitle =
                        plateRaw && plateRaw !== '—'
                          ? fillI18n(t('clientOperations.quickProfile.vehicle'), { plate: plateRaw })
                          : fillI18n(t('clientOperations.accounting.vehicleN'), { n: vIdx + 1 });
                      return (
                        <div key={it.vehicle_id} className="nx-vehicle-fleet-section">
                          <div className="nx-vehicle-fleet-section-head">
                            <span className="nx-vehicle-fleet-section-title">{sectionTitle}</span>
                            {it.edit_action?.enabled ? (
                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  gap: 8,
                                  alignItems: 'center',
                                }}
                              >
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                  onClick={() => void openVehicleItemModal(it.vehicle_id)}
                                >
                                  {localizeSystemLabel(t, it.edit_action.label_key, it.edit_action.label)}
                                </button>
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-danger-ghost nx-btn-taxes-compact"
                                  disabled={vehicleDeleteBusy}
                                  onClick={() => void requestDeleteVehicleItem(it.vehicle_id, plateRaw)}
                                >
                                  {t('clientOperations.delete')}
                                </button>
                              </div>
                            ) : null}
                          </div>
                          {/* אותה פריסת שני טורים כמו הכנסות / הוצאות קבועות — nx-em-two-col + מרווחים */}
                          <div className="nx-em-two-col" style={{ marginTop: 0 }}>
                            <div className="nx-em-col nx-em-col-access">
                              <div className="nx-income-table">
                                <div className="nx-fe-fixed-exp-colhead">{gridHeader(b.excel_grid!, 0)}</div>
                                {secRows.map((r, rowIdx) => (
                                  <div
                                    key={`veh-${it.vehicle_id}-l-${rowIdx}`}
                                    className="nx-income-table-row nx-income-table-row-split"
                                  >
                                    <span>{excelCellLabel(t, r.left)}</span>
                                    <ExcelGridCellValue cell={r.left} />
                                  </div>
                                ))}
                              </div>
                            </div>
                            <div className="nx-em-col nx-em-col-ops">
                              <div className="nx-income-table">
                                <div className="nx-fe-fixed-exp-colhead">{gridHeader(b.excel_grid!, 1)}</div>
                                {secRows.map((r, rowIdx) => (
                                  <div
                                    key={`veh-${it.vehicle_id}-r-${rowIdx}`}
                                    className="nx-income-table-row nx-income-table-row-split"
                                  >
                                    <span>{excelCellLabel(t, r.right)}</span>
                                    <ExcelGridCellValue cell={r.right} />
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  : vehiclesEmptyFleetShell && b.excel_grid ? (
                      <div className="nx-ws-accounting-empty-fleet" role="status">
                        <div className="nx-fe-fixed-exp-colhead">{gridHeader(b.excel_grid, 0)}</div>
                        <p className="nx-ws-accounting-empty-fleet__message">
                          {t('clientOperations.accounting.noVehicles')}
                        </p>
                      </div>
                    ) : null}
                    </>
                  );
                })()}
              </>
            ) : (
              <>
                <div className="nx-accounting-card-summary">{b.summary_text}</div>
                {b.summary_items?.length ? (
                  <div className="nx-accounting-card-items">
                    {(b.summary_items ?? []).map((it, idx) => (
                      <div key={`${b.block_key}-${idx}`} className="nx-accounting-card-item">
                        <span>{it.label}</span>
                        {it.value ? <span>{it.value}</span> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ))}
      </div>

      {modalOpen ? (
        <div className="nx-modal-overlay" style={{ zIndex: 10000 }} role="presentation" dir={editorDir}>
          <div
            className="nx-modal nx-accounting-editor-modal"
            dir={editorDir}
            style={{
              maxWidth:
                modal?.block_key === 'expense_management' || modal?.block_key === 'income' ? 880 : 760,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <ClientSoftwareCredentialAutofillTrap />
            <div className="nx-modal-header">
              <h3 className="nx-modal-title">{modalTitle}</h3>
              <WorkspaceNestedDialogClose
                disabled={modalSaving}
                onClick={() => {
                  setModalOpen(false);
                  setModal(null);
                  setRevealedSecretValues({});
                  setRevealSecretBusy({});
                }}
              />
            </div>
            <div className="nx-modal-body">
              {modalLoading && !modal ? (
                <div style={{ minHeight: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280', fontWeight: 700 }}>
                  {t('clientOperations.loading')}
                </div>
              ) : modal ? (
                modal.block_key === 'expense_management' ? (
                  <div className="nx-em-modal-2col-wrap">
                    {(() => {
                      const visMerged = { ...visibilityFromModal(modal), ...(fieldVisibility ?? {}) };
                      const vf = modal.fields.filter((ff) => (visMerged[ff.key] ?? ff.visible) !== false);
                      const leftFs = EXPENSE_MANAGEMENT_MODAL_LEFT_KEYS.map((k) => vf.find((x) => x.key === k)).filter(
                        (x): x is FieldSchema => Boolean(x)
                      );
                      const coreRight = EXPENSE_MANAGEMENT_MODAL_RIGHT_KEYS.map((k) => vf.find((x) => x.key === k)).filter(
                        (x): x is FieldSchema => Boolean(x)
                      );
                      const customEm = vf.filter((f) => f.key.startsWith('em_cf_'));
                      const meta = modal.expense_management_modal_meta;
                      const canAddCustom = Boolean(
                        modal.can_edit && meta && meta.custom_field_count < meta.custom_field_capacity
                      );
                      return (
                        <>
                          <div className="nx-co-software-access-row">
                            {leftFs.map((ff) => (
                              <Fragment key={ff.key}>{renderExpenseManagementModalField(ff)}</Fragment>
                            ))}
                          </div>
                          <div className="nx-em-modal-2col">
                          <div className="nx-em-modal-col nx-em-modal-col-left">
                            {coreRight.map((ff) => (
                              <Fragment key={ff.key}>{renderExpenseManagementModalField(ff)}</Fragment>
                            ))}
                          </div>
                          <div className="nx-em-modal-col nx-em-modal-col-right">
                            {canAddCustom ? (
                              <div style={{ marginTop: 4 }}>
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                  onClick={() => {
                                    const cap =
                                      modal?.expense_management_modal_meta?.custom_field_options_max_count ??
                                      EM_ADD_OPTIONS_MAX_FALLBACK;
                                    setCustomFieldOwner('expense_management');
                                    setEmAddLabel('');
                                    setEmAddFieldType('');
                                    setEmAddOptionRowCount(1);
                                    setEmAddOptionRows(emptyEmOptionRows(cap));
                                    setEmAddFieldError('');
                                    setEmAddFieldOpen(true);
                                  }}
                                  disabled={modalSaving}
                                >
                                  + {t('clientOperations.accounting.addField')}
                                </button>
                              </div>
                            ) : null}
                            {customEm.map((ff) => (
                              <div key={ff.key}>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
                                  {modal.can_edit && !modalSaving ? (
                                    <button
                                      type="button"
                                      className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                      style={{ fontSize: 12, padding: '4px 10px' }}
                                      onClick={() => void deleteEmCustomField(ff.key)}
                                    >
                                      {t('clientOperations.delete')}
                                    </button>
                                  ) : null}
                                </div>
                                {renderExpenseManagementModalField(ff)}
                              </div>
                            ))}
                          </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : (
                <div className="client-profile-grid">
                  {modal.fields
                    .filter((f) => (fieldVisibility ?? visibilityFromModal(modal))[f.key] ?? f.visible)
                    .filter((f) =>
                      modal.block_key === 'income'
                        ? f.key !== 'income_management_notes' && !f.key.startsWith('inc_cf_')
                        : true,
                    )
                    .map((f, _idx, visibleFields) => {
                  const disabled = !f.editable || !modal.can_edit || modalSaving;
                  if (modal.block_key === 'income' && (INCOME_SOFTWARE_ACCESS_KEYS as readonly string[]).includes(f.key)) {
                    const firstVisible = INCOME_SOFTWARE_ACCESS_KEYS.find((key) =>
                      visibleFields.some((item) => item.key === key),
                    );
                    if (f.key !== firstVisible) return null;
                    return (
                      <div className="nx-co-software-access-row" key="income-software-access">
                        {INCOME_SOFTWARE_ACCESS_KEYS.map((key) => visibleFields.find((item) => item.key === key))
                          .filter((item): item is FieldSchema => Boolean(item))
                          .map((item) =>
                            renderAccountingTextOrSecretField(
                              item,
                              !item.editable || !modal.can_edit || modalSaving,
                              true,
                              true,
                            ),
                          )}
                      </div>
                    );
                  }
                  if (f.type === 'text' || f.type === 'secure_text') {
                    return renderAccountingTextOrSecretField(f, disabled, true);
                  }
                  if (f.type === 'textarea') {
                    return (
                      <div className="client-field client-field-full" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <textarea
                          value={(draft[f.key] as string | null | undefined) ?? ''}
                          onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                          disabled={disabled}
                          maxLength={f.max_length}
                          rows={3}
                          style={{ width: '100%', border: '1px solid #dbe3ee', borderRadius: 10, padding: 10 }}
                        />
                      </div>
                    );
                  }
                  if (f.type === 'enum_single') {
                    return (
                      <div className="client-field" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <div className="client-field-box">
                          <select
                            dir={editorDir}
                            value={(draft[f.key] as string | null | undefined) ?? ''}
                            onChange={(e) => {
                              const next = e.target.value ? e.target.value : null;
                              setDraft((d) => {
                                const merged = { ...d, [f.key]: next };
                                if (
                                  modal.block_key === 'expense_management' &&
                                  f.key === 'expense_delivery_method'
                                ) {
                                  void (async () => {
                                    try {
                                      const out = await apiJson<{ field_visibility: Record<string, boolean> }>(
                                        moduleClientOperationsAccountingSettingsModalVisibility(
                                          clientId,
                                          'expense_management'
                                        ),
                                        { method: 'POST', body: JSON.stringify(merged) }
                                      );
                                      setFieldVisibility(out.field_visibility);
                                    } catch {
                                      /* keep map */
                                    }
                                  })();
                                }
                                return merged;
                              });
                            }}
                            disabled={disabled}
                            style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit', appearance: 'none' }}
                          >
                            <option value="">{t('clientOperations.choose')}</option>
                            {(f.options ?? []).map((o) => (
                              <option key={String(o.value)} value={String(o.value)}>{optLbl(o)}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  }
                  if (f.type === 'boolean') {
                    return (
                      <div className="client-field" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <div className="client-field-box">
                          <select
                            value={Boolean(draft[f.key]) ? 'true' : 'false'}
                            onChange={(e) => {
                              const nextVal = e.target.value === 'true';
                              setDraft((d) => ({ ...d, [f.key]: nextVal }));
                            }}
                            disabled={disabled}
                            dir={editorDir}
                            style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit', appearance: 'none' }}
                          >
                            {(f.options ?? []).map((o) => (
                              <option key={String(o.value)} value={o.value ? 'true' : 'false'}>{optLbl(o)}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  }
                  if (f.type === 'integer' || f.type === 'numeric') {
                    return (
                      <div className="client-field" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <div className="client-field-box">
                          <input
                            type="number"
                            value={(draft[f.key] as number | null | undefined) ?? ''}
                            min={f.min}
                            max={f.max}
                            step={f.type === 'integer' ? 1 : 'any'}
                            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value === '' ? null : Number(e.target.value) }))}
                            disabled={disabled}
                            style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                          />
                        </div>
                      </div>
                    );
                  }
                  if (f.type === 'date') {
                    return (
                      <div className="client-field" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <div className="client-field-box">
                          <input
                            type="date"
                            value={
                              draft[f.key] != null && String(draft[f.key]).length
                                ? String(draft[f.key]).slice(0, 10)
                                : ''
                            }
                            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value || null }))}
                            disabled={disabled}
                            style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                          />
                        </div>
                      </div>
                    );
                  }
                  if (f.type === 'enum_multi') {
                    const value = draft[f.key];
                    if (f.key === 'expense_items' && Array.isArray(value)) {
                      return (
                        <div className="client-field client-field-full" key={f.key}>
                          <div className="client-field-label">{fieldLbl(f)}</div>
                          <div className="nx-expense-source-list">
                            {(value as Array<any>).map((it, idx) => {
                              const isAmount = it.value_kind === 'amount';
                              return (
                                <div
                                  key={`${it.expense_type_code}-${idx}`}
                                  className="nx-expense-source-row"
                                >
                                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                    <input
                                      type="checkbox"
                                      checked={Boolean(it.selected)}
                                      disabled={disabled}
                                      onChange={(e) => {
                                        const next = [...(value as Array<any>)];
                                        next[idx] = { ...next[idx], selected: e.target.checked };
                                        setDraft((d) => ({ ...d, [f.key]: next }));
                                      }}
                                    />
                                    <span>{localizeSystemLabel(t, it.expense_type_label_key, it.expense_type_label_he)}</span>
                                  </label>
                                  <div className="nx-expense-value-with-suffix" dir="ltr">
                                    {isAmount ? (
                                      <>
                                        <input
                                          type="number"
                                          min={0}
                                          step={0.01}
                                          disabled={disabled || !it.selected}
                                          value={it.monthly_amount_ils ?? ''}
                                          onChange={(e) => {
                                            const next = [...(value as Array<any>)];
                                            const raw = e.target.value;
                                            next[idx] = {
                                              ...next[idx],
                                              monthly_amount_ils: raw === '' ? null : Number(raw),
                                            };
                                            setDraft((d) => ({ ...d, [f.key]: next }));
                                          }}
                                          className="nx-expense-value-input"
                                        />
                                        <span className="nx-expense-suffix" aria-hidden>
                                          ₪
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <input
                                          type="number"
                                          min={0}
                                          max={100}
                                          step={1}
                                          disabled={disabled || !it.selected}
                                          value={it.business_percent ?? ''}
                                          onChange={(e) => {
                                            const next = [...(value as Array<any>)];
                                            const raw = e.target.value;
                                            next[idx] = {
                                              ...next[idx],
                                              business_percent: raw === '' ? null : Number(raw),
                                            };
                                            setDraft((d) => ({ ...d, [f.key]: next }));
                                          }}
                                          className="nx-expense-value-input"
                                        />
                                        <span className="nx-expense-suffix" aria-hidden>
                                          %
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }

                    if (f.key === 'income_source_items' && Array.isArray(value)) {
                      return (
                        <div className="client-field client-field-full" key={f.key}>
                          <div className="client-field-label">{fieldLbl(f)}</div>
                          <div className="nx-income-source-list">
                            {(value as Array<any>).map((it, idx) => (
                              <div key={`${it.source_code}-${idx}`} className="nx-income-source-block">
                                <div className="nx-income-source-row">
                                  <label className="nx-income-source-row__label">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(it.selected)}
                                      disabled={disabled}
                                      onChange={(e) => {
                                        void (async () => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = { ...next[idx], selected: e.target.checked };
                                          try {
                                            const out = await apiJson<{
                                              income_source_items: unknown[];
                                              field_visibility?: Record<string, boolean>;
                                            }>(moduleClientOperationsAccountingSettingsBlockNormalizeDraft(clientId, 'income'), {
                                              method: 'POST',
                                              body: JSON.stringify({ income_source_items: next }),
                                            });
                                            setDraft((d) => ({ ...d, [f.key]: out.income_source_items }));
                                            if (out.field_visibility) setFieldVisibility(out.field_visibility);
                                          } catch (err) {
                                            setModalError(err instanceof Error ? err.message : t('clientOperations.accounting.error'));
                                          }
                                        })();
                                      }}
                                    />
                                    <span>{localizeSystemLabel(t, it.source_label_key, it.source_label_he)}</span>
                                    {it.source_code === 'business' && it.selected ? (
                                      <span style={{ fontSize: 12, color: '#6b7280' }}>
                                        {[
                                          Array.isArray(it.additional_business_type_options)
                                            ? (() => {
                                                const found = (it.additional_business_type_options as Option[]).find(
                                                  (o) => String(o.value) === String(it.additional_business_type ?? '')
                                                );
                                                return found ? optLbl(found) : null;
                                              })()
                                            : null,
                                          it.additional_business_tax_id ? String(it.additional_business_tax_id) : null,
                                        ]
                                          .filter(Boolean)
                                          .join(' / ')}
                                      </span>
                                    ) : null}
                                    {it.source_code === 'salary' && it.selected ? (
                                      <span style={{ fontSize: 12, color: '#6b7280' }}>
                                        {[it.workplace_name ? String(it.workplace_name) : null, it.employment_scope ? String(it.employment_scope) : null]
                                          .filter(Boolean)
                                          .join(' / ')}
                                      </span>
                                    ) : null}
                                    {(it.source_code === 'allowance' || it.source_code === 'other') && it.selected ? (
                                      <span style={{ fontSize: 12, color: '#6b7280' }}>
                                        {it.source_details ? String(it.source_details) : ''}
                                      </span>
                                    ) : null}
                                  </label>
                                  <div className="client-field-box nx-income-source-row__amount">
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      disabled={disabled || !it.selected}
                                      value={it.monthly_amount ?? ''}
                                      placeholder={t('clientOperations.accounting.amount')}
                                      onChange={(e) => {
                                        const next = [...(value as Array<any>)];
                                        next[idx] = {
                                          ...next[idx],
                                          monthly_amount: e.target.value === '' ? null : Number(e.target.value),
                                        };
                                        setDraft((d) => ({ ...d, [f.key]: next }));
                                      }}
                                    />
                                  </div>
                                </div>

                                {it.source_code === 'business' && it.selected ? (
                                  <div className="nx-income-source-extras">
                                    <div className="client-field-box">
                                      <select
                                        dir={editorDir}
                                        disabled={disabled}
                                        value={it.additional_business_type ?? ''}
                                        onChange={(e) => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = {
                                            ...next[idx],
                                            additional_business_type: e.target.value || null,
                                          };
                                          setDraft((d) => ({ ...d, [f.key]: next }));
                                        }}
                                      >
                                        <option value="">{t('clientOperations.accounting.chooseAdditionalBusiness')}</option>
                                        {Array.isArray(it.additional_business_type_options)
                                          ? it.additional_business_type_options.map((o: any) => (
                                              <option key={String(o.value)} value={String(o.value)}>
                                                {String(o.label)}
                                              </option>
                                            ))
                                          : null}
                                      </select>
                                    </div>
                                    <div className="client-field-box">
                                      <input
                                        type="text"
                                        disabled={disabled}
                                        value={it.additional_business_tax_id ?? ''}
                                        placeholder={t('clientOperations.accounting.businessId')}
                                        onChange={(e) => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = {
                                            ...next[idx],
                                            additional_business_tax_id: e.target.value,
                                          };
                                          setDraft((d) => ({ ...d, [f.key]: next }));
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : null}

                                {it.source_code === 'salary' && it.selected ? (
                                  <div className="nx-income-source-extras">
                                    <div className="client-field-box">
                                      <input
                                        type="text"
                                        disabled={disabled}
                                        value={it.workplace_name ?? ''}
                                        placeholder={t('clientOperations.accounting.workplace')}
                                        onChange={(e) => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = {
                                            ...next[idx],
                                            workplace_name: e.target.value,
                                          };
                                          setDraft((d) => ({ ...d, [f.key]: next }));
                                        }}
                                      />
                                    </div>
                                    <div className="client-field-box">
                                      <input
                                        type="text"
                                        disabled={disabled}
                                        value={it.employment_scope ?? ''}
                                        placeholder={t('clientOperations.accounting.jobScope')}
                                        onChange={(e) => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = {
                                            ...next[idx],
                                            employment_scope: e.target.value,
                                          };
                                          setDraft((d) => ({ ...d, [f.key]: next }));
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : null}

                                {(it.source_code === 'allowance' || it.source_code === 'other') && it.selected ? (
                                  <div className="nx-income-source-extras">
                                    <div className="client-field-box">
                                      <input
                                        type="text"
                                        disabled={disabled}
                                        value={it.source_details ?? ''}
                                        placeholder={t('clientOperations.accounting.whichIncome')}
                                        onChange={(e) => {
                                          const next = [...(value as Array<any>)];
                                          next[idx] = {
                                            ...next[idx],
                                            source_details: e.target.value,
                                          };
                                          setDraft((d) => ({ ...d, [f.key]: next }));
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    const selected = Array.isArray(value) ? (value as Array<string | number>) : [];
                    return (
                      <div className="client-field client-field-full" key={f.key}>
                        <div className="client-field-label">{fieldLbl(f)}</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                          {(f.options ?? []).map((o) => {
                            const checked = selected.map(String).includes(String(o.value));
                            return (
                              <label key={String(o.value)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={disabled}
                                  onChange={(e) => {
                                    const next = new Set(selected.map(String));
                                    if (e.target.checked) next.add(String(o.value));
                                    else next.delete(String(o.value));
                                    setDraft((d) => ({ ...d, [f.key]: Array.from(next) }));
                                  }}
                                />
                                <span>{optLbl(o)}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }
                  return null;
                  })}
                  {modal.block_key === 'income'
                    ? (() => {
                        const visMerged = { ...visibilityFromModal(modal), ...(fieldVisibility ?? {}) };
                        const vf = modal.fields.filter((ff) => (visMerged[ff.key] ?? ff.visible) !== false);
                        const notesField = vf.find((x) => x.key === 'income_management_notes');
                        const customInc = vf.filter((x) => x.key.startsWith('inc_cf_'));
                        const meta = modal.income_modal_meta;
                        const canAddCustom = Boolean(
                          modal.can_edit && meta && meta.custom_field_count < meta.custom_field_capacity
                        );
                        return (
                          <div className="nx-income-extra-fields" style={{ gridColumn: '1 / -1' }}>
                            {canAddCustom ? (
                              <div style={{ marginTop: 4 }}>
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                  onClick={() => {
                                    const cap =
                                      modal.income_modal_meta?.custom_field_options_max_count ??
                                      EM_ADD_OPTIONS_MAX_FALLBACK;
                                    setCustomFieldOwner('income');
                                    setEmAddLabel('');
                                    setEmAddFieldType('');
                                    setEmAddOptionRowCount(1);
                                    setEmAddOptionRows(emptyEmOptionRows(cap));
                                    setEmAddFieldError('');
                                    setEmAddFieldOpen(true);
                                  }}
                                  disabled={modalSaving}
                                >
                                  + {t('clientOperations.accounting.addField')}
                                </button>
                              </div>
                            ) : null}
                            {notesField ? (
                              <Fragment key={notesField.key}>
                                {renderExpenseManagementModalField(notesField)}
                              </Fragment>
                            ) : null}
                            {customInc.map((ff) => (
                              <div key={ff.key}>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
                                  {modal.can_edit && !modalSaving ? (
                                    <button
                                      type="button"
                                      className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                      style={{ fontSize: 12, padding: '4px 10px' }}
                                      onClick={() => void deleteEmCustomField(ff.key)}
                                    >
                                      {t('clientOperations.delete')}
                                    </button>
                                  ) : null}
                                </div>
                                {renderExpenseManagementModalField(ff)}
                              </div>
                            ))}
                          </div>
                        );
                      })()
                    : null}
                </div>
                )
              ) : null}
              {modalError ? <p style={{ color: '#b91c1c', fontWeight: 700 }}>{modalError}</p> : null}
            </div>
            <div className="nx-modal-footer">
              {modal?.can_edit ? (
                <button type="button" className="nx-btn nx-btn-primary" onClick={() => void saveModal()} disabled={modalSaving}>
                  {modalSaving ? t('clientOperations.saving') : t('clientOperations.save')}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {vehicleItemOpen ? (
        <div
          className="nx-modal-overlay"
          style={{ zIndex: 10001 }}
          role="presentation"
          dir={editorDir}
          onClick={() => setVehicleItemOpen(false)}
        >
          <div
            className="nx-modal nx-accounting-editor-modal"
            dir={editorDir}
            style={{ maxWidth: 720 }}
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nx-modal-header">
              <h3 className="nx-modal-title">
                {localizeSystemLabel(
                  t,
                  vehicleItemModal?.modal_label_key,
                  vehicleItemModal?.modal_label ?? t('clientOperations.accounting.addVehicle'),
                )}
              </h3>
              <WorkspaceNestedDialogClose onClick={() => setVehicleItemOpen(false)} />
            </div>
            <div className="nx-modal-body" style={{ flex: '0 1 auto' }}>
              {vehicleItemLoading && !vehicleItemModal ? (
                <div style={{ minHeight: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280', fontWeight: 700 }}>
                  {t('clientOperations.loading')}
                </div>
              ) : vehicleItemModal ? (
                <div className="client-profile-grid">
                  {(() => {
                    const vis = vehicleItemVis ?? vehicleItemModal.field_visibility;
                    const rows = vehicleItemModal.fields.filter((ff) => vis[ff.key] !== false);
                    let lastGl = '';
                    return rows.map((f) => {
                      const dis = !f.editable || !vehicleItemModal.can_edit;
                      const gl = f.group_label && f.group_label !== lastGl ? f.group_label : null;
                      if (gl) lastGl = f.group_label!;
                      const v = vehicleItemDraft[f.key];
                      const fieldWrap = (inner: ReactNode) => (
                        <Fragment key={f.key}>
                          {gl ? (
                            <div className="client-field client-field-full" style={{ gridColumn: '1 / -1' }}>
                              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 8 }}>{gl}</div>
                            </div>
                          ) : null}
                          {inner}
                        </Fragment>
                      );
                      if (f.type === 'text' || f.type === 'textarea') {
                        if (f.type === 'textarea') {
                          return fieldWrap(
                            <div className="client-field client-field-full">
                              <div className="client-field-label">{fieldLbl(f)}</div>
                              <textarea
                                value={(v as string | null | undefined) ?? ''}
                                disabled={dis}
                                maxLength={f.max_length}
                                rows={3}
                                onChange={(e) => patchVehicleItemDraft({ [f.key]: e.target.value || null })}
                                style={{ width: '100%', border: '1px solid #dbe3ee', borderRadius: 10, padding: 10 }}
                              />
                            </div>
                          );
                        }
                        return fieldWrap(
                          <div className="client-field">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div className="client-field-box">
                              <input
                                type="text"
                                value={(v as string | null | undefined) ?? ''}
                                disabled={dis}
                                maxLength={f.max_length}
                                placeholder={f.placeholder}
                                onChange={(e) => patchVehicleItemDraft({ [f.key]: e.target.value || null })}
                                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                              />
                            </div>
                          </div>
                        );
                      }
                      if (f.type === 'enum_single') {
                        if (f.display_as === 'radio') {
                          return fieldWrap(
                            <div className="client-field client-field-full">
                              <div className="client-field-label">{fieldLbl(f)}</div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }} role="radiogroup" aria-label={fieldLbl(f)}>
                                {(f.options ?? []).map((o) => (
                                  <label key={String(o.value)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <input
                                      type="radio"
                                      name={`vi-${f.key}`}
                                      checked={String(v ?? '') === String(o.value)}
                                      disabled={dis}
                                      onChange={() => patchVehicleItemDraft({ [f.key]: o.value })}
                                    />
                                    <span>{optLbl(o)}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          );
                        }
                        return fieldWrap(
                          <div className="client-field">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div className="client-field-box">
                              <select
                                dir={editorDir}
                                value={(v as string | null | undefined) ?? ''}
                                disabled={dis}
                                onChange={(e) =>
                                  patchVehicleItemDraft({ [f.key]: e.target.value ? e.target.value : null })
                                }
                                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                              >
                                <option value="">{t('clientOperations.choose')}</option>
                                {(f.options ?? []).map((o) => (
                                  <option key={String(o.value)} value={String(o.value)}>
                                    {optLbl(o)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      }
                      if (f.type === 'boolean') {
                        return fieldWrap(
                          <div className="client-field">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div className="client-field-box">
                              <select
                                dir={editorDir}
                                value={Boolean(v) ? 'true' : 'false'}
                                disabled={dis}
                                onChange={(e) => patchVehicleItemDraft({ [f.key]: e.target.value === 'true' })}
                                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                              >
                                {(f.options ?? []).map((o) => (
                                  <option key={String(o.value)} value={o.value ? 'true' : 'false'}>
                                    {optLbl(o)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      }
                      if (f.type === 'integer' || f.type === 'numeric') {
                        return fieldWrap(
                          <div className="client-field">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div className="client-field-box">
                              <input
                                type="number"
                                value={(v as number | null | undefined) ?? ''}
                                min={f.min}
                                max={f.max}
                                step={f.type === 'integer' ? 1 : 'any'}
                                disabled={dis}
                                onChange={(e) =>
                                  patchVehicleItemDraft({
                                    [f.key]: e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                              />
                            </div>
                          </div>
                        );
                      }
                      if (f.type === 'date') {
                        return fieldWrap(
                          <div className="client-field">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div className="client-field-box">
                              <input
                                type="date"
                                value={v != null && String(v).length ? String(v).slice(0, 10) : ''}
                                disabled={dis}
                                onChange={(e) => patchVehicleItemDraft({ [f.key]: e.target.value || null })}
                                style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', font: 'inherit' }}
                              />
                            </div>
                          </div>
                        );
                      }
                      if (f.type === 'vehicle_file') {
                        const nameKey = vehicleFileDisplayNameKey(f.key);
                        const assetId =
                          v != null && String(v).trim() !== '' ? String(v) : null;
                        const displayName =
                          (vehicleItemDraft[nameKey] as string | null | undefined) ?? null;
                        return fieldWrap(
                          <div className="client-field client-field-full">
                            <div className="client-field-label">{fieldLbl(f)}</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                              <span style={{ fontSize: 13 }}>{displayName || '—'}</span>
                              {assetId && !dis ? (
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                  onClick={async () => {
                                    setVehicleItemError('');
                                    try {
                                      const { url } = await apiJson<{ url: string }>(
                                        moduleClientOperationsAccountingVehicleFleetFileOpen(clientId, assetId)
                                      );
                                      window.open(url, '_blank', 'noopener,noreferrer');
                                    } catch (err) {
                                      setVehicleItemError(userFacingApiMessage(err));
                                    }
                                  }}
                                >
                                  {t('clientOperations.accounting.open')}
                                </button>
                              ) : null}
                              {!dis ? (
                                <>
                                  <input
                                    type="file"
                                    id={`vf-file-${f.key}`}
                                    style={{ display: 'none' }}
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!file) return;
                                      setVehicleFileUploadKey(f.key);
                                      setVehicleItemError('');
                                      try {
                                        const file_base64 = await fileToBase64(file);
                                        const data = await apiJson<VehicleFleetUploadApiResponse>(
                                          moduleClientOperationsAccountingVehicleFleetUpload(clientId),
                                          {
                                            method: 'POST',
                                            body: JSON.stringify({
                                              file_name: file.name,
                                              mime_type: file.type || null,
                                              file_base64,
                                            }),
                                          }
                                        );
                                        patchVehicleItemDraft({
                                          [f.key]: data.file_asset_id,
                                          [nameKey]: data.file_name,
                                        });
                                        setTab(data.client_operations_case.accounting_settings_tab ?? null);
                                        onAccountingCaseUpdated(data.client_operations_case);
                                      } catch (err) {
                                        setVehicleItemError(userFacingApiMessage(err));
                                      } finally {
                                        setVehicleFileUploadKey(null);
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                                    disabled={vehicleFileUploadKey === f.key}
                                    onClick={() => document.getElementById(`vf-file-${f.key}`)?.click()}
                                  >
                                    {vehicleFileUploadKey === f.key
                                      ? t('clientOperations.accounting.uploading')
                                      : t('clientOperations.accounting.uploadFile')}
                                  </button>
                                </>
                              ) : null}
                            </div>
                          </div>
                        );
                      }
                      return fieldWrap(
                        <div className="client-field client-field-full" key={f.key}>
                          <div className="client-field-label">{fieldLbl(f)}</div>
                          <div style={{ fontSize: 12, color: '#9ca3af' }}>
                            {t('clientOperations.accounting.unsupportedField')}: {f.type}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              ) : null}
              {vehicleItemError ? <p style={{ color: '#b91c1c', fontWeight: 700 }}>{vehicleItemError}</p> : null}
            </div>
            <div className="nx-modal-footer nx-tax-nested-modal-footer" style={{ justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
              {vehicleItemModal?.can_edit ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-primary nx-btn-taxes-compact"
                  style={{ minWidth: 96 }}
                  onClick={() => void saveVehicleItem()}
                >
                  {t('clientOperations.save')}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {emAddFieldOpen ? (
        <div
          className="nx-modal-overlay"
          style={{ zIndex: 10001 }}
          role="presentation"
          onClick={() => {
            if (emAddSaving) return;
            setEmAddFieldOpen(false);
            setEmAddFieldError('');
          }}
        >
          <div
            className="nx-modal nx-accounting-editor-modal"
            dir={editorDir}
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nx-modal-header">
              <h3 className="nx-modal-title">{t('clientOperations.accounting.addField')}</h3>
              <WorkspaceNestedDialogClose
                disabled={emAddSaving}
                onClick={() => {
                  setEmAddFieldOpen(false);
                  setEmAddFieldError('');
                }}
              />
            </div>
            <div
              className="nx-modal-body"
              style={{ maxHeight: 'min(72vh, 560px)', overflowY: 'auto' }}
            >
              <div className="client-field">
                <div className="client-field-label">{t('clientOperations.accounting.fieldName')}</div>
                <input
                  type="text"
                  value={emAddLabel}
                  onChange={(e) => {
                    setEmAddLabel(e.target.value);
                    setEmAddFieldError('');
                  }}
                  maxLength={80}
                  disabled={emAddSaving}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #dbe3ee', font: 'inherit' }}
                />
              </div>
              <div className="client-field" style={{ marginTop: 12 }}>
                <div className="client-field-label">{t('clientOperations.accounting.fieldType')}</div>
                <select
                  dir={editorDir}
                  value={emAddFieldType}
                  onChange={(e) => {
                    const v = e.target.value;
                    setEmAddFieldType(v);
                    setEmAddFieldError('');
                    if (expenseMgmtAddFieldNeedsOptions(v)) {
                      const cap =
                        overlayCustomMeta?.custom_field_options_max_count ??
                        EM_ADD_OPTIONS_MAX_FALLBACK;
                      setEmAddOptionRowCount(1);
                      setEmAddOptionRows(emptyEmOptionRows(cap));
                    }
                  }}
                  disabled={emAddSaving}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #dbe3ee', font: 'inherit' }}
                >
                  <option value="">
                    {localizeSystemLabel(
                      t,
                      overlayCustomMeta?.custom_field_type_placeholder_key ?? 'clientOperations.choose',
                      overlayCustomMeta?.custom_field_type_placeholder_he ?? '',
                    )}
                  </option>
                  {(overlayCustomMeta?.custom_field_type_options ?? []).map((o) => (
                    <option key={String(o.value)} value={String(o.value)}>
                      {optLbl(o)}
                    </option>
                  ))}
                </select>
              </div>
              {(() => {
                const req =
                  overlayCustomMeta?.custom_field_types_requiring_options ?? [
                    ...EM_ADD_FIELD_TYPES_NEED_OPTIONS,
                  ];
                const showOptions =
                  expenseMgmtAddFieldNeedsOptions(emAddFieldType) ||
                  (emAddFieldType ? req.includes(emAddFieldType) : false);
                const optCap =
                  overlayCustomMeta?.custom_field_options_max_count ?? EM_ADD_OPTIONS_MAX_FALLBACK;
                const countLbl = localizeSystemLabel(
                  t,
                  overlayCustomMeta?.custom_field_options_count_label_key ??
                    'clientOperations.accounting.optionsCount',
                  overlayCustomMeta?.custom_field_options_count_label_he ?? '',
                );
                const rowLbl = localizeSystemLabel(
                  t,
                  overlayCustomMeta?.custom_field_option_value_label_key ??
                    'clientOperations.accounting.optionName',
                  overlayCustomMeta?.custom_field_option_value_label_he ?? '',
                );
                const n = Math.min(Math.max(1, emAddOptionRowCount), optCap);
                return showOptions ? (
                  <div style={{ marginTop: 12 }}>
                    <div className="client-field">
                      <div className="client-field-label">{countLbl}</div>
                      <select
                        dir={editorDir}
                        value={n}
                        onChange={(e) => {
                          const nextN = Number(e.target.value);
                          setEmAddOptionRowCount(nextN);
                          setEmAddFieldError('');
                          setEmAddOptionRows((prev) => {
                            const base =
                              prev.length === optCap
                                ? [...prev]
                                : emptyEmOptionRows(optCap).map((_, j) => prev[j] ?? '');
                            for (let j = nextN; j < optCap; j++) base[j] = '';
                            return base;
                          });
                        }}
                        disabled={emAddSaving}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid #dbe3ee',
                          font: 'inherit',
                        }}
                      >
                        {Array.from({ length: optCap }, (_, i) => i + 1).map((num) => (
                          <option key={num} value={num}>
                            {num}
                          </option>
                        ))}
                      </select>
                    </div>
                    {Array.from({ length: n }, (_, i) => (
                      <div className="client-field" key={i} style={{ marginTop: 10 }}>
                        <div className="client-field-label">
                          {rowLbl} {i + 1}
                        </div>
                        <input
                          type="text"
                          value={emAddOptionRows[i] ?? ''}
                          onChange={(e) => {
                            const v = e.target.value;
                            setEmAddOptionRows((prev) => {
                              const base =
                                prev.length === optCap
                                  ? [...prev]
                                  : emptyEmOptionRows(optCap).map((_, j) => prev[j] ?? '');
                              base[i] = v;
                              return base;
                            });
                            setEmAddFieldError('');
                          }}
                          maxLength={200}
                          disabled={emAddSaving}
                          style={{
                            width: '100%',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: '1px solid #dbe3ee',
                            font: 'inherit',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                ) : null;
              })()}
              {emAddFieldError ? (
                <p style={{ color: '#b91c1c', fontWeight: 700, marginTop: 12, marginBottom: 0 }}>{emAddFieldError}</p>
              ) : null}
              {(() => {
                if (emAddSaving || !emAddFieldType || !expenseMgmtAddFieldNeedsOptions(emAddFieldType)) return null;
                const optCap =
                  overlayCustomMeta?.custom_field_options_max_count ?? EM_ADD_OPTIONS_MAX_FALLBACK;
                const n = Math.min(Math.max(1, emAddOptionRowCount), optCap);
                const parts = emAddOptionRows.slice(0, n).map((s) => String(s).trim());
                const incomplete = parts.some((p) => !p);
                return incomplete ? (
                  <p style={{ color: '#6b7280', fontWeight: 600, fontSize: 13, marginTop: 10, marginBottom: 0 }}>
                    {fillI18n(t('clientOperations.accounting.fillAllOptionNames'), { n })}
                  </p>
                ) : null;
              })()}
              {!emAddSaving && emAddFieldType && !emAddLabel.trim() ? (
                <p style={{ color: '#6b7280', fontWeight: 600, fontSize: 13, marginTop: 8, marginBottom: 0 }}>
                  {t('clientOperations.accounting.needFieldName')}
                </p>
              ) : null}
            </div>
            <div className="nx-modal-footer nx-tax-nested-modal-footer" style={{ justifyContent: 'center', gap: 10 }}>
              <button
                type="button"
                className="nx-btn nx-btn-primary nx-btn-taxes-compact"
                onClick={() => void submitEmAddField()}
                disabled={(() => {
                  if (emAddSaving || !emAddLabel.trim() || !emAddFieldType) return true;
                  const req =
                    overlayCustomMeta?.custom_field_types_requiring_options ?? [
                      ...EM_ADD_FIELD_TYPES_NEED_OPTIONS,
                    ];
                  const needOpts =
                    expenseMgmtAddFieldNeedsOptions(emAddFieldType) ||
                    (emAddFieldType ? req.includes(emAddFieldType) : false);
                  if (!needOpts) return false;
                  const optCap =
                    overlayCustomMeta?.custom_field_options_max_count ?? EM_ADD_OPTIONS_MAX_FALLBACK;
                  const n = Math.min(Math.max(1, emAddOptionRowCount), optCap);
                  const parts = emAddOptionRows.slice(0, n).map((s) => String(s).trim());
                  return parts.length !== n || parts.some((p) => !p);
                })()}
                style={{ minWidth: 96 }}
              >
                {emAddSaving ? t('clientOperations.saving') : t('clientOperations.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modalError && !modalOpen ? <p style={{ color: '#b91c1c', marginTop: 8 }}>{modalError}</p> : null}

      {confirmDlg ? (
        <ClientOperationsConfirmDialog
          title={confirmDlg.message}
          confirmLabel={t('clientOperations.confirmAction')}
          cancelLabel={t('clientOperations.cancel')}
          busy={vehicleDeleteBusy || modalSaving}
          danger
          onClose={() => setConfirmDlg(null)}
          onConfirm={() => {
            const next = confirmDlg;
            setConfirmDlg(null);
            if (next.kind === 'vehicle') void executeDeleteVehicleItem(next.vehicleId);
            else void executeDeleteEmCustomField(next.fieldKey);
          }}
        />
      ) : null}
    </div>
  );
}

