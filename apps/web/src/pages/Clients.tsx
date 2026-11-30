import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { apiJson, apiFetch, userFacingApiMessage } from '../api/client';
import {
  orgClients,
  orgClientsImportPreview,
  orgClientsImportCommand,
  orgClientsImportReviewCommand,
  orgClientsImportTemplateXlsx,
  orgClientsExport,
  orgClientsBulkMarkActive,
  orgClientsBulkMarkInactive,
  orgClientsBulkArchive,
  orgClientsBulkRestore,
  orgClientsBulkExport,
  orgClientUpdateCommand,
} from '../api/endpoints';
import { useI18n } from '../i18n/I18nProvider';
import { GlassFilePicker } from '../components/glass/GlassFilePicker';
import {
  canonicalCreatedClientId,
  createdClientDestination,
  createdClientOpenLocationState,
} from './client-create-navigation.pure';
import {
  beginExclusiveSubmit,
  buildCreateClientCommandPayload,
  buildUpdateClientCommandPayload,
  draftFromClientListRow,
  endExclusiveSubmit,
  firstInvalidCreateClientFocusField,
  mapCreateClientCommandError,
  validateCreateClientDraft,
  type CreateClientField,
} from './client-create-form.pure';
import { AccountRequiredMark } from '../components/glass/AccountRequiredMark';
import { clientImportExamplePresentation } from './client-import-example.pure';
import {
  importRowDecisionsPayload,
  visibleImportProblemRows,
  type ImportReviewFilter,
  type ImportRowDecision,
} from './client-import-review.pure';
import '../styles/nx-glass-surface.css';
import '../styles/nx-clients.css';
import '../styles/nx-office-deep-ocean.css';
import '../styles/nx-client-create-royal-glass.css';
import '../styles/nx-client-create-navy-royal-glass.css';
import '../styles/nx-client-create-deep-ocean-glass.css';
import '../styles/nx-mobile-office.css';

type CreateClientModalAppearance =
  | 'current'
  | 'royal-glass'
  | 'navy-royal-glass'
  | 'deep-ocean-glass';

/**
 * Create Client modal visual experiment switch (local, not a user setting).
 * current            — original production appearance in nx-clients.css
 * royal-glass        — bright royal-blue glass (nx-client-create--royal-glass)
 * navy-royal-glass   — restrained navy glass (nx-client-create--navy-royal-glass)
 * deep-ocean-glass   — brighter translucent ocean glass (nx-client-create--deep-ocean-glass)
 * Rollback: change this assignment. Do not delete prior modal CSS.
 */
const CREATE_CLIENT_MODAL_APPEARANCE: CreateClientModalAppearance = 'deep-ocean-glass';

function createClientOverlayClass(appearance: CreateClientModalAppearance): string {
  if (appearance === 'royal-glass') {
    return 'nx-clients-overlay nx-client-create nx-client-create--royal-glass';
  }
  if (appearance === 'navy-royal-glass') {
    return 'nx-clients-overlay nx-client-create nx-client-create--navy-royal-glass';
  }
  if (appearance === 'deep-ocean-glass') {
    return 'nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass';
  }
  return 'nx-clients-overlay nx-client-create';
}

const VIEW_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'all', labelKey: 'clients.views.all' },
  { value: 'active', labelKey: 'clients.views.active' },
  { value: 'inactive', labelKey: 'clients.views.inactive' },
  { value: 'archived', labelKey: 'clients.views.archived' },
  { value: 'business_customer', labelKey: 'clients.views.business_customer' },
  { value: 'individual_customer', labelKey: 'clients.views.individual_customer' },
  { value: 'supplier', labelKey: 'clients.views.supplier' },
  { value: 'partner', labelKey: 'clients.views.partner' },
  { value: 'other', labelKey: 'clients.views.other' },
  { value: 'recently_updated', labelKey: 'clients.views.recently_updated' },
  { value: 'missing_tax_id', labelKey: 'clients.views.missing_tax_id' },
  { value: 'duplicate_candidates', labelKey: 'clients.views.duplicate_candidates' },
];

/** Single sort dropdown: value maps to backend sort_by + sort_dir. */
const SORT_OPTIONS: { value: string; sort_by: string; sort_dir: 'asc' | 'desc'; labelKey: string }[] = [
  { value: 'display_name_asc', sort_by: 'display_name', sort_dir: 'asc', labelKey: 'clients.sort.nameAZ' },
  { value: 'display_name_desc', sort_by: 'display_name', sort_dir: 'desc', labelKey: 'clients.sort.nameZA' },
  { value: 'created_at_desc', sort_by: 'created_at', sort_dir: 'desc', labelKey: 'clients.sort.createdNewest' },
  { value: 'created_at_asc', sort_by: 'created_at', sort_dir: 'asc', labelKey: 'clients.sort.createdOldest' },
  { value: 'updated_at_desc', sort_by: 'updated_at', sort_dir: 'desc', labelKey: 'clients.sort.updatedNewest' },
  { value: 'updated_at_asc', sort_by: 'updated_at', sort_dir: 'asc', labelKey: 'clients.sort.updatedOldest' },
  { value: 'status_asc', sort_by: 'status', sort_dir: 'asc', labelKey: 'clients.sort.status' },
];
const DEFAULT_SORT_OPTION = 'display_name_asc';
function lookupLabel(t: (key: string) => string, key: string, raw: string): string {
  const translated = t(key);
  return translated === key ? raw : translated;
}

function businessTypeDisplay(row: { business_type_display?: string; business_type_display_he: string }): string {
  const localized = String(row.business_type_display ?? '').trim();
  return localized || row.business_type_display_he;
}

function getSortParams(sortOption: string): { sort_by: string; sort_dir: 'asc' | 'desc' } {
  const found = SORT_OPTIONS.find((o) => o.value === sortOption);
  if (found) return { sort_by: found.sort_by, sort_dir: found.sort_dir };
  const def = SORT_OPTIONS.find((o) => o.value === DEFAULT_SORT_OPTION)!;
  return { sort_by: def.sort_by, sort_dir: def.sort_dir };
}

interface ClientRow {
  id: string;
  tax_id?: string;
  client_type: string;
  display_name: string;
  legal_name: string | null;
  status: string;
  lifecycle_state: string;
  is_archived: boolean;
  created_at: string;
  updated_at?: string;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  country_code?: string | null;
  city?: string | null;
  street?: string | null;
  postal_code?: string | null;
  business_type?: string | null;
  business_type_display?: string;
  business_type_display_he: string;
}

type ImportRowOutcome = 'created' | 'updated' | 'unchanged' | 'skipped' | 'rejected' | 'failed';
type ImportResultsFilter = 'all' | 'created' | 'updated' | 'unchanged' | 'skipped' | 'errors';

type ImportResultRow = {
  excel_row: number;
  name: string;
  tax_id: string;
  outcome: ImportRowOutcome;
  decision?: 'include' | 'exclude' | 'auto';
  reason_code?: string;
  problem_fields?: string[];
  source_value?: string;
};

type ImportProblemMatch = {
  kind: 'excel_row' | 'organization_client';
  excel_row?: number;
  name: string;
  tax_id: string;
  email?: string;
  phone?: string;
  business_type?: string;
};

