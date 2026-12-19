import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, apiJson } from '../api/client';
import {
  moduleClientOperationsUpdateClientOfficeStatus,
  moduleClientOperationsUpdateClientProfile,
} from '../api/endpoints';
import logoSrc from '../templates/template-1/assets/nodexpro-logo.png';
import { ClientTaxesTab, type ClientTaxSettingsBundle } from './ClientTaxesTab';
import type { TaxTabWorkspaceResponse } from './tax-tab-types';
import { ClientBusinessProfileTab, type ClientBusinessProfileSectionResponse } from './ClientBusinessProfileTab';
import { ClientAccountingSettingsTab, type AccountingTabResponse } from './ClientAccountingSettingsTab';
import { ClientFeesTab } from './ClientFeesTab';
import type { FeesTabModel } from './fees-tab-types';
import { ClientPayrollTab } from './ClientPayrollTab';
import type { PayrollTabModel } from './payroll-tab-types';
import { ClientAnnualReportTab } from './ClientAnnualReportTab';
import type { AnnualTabModel } from './annual-tab-types';
import { ClientDocumentsTab } from './ClientDocumentsTab';
import type { ClientDocumentsTabModel } from './client-documents-tab-types';
import { ClientHistoryTab } from './ClientHistoryTab';
import type { ClientHistoryTabModel } from './client-history-tab-types';
import { ClientObligationsTab, type ClientObligationsTabModel } from './ClientObligationsTab';
import { ClientDocflowTab } from './ClientDocflowTab';
import { useI18n } from '../i18n/I18nProvider';
import { fillI18n, localizeSystemLabel } from '../lib/co-display-label.pure';
import {
  CLIENT_PROFILE_AUTOSAVE_DEBOUNCE_MS,
  CLIENT_PROFILE_BUSINESS_TYPE_LABEL_KEY,
  buildClientProfileUpdatePayload,
  clientProfileBusinessTypeSelectOptions,
  clientProfileNeedsLeaveGuard,
  createClientProfileAutosaver,
  draftFromClientOperationsCase,
  hydrateClientProfileBusinessType,
  isoToDateInputValue,
  shouldIgnoreStaleProfileResponse,
  type ClientProfileDraft,
  type ClientProfileSaveState,
} from './client-workspace-profile-autosave.pure';
import '../styles/nx-workspace-modal-premium.css';
import '../styles/nx-workspace-nested-dialogs.css';
import '../styles/nx-premium-check.css';

type ClientFieldDecorKind =
  | 'building'
  | 'id-card'
  | 'briefcase'
  | 'status'
  | 'user'
  | 'phone'
  | 'mail'
  | 'pin'
  | 'calendar';

function ClientFieldDecorIcon({ kind }: { kind: ClientFieldDecorKind }) {
  return (
    <svg
      className={`client-field-decor-icon${kind === 'status' ? ' client-field-decor-icon--status' : ''}`}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {kind === 'building' ? (
        <path d="M4 20V7l8-3 8 3v13H4zM9 20v-6h6v6M9 10h.01M15 10h.01M12 10h.01" />
      ) : null}
      {kind === 'id-card' ? (
        <>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <circle cx="9" cy="12" r="2" />
          <path d="M13 11h5M13 14h4" />
        </>
      ) : null}
      {kind === 'briefcase' ? (
        <>
          <rect x="3" y="8" width="18" height="12" rx="2" />
          <path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18" />
        </>
      ) : null}
      {kind === 'status' ? (
        <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
      ) : null}
      {kind === 'user' ? (
        <>
          <circle cx="12" cy="8" r="3.2" />
          <path d="M5.5 19a6.5 6.5 0 0 1 13 0" />
        </>
      ) : null}
      {kind === 'phone' ? (
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
      ) : null}
      {kind === 'mail' ? (
        <>
          <rect x="3.5" y="6" width="17" height="12" rx="2" />
          <path d="M4 8l8 6 8-6" />
        </>
      ) : null}
      {kind === 'pin' ? (
        <>
          <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" />
          <circle cx="12" cy="10" r="2.2" />
        </>
      ) : null}
      {kind === 'calendar' ? (
        <>
          <rect x="4" y="6" width="16" height="14" rx="2" />
          <path d="M8 4v4M16 4v4M4 11h16" />
        </>
      ) : null}
    </svg>
  );
}

