import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { parseCreatedClientOpenLocationState } from './client-create-navigation.pure';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, apiJson, userFacingApiMessage } from '../api/client';
import {
  isModuleEntitlementDenied,
  moduleEntitlementErrorKey,
} from '../modules/module-catalog-copy.pure';
import { useI18n } from '../i18n/I18nProvider';
import logoSrc from '../templates/template-1/assets/nodexpro-logo.png';
import { moduleClientOperationsRegistry, moduleClientOperationsRegistryCommands } from '../api/endpoints';
import {
  appendClientOperationsWorkspaceQuery,
  decodeClientOperationsWorkspaceOptionValue,
} from '../lib/client-operations-workspace-url.pure';
import {
  ClientOperationsRegistryView,
  type ClientOperationsManualRegistryRow,
  type ClientOperationsNoteTypeRow,
  type ClientOperationsRegistryColumn,
  type ClientOperationsRegistryRow,
  type ClientOperationsToolbarCapability,
} from '../components/client-operations/ClientOperationsRegistryView';
import type { ClientOperationsStoredCellPresentation } from '../lib/client-operations-cell-presentation.pure';
import { hydrateClientOperationsUserCellFormatting } from '../lib/client-operations-cell-presentation.pure';
import { sanitizeClientOperationsHiddenColumnKeys } from '../lib/client-operations-hidden-columns.pure';
import { clampClientOperationsColumnWidth } from '../lib/client-operations-column-widths.pure';
import {
  canRenderPeriodBoundRows,
  getPeriodAggregateCache,
  putPeriodAggregateCache,
  resolveRegistryAggregatePeriodKey,
  selectPeriodPrefetchKeys,
  shouldApplyPeriodAggregateResponse,
  shouldCachePrefetchAggregate,
  shouldPrefetchAdjacentPeriods,
  type ClientOperationsRegistryCacheQuery,
  type PeriodAggregateCacheEntry,
} from '../lib/client-operations-period-aggregate-cache.pure';
import {
  resolveRegistryCommandApplyDecision,
  resolveRegistryCommandRequestedPeriod,
} from '../lib/client-operations-registry-command-apply.pure';
import { isIgnorableClientOperationsRegistryLoadFailure } from '../lib/client-operations-registry-load-error.pure';
import '../styles/nx-clients.css';
import '../styles/nx-client-create-deep-ocean-glass.css';
import {
  withDeepOceanModalClass,
  withDeepOceanOverlayClass,
} from '../components/glass/deep-ocean-modal';
import { CLIENT_OPERATIONS_SETUP_WARNING_DISMISSED_COMMAND } from '../lib/client-operations-setup-warning-session.pure';
import type { ClientOperationsHistoricalSheetAggregate } from '../lib/client-operations-historical-sheet.pure';
import type { ClientOperationsPeriodSheetChrome, ClientOperationsPeriodSheetKind } from '../components/client-operations/ClientOperationsPeriodSheetTabs';