type ImportProblemRow = {
  excel_row: number;
  name: string;
  tax_id: string;
  email?: string;
  phone?: string;
  business_type?: string;
  category: 'duplicate' | 'error';
  codes: string[];
  source_values?: Record<string, string>;
  matches?: ImportProblemMatch[];
  field_comparisons?: Array<{ field: string; excel_value: string; match_value: string; same: boolean }>;
  importable?: boolean;
  can_import: boolean;
  blocking_reasons?: string[];
  review_required?: boolean;
};

type ImportCommandResults = {
  completion: 'success' | 'partial' | 'failed';
  reconciliation_ok: boolean;
  data_row_count: number;
  skipped_blank_count: number;
  created_count: number;
  updated_count: number;
  unchanged_count: number;
  skipped_count?: number;
  rejected_count: number;
  failed_count: number;
  file_duplicate_count: number;
  rows: ImportResultRow[];
  report_xlsx_base64: string;
  report_filename: string;
};

export function Clients() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { t, lang } = useI18n();
  const importExample = clientImportExamplePresentation(lang, (field) => t(`clients.import.mapField.${field}`));
  const [list, setList] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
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
  const [createBusinessType, setCreateBusinessType] = useState('');
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [businessTypeOptions, setBusinessTypeOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createInvalidField, setCreateInvalidField] = useState<CreateClientField | null>(null);
  const createInFlightRef = useRef(false);
  const createTaxIdRef = useRef<HTMLInputElement>(null);
  const createNameRef = useRef<HTMLInputElement>(null);
  const createPhoneRef = useRef<HTMLInputElement>(null);
  const createEmailRef = useRef<HTMLInputElement>(null);
  const createTypeRef = useRef<HTMLSelectElement>(null);
  const [showImport, setShowImport] = useState(false);
  const [importAccept, setImportAccept] = useState<'.csv' | '.xlsx'>('.csv');
  const [importPickedFile, setImportPickedFile] = useState<File | null>(null);
  const [importFile, setImportFile] = useState<{ csv?: string; file_base64?: string; filename?: string } | null>(null);
  const [importColumnMap, setImportColumnMap] = useState<Record<string, string | undefined>>({});
  const [importPreview, setImportPreview] = useState<{
    valid_rows: Array<{ row_index: number; name: string; email?: string; company_name?: string; tax_id: string; phone?: string; business_type?: string }>;
    duplicates: Array<{ row_index: number; name: string; tax_id: string; reason_code?: string }>;
    invalid_rows: Array<{ row_index: number; codes: string[]; name: string; tax_id: string; source_value?: string }>;
    needs_column_mapping: boolean;
    headers: string[];
    suggested_map: Record<string, string | undefined>;
    column_recognition?: {
      recognized: Array<{ header: string; field: string }>;
      unrecognized: string[];
      collisions: Array<{ field: string; headers: string[] }>;
      missing_required: Array<'name' | 'tax_id'>;
      unmapped_with_values: string[];
    };
    mapping_fields?: Array<{ field: string; required: boolean }>;
    new_count: number;
    duplicate_count: number;
    invalid_count: number;
    problem_count?: number;
    problem_rows?: ImportProblemRow[];
    review_ready?: boolean;
  } | null>(null);
  const [showImportReview, setShowImportReview] = useState(false);
  const [importReviewFilter, setImportReviewFilter] = useState<ImportReviewFilter>('all');
  const [importRowDecisions, setImportRowDecisions] = useState<Record<number, ImportRowDecision>>({});
  const [importReviewRefreshing, setImportReviewRefreshing] = useState(false);
  const [showImportExample, setShowImportExample] = useState(false);
  const [importExampleLoading, setImportExampleLoading] = useState(false);
  const [importResults, setImportResults] = useState<ImportCommandResults | null>(null);
  const [importResultsFilter, setImportResultsFilter] = useState<ImportResultsFilter>('all');
  const [importLoading, setImportLoading] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [sortOption, setSortOption] = useState(DEFAULT_SORT_OPTION);
  const [limit, setLimit] = useState(20);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [listLayout, setListLayout] = useState<'table' | 'cards'>('table');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (window.matchMedia('(max-width: 768px)').matches) setListLayout('cards');
  }, []);

  const orgId = auth.status === 'authenticated' ? auth.me.activeOrganizationId : null;
  const officeActions = auth.status === 'authenticated' && Array.isArray(auth.me.available_actions)
    ? auth.me.available_actions
    : [];
  const canWrite = officeActions.includes('create_client');
  const canImport = officeActions.includes('import_clients');
  const canInactive = officeActions.includes('mark_client_inactive');
  const canReactivate = officeActions.includes('reactivate_client');
  const canArchive = officeActions.includes('archive_client');
  const canRestore = officeActions.includes('restore_client');

  useEffect(() => {
    if (!orgId) {
      setLoading(false);
      return;
    }
    const ac = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError('');
    const { sort_by, sort_dir } = getSortParams(sortOption);
    const params = new URLSearchParams();
    params.set('view', view);
    if (searchApplied.trim()) params.set('search', searchApplied.trim());
    if (includeArchived) params.set('includeArchived', 'true');
    params.set('sort_by', sort_by);
    params.set('sort_dir', sort_dir);
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    params.set('locale', lang === 'he' ? 'he' : 'en');
    apiJson<{
      items: ClientRow[];
      total: number;
      limit: number;
      offset: number;
      has_more: boolean;
      business_type_options?: Array<{ value: string; label: string }>;
    }>(orgClients(orgId) + '?' + params.toString(), { signal: ac.signal })
      .then((data) => {
        if (!cancelled) {
          setList(Array.isArray(data.items) ? data.items : []);
          setTotal(typeof data.total === 'number' ? data.total : 0);
          setHasMore(Boolean(data.has_more));
          if (Array.isArray(data.business_type_options)) setBusinessTypeOptions(data.business_type_options);
        }
      })
      .catch((e) => {
        if (!cancelled && (e as Error)?.name !== 'AbortError') setError(userFacingApiMessage(e) || t('clients.errors.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [orgId, view, searchApplied, includeArchived, refreshTrigger, sortOption, limit, offset, lang]);

  const applySearch = useCallback(() => {
    setSearchApplied(searchInput.trim());
    setOffset(0);
  }, [searchInput]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === list.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(list.map((c) => c.id)));
    }
  }, [list, selectedIds.size]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const runBulk = useCallback(
    async (action: 'mark-active' | 'mark-inactive' | 'archive' | 'restore') => {
      if (!orgId || selectedIds.size === 0) return;
      setBulkLoading(true);
      setError('');
      const clientIds = Array.from(selectedIds);
      const endpoints = {
        'mark-active': orgClientsBulkMarkActive(orgId),
        'mark-inactive': orgClientsBulkMarkInactive(orgId),
        archive: orgClientsBulkArchive(orgId),
        restore: orgClientsBulkRestore(orgId),
      };
      try {
        await apiJson(endpoints[action], { method: 'POST', body: JSON.stringify({ clientIds }) });
        clearSelection();
        setRefreshTrigger((t) => t + 1);
      } catch (e) {
        setError(userFacingApiMessage(e) || t('clients.errors.bulkFailed'));
      } finally {
        setBulkLoading(false);
      }
    },
    [orgId, selectedIds, clearSelection, t]
  );

  const exportSelected = useCallback(async () => {
    if (!orgId || selectedIds.size === 0 || !canWrite) return;
    setBulkLoading(true);
    setError('');
    try {
      const res = await apiFetch(orgClientsBulkExport(orgId), {
        method: 'POST',
        body: JSON.stringify({ clientIds: Array.from(selectedIds) }),
      });
      if (!res.ok) throw new Error(t('clients.errors.exportFailed'));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'clients-selected-export.csv';
      a.click();
      URL.revokeObjectURL(url);
      clearSelection();
    } catch (e) {
      setError(userFacingApiMessage(e) || t('clients.errors.exportFailed'));
    } finally {
      setBulkLoading(false);
    }
  }, [orgId, selectedIds, canWrite, clearSelection]);

  const focusCreateField = (field: CreateClientField | null) => {
    const target = firstInvalidCreateClientFocusField(field);
    const node =
      target === 'tax_id' ? createTaxIdRef.current
      : target === 'display_name' ? createNameRef.current
      : target === 'client_type' ? createTypeRef.current
      : target === 'phone' ? createPhoneRef.current
      : target === 'email' ? createEmailRef.current
      : null;
    node?.focus();
  };

  const resetClientForm = () => {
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
    setCreateBusinessType('');
    setEditingClientId(null);
    setCreateError('');
    setCreateInvalidField(null);
  };

  const closeClientModal = () => {
    setShowCreate(false);
    resetClientForm();
  };

  const openCreateClient = () => {
    resetClientForm();
    setShowCreate(true);
  };

  const openEditClient = (row: ClientRow) => {
    const draft = draftFromClientListRow(row);
    setCreateTaxId(draft.tax_id);
    setCreateName(draft.display_name);
    setCreateType(draft.client_type);
    setCreatePhone(draft.phone);
    setCreateEmail(draft.email);
    setCreateWebsite(draft.website);
    setCreateCountry(draft.country_code);
    setCreateCity(draft.city);
    setCreateStreet(draft.street);
    setCreatePostalCode(draft.postal_code);
    setCreateBusinessType(draft.business_type ?? '');
    setEditingClientId(row.id);
    setCreateError('');
    setCreateInvalidField(null);
    setShowCreate(true);
  };

  const createClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !canWrite) return;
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
      business_type: createBusinessType,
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
      if (editingClientId) {
        const { sort_by, sort_dir } = getSortParams(sortOption);
        const updated = await apiJson<{
          clients_list?: { items: ClientRow[]; total: number; has_more: boolean };
        }>(orgClientUpdateCommand(orgId, editingClientId), {
          method: 'POST',
          body: JSON.stringify(buildUpdateClientCommandPayload(draft, {
            view,
            search: searchApplied.trim() || undefined,
            includeArchived,
            sort_by,
            sort_dir,
            limit,
            offset,
            locale: lang === 'he' ? 'he' : 'en',
          })),
        });
        const refreshedList = updated.clients_list;
        if (refreshedList && Array.isArray(refreshedList.items)) {
          setList(refreshedList.items);
          setTotal(typeof refreshedList.total === 'number' ? refreshedList.total : 0);
          setHasMore(Boolean(refreshedList.has_more));
        } else {
          setRefreshTrigger((n) => n + 1);
        }
        closeClientModal();
        return;
      }
      const created = await apiJson<{ id: string }>(orgClients(orgId), {
        method: 'POST',
        body: JSON.stringify(buildCreateClientCommandPayload(draft)),
      });
      const clientId = canonicalCreatedClientId(created);
      if (!clientId) {
        setCreateError(t('clients.errors.retryable'));
        return;
      }
      const dest = createdClientDestination({ currentPath: location.pathname, clientId });
      const openState = createdClientOpenLocationState({
        clientId: dest.clientId,
        displayName: createName,
        taxId: createTaxId,
        email: createEmail,
        phone: createPhone,
      });
      closeClientModal();
      navigate('/m/client-operations', { state: openState });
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

  const importIssueLabel = (code: string | undefined) => {
    if (!code) return t('clients.import.issues.GENERIC');
    const key = `clients.import.issues.${code}`;
    const label = t(key);
    return label === key ? t('clients.import.issues.GENERIC') : label;
  };

  const importRequestBody = (columnMap?: Record<string, string | undefined>) => {
    const map = columnMap?.name && columnMap?.tax_id ? columnMap : undefined;
    return {
      csv: importFile?.csv,
      filename: importFile?.filename,
      file_base64: importFile?.file_base64,
      column_map: map,
    };
  };

  const closeImportPanel = () => {
    setShowImport(false);
    setShowImportExample(false);
    setShowImportReview(false);
    setImportReviewFilter('all');
    setImportRowDecisions({});
    setImportReviewRefreshing(false);
    setImportPickedFile(null);
    setImportFile(null);
    setImportColumnMap({});
    setImportPreview(null);
    setError('');
  };

  const openImportPanel = (accept: '.csv' | '.xlsx') => {
    setImportAccept(accept);
    setShowImport(true);
    setShowImportExample(false);
    setShowImportReview(false);
    setImportReviewFilter('all');
    setImportRowDecisions({});
    setImportReviewRefreshing(false);
    setImportPickedFile(null);
    setImportFile(null);
    setImportColumnMap({});
    setImportPreview(null);
    setError('');
  };

  const openImportExample = () => {
    if (!canImport) return;
    setShowImportExample(true);
  };

  const downloadImportExample = async () => {
    if (!orgId || !canImport) return;
    setImportExampleLoading(true);
    setError('');
    try {
      const res = await apiFetch(orgClientsImportTemplateXlsx(orgId, lang));
      if (!res.ok) throw new Error(t('clients.errors.exportFailed'));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = importExample.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(userFacingApiMessage(e) || t('clients.errors.exportFailed'));
    } finally {
      setImportExampleLoading(false);
    }
  };

  const handleImportPickedFile = (file: File | null) => {
    setImportPickedFile(file);
    setImportPreview(null);
    setImportColumnMap({});
    setImportRowDecisions({});
    setShowImportReview(false);
    setImportReviewRefreshing(false);
    setError('');
    if (!file) {
      setImportFile(null);
      return;
    }
    const name = file.name.toLowerCase();
    if (importAccept === '.csv' && !name.endsWith('.csv') && file.type !== 'text/csv') {
      setImportFile(null);
      setError(t('clients.import.issues.UNSUPPORTED_FILE_FORMAT'));
      return;
    }
    if (importAccept === '.xlsx' && !name.endsWith('.xlsx')) {
      setImportFile(null);
      setError(t('clients.import.issues.UNSUPPORTED_FILE_FORMAT'));
      return;
    }
    if (name.endsWith('.xlsx')) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? '');
        const comma = result.indexOf(',');
        setImportFile({ filename: file.name, file_base64: comma >= 0 ? result.slice(comma + 1) : result });
      };
      reader.readAsDataURL(file);
      return;
    }
    if (name.endsWith('.csv') || file.type === 'text/csv') {
      const reader = new FileReader();
      reader.onload = () => {
        setImportFile({ filename: file.name, csv: String(reader.result ?? '') });
      };
      reader.readAsText(file, 'utf-8');
      return;
    }
    setImportFile(null);
    setError(t('clients.import.issues.UNSUPPORTED_FILE_FORMAT'));
  };

  const loadImportPreview = (columnMap = importColumnMap) => {
    if (!orgId || !importFile || !canImport) return;
    setImportLoading(true);
    setError('');
    apiJson<NonNullable<typeof importPreview>>(orgClientsImportPreview(orgId), {
      method: 'POST',
      body: JSON.stringify(importRequestBody(columnMap)),
    })
      .then((preview) => {
        setImportPreview(preview);
        setImportRowDecisions({});
        setShowImportReview(false);
        setImportReviewRefreshing(false);
        setImportColumnMap({
          ...preview.suggested_map,
          ...Object.fromEntries(
            Object.entries(columnMap).filter(([, value]) => Boolean(value)),
          ),
        });
      })
      .catch((e) => setError(userFacingApiMessage(e) || t('clients.errors.previewFailed')))
      .finally(() => setImportLoading(false));
  };

  const openImportReview = (filter: ImportReviewFilter) => {
    setImportReviewFilter(filter);
    setShowImportReview(true);
  };

  const decideImportRow = (excelRow: number, decision: ImportRowDecision) => {
    if (!orgId || !importFile || !canImport) return;
    const next = { ...importRowDecisions, [excelRow]: decision };
    setImportRowDecisions(next);
    setImportReviewRefreshing(true);
    setError('');
    apiJson<NonNullable<typeof importPreview>>(orgClientsImportReviewCommand(orgId), {
      method: 'POST',
      body: JSON.stringify({
        ...importRequestBody(importColumnMap),
        row_decisions: importRowDecisionsPayload(next),
      }),
    })
      .then((preview) => {
        setImportPreview(preview);
      })
      .catch((e) => setError(userFacingApiMessage(e) || t('clients.errors.previewFailed')))
      .finally(() => setImportReviewRefreshing(false));
  };

  const confirmImport = () => {
    if (!orgId || !importFile || !canImport) return;
    setImportLoading(true);
    setError('');
    apiJson<{
      imported: number;
      skipped: number;
      errors: Array<{ row_index: number; code?: string }>;
      import_results?: ImportCommandResults;
      clients_list?: { items?: ClientRow[]; total?: number; has_more?: boolean };
    }>(
      orgClientsImportCommand(orgId),
      {
        method: 'POST',
        body: JSON.stringify({
          ...importRequestBody(importColumnMap),
          row_decisions: importRowDecisionsPayload(importRowDecisions),
        }),
      },
    )
      .then((res) => {
        if (res.clients_list && Array.isArray(res.clients_list.items)) {
          setList(res.clients_list.items);
          if (typeof res.clients_list.total === 'number') setTotal(res.clients_list.total);
          setHasMore(Boolean(res.clients_list.has_more));
          setOffset(0);
        } else {
          setRefreshTrigger((n) => n + 1);
        }
        closeImportPanel();
        setShowImportReview(false);
        if (res.import_results) {
          setImportResults(res.import_results);
          setImportResultsFilter('all');
        }
      })
      .catch((e) => setError(userFacingApiMessage(e) || t('clients.errors.importFailed')))
      .finally(() => setImportLoading(false));
  };

  const requestImport = () => {
    const problems = importPreview?.problem_rows ?? [];
    if (problems.length && !importPreview?.review_ready) {
      openImportReview('all');
      return;
    }
    confirmImport();
  };

  const closeImportResults = () => {
    setImportResults(null);
    setImportResultsFilter('all');
  };

  const downloadImportReport = () => {
    const report = importResults;
    if (!report?.report_xlsx_base64) return;
    const binary = atob(report.report_xlsx_base64);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = report.report_filename || (lang === 'he' ? 'NodexPro_Clients_Import_Report_HE.xlsx' : 'NodexPro_Clients_Import_Report_EN.xlsx');
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadExport = async () => {
    if (!orgId || !canWrite) return;
    setExportLoading(true);
    setError('');
    try {
      const res = await apiFetch(orgClientsExport(orgId));
      if (!res.ok) throw new Error(t('clients.errors.exportFailed'));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'clients-export.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(userFacingApiMessage(e) || t('clients.errors.exportFailed'));
    } finally {
      setExportLoading(false);
    }
  };

  if (auth.status !== 'authenticated') return null;
  if (!orgId) return <p className="nx-clients-empty">{t('clients.selectOrganization')}</p>;

  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const importPreviewRows = importPreview && !importPreview.needs_column_mapping
    ? [
        ...importPreview.valid_rows.map((r) => ({ row_index: r.row_index, name: r.name, tax_id: r.tax_id, remark: '' })),
        ...importPreview.duplicates.map((r) => ({
          row_index: r.row_index,
          name: r.name,
          tax_id: r.tax_id,
          remark: importIssueLabel(r.reason_code),
        })),
        ...importPreview.invalid_rows.map((r) => ({
          row_index: r.row_index,
          name: r.name,
          tax_id: r.tax_id,
          remark: r.codes
            .map((code) => {
              const label = importIssueLabel(code);
              return r.source_value && code === 'BUSINESS_TYPE_UNMAPPED' ? `${label}: ${r.source_value}` : label;
            })
            .join('; '),
        })),
      ]
        .filter((row, index, list) => list.findIndex((item) => item.row_index === row.row_index) === index)
        .sort((a, b) => a.row_index - b.row_index)
    : [];
  const importProblemRows = importPreview?.problem_rows ?? [];
  const importReviewRows = visibleImportProblemRows(importProblemRows, importReviewFilter);
  const importReviewReady = Boolean(importPreview?.review_ready);

  const importResultReason = (row: ImportResultRow): string => {
    if (!row.reason_code) return '—';
    const label = importIssueLabel(row.reason_code);
    return row.source_value && row.reason_code === 'BUSINESS_TYPE_UNMAPPED' ? `${label}: ${row.source_value}` : label;
  };
  const importResultRowsVisible = !importResults
    ? []
    : importResultsFilter === 'all'
      ? importResults.rows
      : importResultsFilter === 'errors'
        ? importResults.rows.filter((row) => row.outcome === 'rejected' || row.outcome === 'failed')
        : importResults.rows.filter((row) => row.outcome === importResultsFilter);
  const importResultsBannerKey =
    importResults?.completion === 'failed'
      ? 'clients.import.results.failed'
      : importResults?.completion === 'partial'
        ? 'clients.import.results.partial'
        : 'clients.import.results.success';

  return (
    <div className="nx-glass-page nx-glass-page--wide nx-clients nx-clients--deep-ocean nx-office-ocean" dir={dir} lang={lang}>
      <h1 className="nx-glass-title">{t('clients.title')}</h1>
      <p className="nx-glass-subtitle">{t('clients.subtitle')}</p>

      <section className="nx-glass-card">
        <div className="nx-clients-toolbar">
        <div className="nx-clients-toolbar__row">
          {canWrite && (
            <button type="button" onClick={openCreateClient} className="nx-glass-btn nx-glass-btn--purple">
              {t('clients.newClient')}
            </button>
          )}
          {canWrite && canImport && (
            <>
              <button type="button" onClick={() => openImportPanel('.csv')} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.importCsv')}
              </button>
              <button type="button" onClick={() => openImportPanel('.xlsx')} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.importExcel')}
              </button>
            </>
          )}
          {canWrite && (
            <button type="button" onClick={downloadExport} disabled={exportLoading} className="nx-glass-btn nx-glass-btn--secondary">
              {exportLoading ? t('common.loading') : t('clients.exportCsv')}
            </button>
          )}
          <input
            type="text"
            placeholder={t('clients.searchPlaceholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && applySearch()}
            className="nx-glass-input nx-glass-input--inline nx-clients-toolbar__search"
          />
          <button type="button" onClick={applySearch} className="nx-glass-btn nx-glass-btn--secondary">
            {t('clients.search')}
          </button>
          <span className="nx-clients-label">{t('clients.views.label')}</span>
          <select
            value={view}
            onChange={(e) => { setView(e.target.value); setOffset(0); }}
            className="nx-glass-input nx-glass-input--inline"
          >
            {VIEW_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
            ))}
          </select>
          {(view !== 'all' && view !== 'archived') && (
            <label className="nx-clients-toolbar__archived">
              <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
              {t('clients.includeArchived')}
            </label>
          )}
          <span className="nx-clients-label">{t('clients.sort.label')}</span>
          <select
            value={sortOption}
            onChange={(e) => { setSortOption(e.target.value); setOffset(0); }}
            className="nx-glass-input nx-glass-input--inline"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
            ))}
          </select>
        </div>
      </div>
      </section>

      {selectedIds.size > 0 && (
        <div className="nx-glass-card nx-clients-bulk">
          <strong>{t('clients.bulk.selected').replace('{{count}}', String(selectedIds.size))}</strong>
          {canReactivate && (
              <button type="button" onClick={() => runBulk('mark-active')} disabled={bulkLoading} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.bulk.markActive')}
              </button>
          )}
          {canInactive && (
              <button type="button" onClick={() => runBulk('mark-inactive')} disabled={bulkLoading} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.bulk.markInactive')}
              </button>
          )}
          {canArchive && (
              <button type="button" onClick={() => runBulk('archive')} disabled={bulkLoading} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.bulk.archive')}
              </button>
          )}
          {canRestore && (
              <button type="button" onClick={() => runBulk('restore')} disabled={bulkLoading} className="nx-glass-btn nx-glass-btn--secondary">
                {t('clients.bulk.restore')}
              </button>
          )}
          {canWrite && (
            <button type="button" onClick={exportSelected} disabled={bulkLoading} className="nx-glass-btn nx-glass-btn--secondary">
              {t('clients.bulk.exportSelected')}
            </button>
          )}
          <button type="button" onClick={clearSelection} className="nx-glass-btn nx-glass-btn--secondary">
            {t('clients.bulk.clear')}
          </button>
        </div>
      )}

      {showImport && canImport && (
        <div className="nx-glass-card nx-clients-import">
          <h3>{importAccept === '.xlsx' ? t('clients.import.excelTitle') : t('clients.import.title')}</h3>
          {importAccept !== '.xlsx' && <p className="nx-clients-hint">{t('clients.import.hint')}</p>}
          <div className="nx-clients-toolbar__row">
            <GlassFilePicker
              accept={importAccept}
              file={importPickedFile}
              disabled={importLoading}
              onChange={handleImportPickedFile}
            />
            <button
              type="button"
              onClick={openImportExample}
              disabled={importExampleLoading}
              className="nx-glass-btn nx-glass-btn--secondary"
            >
              {t('clients.import.exampleButton')}
            </button>
            <button type="button" onClick={() => loadImportPreview()} disabled={!importFile || importLoading} className="nx-glass-btn nx-glass-btn--secondary">
              {importLoading ? t('common.loading') : t('clients.import.preview')}
            </button>
            <button type="button" onClick={closeImportPanel} className="nx-glass-btn nx-glass-btn--secondary">
              {t('common.cancel')}
            </button>
          </div>
          {importPreview?.column_recognition && (
            <div className="nx-clients-import-recognition">
              {importPreview.column_recognition.recognized.length > 0 && (
                <p className="nx-clients-hint">
                  {t('clients.import.recognizedColumns')}:{' '}
                  {importPreview.column_recognition.recognized
                    .map((item) => `${item.header} → ${t(`clients.import.mapField.${item.field}`)}`)
                    .join(', ')}
                </p>
              )}
              {importPreview.column_recognition.unrecognized.length > 0 && (
                <p className="nx-clients-hint nx-clients-import-recognition__warn">
                  {t('clients.import.unrecognizedColumns')}: {importPreview.column_recognition.unrecognized.join(', ')}
                </p>
              )}
              {importPreview.column_recognition.missing_required.length > 0 && (
                <p className="nx-clients-hint nx-clients-import-recognition__warn">
                  {t('clients.import.missingRequiredColumns')}:{' '}
                  {importPreview.column_recognition.missing_required
                    .map((field) => t(`clients.import.mapField.${field}`))
                    .join(', ')}
                </p>
              )}
              {importPreview.column_recognition.collisions.length > 0 && (
                <p className="nx-clients-hint nx-clients-import-recognition__warn">
                  {t('clients.import.collisionColumns')}:{' '}
                  {importPreview.column_recognition.collisions
                    .map((item) => `${t(`clients.import.mapField.${item.field}`)} (${item.headers.join(', ')})`)
                    .join('; ')}
                </p>
              )}
              {importPreview.column_recognition.unmapped_with_values.length > 0 && importPreview.needs_column_mapping && (
                <p className="nx-clients-hint nx-clients-import-recognition__warn">
                  {t('clients.import.unmappedValuesHint')}: {importPreview.column_recognition.unmapped_with_values.join(', ')}
                </p>
              )}
            </div>
          )}
          {importPreview?.needs_column_mapping && (
            <div className="nx-clients-import-map">
              <p className="nx-clients-hint">{t('clients.import.mapHint')}</p>
              <div className="nx-clients-import-map__grid">
                {(importPreview.mapping_fields ?? [
                  { field: 'name', required: true },
                  { field: 'tax_id', required: true },
                ]).map((item) => (
                  <label key={item.field} className="nx-clients-label">
                    {t(`clients.import.mapField.${item.field}`)}
                    {item.required ? ' *' : ''}
                    <select
                      value={importColumnMap[item.field] ?? ''}
                      onChange={(e) => setImportColumnMap((prev) => ({ ...prev, [item.field]: e.target.value || undefined }))}
                      className="nx-glass-input nx-glass-input--inline"
                    >
                      <option value="">{t('clients.import.chooseColumn')}</option>
                      {importPreview.headers.map((header) => (
                        <option key={`${item.field}-${header}`} value={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={() => loadImportPreview(importColumnMap)}
                disabled={!importColumnMap.name || !importColumnMap.tax_id || importLoading}
                className="nx-glass-btn nx-glass-btn--secondary"
              >
                {t('clients.import.preview')}
              </button>
            </div>
          )}
          {importPreview && !importPreview.needs_column_mapping && (
            <>
              <div className="nx-clients-toolbar__row nx-clients-import-counts">
                <span>{t('clients.import.valid').replace('{{count}}', String(importPreview.new_count))}</span>
                <button
                  type="button"
                  className="nx-clients-import-count"
                  onClick={() => openImportReview('duplicate')}
                  disabled={!importPreview.duplicate_count}
                >
                  {t('clients.import.duplicates').replace('{{count}}', String(importPreview.duplicate_count))}
                </button>
                <button
                  type="button"
                  className="nx-clients-import-count"
                  onClick={() => openImportReview('error')}
                  disabled={!importPreview.invalid_count}
                >
                  {t('clients.import.invalid').replace('{{count}}', String(importPreview.invalid_count))}
                </button>
                {(importPreview.problem_rows?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    className="nx-clients-import-count"
                    onClick={() => openImportReview('all')}
                  >
                    {t('clients.import.review.openAll')}
                  </button>
                )}
              </div>
              {importPreviewRows.length > 0 && (
                <div className="nx-clients-preview">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>{t('clients.import.colName')}</th>
                        <th>{t('clients.import.colTaxId')}</th>
                        <th>{t('clients.import.colReason')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importPreviewRows.slice(0, 20).map((r) => (
                        <tr key={r.row_index}>
                          <td>{r.row_index}</td>
                          <td>{r.name}</td>
                          <td className="nx-ltr">{r.tax_id}</td>
                          <td>{r.remark || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {importPreviewRows.length > 20 && (
                    <p className="nx-clients-hint">{t('clients.import.andMore').replace('{{count}}', String(importPreviewRows.length - 20))}</p>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={requestImport}
                disabled={importLoading || (importPreview.valid_rows.length === 0 && (importPreview.problem_rows?.length ?? 0) === 0)}
                className="nx-glass-btn nx-glass-btn--purple"
              >
                {importLoading ? t('common.loading') : t('clients.import.confirm')}
              </button>
            </>
          )}
        </div>
      )}

      {showImportExample && (
        <div className="nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass">
          <div
            className="nx-glass-card nx-clients-modal nx-clients-import-example-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-clients-import-example-title"
            data-testid="clients-import-example-dialog"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-clients-import-example-title">{t('clients.import.exampleTitle')}</h3>
              <button
                type="button"
                onClick={() => setShowImportExample(false)}
                className="nx-clients-modal__close"
                aria-label={t('common.close')}
              >
                ×
              </button>
            </div>
            <p className="nx-clients-hint">{t('clients.import.exampleHint')}</p>
            <div className="nx-clients-import-example-table-wrap">
              <table className="nx-clients-import-example-table">
                <thead>
                  <tr>
                    {importExample.columns.map((column) => (
                      <th key={column.field}>{column.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {importExample.columns.map((column) => (
                      <td
                        key={column.field}
                        className={column.field === 'email' || column.field === 'phone' || column.field === 'tax_id' ? 'nx-ltr' : undefined}
                      >
                        {column.value}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="nx-clients-form__footer">
              <button
                type="button"
                onClick={downloadImportExample}
                disabled={importExampleLoading}
                className="nx-glass-btn nx-glass-btn--purple"
              >
                {importExampleLoading ? t('common.loading') : t('clients.import.exampleDownload')}
              </button>
              <button
                type="button"
                onClick={() => setShowImportExample(false)}
                className="nx-glass-btn nx-glass-btn--secondary"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportReview && canImport && importPreview && (
        <div className="nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass">
          <div
            className="nx-glass-card nx-clients-modal nx-clients-import-review-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-clients-import-review-title"
            data-testid="clients-import-review-dialog"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-clients-import-review-title">{t('clients.import.review.title')}</h3>
              <button
                type="button"
                onClick={() => setShowImportReview(false)}
                className="nx-clients-modal__close"
                aria-label={t('common.close')}
              >
                ×
              </button>
            </div>
            <div className="nx-clients-import-results-filters" role="tablist">
              {(
                [
                  ['all', 'openAll'],
                  ['duplicate', 'duplicates'],
                  ['error', 'invalid'],
                ] as const
              ).map(([id, labelKey]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={importReviewFilter === id}
                  className={`nx-glass-btn nx-glass-btn--secondary${importReviewFilter === id ? ' is-active' : ''}`}
                  onClick={() => setImportReviewFilter(id)}
                >
                  {labelKey === 'openAll'
                    ? t('clients.import.review.openAll')
                    : t(`clients.import.${labelKey}`).replace(
                        '{{count}}',
                        String(id === 'duplicate' ? importPreview.duplicate_count : importPreview.invalid_count),
                      )}
                </button>
              ))}
            </div>
            <div className="nx-clients-import-review-table-wrap">
              <table className="nx-clients-import-review-table">
                <thead>
                  <tr>
                    <th>{t('clients.import.results.colExcelRow')}</th>
                    <th>{t('clients.import.colName')}</th>
                    <th>{t('clients.import.colTaxId')}</th>
                    <th>{t('clients.import.review.colProblem')}</th>
                    <th>{t('clients.import.review.sourceValues')}</th>
                    <th>{t('clients.import.review.colDecision')}</th>
                  </tr>
                </thead>
                <tbody>
                  {importReviewRows.map((row) => {
                    const decision = importRowDecisions[row.excel_row];
                    return (
                      <tr
                        key={row.excel_row}
                        className={
                          decision === 'include'
                            ? 'nx-clients-import-review-row--include'
                            : decision === 'exclude'
                              ? 'nx-clients-import-review-row--exclude'
                              : undefined
                        }
                      >
                        <td className="nx-ltr">{row.excel_row}</td>
                        <td className="nx-clients-import-results-name" dir="auto">{row.name || '—'}</td>
                        <td className="nx-ltr">{row.tax_id || '—'}</td>
                        <td>
                          <ul className="nx-clients-import-review-codes">
                            {row.codes.map((code) => (
                              <li key={code}>
                                {importIssueLabel(code)}
                                {row.source_values?.business_type && code === 'BUSINESS_TYPE_UNMAPPED'
                                  ? `: ${row.source_values.business_type}`
                                  : ''}
                              </li>
                            ))}
                          </ul>
                          {!row.can_import && (
                            <p className="nx-clients-import-recognition__warn">
                              {(row.blocking_reasons ?? []).map((code) => importIssueLabel(code)).join('; ')}
                              {row.blocking_reasons?.length ? '. ' : ''}
                              {t('clients.import.review.cannotInclude')}
                            </p>
                          )}
                          {(row.matches ?? []).map((match, index) => (
                            <p key={`${match.kind}-${match.excel_row ?? index}`} className="nx-clients-hint">
                              {match.kind === 'organization_client'
                                ? t('clients.import.review.matchOrg')
                                : t('clients.import.review.matchExcel').replace('{{row}}', String(match.excel_row ?? ''))}
                              {`: ${match.name || '—'} / ${match.tax_id || '—'}`}
                            </p>
                          ))}
                          {(row.field_comparisons ?? [])
                            .filter((item) => item.excel_value || item.match_value)
                            .map((item) => (
                              <p key={item.field} className="nx-clients-hint">
                                {t(`clients.import.mapField.${item.field}`)}:{' '}
                                {item.excel_value || '—'} → {item.match_value || '—'} (
                                {item.same ? t('clients.import.review.fieldSame') : t('clients.import.review.fieldDifferent')})
                              </p>
                            ))}
                        </td>
                        <td>
                          {Object.entries(row.source_values ?? {})
                            .filter(([, value]) => value)
                            .map(([field, value]) => (
                              <div key={field}>
                                {t(`clients.import.mapField.${field}`)}: {value}
                              </div>
                            ))}
                        </td>
                        <td>
                          <div className="nx-clients-import-review-actions">
                            <button
                              type="button"
                              className={`nx-clients-import-review-include${decision === 'include' ? ' is-active' : ''}`}
                              onClick={() => decideImportRow(row.excel_row, 'include')}
                              disabled={!row.can_import || importReviewRefreshing}
                              aria-pressed={decision === 'include'}
                            >
                              ✓ {t('clients.import.review.include')}
                            </button>
                            <button
                              type="button"
                              className={`nx-clients-import-review-exclude${decision === 'exclude' ? ' is-active' : ''}`}
                              onClick={() => decideImportRow(row.excel_row, 'exclude')}
                              disabled={importReviewRefreshing}
                              aria-pressed={decision === 'exclude'}
                            >
                              ✕ {t('clients.import.review.exclude')}
                            </button>
                          </div>
                          <p className="nx-clients-hint">
                            {decision === 'include'
                              ? t('clients.import.review.included')
                              : decision === 'exclude'
                                ? t('clients.import.review.excluded')
                                : t('clients.import.review.pending')}
                          </p>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="nx-clients-form__footer">
              <button
                type="button"
                onClick={confirmImport}
                disabled={importLoading || importReviewRefreshing || !importReviewReady}
                className="nx-glass-btn nx-glass-btn--purple"
                data-testid="clients-import-review-continue"
              >
                {importLoading ? t('common.loading') : t('clients.import.review.continue')}
              </button>
              <button
                type="button"
                onClick={() => setShowImportReview(false)}
                className="nx-glass-btn nx-glass-btn--secondary"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {importResults && (
        <div className="nx-clients-overlay nx-client-create nx-client-create--deep-ocean-glass">
          <div
            className="nx-glass-card nx-clients-modal nx-clients-import-results-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-clients-import-results-title"
            data-testid="clients-import-results-dialog"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-clients-import-results-title">{t('clients.import.results.title')}</h3>
              <button
                type="button"
                onClick={closeImportResults}
                className="nx-clients-modal__close"
                aria-label={t('common.close')}
              >
                ×
              </button>
            </div>
            <p
              className={`nx-clients-hint${importResults.completion === 'success' ? '' : ' nx-clients-import-results-banner'}`}
              data-testid="clients-import-results-banner"
            >
              {t(importResultsBannerKey)}
            </p>
            {!importResults.reconciliation_ok && (
              <p className="nx-clients-import-recognition__warn">{t('clients.import.issues.RECONCILIATION_MISMATCH')}</p>
            )}
            <div className="nx-clients-import-results-kpis" data-testid="clients-import-results-kpis">
              {(
                [
                  ['kpiDataRows', importResults.data_row_count],
                  ['kpiCreated', importResults.created_count],
                  ['kpiUpdated', importResults.updated_count],
                  ['kpiUnchanged', importResults.unchanged_count],
                  ['kpiSkipped', importResults.skipped_count ?? 0],
                  ['kpiRejected', importResults.rejected_count],
                  ['kpiFailed', importResults.failed_count],
                ] as const
              ).map(([key, value]) => (
                <div
                  key={key}
                  className={`nx-clients-import-results-kpi${key === 'kpiRejected' || key === 'kpiFailed' ? ' nx-clients-import-results-kpi--alert' : ''}`}
                >
                  <span className="nx-clients-import-results-kpi__label">{t(`clients.import.results.${key}`)}</span>
                  <strong className="nx-clients-import-results-kpi__value">{value}</strong>
                </div>
              ))}
            </div>
            <div className="nx-clients-import-results-filters" role="tablist">
              {(
                [
                  ['all', 'filterAll'],
                  ['created', 'filterCreated'],
                  ['updated', 'filterUpdated'],
                  ['unchanged', 'filterUnchanged'],
                  ['skipped', 'filterSkipped'],
                  ['errors', 'filterErrors'],
                ] as const
              ).map(([id, labelKey]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={importResultsFilter === id}
                  className={`nx-glass-btn nx-glass-btn--secondary${importResultsFilter === id ? ' is-active' : ''}`}
                  onClick={() => setImportResultsFilter(id)}
                >
                  {t(`clients.import.results.${labelKey}`)}
                </button>
              ))}
            </div>
            <div className="nx-clients-import-results-table-wrap">
              <table className="nx-clients-import-results-table">
                <thead>
                  <tr>
                    <th>{t('clients.import.results.colExcelRow')}</th>
                    <th>{t('clients.import.results.colName')}</th>
                    <th>{t('clients.import.results.colTaxId')}</th>
                    <th>{t('clients.import.results.colStatus')}</th>
                    <th>{t('clients.import.results.colReason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {importResultRowsVisible.map((row) => (
                    <tr
                      key={`${row.excel_row}-${row.tax_id}`}
                      className={row.outcome === 'rejected' || row.outcome === 'failed' ? 'nx-clients-import-results-row--error' : undefined}
                    >
                      <td className="nx-ltr">{row.excel_row}</td>
                      <td className="nx-clients-import-results-name" dir="auto">{row.name}</td>
                      <td className="nx-ltr">{row.tax_id}</td>
                      <td>{t(`clients.import.results.outcome.${row.outcome}`)}</td>
                      <td>{importResultReason(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="nx-clients-form__footer">
              <button
                type="button"
                onClick={downloadImportReport}
                className="nx-glass-btn nx-glass-btn--purple"
                data-testid="clients-import-results-download"
              >
                {t('clients.import.results.downloadReport')}
              </button>
              <button
                type="button"
                onClick={closeImportResults}
                className="nx-glass-btn nx-glass-btn--secondary"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreate && (canWrite || editingClientId) && (
        <div className={createClientOverlayClass(CREATE_CLIENT_MODAL_APPEARANCE)}>
          <div
            className="nx-glass-card nx-clients-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-clients-create-title"
            data-testid="clients-editor-dialog"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
          >
            <div className="nx-clients-modal__head">
              <h3 id="nx-clients-create-title">{editingClientId ? t('clients.edit.title') : t('clients.create.title')}</h3>
              <button
                type="button"
                onClick={closeClientModal}
                className="nx-clients-modal__close"
                aria-label={t('common.cancel')}
              >
                ×
              </button>
            </div>
            <form onSubmit={createClient} className="nx-clients-form" noValidate>
              <div className="nx-clients-form__body">
              {createError && (
                <div className="nx-client-create__span nx-glass-alert nx-glass-alert--error" role="alert">
                  {createError}
                </div>
              )}
              <label>
                <span className="nx-clients-form__label-line">
                  {t('clients.create.taxId')} <AccountRequiredMark />
                </span>
                <input
                  ref={createTaxIdRef}
                  type="text"
                  value={createTaxId}
                  onChange={(e) => { setCreateTaxId(e.target.value); if (createInvalidField === 'tax_id') setCreateInvalidField(null); }}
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
                  onChange={(e) => { setCreateName(e.target.value); if (createInvalidField === 'display_name') setCreateInvalidField(null); }}
                  required
                  aria-invalid={createInvalidField === 'display_name'}
                  className={`nx-glass-input${createInvalidField === 'display_name' ? ' is-invalid' : ''}`}
                />
              </label>
              <label>
                {t('clients.create.type')}
                {editingClientId ? (
                  <select
                    ref={createTypeRef}
                    value={createBusinessType}
                    onChange={(e) => setCreateBusinessType(e.target.value)}
                    aria-invalid={createInvalidField === 'client_type'}
                    className={`nx-glass-input${createInvalidField === 'client_type' ? ' is-invalid' : ''}`}
                  >
                    {(businessTypeOptions.length > 0 ? businessTypeOptions : [{ value: '', label: '' }]).map((opt) => (
                      <option key={opt.value || 'unset'} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                ) : (
                <select
                  ref={createTypeRef}
                  value={createType}
                  onChange={(e) => setCreateType(e.target.value)}
                  aria-invalid={createInvalidField === 'client_type'}
                  className={`nx-glass-input${createInvalidField === 'client_type' ? ' is-invalid' : ''}`}
                >
                  <option value="business_customer">{t('clients.type.business_customer')}</option>
                  <option value="individual_customer">{t('clients.type.individual_customer')}</option>
                  <option value="supplier">{t('clients.type.supplier')}</option>
                  <option value="partner">{t('clients.type.partner')}</option>
                  <option value="other">{t('clients.type.other')}</option>
                </select>
                )}
              </label>
              <label>
                {t('clients.contact.website')}
                <input type="url" value={createWebsite} onChange={(e) => setCreateWebsite(e.target.value)} placeholder="https://" className="nx-glass-input nx-ltr" />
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
                  onChange={(e) => { setCreatePhone(e.target.value); if (createInvalidField === 'contact') setCreateInvalidField(null); }}
                  placeholder={t('clients.contact.phonePlaceholder')}
                  aria-invalid={createInvalidField === 'contact'}
                  aria-describedby="nx-clients-create-contact-error"
                  className={`nx-glass-input nx-ltr${createInvalidField === 'contact' ? ' is-invalid' : ''}`}
                />
              </label>
              <label>
                {t('clients.details.email')}
                <input
                  ref={createEmailRef}
                  type="email"
                  value={createEmail}
                  onChange={(e) => { setCreateEmail(e.target.value); if (createInvalidField === 'contact' || createInvalidField === 'email') setCreateInvalidField(null); }}
                  placeholder={t('clients.contact.emailPlaceholder')}
                  aria-invalid={createInvalidField === 'contact' || createInvalidField === 'email'}
                  aria-describedby="nx-clients-create-contact-error"
                  className={`nx-glass-input nx-ltr${createInvalidField === 'contact' || createInvalidField === 'email' ? ' is-invalid' : ''}`}
                />
              </label>
              <p
                id="nx-clients-create-contact-error"
                className={`nx-client-create__span ${createInvalidField === 'contact' ? 'nx-clients-field-error' : 'nx-clients-hint'}`}
                role={createInvalidField === 'contact' ? 'alert' : undefined}
              >
                {t('clients.contact.requiredHint')}
              </p>
              <h4 className="nx-client-create__span">{t('clients.address.section')}</h4>
              <label>
                {t('clients.address.country')}
                <input type="text" value={createCountry} onChange={(e) => setCreateCountry(e.target.value)} placeholder="IL" maxLength={2} className="nx-glass-input nx-ltr" />
              </label>
              <label>
                {t('clients.address.city')}
                <input type="text" value={createCity} onChange={(e) => setCreateCity(e.target.value)} className="nx-glass-input" />
              </label>
              <label>
                {t('clients.address.street')}
                <input type="text" value={createStreet} onChange={(e) => setCreateStreet(e.target.value)} className="nx-glass-input" />
              </label>
              <label>
                {t('clients.address.postalCode')}
                <input type="text" value={createPostalCode} onChange={(e) => setCreatePostalCode(e.target.value)} className="nx-glass-input" />
              </label>
              </div>
              <div className="nx-clients-form__footer">
                <button type="submit" disabled={createSubmitting || !canWrite} className="nx-glass-btn nx-glass-btn--purple">
                  {createSubmitting ? t('common.loading') : editingClientId ? t('clients.edit.save') : t('common.create')}
                </button>
                <button
                  type="button"
                  onClick={closeClientModal}
                  className="nx-glass-btn nx-glass-btn--secondary"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {error && <div className="nx-glass-alert nx-glass-alert--error">{error}</div>}

      {loading ? (
        <p className="nx-clients-empty">{t('common.loading')}</p>
      ) : (
        <section className="nx-glass-card nx-clients-table-card">
          {listLayout === 'cards' ? (
            <div className="nx-clients-cards">
              {list.map((c) => (
                <div className="nx-clients-card-item" key={c.id} onDoubleClick={() => openEditClient(c)}>
                  <label className="nx-clients-table__check" onDoubleClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.id)}
                      onChange={() => toggleSelect(c.id)}
                      aria-label={t('clients.selectRow').replace('{{name}}', c.display_name)}
                    />
                  </label>
                  <div className="nx-clients-card-item__body">
                    <strong>{c.display_name}</strong>
                    <p className="nx-clients-table__mono"><span className="nx-ltr">{c.tax_id ?? '—'}</span></p>
                    <p>{businessTypeDisplay(c)}</p>
                    <p className="nx-ltr">{c.email?.trim() || '—'}</p>
                    <p className="nx-ltr">{c.phone?.trim() || '—'}</p>
                    <p>{lookupLabel(t, `clients.statusValue.${c.status}`, c.status)}</p>
                    <p className="nx-clients-table__muted">
                      {c.updated_at ? new Date(c.updated_at).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB') : '—'}
                      {c.is_archived ? ` · ${t('common.archived')}` : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
          <div className="nx-clients-table-wrap">
          <table className="nx-clients-table">
            <thead>
              <tr>
                <th className="nx-clients-table__check">
                  <input
                    type="checkbox"
                    checked={list.length > 0 && selectedIds.size === list.length}
                    onChange={toggleSelectAll}
                    aria-label={t('clients.selectAll')}
                  />
                </th>
                <th>{t('clients.table.name')}</th>
                <th className="nx-clients-table__tax">{t('clients.table.taxId')}</th>
                <th>{t('clients.table.type')}</th>
                <th>{t('clients.table.email')}</th>
                <th>{t('clients.table.phone')}</th>
                <th>{t('clients.table.status')}</th>
                <th>{t('clients.updated')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} data-testid="clients-row" onDoubleClick={() => openEditClient(c)}>
                  <td className="nx-clients-table__check" onDoubleClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.id)}
                      onChange={() => toggleSelect(c.id)}
                      aria-label={t('clients.selectRow').replace('{{name}}', c.display_name)}
                    />
                  </td>
                  <td>{c.display_name}</td>
                  <td className="nx-clients-table__tax nx-clients-table__mono">
                    <span className="nx-ltr">{c.tax_id ?? '—'}</span>
                  </td>
                  <td>{businessTypeDisplay(c)}</td>
                  <td className="nx-clients-table__contact nx-ltr">{c.email?.trim() || '—'}</td>
                  <td className="nx-clients-table__contact nx-ltr">{c.phone?.trim() || '—'}</td>
                  <td>{lookupLabel(t, `clients.statusValue.${c.status}`, c.status)}</td>
                  <td className="nx-clients-table__muted">
                    {c.updated_at ? new Date(c.updated_at).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB') : '—'}
                  </td>
                  <td>{c.is_archived ? <span className="nx-clients-table__muted">{t('common.archived')}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          )}
          {list.length === 0 && (
            <p className="nx-clients-empty">
              {searchApplied ? t('clients.noResultsSearch') : t('clients.empty')}
            </p>
          )}
          <div className="nx-clients-pager" data-testid="clients-pagination">
            <span className="nx-clients-label">{t('clients.perPage')}</span>
            <select
              value={limit}
              onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0); }}
              className="nx-glass-input nx-glass-input--inline nx-clients-toolbar__limit"
              aria-label={t('clients.perPage')}
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
              className="nx-glass-btn nx-glass-btn--secondary"
            >
              {t('clients.previous')}
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setOffset((o) => o + limit)}
              className="nx-glass-btn nx-glass-btn--secondary"
            >
              {t('clients.next')}
            </button>
            {total > 0 ? (
              <span className="nx-clients-toolbar__meta">
                {t('clients.showing')} {offset + 1}–{Math.min(offset + limit, total)} {t('clients.of')} {total}
              </span>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}