function feesTabVersion(tab: FeesTabModel | null | undefined): number {
  const v = tab?.read_model_version;
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

function annualTabVersion(tab: AnnualTabModel | null | undefined): number {
  const v = tab?.read_model_version;
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

function payrollTabVersion(tab: PayrollTabModel | null | undefined): number {
  const v = tab?.read_model_version;
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

function clientDocumentsTabVersion(tab: ClientDocumentsTabModel | null | undefined): number {
  const v = tab?.read_model_version;
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

function historyTabVersion(tab: ClientHistoryTabModel | null | undefined): number {
  const v = tab?.read_model_version;
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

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
  };
  tax_settings: ClientTaxSettingsBundle;
  /** Workspace display aggregate for מיסים — from full case; optional in placeholder shell. */
  tax_tab?: TaxTabWorkspaceResponse;
  accounting: ClientBusinessProfileSectionResponse;
  /** כרטיסיות סיכום הגדרות הנה״ח — מהאגרגט; null בלי הרשאת צפייה; חסר = ירושה / fetch גיבוי ללשונית. */
  accounting_settings_tab?: AccountingTabResponse | null;
  /** שכ״ט — מהאגרגט; null בלי הרשאה. */
  fees_tab?: FeesTabModel | null;
  /** שכר — מהאגרגט; null בלי הרשאה. */
  payroll_tab?: PayrollTabModel | null;
  /** דוח שנתי — מהאגרגט; null בלי הרשאה. */
  annual_tab?: AnnualTabModel | null;
  /** הצהרת הון — מהאגרגט; null בלי הרשאה. */
  capital_declaration_tab?: AnnualTabModel | null;
  /** מסמכי לקוח — מהאגרגט; null בלי הרשאה. */
  client_documents_tab?: ClientDocumentsTabModel | null;
  /** היסטוריית פעולות — read model מהאגרגט; null בלי הרשאה. */
  client_history_tab?: ClientHistoryTabModel | null;
  /** התחייבויות — read model מהאגרגט; null בלי הרשאה. */
  client_obligations_tab?: ClientObligationsTabModel | null;
  /** Backend-owned DocFlow tab visibility. Missing/false hides the tab — no hidden GET. */
  docflow_tab?: { visible?: boolean } | null;
};

type WorkspaceTabKey =
  | 'client'
  | 'taxes'
  | 'accounting'
  | 'obligations'
  | 'docflow'
  | 'documents'
  | 'annual'
  | 'equity'
  | 'fees'
  | 'salary'
  | 'history';

const TAB_ORDER: Array<{ key: WorkspaceTabKey; labelKey: string }> = [
  { key: 'client', labelKey: 'clientOperations.tabs.client' },
  { key: 'taxes', labelKey: 'clientOperations.tabs.taxes' },
  { key: 'accounting', labelKey: 'clientOperations.tabs.accounting' },
  { key: 'obligations', labelKey: 'clientOperations.tabs.obligations' },
  { key: 'docflow', labelKey: 'clientOperations.tabs.docflow' },
  { key: 'documents', labelKey: 'clientOperations.tabs.documents' },
  { key: 'annual', labelKey: 'clientOperations.tabs.annual' },
  { key: 'equity', labelKey: 'clientOperations.tabs.equity' },
  { key: 'fees', labelKey: 'clientOperations.tabs.fees' },
  { key: 'salary', labelKey: 'clientOperations.tabs.salary' },
  { key: 'history', labelKey: 'clientOperations.tabs.history' },
];

/** Hide from client-folder modal top nav only — obligations domain/tab content retained. */
const HIDDEN_WORKSPACE_NAV_TAB_KEYS = new Set<WorkspaceTabKey>(['obligations']);
/** Folder-icon modal only. DocFlow module, routes, and the case-page tab stay intact. */
const FOLDER_MODAL_HIDDEN_NAV_TAB_KEYS = new Set<WorkspaceTabKey>(['docflow']);

function isWorkspaceNavTabVisible(
  key: WorkspaceTabKey,
  docflowVisible: boolean,
  folderModal = false
): boolean {
  if (HIDDEN_WORKSPACE_NAV_TAB_KEYS.has(key)) return false;
  if (folderModal && FOLDER_MODAL_HIDDEN_NAV_TAB_KEYS.has(key)) return false;
  if (key === 'docflow') return docflowVisible;
  return true;
}

/** Registry row fields used to paint the workspace immediately while the case aggregate HTTP request is in flight. */
export type RegistryRowForPlaceholderCase = {
  client_id: string;
  client_name: string | null;
  tax_id: string | null;
  email?: string | null;
  phone?: string | null;
  business_type: string | null;
  payroll_flag: boolean | null;
  material_brought_flag: boolean | null;
  vat_status: string | null;
  income_tax_advance_status: string | null;
  national_insurance_status: string | null;
  national_insurance_deductions_status: string | null;
  income_tax_deductions_status: string | null;
  assigned_handler_user_id: string | null;
  vat_due_registry_display_he: string | null;
};

function emptyTaxPlaceholderBundle(row: RegistryRowForPlaceholderCase): ClientTaxSettingsBundle {
  return {
    settings: {
      vat_type: null,
      vat_frequency: null,
      vat_due_type: null,
      income_tax_advance_enabled: false,
      income_tax_advance_percent: null,
      income_tax_advance_frequency: null,
      income_tax_advance_ui_selection: 'choose',
      income_tax_deductions_enabled: false,
      income_tax_deductions_file_number: null,
      income_tax_deductions_frequency: null,
      income_tax_deductions_handling: 'office',
      income_tax_deductions_ui_selection: 'choose',
      national_insurance_type: null,
      national_insurance_monthly_amount: null,
      national_insurance_deductions_file_number: null,
      vat_payment_method: null,
      vat_payment_masked: { last4: null, expiry: null, card_number_masked: null, brand: null },
      income_tax_payment_method: null,
      income_tax_payment_masked: { last4: null, expiry: null, card_number_masked: null, brand: null },
      vat_card_holder_name: null,
      income_tax_card_holder_name: null,
      client_tax_id: row.tax_id,
      client_display_name: row.client_name,
      payment_secure_sessions: {
        vat: { active: false, expires_at: null },
        income_tax: { active: false, expires_at: null },
      },
      vat_other_payment_text: null,
      income_tax_other_payment_text: null,
      notes: null,
      vat_divuach_next_due_at: null,
      vat_divuach_next_due_display_he: null,
      vat_due_registry_display_he: row.vat_due_registry_display_he,
    },
    ui: {
      income_tax_advance_modal: false,
      income_tax_deductions_modal: false,
      national_insurance_modal: false,
      vat_credit_modal: false,
      income_tax_credit_modal: false,
      vat_other_modal: false,
      income_tax_other_modal: false,
      vat_frequency_disabled: false,
      osek_patur_vat_due: null,
      national_insurance_deductions_disabled: false,
    },
  };
}

function emptyAccountingSectionPlaceholder(): ClientBusinessProfileSectionResponse {
  return {
    section_key: 'business_profile',
    section_label: 'Business profile',
    permissions: { can_view_business_profile: false, can_edit_business_profile: false },
    version: 0,
    fields: [],
  };
}

/** Instant workspace shell from the registry row — replaced by the server aggregate when it arrives. */
export function buildPlaceholderClientCaseFromRegistryRow(row: RegistryRowForPlaceholderCase): ClientOperationsCaseResponse {
  return {
    client: {
      id: row.client_id,
      client_name: row.client_name,
      tax_id: row.tax_id,
      status: 'active',
      started_at: null,
      business_opened_on: null,
      ended_at: null,
      email: row.email ?? null,
      phone: row.phone ?? null,
      address: null,
      city: null,
      notes: null,
    },
    primary_contact: null,
    handler_user_options: [],
    profile: {
      business_type: hydrateClientProfileBusinessType(row.business_type) || null,
      payroll_flag: row.payroll_flag,
      material_brought_flag: row.material_brought_flag,
      vat_status: row.vat_status,
      income_tax_advance_status: row.income_tax_advance_status,
      national_insurance_status: row.national_insurance_status,
      national_insurance_deductions_status: row.national_insurance_deductions_status,
      income_tax_deductions_status: row.income_tax_deductions_status,
      assigned_handler_user_id: row.assigned_handler_user_id,
      assigned_handler_user_full_name: null,
      notes_summary: null,
    },
    tax_settings: emptyTaxPlaceholderBundle(row),
    accounting: emptyAccountingSectionPlaceholder(),
    accounting_settings_tab: undefined,
    fees_tab: undefined,
    payroll_tab: undefined,
    annual_tab: undefined,
    capital_declaration_tab: undefined,
    client_documents_tab: undefined,
    client_history_tab: undefined,
    client_obligations_tab: undefined,
    docflow_tab: { visible: false },
  };
}

const CLIENT_STATUS_OPTIONS: Array<{ value: string; labelKey: string }> = [
  { value: 'active', labelKey: 'clientOperations.status.active' },
  { value: 'inactive', labelKey: 'clientOperations.status.inactive' },
  { value: 'pending', labelKey: 'clientOperations.status.pending' },
];

function formatDateHe(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const d = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const loc = locale === 'he' ? 'he-IL' : locale === 'ru' ? 'ru-RU' : 'en-GB';
  return d.toLocaleDateString(loc, dateOnly ? { timeZone: 'UTC' } : undefined);
}

export function ClientWorkspacePanel({
  workspace,
  showClose,
  folderModal,
  onClose,
  onClientProfileSaved,
  onTaxSettingsSaved,
  caseHydrating,
  hydrationError,
  profileFlushRef,
  initialTab,
  registryQuery,
  onUnknownCommandReconcile,
}: {
  workspace: ClientOperationsCaseResponse;
  showClose?: boolean;
  /** Folder-icon overlay: hide DocFlow from this modal's top nav only. */
  folderModal?: boolean;
  onClose?: () => void;
  initialTab?: string;
  /** After a confirmed update_profile command — apply returned registry aggregate (no extra GET). */
  onClientProfileSaved?: (registry?: unknown) => void;
  /** After מיסים save — apply the registry aggregate returned by the tax command (no extra GET). */
  onTaxSettingsSaved?: (registry?: unknown) => void;
  /** Current registry query forwarded on tax commands so the backend can splice one client. */
  registryQuery?: Record<string, unknown> | null;
  /** True while the full case aggregate is still loading — client tab uses registry snapshot; other tabs wait. */
  caseHydrating?: boolean;
  /** Shown under the tab bar (e.g. failed case fetch while placeholder is visible). */
  hydrationError?: string;
  /** Lets the parent overlay flush pending edits before dismissing the workspace. */
  profileFlushRef?: MutableRefObject<(() => Promise<boolean>) | null>;
  /** Canonical case GET owned by the case/registry shell — unknown command outcome only. */
  onUnknownCommandReconcile?: () => Promise<ClientOperationsCaseResponse>;
}) {
  const { t, lang } = useI18n();
  const [activeTab, setActiveTab] = useState<WorkspaceTabKey>(
    TAB_ORDER.some((t) => t.key === initialTab) ? (initialTab as WorkspaceTabKey) : 'client',
  );
  const [localWorkspace, setLocalWorkspace] = useState(workspace);
  const docflowTabVisible = workspace.docflow_tab?.visible === true;

  const [draft, setDraft] = useState<ClientProfileDraft>(() => draftFromClientOperationsCase(workspace));
  const [profileSaveState, setProfileSaveState] = useState<ClientProfileSaveState>({ status: 'idle', error: null });
  const workspaceClientIdRef = useRef<string | null>(null);
  const clientIdRef = useRef(workspace.client.id);
  const lockedRef = useRef(Boolean(caseHydrating));
  const onClientProfileSavedRef = useRef(onClientProfileSaved);
  const registryQueryRef = useRef(registryQuery);
  const autosaverRef = useRef<ReturnType<typeof createClientProfileAutosaver> | null>(null);
  const pendingConfirmedCaseRef = useRef<ClientOperationsCaseResponse | null>(null);
  const clientFieldsLocked = Boolean(caseHydrating) || Boolean(hydrationError);
  clientIdRef.current = workspace.client.id;
  lockedRef.current = clientFieldsLocked;
  onClientProfileSavedRef.current = onClientProfileSaved;
  registryQueryRef.current = registryQuery;

  useEffect(() => {
    const cid = workspace.client.id;
    const clientChanged = workspaceClientIdRef.current !== null && workspaceClientIdRef.current !== cid;
    if (clientChanged) {
      setActiveTab(
        TAB_ORDER.some((tab) => tab.key === initialTab) ? (initialTab as WorkspaceTabKey) : 'client',
      );
    }
    workspaceClientIdRef.current = cid;
    setLocalWorkspace((prev) => {
      if (prev.client.id !== workspace.client.id) return workspace;
      const nextFees = workspace.fees_tab ?? null;
      const prevFees = prev.fees_tab ?? null;
      if (prevFees && nextFees && feesTabVersion(prevFees) > feesTabVersion(nextFees)) {
        return { ...workspace, fees_tab: prevFees };
      }
      const nextAnnual = workspace.annual_tab ?? null;
      const prevAnnual = prev.annual_tab ?? null;
      if (prevAnnual && nextAnnual && annualTabVersion(prevAnnual) > annualTabVersion(nextAnnual)) {
        return { ...workspace, annual_tab: prevAnnual };
      }
      const nextCapital = workspace.capital_declaration_tab ?? null;
      const prevCapital = prev.capital_declaration_tab ?? null;
      if (!nextCapital && prevCapital) {
        return { ...workspace, capital_declaration_tab: prevCapital };
      }
      const nextPayroll = workspace.payroll_tab ?? null;
      const prevPayroll = prev.payroll_tab ?? null;
      if (prevPayroll && nextPayroll && payrollTabVersion(prevPayroll) > payrollTabVersion(nextPayroll)) {
        return { ...workspace, payroll_tab: prevPayroll };
      }
      const nextDocs = workspace.client_documents_tab ?? null;
      const prevDocs = prev.client_documents_tab ?? null;
      if (prevDocs && nextDocs && clientDocumentsTabVersion(prevDocs) > clientDocumentsTabVersion(nextDocs)) {
        return { ...workspace, client_documents_tab: prevDocs };
      }
      const nextHistory = workspace.client_history_tab ?? null;
      const prevHistory = prev.client_history_tab ?? null;
      if (prevHistory && nextHistory && historyTabVersion(prevHistory) > historyTabVersion(nextHistory)) {
        return { ...workspace, client_history_tab: prevHistory };
      }
      return workspace;
    });
    if (!clientChanged) {
      const incoming = draftFromClientOperationsCase(workspace);
      const saver = autosaverRef.current;
      if (!saver || !saver.isDirty()) {
        setDraft(incoming);
        saver?.resetFromServer(incoming);
      }
    }
  }, [workspace, initialTab]);

  useEffect(() => {
    const previous = autosaverRef.current;
    if (previous) {
      previous.dispose();
      void previous.flush();
    }
    const cid = workspace.client.id;
    const saver = createClientProfileAutosaver({
      initial: draftFromClientOperationsCase(workspace),
      debounceMs: CLIENT_PROFILE_AUTOSAVE_DEBOUNCE_MS,
      isLocked: () => lockedRef.current,
      save: async (sent) => {
        const requestClientId = cid;
        try {
          const updated = await apiJson<
            ClientOperationsCaseResponse & { client_operations_registry?: unknown }
          >(
            moduleClientOperationsUpdateClientProfile(requestClientId),
            {
              method: 'POST',
              body: JSON.stringify({
                ...buildClientProfileUpdatePayload(sent),
                ...(registryQueryRef.current ? { registry_query: registryQueryRef.current } : {}),
              }),
            },
          );
          if (shouldIgnoreStaleProfileResponse(requestClientId, clientIdRef.current)) {
            return;
          }
          pendingConfirmedCaseRef.current = updated;
        } catch (e) {
          const todoConflict =
            e instanceof ApiError && e.code === 'CLIENT_HANDLER_TODO_CONFLICT'
              ? typeof e.details?.conflicting_todo_count === 'number'
                ? t('clientOperations.handlerBlockedCount').replace(
                    '{{count}}',
                    String(e.details.conflicting_todo_count),
                  )
                : t('clientOperations.handlerBlocked')
              : null;
          throw new Error(todoConflict ?? (e instanceof Error ? e.message : 'Failed to save'));
        }
      },
      onConfirmed: () => {
        const updated = pendingConfirmedCaseRef.current;
        if (!updated || updated.client.id !== clientIdRef.current) return;
        setLocalWorkspace(updated);
        const next = draftFromClientOperationsCase(updated);
        setDraft(next);
        autosaverRef.current?.resetFromServer(next);
        onClientProfileSavedRef.current?.(
          (updated as { client_operations_registry?: unknown }).client_operations_registry,
        );
      },
      onState: (next) => {
        setProfileSaveState(next);
      },
    });
    autosaverRef.current = saver;
    pendingConfirmedCaseRef.current = null;
    setDraft(draftFromClientOperationsCase(workspace));
    setProfileSaveState({ status: 'idle', error: null });
    return () => {
      saver.dispose();
    };
    // Recreate only when the open client case changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.client.id]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = autosaverRef.current;
      if (!s || !clientProfileNeedsLeaveGuard(s.getState(), s.isDirty())) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const flushProfileAutosave = async (): Promise<boolean> => {
    const saver = autosaverRef.current;
    if (!saver) return true;
    return saver.flush();
  };

  useEffect(() => {
    if (!profileFlushRef) return;
    profileFlushRef.current = flushProfileAutosave;
    return () => {
      if (profileFlushRef.current === flushProfileAutosave) profileFlushRef.current = null;
    };
  });

  const applyDraftPatch = (patch: (s: ClientProfileDraft) => ClientProfileDraft) => {
    setDraft((s) => {
      const next = patch(s);
      autosaverRef.current?.change(next);
      return next;
    });
  };

  const officeStatusSeqRef = useRef(0);
  const [officeStatusBusy, setOfficeStatusBusy] = useState(false);

  const commitOfficeStatusFields = (patch: Pick<ClientProfileDraft, 'status'> & { ended_at?: string }) => {
    setDraft((s) => {
      const next = { ...s, ...patch };
      autosaverRef.current?.alignConfirmed({ status: next.status, ended_at: next.ended_at });
      return next;
    });
    const requestClientId = clientIdRef.current;
    const seq = ++officeStatusSeqRef.current;
    setOfficeStatusBusy(true);
    setProfileSaveState({ status: 'saving', error: null });
    void (async () => {
      try {
        const updated = await apiJson<
          ClientOperationsCaseResponse & { client_operations_registry?: unknown }
        >(moduleClientOperationsUpdateClientOfficeStatus(requestClientId), {
          method: 'POST',
          body: JSON.stringify({
            status: patch.status,
            ...(patch.ended_at && patch.ended_at.trim() ? { ended_at: patch.ended_at } : {}),
            ...(registryQueryRef.current ? { registry_query: registryQueryRef.current } : {}),
          }),
        });
        if (seq !== officeStatusSeqRef.current) return;
        if (shouldIgnoreStaleProfileResponse(requestClientId, clientIdRef.current)) return;
        const nextStatus = String(updated.client?.status ?? patch.status);
        const nextEnded = isoToDateInputValue(updated.client?.ended_at);
        setLocalWorkspace(updated);
        setDraft((s) => ({ ...s, status: nextStatus, ended_at: nextEnded }));
        autosaverRef.current?.alignConfirmed({ status: nextStatus, ended_at: nextEnded });
        setProfileSaveState({ status: 'saved', error: null });
        onClientProfileSavedRef.current?.(
          (updated as { client_operations_registry?: unknown }).client_operations_registry,
        );
      } catch (e) {
        if (seq !== officeStatusSeqRef.current) return;
        setProfileSaveState({
          status: 'error',
          error: e instanceof Error && e.message ? e.message : 'Failed to save',
        });
      } finally {
        if (seq === officeStatusSeqRef.current) setOfficeStatusBusy(false);
      }
    })();
  };

  const requestWorkspaceClose = () => {
    void flushProfileAutosave();
    onClose?.();
  };

  const requestTabChange = (key: WorkspaceTabKey) => {
    if (key === activeTab) return;
    void flushProfileAutosave();
    setActiveTab(key);
  };

  const tabs = useMemo(
    () => TAB_ORDER.filter((t) => isWorkspaceNavTabVisible(t.key, docflowTabVisible, folderModal)),
    [docflowTabVisible, folderModal]
  );
  const activeTabMeta = tabs.find((tab) => tab.key === activeTab);
  const activeTabLabel = activeTabMeta ? t(activeTabMeta.labelKey) : '';
  useEffect(() => {
    if (!isWorkspaceNavTabVisible(activeTab, docflowTabVisible, folderModal)) setActiveTab('client');
  }, [activeTab, docflowTabVisible, folderModal]);

  const isClientTab = activeTab === 'client';
  const primaryContact = localWorkspace.primary_contact;
  const displayPhone = primaryContact?.phone || localWorkspace.client.phone;
  const displayEmail = primaryContact?.email || localWorkspace.client.email;
  const displayAddress = [localWorkspace.client.address, localWorkspace.client.city].filter(Boolean).join(' · ');
  const handlerValue = localWorkspace.profile.assigned_handler_user_full_name ?? localWorkspace.profile.assigned_handler_user_id;

  const handlerOptions = localWorkspace.handler_user_options ?? [];
  const saveError =
    profileSaveState.status === 'error'
      ? profileSaveState.missingKeys?.length
        ? fillI18n(t('clientOperations.profile.pleaseFill'), {
            fields: profileSaveState.missingKeys.map((key) => t(key)).join(', '),
          })
        : profileSaveState.error ?? ''
      : '';
  const profileSaveLabel =
    profileSaveState.status === 'pending' || profileSaveState.status === 'saving'
      ? t('clientOperations.saving')
      : profileSaveState.status === 'saved'
        ? t('clientOperations.saved')
        : saveError || null;

  const clientProfileCard = (
    <div className="client-profile-card">
      {activeTab !== 'client' && (
        <div className="client-profile-bottom-note">
          {t('clientOperations.emptyTab').replace('{{tab}}', activeTabLabel)}
        </div>
      )}
      <div className="client-profile-grid">
        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.clientName')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="building" />
              <input
                value={draft.client_name}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, client_name: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.clientName')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="building" />
              {localWorkspace.client.client_name ?? '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.taxId')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="id-card" />
              <input
                value={draft.government_id}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, government_id: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.taxId')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="id-card" />
              {localWorkspace.client.tax_id ?? '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.businessType')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="briefcase" />
              <select
                value={draft.business_type}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, business_type: e.target.value }))}
                disabled={clientFieldsLocked}
                aria-label={t('clientOperations.fields.businessType')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                  appearance: 'none',
                }}
              >
                <option value="">
                  {t('clientOperations.fields.pleaseSelect')}
                </option>
                {clientProfileBusinessTypeSelectOptions(draft.business_type).map((opt) => (
                  <option key={opt} value={opt}>
                    {localizeSystemLabel(t, CLIENT_PROFILE_BUSINESS_TYPE_LABEL_KEY[opt], opt)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="briefcase" />
              {localizeSystemLabel(
                t,
                CLIENT_PROFILE_BUSINESS_TYPE_LABEL_KEY[localWorkspace.profile.business_type ?? ''],
                localWorkspace.profile.business_type ?? '—',
              )}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.clientStatus')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="status" />
              <select
                value={draft.status}
                onChange={(e) =>
                  commitOfficeStatusFields({ status: e.target.value, ended_at: draft.ended_at })
                }
                disabled={clientFieldsLocked || officeStatusBusy}
                aria-label={t('clientOperations.fields.clientStatus')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                  appearance: 'none',
                }}
              >
                {CLIENT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {t(o.labelKey)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="status" />
              {localWorkspace.client.status ?? '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.contact')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="user" />
              <input
                value={draft.contact_person}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, contact_person: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.contact')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="user" />
              {primaryContact?.full_name ?? '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.phone')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="phone" />
              <input
                value={draft.phone}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, phone: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.phone')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="phone" />
              {displayPhone || '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.email')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="mail" />
              <input
                value={draft.email}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, email: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.email')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="mail" />
              {displayEmail || '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.address')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="pin" />
              <input
                value={draft.address_text}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, address_text: e.target.value }))}
                readOnly={clientFieldsLocked}
                className="client-field-box-input"
                aria-label={t('clientOperations.fields.address')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="pin" />
              {displayAddress || '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.handler')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="user" />
              <select
                value={draft.assigned_handler_user_id ?? ''}
                onChange={(e) =>
                  applyDraftPatch((s) => ({
                    ...s,
                    assigned_handler_user_id: e.target.value ? e.target.value : null,
                  }))
                }
                disabled={clientFieldsLocked}
                aria-label={t('clientOperations.fields.handler')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                  appearance: 'none',
                }}
              >
                <option value="">—</option>
                {handlerOptions.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.display_name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="user" />
              {handlerValue || '—'}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.startedAt')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="calendar" />
              <input
                type="date"
                value={draft.treatment_started_on}
                onChange={(e) => applyDraftPatch((s) => ({ ...s, treatment_started_on: e.target.value }))}
                readOnly={clientFieldsLocked}
                aria-label={t('clientOperations.fields.startedAt')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="calendar" />
              {formatDateHe(localWorkspace.client.started_at, lang)}
            </div>
          )}
        </div>

        <div className="client-field">
          <div className="client-field-label">{t('clientOperations.fields.endedAt')}</div>
          {isClientTab ? (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="calendar" />
              <input
                type="date"
                value={draft.ended_at}
                onChange={(e) =>
                  commitOfficeStatusFields({ status: draft.status, ended_at: e.target.value })
                }
                readOnly={clientFieldsLocked || officeStatusBusy}
                aria-label={t('clientOperations.fields.endedAt')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  boxShadow: 'none',
                  padding: 0,
                  width: '100%',
                  outline: 'none',
                  font: 'inherit',
                }}
              />
            </div>
          ) : (
            <div className="client-field-box">
              <ClientFieldDecorIcon kind="calendar" />
              {formatDateHe(localWorkspace.client.ended_at, lang)}
            </div>
          )}
        </div>
      </div>

      <div
        className="nx-modal-footer nx-workspace-client-footer nx-taxes-tab-footer"
        style={{
          visibility: isClientTab ? 'visible' : 'hidden',
          pointerEvents: isClientTab ? 'auto' : 'none',
        }}
      >
        {profileSaveLabel && profileSaveState.status !== 'error' ? (
          <span
            className={`nx-workspace-profile-autosave nx-workspace-profile-autosave--${profileSaveState.status}`}
            role="status"
            aria-live="polite"
          >
            {profileSaveLabel}
          </span>
        ) : null}
        {saveError ? (
          <>
            <span className="nx-workspace-profile-autosave nx-workspace-profile-autosave--error" role="alert">
              {saveError}
            </span>
            <button
              type="button"
              className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
              onClick={() => {
                void flushProfileAutosave();
              }}
              disabled={clientFieldsLocked}
            >
              {t('clientOperations.retry')}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="nx-workspace-panel-root">
      <div className="nx-workspace-header">
        <div className="nx-workspace-header-left" aria-hidden="true">
          <img className="nx-workspace-logo" src={logoSrc} alt="" />
          <span className="nx-workspace-logo-text">
            Nodex<span className="nx-workspace-logo-text-pro">Pro</span>
          </span>
        </div>
        {/* Keep header layout stable even if name/number are intentionally hidden. */}
        <div className="nx-workspace-header-right" aria-hidden="true" />

        {showClose && (
          <button type="button" className="nx-workspace-close" onClick={() => void requestWorkspaceClose()} aria-label={t('clientOperations.close')} title={t('clientOperations.close')}>
            ×
          </button>
        )}
      </div>
      <div className="nx-workspace-header-divider" />

      <div className="nx-workspace-tabs-bar" role="tablist" aria-label={t('clientOperations.tabsAria')}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`nx-workspace-tab-link ${activeTab === tab.key ? 'nx-workspace-tab-link-active' : ''}`}
            onClick={() => void requestTabChange(tab.key)}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {hydrationError ? (
        <div
          role="alert"
          style={{
            margin: '0 16px 8px',
            padding: '10px 12px',
            borderRadius: 8,
            background: 'rgba(16, 45, 73, 0.55)',
            border: '1px solid rgba(54, 169, 198, 0.58)',
            color: '#eef6ff',
            fontWeight: 600,
            fontSize: 14,
          }}
        >
          {hydrationError}
        </div>
      ) : null}
      {caseHydrating ? (
        <div style={{ margin: '0 16px 8px', fontSize: 13, color: '#94a3b8', fontWeight: 600 }}>
          {t('clientOperations.loadingFromServer')}
        </div>
      ) : null}

      <div className="nx-workspace-content" role="tabpanel">
        {caseHydrating && activeTab !== 'client' ? (
          <div className="nx-workspace-loading" style={{ minHeight: 200 }}>
            <p className="nx-loading-muted" style={{ margin: 0 }}>
              {t('clientOperations.loadingData')}
            </p>
          </div>
        ) : activeTab === 'taxes' && localWorkspace.tax_settings ? (
          <ClientTaxesTab
            clientId={localWorkspace.client.id}
            taxTab={localWorkspace.tax_tab}
            feesPriceChartView={localWorkspace.fees_tab?.price_history.chart.chart_view_mode}
            onTaxSettingsUpdated={(next) => {
              const registry = (next as { client_operations_registry?: unknown }).client_operations_registry;
              setLocalWorkspace(next);
              if (registry) onTaxSettingsSaved?.(registry);
            }}
            registryQuery={registryQuery}
          />
        ) : activeTab === 'fees' && localWorkspace.fees_tab ? (
          <ClientFeesTab
            clientId={localWorkspace.client.id}
            feesTab={localWorkspace.fees_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
          />
        ) : activeTab === 'fees' && !localWorkspace.fees_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noFeesPermission')}
            </p>
          </div>
        ) : activeTab === 'salary' && localWorkspace.payroll_tab ? (
          <ClientPayrollTab
            clientId={localWorkspace.client.id}
            payrollTab={localWorkspace.payroll_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
          />
        ) : activeTab === 'salary' && !localWorkspace.payroll_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noPayrollPermission')}
            </p>
          </div>
        ) : activeTab === 'annual' && localWorkspace.annual_tab ? (
          <ClientAnnualReportTab
            key={`annual:${localWorkspace.client.id}`}
            clientId={localWorkspace.client.id}
            annualTab={localWorkspace.annual_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
            onUnknownCommandReconcile={onUnknownCommandReconcile}
          />
        ) : activeTab === 'annual' && !localWorkspace.annual_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noAnnualPermission')}
            </p>
          </div>
        ) : activeTab === 'equity' && localWorkspace.capital_declaration_tab ? (
          <ClientAnnualReportTab
            key={`equity:${localWorkspace.client.id}`}
            clientId={localWorkspace.client.id}
            annualTab={localWorkspace.capital_declaration_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
            onUnknownCommandReconcile={onUnknownCommandReconcile}
          />
        ) : activeTab === 'equity' && !localWorkspace.capital_declaration_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noEquityPermission')}
            </p>
          </div>
        ) : activeTab === 'documents' && localWorkspace.client_documents_tab ? (
          <ClientDocumentsTab
            clientId={localWorkspace.client.id}
            documentsTab={localWorkspace.client_documents_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
          />
        ) : activeTab === 'documents' && !localWorkspace.client_documents_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noDocumentsPermission')}
            </p>
          </div>
        ) : activeTab === 'obligations' && localWorkspace.client_obligations_tab ? (
          <ClientObligationsTab
            clientId={localWorkspace.client.id}
            obligationsTab={localWorkspace.client_obligations_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
          />
        ) : activeTab === 'obligations' && !localWorkspace.client_obligations_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noObligationsData')}
            </p>
          </div>
        ) : activeTab === 'docflow' ? (
          <ClientDocflowTab clientId={localWorkspace.client.id} />
        ) : activeTab === 'accounting' && localWorkspace.accounting ? (
          <div className="nx-ws-accounting">
            <ClientBusinessProfileTab
              clientId={localWorkspace.client.id}
              section={localWorkspace.accounting}
              onCaseUpdated={(next) => setLocalWorkspace(next)}
            />
            <ClientAccountingSettingsTab
              clientId={localWorkspace.client.id}
              initialAccountingTab={localWorkspace.accounting_settings_tab ?? null}
              onAccountingCaseUpdated={(next) => setLocalWorkspace(next)}
            />
          </div>
        ) : activeTab === 'history' && localWorkspace.client_history_tab ? (
          <ClientHistoryTab
            clientId={localWorkspace.client.id}
            historyTab={localWorkspace.client_history_tab}
            onCaseUpdated={(next) => setLocalWorkspace(next)}
          />
        ) : activeTab === 'history' && !localWorkspace.client_history_tab ? (
          <div className="client-profile-card">
            <p className="nx-fees-empty" style={{ padding: 16 }}>
              {t('clientOperations.noHistoryPermission')}
            </p>
          </div>
        ) : (
          clientProfileCard
        )}
      </div>
    </div>
  );
}

/** Modal shell: same header + tab strip as the loaded workspace so the UI does not block on a blank screen while the case aggregate loads. */
function WorkspaceModalShell({
  onClose,
  children,
  tabState = 'loading',
}: {
  onClose: () => void;
  children: ReactNode;
  /** While loading, tabs show wait cursor and aria-busy; after error/empty, tabs stay disabled but not "busy". */
  tabState?: 'loading' | 'idle';
}) {
  const { t } = useI18n();
  const busy = tabState === 'loading';
  const tabCursor = busy ? 'wait' : 'default';
  return (
    <div className="nx-workspace-panel-root">
      <div className="nx-workspace-header">
        <div className="nx-workspace-header-left" aria-hidden="true">
          <img className="nx-workspace-logo" src={logoSrc} alt="" />
          <span className="nx-workspace-logo-text">
            Nodex<span className="nx-workspace-logo-text-pro">Pro</span>
          </span>
        </div>
        <div className="nx-workspace-header-right" aria-hidden="true" />
        <button type="button" className="nx-workspace-close" onClick={onClose} aria-label={t('clientOperations.close')} title={t('clientOperations.close')}>
          ×
        </button>
      </div>
      <div className="nx-workspace-header-divider" />
      <div className="nx-workspace-tabs-bar" role="tablist" aria-label={t('clientOperations.tabsAria')} aria-busy={busy}>
        {TAB_ORDER.filter((t) => isWorkspaceNavTabVisible(t.key, false, true)).map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            disabled
            aria-disabled="true"
            className="nx-workspace-tab-link"
            style={{
              cursor: tabCursor,
              opacity: 0.85,
            }}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>
      <div className="nx-workspace-content" role="tabpanel" aria-busy={busy}>
        {children}
      </div>
    </div>
  );
}

export function ClientWorkspaceModal({
  open,
  workspace,
  loading,
  error,
  initialTab,
  onClose,
  onClientProfileSaved,
  onTaxSettingsSaved,
  registryQuery,
  onUnknownCommandReconcile,
}: {
  open: boolean;
  workspace: ClientOperationsCaseResponse | null;
  loading: boolean;
  error: string;
  initialTab?: string;
  onClose: () => void;
  onClientProfileSaved?: (registry?: unknown) => void;
  /** After מיסים save — apply the registry aggregate returned by the tax command (no extra GET). */
  onTaxSettingsSaved?: (registry?: unknown) => void;
  registryQuery?: Record<string, unknown> | null;
  onUnknownCommandReconcile?: () => Promise<ClientOperationsCaseResponse>;
}) {
  const { t, lang } = useI18n();
  const profileFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  if (!open) return null;

  const showPanel = Boolean(workspace);

  const requestModalClose = async () => {
    const ok = profileFlushRef.current ? await profileFlushRef.current() : true;
    if (ok) onClose();
  };

  // Portal to document.body. The registry mounts this overlay inside `.nx-co-sheet`,
  // which uses backdrop-filter and therefore becomes the containing block for
  // position:fixed — the dimmer would otherwise cover only the spreadsheet and
  // sit under the Client Operations header/sidebar.
  const overlay = (
    <div
      className="nx-modal-overlay"
      role="presentation"
      dir={lang === 'he' ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) void requestModalClose();
      }}
    >
      <div className="nx-modal nx-workspace-modal" role="dialog" aria-modal="true" dir={lang === 'he' ? 'rtl' : 'ltr'}>
        {showPanel ? (
          <ClientWorkspacePanel
            workspace={workspace!}
            showClose
            folderModal
            initialTab={initialTab}
            onClose={onClose}
            onClientProfileSaved={onClientProfileSaved}
            onTaxSettingsSaved={onTaxSettingsSaved}
            registryQuery={registryQuery}
            caseHydrating={loading}
            hydrationError={!loading ? error : ''}
            profileFlushRef={profileFlushRef}
            onUnknownCommandReconcile={onUnknownCommandReconcile}
          />
        ) : (
          <WorkspaceModalShell onClose={onClose} tabState={loading ? 'loading' : 'idle'}>
            {loading ? (
              <div className="nx-workspace-loading" style={{ minHeight: 200 }}>
                <p className="nx-loading-muted" style={{ margin: 0 }}>
                  {t('clientOperations.loading')}
                </p>
              </div>
            ) : error ? (
              <div className="nx-workspace-loading" style={{ minHeight: 200 }}>
                <p style={{ color: '#eef6ff', padding: 0, margin: 0 }}>{error}</p>
              </div>
            ) : (
              <div className="nx-workspace-loading" style={{ minHeight: 200 }}>
                <div className="nx-empty-note">{t('clientOperations.noData')}</div>
              </div>
            )}
          </WorkspaceModalShell>
        )}
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}

export function ClientWorkspacePage({
  workspace,
  loading,
  error,
  initialTab,
  onUnknownCommandReconcile,
}: {
  workspace: ClientOperationsCaseResponse | null;
  loading: boolean;
  error: string;
  initialTab?: string;
  onUnknownCommandReconcile?: () => Promise<ClientOperationsCaseResponse>;
}) {
  const { t } = useI18n();
  if (loading) return <p style={{ color: '#6b7280', padding: 24 }}>{t('clientOperations.loading')}</p>;
  if (error) return <p style={{ color: '#eef6ff', padding: 24 }}>{error}</p>;
  if (!workspace) return <p style={{ color: '#6b7280', padding: 24 }}>{t('clientOperations.noData')}</p>;

  return (
    <ClientWorkspacePanel
      workspace={workspace}
      initialTab={initialTab}
      onUnknownCommandReconcile={onUnknownCommandReconcile}
    />
  );
}