type ClientOperationsReportingDashboard = {
  kpi_cards: Array<{
    id: string;
    label_key: string;
    submitted_count: number;
    total_count: number;
    remaining_count: number;
    remaining_tone: 'neutral' | 'warning' | 'urgent' | 'overdue';
  }>;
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

type RegistryWorkspaceAggregate = {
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
  /** Backend presentation projection of the selector (Owner: office only). */
  selector_options?: Array<{
    scope_kind: 'OFFICE' | 'MY' | 'STAFF';
    subject_user_id: string | null;
    label_he: string;
  }>;
  show_handler?: boolean;
};

type RegistryAggregate = {
  title_he?: string;
  rows: ClientOperationsRegistryRow[];
  /** Backend-owned free-text manual spreadsheet rows (not Core clients). */
  manual_rows?: ClientOperationsManualRegistryRow[];
  columns?: ClientOperationsRegistryColumn[];
  note_types?: ClientOperationsNoteTypeRow[];
  toolbar_capabilities?: ClientOperationsToolbarCapability[];
  custom_columns_capability?: {
    max: number;
    current: number;
    can_create: boolean;
    user_slots_ready?: boolean;
  };
  user_column_period_setup?: {
    needed: boolean;
    operational_period_key: string;
    eligible_columns: Array<{ column_id: string; label: string; key: string; preselected: boolean }>;
  } | null;
  /** Manual rows first-touch — null when viewer or already initialized. */
  manual_rows_period_setup?: {
    needed: boolean;
    operational_period_key: string;
  } | null;
  columns_needing_legacy_baseline?: Array<{
    column_id: string;
    label: string;
    key: string;
    available_baseline_periods: string[];
  }>;
  manual_status_paint_modes?: Array<{
    id: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
    label_he: string;
    presentation_token: 'ready' | 'sent_for_approval' | 'completed' | 'clear';
  }>;
  workspace?: RegistryWorkspaceAggregate;
  query?: {
    q: string | null;
    sort_by: string | null;
    sort_dir: 'asc' | 'desc' | null;
    operational_period_key: string;
    filter_operational_reporting?: string | null;
    filter_material?: string | null;
    filter_payroll?: string | null;
    filter_reporting_type?: string | null;
    filter_business_type?: string | null;
    filter_handler?: string | null;
    filter_reporting_kpi?: string | null;
    workspace_scope?: string | null;
    workspace_subject_user_id?: string | null;
  };
  reporting_dashboard?: ClientOperationsReportingDashboard;
  user_cell_formatting?: Record<string, ClientOperationsStoredCellPresentation>;
  user_hidden_column_keys?: string[];
  user_system_column_widths?: Record<string, number>;
  period?: {
    selected_period_key: string;
    default_period_key: string;
    available_periods: string[];
    available_period_sheets?: ClientOperationsPeriodSheetChrome[];
    selected_sheet_kind?: ClientOperationsPeriodSheetKind;
    work_start_data_protection?: {
      contradiction_period_keys: string[];
      message_key: string;
    } | null;
    work_year?: {
      selected_year: number;
      opened_years: Array<{ year: number; landing_period_key: string }>;
      next_openable_year: number | null;
      can_open_next_year: boolean;
      work_start_period_key: string | null;
      work_start_configured: boolean;
      needs_work_start: boolean;
      complete_work_year: number | null;
      plus_action: 'set_office_work_start' | 'complete_work_year' | 'open_work_year' | null;
      needs_identity_completion?: boolean;
    };
  };
  historical_sheet?: ClientOperationsHistoricalSheetAggregate | null;
  /** Backend-owned periods with meaningful user-entered custom/manual values (copy menu). */
  user_period_data_copy_source_periods?: string[];
  allowed_actions?: string[];
  filters?: {
    definitions: Array<{
      id: string;
      label_he: string;
      width_hint?: 'default' | 'wide' | 'handler';
      selection_mode?: 'single' | 'multi';
      options: Array<{ id: string; label_he: string; enabled: boolean }>;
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
    clear_action: { id: string; label_he: string; available: boolean };
  };
  clients_needing_setup?: {
    source: string;
    count: number;
    fingerprint: string;
    clients_added_token: string;
    dismissed: boolean;
    visible: boolean;
    title_key: string;
    explanation_key: string;
    count_key: string;
    open_settings_key: string;
    close_key: string;
    dont_show_again_key: string;
    client_column_key: string;
    missing_column_key: string;
    clients: Array<{
      client_id: string;
      display_name: string;
      settings_href: string;
      missing_settings: Array<{ key: string; label_key: string }>;
      blocked_functions: Array<{ key: string; label_key: string }>;
    }>;
  };
};

export function ClientOperationsRegistry() {
  const auth = useAuth();
  const { t, lang } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const pendingOpen = parseCreatedClientOpenLocationState(location.state);
  const pendingOpenClientId = pendingOpen?.openClientId ?? null;

  const [rows, setRows] = useState<ClientOperationsRegistryRow[]>([]);
  const [manualRows, setManualRows] = useState<ClientOperationsManualRegistryRow[]>([]);
  const [allowedActions, setAllowedActions] = useState<string[]>([]);
  const canEdit = allowedActions.includes('client_operations.edit');
  const [loading, setLoading] = useState(true);
  /**
   * Quiet search/filter aggregate refresh in flight (header search pending indicator).
   * Cleared only by the load generation that is still current — superseded loads never clear it.
   */
  const [queryRefreshPending, setQueryRefreshPending] = useState(false);
  const [error, setError] = useState('');
  const [moduleCatalogHint, setModuleCatalogHint] = useState(false);
  const [noteTypes, setNoteTypes] = useState<ClientOperationsNoteTypeRow[]>([]);
  const [columns, setColumns] = useState<ClientOperationsRegistryColumn[]>([]);
  const [toolbarCapabilities, setToolbarCapabilities] = useState<ClientOperationsToolbarCapability[]>(
    [],
  );
  const [customColumnsCapability, setCustomColumnsCapability] = useState<{
    max: number;
    current: number;
    can_create: boolean;
    user_slots_ready?: boolean;
  }>({
    max: 0,
    current: 0,
    can_create: false,
    user_slots_ready: false,
  });
  const [userColumnPeriodSetup, setUserColumnPeriodSetup] = useState<RegistryAggregate['user_column_period_setup']>(null);
  const [manualRowsPeriodSetup, setManualRowsPeriodSetup] = useState<
    RegistryAggregate['manual_rows_period_setup']
  >(null);
  const [columnsNeedingLegacyBaseline, setColumnsNeedingLegacyBaseline] = useState<
    NonNullable<RegistryAggregate['columns_needing_legacy_baseline']>
  >([]);
  const [manualStatusPaintModes, setManualStatusPaintModes] = useState<
    NonNullable<RegistryAggregate['manual_status_paint_modes']>
  >([]);
  const [filters, setFilters] = useState<RegistryAggregate['filters']>(undefined);
  const [reportingDashboard, setReportingDashboard] = useState<ClientOperationsReportingDashboard | null>(null);
  const [userCellFormatting, setUserCellFormatting] = useState<
    Record<string, ClientOperationsStoredCellPresentation>
  >({});
  const [userHiddenColumnKeys, setUserHiddenColumnKeys] = useState<string[]>([]);
  const [userSystemColumnWidths, setUserSystemColumnWidths] = useState<Record<string, number>>({});
  const [workspace, setWorkspace] = useState<RegistryWorkspaceAggregate | null>(null);
  const [query, setQuery] = useState<{
    q: string | null;
    sort_by: string | null;
    sort_dir: 'asc' | 'desc' | null;
    operational_period_key: string | null;
    filter_operational_reporting: string | null;
    filter_material: string | null;
    filter_payroll: string | null;
    filter_reporting_type: string | null;
    filter_business_type: string | null;
    filter_handler: string | null;
    filter_reporting_kpi: string | null;
    workspace_scope: string | null;
    workspace_subject_user_id: string | null;
  }>({
    q: null,
    sort_by: null,
    sort_dir: null,
    operational_period_key: null,
    filter_operational_reporting: null,
    filter_material: null,
    filter_payroll: null,
    filter_reporting_type: null,
    filter_business_type: null,
    filter_handler: null,
    filter_reporting_kpi: null,
    workspace_scope: null,
    workspace_subject_user_id: null,
  });
  const [period, setPeriod] = useState<{
    selected_period_key: string;
    default_period_key: string;
    available_periods: string[];
    available_period_sheets?: ClientOperationsPeriodSheetChrome[];
    selected_sheet_kind?: ClientOperationsPeriodSheetKind;
    work_start_data_protection?: NonNullable<RegistryAggregate['period']>['work_start_data_protection'];
    work_year?: NonNullable<RegistryAggregate['period']>['work_year'];
  } | null>(null);
  const [historicalSheet, setHistoricalSheet] = useState<ClientOperationsHistoricalSheetAggregate | null>(
    null,
  );
  const [userPeriodDataCopySourcePeriods, setUserPeriodDataCopySourcePeriods] = useState<string[]>([]);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const viewedPeriodKeyRef = useRef<string | null>(null);
  /** Aggregate period currently painted into rows/manualRows (null = transition). */
  const [renderedAggregatePeriodKey, setRenderedAggregatePeriodKey] = useState<string | null>(null);
  const periodCacheRef = useRef<Map<string, PeriodAggregateCacheEntry<RegistryAggregate>>>(new Map());
  const prefetchInflightRef = useRef<Set<string>>(new Set());
  const commandInFlightRef = useRef(0);
  /** Last backend-authoritative available_periods (not FE-optimistic). */
  const backendAvailablePeriodsRef = useRef<string[]>([]);
  const cacheOrganizationIdRef = useRef<string | null>(null);
  /** Once-per-entry / in-flight guard — never loop ensure on aggregate refresh. */
  const userSlotsEnsureRef = useRef<'idle' | 'pending' | 'done'>('idle');
  const identityCompleteRef = useRef<'idle' | 'pending' | 'done'>('idle');
  const periodSetupEmptyRef = useRef<'idle' | 'pending' | 'done'>('idle');
  const periodSetupKeyRef = useRef<string | null>(null);
  const manualRowsSetupRef = useRef<'idle' | 'pending' | 'done'>('idle');
  const manualRowsSetupKeyRef = useRef<string | null>(null);
  const [clientsNeedingSetup, setClientsNeedingSetup] = useState<
    NonNullable<RegistryAggregate['clients_needing_setup']> | null
  >(null);
  const [setupWarningOpen, setSetupWarningOpen] = useState(false);
  const [setupWarningCommandPending, setSetupWarningCommandPending] = useState(false);
  const [setupFolderRequest, setSetupFolderRequest] = useState<{ clientId: string; tab: string } | null>(
    null,
  );
  const setupWarningClosedTokenRef = useRef<string | null>(null);

  const activeOrganizationId =
    auth.status === 'authenticated' ? (auth.me.activeOrganizationId ?? null) : null;
  const identityEpoch = auth.identityEpoch;

  useEffect(() => {
    if (cacheOrganizationIdRef.current === `${identityEpoch}:${activeOrganizationId ?? ''}`) return;
    cacheOrganizationIdRef.current = `${identityEpoch}:${activeOrganizationId ?? ''}`;
    periodCacheRef.current.clear();
    prefetchInflightRef.current.clear();
    backendAvailablePeriodsRef.current = [];
    viewedPeriodKeyRef.current = null;
    setRenderedAggregatePeriodKey(null);
    setRows([]);
    setManualRows([]);
    setWorkspace(null);
    setError('');
    setModuleCatalogHint(false);
    setClientsNeedingSetup(null);
    setSetupWarningOpen(false);
    setSetupWarningCommandPending(false);
    setSetupFolderRequest(null);
    setupWarningClosedTokenRef.current = null;
    setLoading(true);
    loadAbortRef.current?.abort();
    loadSeqRef.current += 1;
  }, [activeOrganizationId, identityEpoch]);

  const toCacheQuery = useCallback(
    (src: {
      q?: string | null;
      filter_operational_reporting?: string | null;
      filter_material?: string | null;
      filter_payroll?: string | null;
      filter_reporting_type?: string | null;
      filter_business_type?: string | null;
      filter_handler?: string | null;
      filter_reporting_kpi?: string | null;
      sort_by?: string | null;
      workspace_scope?: string | null;
      workspace_subject_user_id?: string | null;
    }): ClientOperationsRegistryCacheQuery => ({
      q: src.q ?? null,
      filter_operational_reporting: src.filter_operational_reporting ?? null,
      filter_material: src.filter_material ?? null,
      filter_payroll: src.filter_payroll ?? null,
      filter_reporting_type: src.filter_reporting_type ?? null,
      filter_business_type: src.filter_business_type ?? null,
      filter_handler: src.filter_handler ?? null,
      filter_reporting_kpi: src.filter_reporting_kpi ?? null,
      sort_by: src.sort_by ?? null,
      workspace_scope: src.workspace_scope ?? null,
      workspace_subject_user_id: src.workspace_subject_user_id ?? null,
    }),
    [],
  );

  const registryUrl = useCallback(
    (params: Parameters<typeof moduleClientOperationsRegistry>[0] & {
      workspace_scope?: string | null;
      workspace_subject_user_id?: string | null;
    }) =>
      appendClientOperationsWorkspaceQuery(moduleClientOperationsRegistry(params), {
        workspace_scope: params?.workspace_scope ?? query.workspace_scope,
        workspace_subject_user_id:
          params?.workspace_subject_user_id ?? query.workspace_subject_user_id,
      }),
    [query.workspace_scope, query.workspace_subject_user_id],
  );

  const clearPeriodBoundPresentation = useCallback(() => {
    setRows([]);
    setManualRows([]);
    setRenderedAggregatePeriodKey(null);
    setUserColumnPeriodSetup(null);
    setManualRowsPeriodSetup(null);
    setUserCellFormatting({});
  }, []);
  const applyAggregate = useCallback(
    (
      data: RegistryAggregate,
      options?: { forcePeriodKey?: string; allowUnresolvedBootstrap?: boolean },
    ) => {
    const responsePeriod = resolveRegistryAggregatePeriodKey(data);
    const viewed = options?.forcePeriodKey ?? viewedPeriodKeyRef.current;
    const applySetupWarning = (aggregate: RegistryAggregate) => {
      const setup = aggregate.clients_needing_setup ?? null;
      setClientsNeedingSetup(setup);
      const token = String(setup?.clients_added_token ?? '').trim();
      if (setupWarningClosedTokenRef.current && token && setupWarningClosedTokenRef.current !== token) {
        setupWarningClosedTokenRef.current = null;
      }
      if (setup?.visible && setupWarningClosedTokenRef.current !== token) {
        setSetupWarningOpen(true);
      } else if (!setup?.visible) {
        setSetupWarningOpen(false);
      }
    };
    if (
      !shouldApplyPeriodAggregateResponse({
        responsePeriodKey: responsePeriod,
        viewedPeriodKey: viewed,
        allowUnresolvedBootstrap: options?.allowUnresolvedBootstrap === true,
      })
    ) {
      // Late / wrong / missing period never paints. Cache only when identity is explicit.
      // Setup warning is org-scoped, not period-scoped — still apply it on first entry.
      applySetupWarning(data);
      if (responsePeriod) {
        putPeriodAggregateCache(
          periodCacheRef.current,
          responsePeriod,
          data,
          toCacheQuery({
            q: data.query?.q ?? null,
            filter_operational_reporting: data.query?.filter_operational_reporting ?? null,
            filter_material: data.query?.filter_material ?? null,
            filter_payroll: data.query?.filter_payroll ?? null,
            filter_reporting_type: data.query?.filter_reporting_type ?? null,
            filter_business_type: data.query?.filter_business_type ?? null,
            filter_handler: data.query?.filter_handler ?? null,
            filter_reporting_kpi: data.query?.filter_reporting_kpi ?? null,
            sort_by: data.query?.sort_by ?? null,
            workspace_scope: data.query?.workspace_scope ?? null,
            workspace_subject_user_id: data.query?.workspace_subject_user_id ?? null,
          }),
        );
      }
      return false;
    }

    // Atomic: selected/viewed + rendered share the same explicit response period.
    viewedPeriodKeyRef.current = responsePeriod;
    setRows(Array.isArray(data?.rows) ? data.rows : []);
    setManualRows(Array.isArray(data?.manual_rows) ? data.manual_rows : []);
    setRenderedAggregatePeriodKey(responsePeriod);
    setAllowedActions(Array.isArray(data?.allowed_actions) ? data.allowed_actions : []);
    setNoteTypes(Array.isArray(data?.note_types) ? data.note_types : []);
    setColumns(Array.isArray(data?.columns) ? data.columns : []);
    setToolbarCapabilities(Array.isArray(data?.toolbar_capabilities) ? data.toolbar_capabilities : []);
    if (data?.custom_columns_capability) {
      setCustomColumnsCapability(data.custom_columns_capability);
      if (data.custom_columns_capability.user_slots_ready === true) {
        userSlotsEnsureRef.current = 'done';
      }
    }
    setUserColumnPeriodSetup(data?.user_column_period_setup ?? null);
    setManualRowsPeriodSetup(data?.manual_rows_period_setup ?? null);
    setColumnsNeedingLegacyBaseline(
      Array.isArray(data?.columns_needing_legacy_baseline) ? data.columns_needing_legacy_baseline : [],
    );
    if (Array.isArray(data?.manual_status_paint_modes)) {
      setManualStatusPaintModes(data.manual_status_paint_modes);
    }
    if (data?.filters) setFilters(data.filters);
    setReportingDashboard(data?.reporting_dashboard ?? null);
    setUserCellFormatting(hydrateClientOperationsUserCellFormatting(data?.user_cell_formatting));
    setUserHiddenColumnKeys(
      sanitizeClientOperationsHiddenColumnKeys(
        Array.isArray(data?.user_hidden_column_keys) ? data.user_hidden_column_keys : [],
      ),
    );
    setUserSystemColumnWidths(
      Object.fromEntries(
        Object.entries(data?.user_system_column_widths ?? {}).flatMap(([key, value]) =>
          typeof value === 'number' && Number.isFinite(value)
            ? [[key, clampClientOperationsColumnWidth(value)]]
            : [],
        ),
      ),
    );
    if (data?.workspace) setWorkspace(data.workspace);
    if (data?.query) {
      setQuery({
        q: data.query.q ?? null,
        sort_by: data.query.sort_by ?? null,
        sort_dir: data.query.sort_dir ?? null,
        operational_period_key:
          data.period?.selected_period_key ?? data.query.operational_period_key ?? null,
        filter_operational_reporting: data.query.filter_operational_reporting ?? null,
        filter_material: data.query.filter_material ?? null,
        filter_payroll: data.query.filter_payroll ?? null,
        filter_reporting_type: data.query.filter_reporting_type ?? null,
        filter_business_type: data.query.filter_business_type ?? null,
        filter_handler: data.query.filter_handler ?? null,
        filter_reporting_kpi: data.query.filter_reporting_kpi ?? null,
        workspace_scope: data.query.workspace_scope ?? null,
        workspace_subject_user_id: data.query.workspace_subject_user_id ?? null,
      });
    } else if (data.period?.selected_period_key) {
      setQuery((current) => ({ ...current, operational_period_key: data.period!.selected_period_key }));
    }
    if (data.period) {
      setPeriod({
        selected_period_key: data.period.selected_period_key,
        default_period_key: data.period.default_period_key,
        available_periods: Array.isArray(data.period.available_periods)
          ? data.period.available_periods
          : [],
        available_period_sheets: Array.isArray(data.period.available_period_sheets)
          ? data.period.available_period_sheets
          : [],
        selected_sheet_kind: data.period.selected_sheet_kind,
        work_start_data_protection: data.period.work_start_data_protection ?? null,
        work_year: data.period.work_year,
      });
      viewedPeriodKeyRef.current = data.period.selected_period_key;
    }
    setHistoricalSheet(data.historical_sheet ?? null);
    setUserPeriodDataCopySourcePeriods(
      Array.isArray(data?.user_period_data_copy_source_periods)
        ? data.user_period_data_copy_source_periods
        : [],
    );
    if (data.period) {
      putPeriodAggregateCache(
        periodCacheRef.current,
        data.period.selected_period_key,
        data,
        toCacheQuery({
          q: data.query?.q ?? null,
          filter_operational_reporting: data.query?.filter_operational_reporting ?? null,
          filter_material: data.query?.filter_material ?? null,
          filter_payroll: data.query?.filter_payroll ?? null,
          filter_reporting_type: data.query?.filter_reporting_type ?? null,
          filter_business_type: data.query?.filter_business_type ?? null,
          filter_handler: data.query?.filter_handler ?? null,
            filter_reporting_kpi: data.query?.filter_reporting_kpi ?? null,
          sort_by: data.query?.sort_by ?? null,
          workspace_scope: data.query?.workspace_scope ?? null,
          workspace_subject_user_id: data.query?.workspace_subject_user_id ?? null,
        }),
      );
      if (Array.isArray(data.period.available_periods)) {
        backendAvailablePeriodsRef.current = data.period.available_periods;
      }
    }
    setError('');
    applySetupWarning(data);
    return true;
  }, [toCacheQuery]);

  const prefetchPeriods = useCallback(
    (
      baseQuery: {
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
        workspace_scope?: string | null;
        workspace_subject_user_id?: string | null;
      },
      selectedPeriodKey: string,
      availablePeriods: string[],
    ) => {
      // Active search (`q`) or business filters: never fan-out adjacent-period prefetches
      // (each is a full registry GET). Resumes when q is empty and no filter is active.
      if (!shouldPrefetchAdjacentPeriods(baseQuery)) return;
      if (commandInFlightRef.current > 0) return;
      if (userSlotsEnsureRef.current === 'pending') return;
      if (periodSetupEmptyRef.current === 'pending') return;
      if (manualRowsSetupRef.current === 'pending') return;
      const cacheQuery = toCacheQuery(baseQuery);
      const keys = selectPeriodPrefetchKeys({ selectedPeriodKey, availablePeriods, max: 1 });
      for (const key of keys) {
        if (getPeriodAggregateCache(periodCacheRef.current, key, cacheQuery)) continue;
        if (prefetchInflightRef.current.has(key)) continue;
        prefetchInflightRef.current.add(key);
        void apiJson<RegistryAggregate>(
          registryUrl({
            ...baseQuery,
            operational_period_key: key,
            workspace_scope: baseQuery.workspace_scope ?? null,
            workspace_subject_user_id: baseQuery.workspace_subject_user_id ?? null,
          }),
        )
          .then((data) => {
            const responsePeriod = resolveRegistryAggregatePeriodKey(data);
            if (
              !shouldCachePrefetchAggregate({
                requestedPeriodKey: key,
                responsePeriodKey: responsePeriod,
              })
            ) {
              return;
            }
            putPeriodAggregateCache(periodCacheRef.current, key, data, cacheQuery);
          })
          .catch(() => {})
          .finally(() => {
            prefetchInflightRef.current.delete(key);
          });
      }
    },
    [registryUrl, toCacheQuery],
  );

  const loadRegistry = useCallback(
    (
      nextQuery: {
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
        workspace_scope?: string | null;
        workspace_subject_user_id?: string | null;
      },
      options?: { quiet?: boolean; preferCache?: boolean },
    ) => {
      const periodKey = nextQuery.operational_period_key ?? null;
      let paintedFromCache = false;
      const cacheQuery = toCacheQuery(nextQuery);
      if (periodKey) {
        viewedPeriodKeyRef.current = periodKey;
        setQuery({
          q: nextQuery.q ?? null,
          sort_by: nextQuery.sort_by ?? null,
          sort_dir: nextQuery.sort_dir ?? null,
          operational_period_key: periodKey,
          filter_operational_reporting: nextQuery.filter_operational_reporting ?? null,
          filter_material: nextQuery.filter_material ?? null,
          filter_payroll: nextQuery.filter_payroll ?? null,
          filter_reporting_type: nextQuery.filter_reporting_type ?? null,
          filter_business_type: nextQuery.filter_business_type ?? null,
          filter_handler: nextQuery.filter_handler ?? null,
          filter_reporting_kpi: nextQuery.filter_reporting_kpi ?? null,
          workspace_scope: nextQuery.workspace_scope ?? null,
          workspace_subject_user_id: nextQuery.workspace_subject_user_id ?? null,
        });
        setPeriod((current) => {
          if (!current) {
            return {
              selected_period_key: periodKey,
              default_period_key: periodKey,
              available_periods: [periodKey],
            };
          }
          const selectedYear = periodKey.slice(0, 4);
          const tabYear = current.available_periods.find((key) => key.length >= 4)?.slice(0, 4);
          if (tabYear && selectedYear !== tabYear) {
            return {
              ...current,
              selected_period_key: periodKey,
              available_periods: [periodKey],
            };
          }
          const available = current.available_periods.includes(periodKey)
            ? current.available_periods
            : [...current.available_periods, periodKey].sort();
          return {
            ...current,
            selected_period_key: periodKey,
            available_periods: available,
          };
        });
        if (options?.preferCache !== false) {
          const cached = getPeriodAggregateCache(periodCacheRef.current, periodKey, cacheQuery);
          if (cached) {
            applyAggregate(cached, { forcePeriodKey: periodKey });
            paintedFromCache = true;
            // Quiet refresh after instant paint.
            options = { ...options, quiet: true };
          } else {
            // Cache miss: never leave previous-period rows under the new tab.
            clearPeriodBoundPresentation();
          }
        }
      } else {
        setQuery({
          q: nextQuery.q ?? null,
          sort_by: nextQuery.sort_by ?? null,
          sort_dir: nextQuery.sort_dir ?? null,
          operational_period_key: null,
          filter_operational_reporting: nextQuery.filter_operational_reporting ?? null,
          filter_material: nextQuery.filter_material ?? null,
          filter_payroll: nextQuery.filter_payroll ?? null,
          filter_reporting_type: nextQuery.filter_reporting_type ?? null,
          filter_business_type: nextQuery.filter_business_type ?? null,
          filter_handler: nextQuery.filter_handler ?? null,
          filter_reporting_kpi: nextQuery.filter_reporting_kpi ?? null,
          workspace_scope: nextQuery.workspace_scope ?? null,
          workspace_subject_user_id: nextQuery.workspace_subject_user_id ?? null,
        });
      }

      loadAbortRef.current?.abort();
      const ac = new AbortController();
      loadAbortRef.current = ac;
      const seq = ++loadSeqRef.current;
      // Period switches / search must not dim; only true cold mount uses loading.
      if (!options?.quiet) setLoading(true);
      setError('');
      setModuleCatalogHint(false);
      return apiJson<RegistryAggregate>(
        registryUrl({
          ...nextQuery,
          workspace_scope: nextQuery.workspace_scope ?? null,
          workspace_subject_user_id: nextQuery.workspace_subject_user_id ?? null,
        }),
        {
          signal: ac.signal,
        },
      )
        .then((data) => {
          if (seq !== loadSeqRef.current) {
            // Superseded by a newer load or authoritative mutation (e.g. status paint).
            // Do NOT cache — stale quiet GETs must not poison period cache / wipe paints.
            return;
          }
          const painted = applyAggregate(data, {
            // Fresh entry: operational_period_key was null → viewed unresolved.
            // Backend-selected period is allowed to establish the initial view.
            allowUnresolvedBootstrap: !periodKey,
          });
          if (!painted) return;
          if (seq !== loadSeqRef.current) return;
          const selected = resolveRegistryAggregatePeriodKey(data);
          if (!selected || viewedPeriodKeyRef.current !== selected) return;
          const available = data.period?.available_periods ?? [];
          window.setTimeout(() => {
            if (commandInFlightRef.current > 0) return;
            if (userSlotsEnsureRef.current === 'pending') return;
            if (periodSetupEmptyRef.current === 'pending') return;
            if (manualRowsSetupRef.current === 'pending') return;
            if (seq !== loadSeqRef.current) return;
            prefetchPeriods(
            {
              q: nextQuery.q,
              sort_by: nextQuery.sort_by,
              sort_dir: nextQuery.sort_dir,
              filter_operational_reporting: nextQuery.filter_operational_reporting ?? null,
              filter_material: nextQuery.filter_material ?? null,
              filter_payroll: nextQuery.filter_payroll ?? null,
              filter_reporting_type: nextQuery.filter_reporting_type ?? null,
              filter_business_type: nextQuery.filter_business_type ?? null,
              filter_handler: nextQuery.filter_handler ?? null,
          filter_reporting_kpi: nextQuery.filter_reporting_kpi ?? null,
              workspace_scope: nextQuery.workspace_scope ?? null,
              workspace_subject_user_id: nextQuery.workspace_subject_user_id ?? null,
            },
            selected,
            available,
          );
          }, userSlotsEnsureRef.current === 'done' ? 400 : 2500);
        })
        .catch((e) => {
          if (
            isIgnorableClientOperationsRegistryLoadFailure({
              error: e,
              signalAborted: ac.signal.aborted,
              quiet: options?.quiet,
              paintedFromCache,
            })
          ) {
            return;
          }
          if (seq !== loadSeqRef.current) return;
          const apiLike = e instanceof ApiError
            ? { code: e.code, status: e.status, message: e.message }
            : e instanceof Error
              ? { message: e.message }
              : {};
          if (isModuleEntitlementDenied(apiLike)) {
            setModuleCatalogHint(true);
            setError(t(moduleEntitlementErrorKey(apiLike)));
          } else {
            setError(userFacingApiMessage(e) || t('clientOperations.loadFailed'));
          }
          // Drop optimistic first-touch tab if backend never confirmed it.
          if (periodKey && !getPeriodAggregateCache(periodCacheRef.current, periodKey, cacheQuery)) {
            const backendPeriods = backendAvailablePeriodsRef.current;
            setPeriod((current) => {
              if (!current) return current;
              const fallback =
                backendPeriods.find((p) => p !== periodKey) ??
                current.available_periods.find((p) => p !== periodKey) ??
                current.default_period_key;
              return {
                ...current,
                selected_period_key: fallback,
                available_periods: backendPeriods.length
                  ? backendPeriods
                  : current.available_periods.filter((p) => p !== periodKey),
              };
            });
            viewedPeriodKeyRef.current =
              backendPeriods.find((p) => p !== periodKey) ??
              backendPeriods[0] ??
              null;
          }
        })
        .finally(() => {
          if (seq !== loadSeqRef.current) return;
          if (!options?.quiet) setLoading(false);
          // Current generation settled (painted, rejected by period guard, or failed) → search no longer pending.
          setQueryRefreshPending(false);
        });
    },
    [applyAggregate, clearPeriodBoundPresentation, prefetchPeriods, registryUrl, toCacheQuery],
  );

  const reloadRegistry = useCallback(
    (options?: { bypassCache?: boolean }) => {
      if (options?.bypassCache) periodCacheRef.current.clear();
      return loadRegistry(query, { quiet: true, preferCache: options?.bypassCache ? false : undefined });
    },
    [loadRegistry, query],
  );

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void loadRegistry(query);
    return () => {
      loadAbortRef.current?.abort();
      loadSeqRef.current += 1;
    };
    // Identity / org reload only. Query changes go through onQueryChange handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- identity reload, not query
  }, [auth.status, identityEpoch, activeOrganizationId]);

  const onQueryChange = useCallback(
    (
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
      },
      options?: { quiet?: boolean },
    ) => {
      // Immediate quiet aggregate reload. Cache is keyed by period+search+filters —
      // do NOT wipe the whole period cache on every dropdown change.
      // Search-term change → pending indicator inside the search field (filter-only changes do not flag it).
      if ((next.q ?? null) !== (query.q ?? null)) setQueryRefreshPending(true);
      void loadRegistry(
        {
          ...query,
          ...next,
          operational_period_key: query.operational_period_key,
          workspace_scope: query.workspace_scope,
          workspace_subject_user_id: query.workspace_subject_user_id,
        },
        { quiet: options?.quiet !== false, preferCache: true },
      );
    },
    [loadRegistry, query],
  );

  const onWorkspaceChange = useCallback(
    (optionValue: string) => {
      const decoded = decodeClientOperationsWorkspaceOptionValue(optionValue);
      // Workspace switch preserves operational period (independent dimensions).
      periodCacheRef.current.clear();
      prefetchInflightRef.current.clear();
      clearPeriodBoundPresentation();
      void loadRegistry(
        {
          ...query,
          workspace_scope: decoded.workspace_scope,
          workspace_subject_user_id: decoded.workspace_subject_user_id,
        },
        { quiet: false, preferCache: false },
      );
    },
    [clearPeriodBoundPresentation, loadRegistry, query],
  );

  const onPeriodChange = useCallback(
    (operationalPeriodKey: string) => {
      // Instant tab + cache paint (key includes active filters); quiet network refresh.
      void loadRegistry(
        {
          ...query,
          operational_period_key: operationalPeriodKey,
        },
        { quiet: true, preferCache: true },
      );
    },
    [loadRegistry, query],
  );

  /** Invalidate in-flight quiet GETs so older aggregates cannot overwrite newer writes. */
  const invalidateStaleLoads = useCallback(() => {
    loadSeqRef.current += 1;
    // The in-flight quiet GET can no longer paint; the authoritative command aggregate is the truth.
    setQueryRefreshPending(false);
  }, []);

  const onRegistryCommand = useCallback(
    (body: Record<string, unknown>, options?: { applyAggregate?: boolean; requireApplied?: boolean }) => {
      commandInFlightRef.current += 1;
      const requestedPeriod = resolveRegistryCommandRequestedPeriod({
        bodyPeriodKey: body.operational_period_key,
        viewedPeriodKey: viewedPeriodKeyRef.current,
        queryPeriodKey: query.operational_period_key,
      });
      return apiJson<RegistryAggregate>(moduleClientOperationsRegistryCommands(), {
        method: 'POST',
        body: JSON.stringify({
          ...body,
          query: {
            ...query,
            operational_period_key: requestedPeriod,
          },
        }),
      })
        .then((data) => {
          const appliedToView = options?.applyAggregate === false ? false : applyAggregate(data);
          const decision = resolveRegistryCommandApplyDecision({
            applyAggregate: options?.applyAggregate !== false,
            requireApplied: options?.requireApplied === true,
            appliedToView,
            requestedPeriodKey: requestedPeriod,
            responsePeriodKey: resolveRegistryAggregatePeriodKey(data),
            viewedPeriodKey: viewedPeriodKeyRef.current,
          });
          if (!decision.ok) {
            const error = new Error('registry aggregate was not applied to the selected period');
            (error as Error & { code?: string }).code = 'AGGREGATE_NOT_APPLIED';
            throw error;
          }
          return data;
        })
        .finally(() => {
          commandInFlightRef.current = Math.max(0, commandInFlightRef.current - 1);
        });
    },
    [applyAggregate, query],
  );

  const persistSetupWarningDismissed = useCallback(
    (dismissed: boolean) => {
      setSetupWarningCommandPending(true);
      return onRegistryCommand({
        command: CLIENT_OPERATIONS_SETUP_WARNING_DISMISSED_COMMAND,
        dismissed,
      }).finally(() => {
        setSetupWarningCommandPending(false);
      });
    },
    [onRegistryCommand],
  );

  const closeSetupWarningForVisit = useCallback((token: string) => {
    setupWarningClosedTokenRef.current = token;
    setSetupWarningOpen(false);
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!canEdit) {
      userSlotsEnsureRef.current = 'done';
      return;
    }
    if (customColumnsCapability.user_slots_ready === true) {
      userSlotsEnsureRef.current = 'done';
      return;
    }
    if (!customColumnsCapability.can_create) {
      userSlotsEnsureRef.current = 'done';
      return;
    }
    if (userSlotsEnsureRef.current !== 'idle') return;
    userSlotsEnsureRef.current = 'pending';
    void onRegistryCommand({ command: 'ensure_client_operations_user_column_slots' })
      .catch(() => {})
      .finally(() => {
        userSlotsEnsureRef.current = 'done';
      });
  }, [loading, canEdit, customColumnsCapability.can_create, customColumnsCapability.user_slots_ready, onRegistryCommand]);

  useEffect(() => {
    if (loading) return;
    if (!canEdit) return;
    const setup = userColumnPeriodSetup;
    if (!setup?.needed) return;
    if ((setup.eligible_columns?.length ?? 0) > 0) return;
    const key = setup.operational_period_key;
    if (viewedPeriodKeyRef.current && key !== viewedPeriodKeyRef.current) return;
    if (periodSetupKeyRef.current !== key) {
      periodSetupKeyRef.current = key;
      periodSetupEmptyRef.current = 'idle';
    }
    if (periodSetupEmptyRef.current !== 'idle') return;
    periodSetupEmptyRef.current = 'pending';
    void onRegistryCommand({
      command: 'initialize_client_operations_user_columns_for_period',
      operational_period_key: key,
      column_ids: [],
    })
      .catch(() => {})
      .finally(() => {
        periodSetupEmptyRef.current = 'done';
      });
  }, [loading, canEdit, userColumnPeriodSetup, onRegistryCommand]);

  useEffect(() => {
    if (loading) return;
    if (!canEdit) return;
    const setup = manualRowsPeriodSetup;
    if (!setup?.needed) return;
    const key = setup.operational_period_key;
    if (viewedPeriodKeyRef.current && key !== viewedPeriodKeyRef.current) return;
    if (manualRowsSetupKeyRef.current !== key) {
      manualRowsSetupKeyRef.current = key;
      manualRowsSetupRef.current = 'idle';
    }
    if (manualRowsSetupRef.current !== 'idle') return;
    manualRowsSetupRef.current = 'pending';
    void onRegistryCommand({
      command: 'initialize_client_operations_manual_rows_for_period',
      operational_period_key: key,
    })
      .catch(() => {})
      .finally(() => {
        manualRowsSetupRef.current = 'done';
      });
  }, [loading, canEdit, manualRowsPeriodSetup, onRegistryCommand]);

  useEffect(() => {
    if (loading) return;
    if (!canEdit) return;
    if (period?.work_year?.needs_identity_completion !== true) return;
    if (identityCompleteRef.current !== 'idle') return;
    identityCompleteRef.current = 'pending';
    void onRegistryCommand({ command: 'complete_client_operations_incomplete_work_years' })
      .catch(() => {
        identityCompleteRef.current = 'idle';
      })
      .finally(() => {
        if (identityCompleteRef.current === 'pending') identityCompleteRef.current = 'done';
      });
  }, [loading, canEdit, period?.work_year?.needs_identity_completion, onRegistryCommand]);

  if (auth.status !== 'authenticated') {
    return (
      <p className="nx-co-sheet__loading" role="status">
        {t('clientOperations.loading')}
      </p>
    );
  }

  const selectedPeriodKey =
    period?.selected_period_key ?? query.operational_period_key ?? null;
  const periodContentPending = !canRenderPeriodBoundRows({
    selectedPeriodKey,
    renderedAggregatePeriodKey,
  });

  return (
    <>
      {moduleCatalogHint ? (
        <div className="nx-glass-alert nx-glass-alert--error" role="alert" data-testid="co-module-not-active">
          <p>{error}</p>
          <button
            type="button"
            className="nx-btn nx-btn-taxes-compact"
            onClick={() => navigate('/modules')}
          >
            {t('clientOperations.openModuleCatalog')}
          </button>
        </div>
      ) : null}
    <ClientOperationsRegistryView
      rows={rows}
      onRowsChange={setRows}
      manualRows={manualRows}
      noteTypes={noteTypes}
      loading={loading}
      searchPending={queryRefreshPending}
      periodContentPending={periodContentPending}
      renderedAggregatePeriodKey={renderedAggregatePeriodKey}
      error={moduleCatalogHint ? '' : error}
      canEdit={canEdit}
      canCreateCoreClient={allowedActions.includes('create_core_client')}
      pendingOpenClientId={pendingOpenClientId ?? setupFolderRequest?.clientId ?? null}
      pendingOpenTab={setupFolderRequest?.tab ?? null}
      pendingOpenClientSnapshot={
        pendingOpen
          ? {
              client_name: pendingOpen.openClientName ?? null,
              tax_id: pendingOpen.openClientTaxId ?? null,
              email: pendingOpen.openClientEmail ?? null,
              phone: pendingOpen.openClientPhone ?? null,
            }
          : null
      }
      onPendingOpenConsumed={() => {
        if (pendingOpenClientId) navigate('.', { replace: true, state: {} });
        setSetupFolderRequest(null);
      }}
      showPageHeader={false}
      onReloadRegistry={(options) => void reloadRegistry(options)}
      variant="spreadsheet"
      titleHe={t('clientOperations.moduleTitle')}
      columns={columns}
      toolbarCapabilities={toolbarCapabilities}
      customColumnsCapability={customColumnsCapability}
      userColumnPeriodSetup={userColumnPeriodSetup}
      columnsNeedingLegacyBaseline={columnsNeedingLegacyBaseline}
      manualStatusPaintModes={manualStatusPaintModes}
      filters={filters}
      reportingDashboard={reportingDashboard}
      workspace={workspace}
      onWorkspaceChange={onWorkspaceChange}
      query={query}
      onQueryChange={onQueryChange}
      onRegistryCommand={onRegistryCommand}
      onApplyAggregate={applyAggregate}
      onInvalidateStaleLoads={invalidateStaleLoads}
      period={period}
      historicalSheet={historicalSheet}
      userPeriodDataCopySourcePeriods={userPeriodDataCopySourcePeriods}
      onPeriodChange={onPeriodChange}
      userCellFormatting={userCellFormatting}
      userHiddenColumnKeys={userHiddenColumnKeys}
      userSystemColumnWidths={userSystemColumnWidths}
      widthScope={{
        userId: auth.me.user.id,
        organizationId: auth.me.activeOrganizationId ?? '',
      }}
    />
    {setupWarningOpen && clientsNeedingSetup && clientsNeedingSetup.visible ? (
      <div
        className={withDeepOceanOverlayClass(
          'nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass nx-co-setup-warning-overlay',
        )}
        dir={lang === 'he' ? 'rtl' : 'ltr'}
      >
        <div
          className={withDeepOceanModalClass(
            'nx-clients-modal nx-co-setup-warning-modal nx-co-setup-warning-modal--taxes',
          )}
          role="dialog"
          aria-modal="true"
          aria-labelledby="nx-co-setup-warning-title"
          data-testid="client-operations-setup-warning"
        >
          <div className="nx-modal-header nx-clients-modal__head">
            <div className="nx-co-setup-warning-brand">
              <img className="nx-co-setup-warning-logo" src={logoSrc} alt="" />
              <h3 id="nx-co-setup-warning-title" className="nx-modal-title">
                {t(clientsNeedingSetup.title_key)}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => closeSetupWarningForVisit(String(clientsNeedingSetup.clients_added_token ?? '').trim())}
              className="nx-modal-close nx-clients-modal__close"
              aria-label={t(clientsNeedingSetup.close_key)}
            >
              ×
            </button>
          </div>
          <div className="nx-modal-body nx-clients-form">
            <div className="nx-clients-form__body">
              <p>{t(clientsNeedingSetup.count_key).replace('{{count}}', String(clientsNeedingSetup.count))}</p>
              <p>{t(clientsNeedingSetup.explanation_key)}</p>
              <div className="nx-co-setup-warning-scroll">
                <table className="nx-co-setup-warning-table">
                  <thead>
                    <tr>
                      <th>{t(clientsNeedingSetup.client_column_key)}</th>
                      <th>{t(clientsNeedingSetup.missing_column_key)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clientsNeedingSetup.clients.map((client) => (
                      <tr key={client.client_id}>
                        <td>
                          <button
                            type="button"
                            className="nx-co-setup-warning-name"
                            onClick={() => {
                              closeSetupWarningForVisit(
                                String(clientsNeedingSetup.clients_added_token ?? '').trim(),
                              );
                              setSetupFolderRequest({ clientId: client.client_id, tab: 'taxes' });
                            }}
                          >
                            {client.display_name}
                          </button>
                        </td>
                        <td>
                          {client.missing_settings.map((item) => t(item.label_key)).join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="nx-modal-footer nx-tax-nested-modal-footer nx-clients-form__footer nx-co-setup-warning-footer">
              <label className="nx-co-setup-warning-checkbox">
                <input
                  type="checkbox"
                  checked={Boolean(clientsNeedingSetup.dismissed)}
                  disabled={setupWarningCommandPending}
                  onChange={(event) => {
                    void persistSetupWarningDismissed(event.target.checked);
                  }}
                />
                <span>{t(clientsNeedingSetup.dont_show_again_key)}</span>
              </label>
              <button
                type="button"
                className="nx-btn nx-btn-primary nx-btn-taxes-compact"
                onClick={() =>
                  closeSetupWarningForVisit(String(clientsNeedingSetup.clients_added_token ?? '').trim())
                }
              >
                {t(clientsNeedingSetup.close_key)}
              </button>
          </div>
        </div>
      </div>
    ) : null}
    </>
  );
}
