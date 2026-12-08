import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { apiJson } from '../../api/client';
import { orgClientFileOpen, orgDocumentOpen, orgSmartArchive } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { useI18n } from '../../i18n/I18nProvider';
import logoSrc from '../../templates/template-1/assets/nodexpro-logo.png';
import '../../styles/nx-workspace-modal-premium.css';
import '../../styles/nx-premium-check.css';
import '../../styles/nx-smart-archive.css';

/** Same control chrome as ClientWorkspacePanel client-card fields. */
const CLIENT_FIELD_CONTROL_STYLE: CSSProperties = {
  border: 'none',
  background: 'transparent',
  boxShadow: 'none',
  padding: 0,
  width: '100%',
  outline: 'none',
  font: 'inherit',
};

const CLIENT_SELECT_CONTROL_STYLE: CSSProperties = {
  ...CLIENT_FIELD_CONTROL_STYLE,
  appearance: 'none',
};

type SnippetPart = { text: string; highlight: boolean };

type SmartArchiveAggregate = {
  scope: { code: string; label: string; viewer_display_name: string; viewer_email: string };
  filters: {
    options: {
      clients: Array<{ id: string; label: string }>;
      years: number[];
      periods: string[];
      document_types: string[];
      folders: Array<{ id: string; label: string }>;
    };
  };
  results: {
    total: number;
    page: number;
    page_size: number;
    empty_state: { code: string; label: string } | null;
    items: Array<{
      result_key: string;
      source_kind: 'hub' | 'workspace';
      record_id: string;
      version_id: string | null;
      file_asset_id: string | null;
      client_id: string | null;
      file_kind: string;
      title: string;
      title_parts: SnippetPart[];
      client_name: string | null;
      document_type: string | null;
      folder_name: string | null;
      period_key: string | null;
      document_date: string | null;
      uploaded_at: string | null;
      snippet_parts: SnippetPart[] | null;
      page_number: number | null;
      version_number: number | null;
      version_status: string | null;
      actions: { preview: boolean; download: boolean; open_href: string };
    }>;
  };
};

type SmartArchiveApi = { open: () => void };

const SmartArchiveContext = createContext<SmartArchiveApi>({ open: () => undefined });

export function useSmartArchive(): SmartArchiveApi {
  return useContext(SmartArchiveContext);
}

function FileGlyph({ kind }: { kind: string }) {
  const label = kind === 'pdf' ? 'PDF' : kind === 'image' ? 'IMG' : kind === 'word' ? 'DOC' : kind === 'sheet' ? 'XLS' : 'FILE';
  return (
    <span aria-hidden="true" className="nx-smart-archive-file-kind">
      {label}
    </span>
  );
}

function Highlight({ parts }: { parts: SnippetPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.highlight ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>,
      )}
    </>
  );
}

function ArchiveField({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className ? `client-field ${className}` : 'client-field'}>
      <div className="client-field-label">{label}</div>
      <div className="client-field-box">{children}</div>
    </div>
  );
}

function archiveTypeLabel(t: (key: string) => string, code: string | null | undefined): string {
  const value = String(code ?? '').trim();
  if (!value) return '';
  const keys = [`documents.types.${value}`, `smartArchive.types.${value}`];
  if (value === 'workspace') keys.push('clientOperations.workspace');
  for (const key of keys) {
    const label = t(key);
    if (label !== key) return label;
  }
  if (/[^\u0000-\u007F]/.test(value) || value.includes(' ')) return value;
  const other = t('documents.types.other');
  return other !== 'documents.types.other' ? other : value;
}

export function SmartArchiveHost({ children }: { children?: ReactNode }) {
  const auth = useAuth();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [page, setPage] = useState(1);
  const [clientId, setClientId] = useState('');
  const [year, setYear] = useState('');
  const [periodKey, setPeriodKey] = useState('');
  const [documentType, setDocumentType] = useState('');
  const [folderId, setFolderId] = useState('');
  const [includePrevious, setIncludePrevious] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [model, setModel] = useState<SmartArchiveAggregate | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  const orgId = auth.status === 'authenticated' ? auth.me.activeOrganizationId : null;
  const hasActiveSearch = Boolean(
    submitted.trim() || clientId || year || periodKey || documentType || folderId,
  );

  const resetIdle = useCallback(() => {
    setDraft('');
    setSubmitted('');
    setPage(1);
    setClientId('');
    setYear('');
    setPeriodKey('');
    setDocumentType('');
    setFolderId('');
    setIncludePrevious(false);
    setModel(null);
    setError('');
    setLoading(false);
  }, []);

  const close = useCallback(() => {
    abortRef.current?.abort();
    setOpen(false);
    resetIdle();
  }, [resetIdle]);

  const openArchive = useCallback(() => {
    abortRef.current?.abort();
    resetIdle();
    setOpen(true);
  }, [resetIdle]);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  useEffect(() => {
    if (!open || !orgId) return undefined;
    if (!hasActiveSearch) {
      abortRef.current?.abort();
      setModel(null);
      setLoading(false);
      setError('');
      return undefined;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    const seq = ++requestSeq.current;
    const params = new URLSearchParams();
    params.set('locale', lang);
    if (submitted.trim()) params.set('q', submitted.trim());
    if (clientId) params.set('client_id', clientId);
    if (year) params.set('year', year);
    if (periodKey) params.set('period_key', periodKey);
    if (documentType) params.set('document_type', documentType);
    if (folderId) params.set('folder_id', folderId);
    if (includePrevious) params.set('include_previous_versions', 'true');
    params.set('page', String(page));
    setLoading(true);
    setError('');
    void apiJson<SmartArchiveAggregate>(orgSmartArchive(orgId, params), { signal: ac.signal })
      .then((data) => {
        if (ac.signal.aborted || seq !== requestSeq.current) return;
        setModel(data);
      })
      .catch((e) => {
        if (e instanceof Error && e.name === 'AbortError') return;
        if (ac.signal.aborted || seq !== requestSeq.current) return;
        setError(e instanceof Error ? e.message : tRef.current('common.errors.failed'));
      })
      .finally(() => {
        if (!ac.signal.aborted && seq === requestSeq.current) setLoading(false);
      });
    return () => {
      ac.abort();
    };
  }, [
    open,
    orgId,
    lang,
    hasActiveSearch,
    submitted,
    page,
    clientId,
    year,
    periodKey,
    documentType,
    folderId,
    includePrevious,
  ]);

  const applyIdleIfCleared = (
    next: Partial<{
      submitted: string;
      clientId: string;
      year: string;
      periodKey: string;
      documentType: string;
      folderId: string;
    }>,
  ) => {
    const query = (next.submitted ?? submitted).trim();
    const nextClient = next.clientId ?? clientId;
    const nextYear = next.year ?? year;
    const nextPeriod = next.periodKey ?? periodKey;
    const nextType = next.documentType ?? documentType;
    const nextFolder = next.folderId ?? folderId;
    if (!query && !nextClient && !nextYear && !nextPeriod && !nextType && !nextFolder) {
      abortRef.current?.abort();
      setModel(null);
      setError('');
      setLoading(false);
      setIncludePrevious(false);
    }
  };

  const openExisting = async (item: SmartArchiveAggregate['results']['items'][number], mode: 'preview' | 'open') => {
    if (!orgId) return;
    if (mode === 'open') {
      if (item.source_kind === 'hub') navigate(`/documents/${item.record_id}`);
      else if (item.client_id) navigate(`/clients/${item.client_id}`);
      close();
      return;
    }
    try {
      const path =
        item.source_kind === 'hub'
          ? item.version_id
            ? `${orgDocumentOpen(orgId, item.record_id)}?versionId=${item.version_id}`
            : orgDocumentOpen(orgId, item.record_id)
          : item.client_id && item.file_asset_id
            ? orgClientFileOpen(orgId, item.client_id, item.file_asset_id)
            : '';
      if (!path) return;
      const { url } = await apiJson<{ url: string }>(path);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.errors.failed'));
    }
  };

  const idle = open && !hasActiveSearch && !loading;

  return (
    <SmartArchiveContext.Provider value={{ open: openArchive }}>
      {children}
      {open
        ? createPortal(
            <div className="nx-modal-overlay nx-smart-archive-overlay" role="presentation" dir={dir} lang={lang} onClick={close}>
              <div
                className="nx-modal nx-workspace-modal nx-smart-archive-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="smart-archive-title"
                data-testid="smart-archive-modal"
                dir={dir}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="nx-workspace-panel-root">
                  <div className="nx-workspace-header">
                    <div className="nx-workspace-header-left">
                      <img className="nx-workspace-logo" src={logoSrc} alt="" />
                      <span className="nx-workspace-logo-text" aria-hidden="true">
                        Nodex<span className="nx-workspace-logo-text-pro">Pro</span>
                      </span>
                      <h2 id="smart-archive-title" className="nx-workspace-title">
                        {t('smartArchive.title')}
                      </h2>
                    </div>
                    <div className="nx-workspace-header-right" aria-hidden="true" />
                    <button type="button" className="nx-workspace-close" onClick={close} aria-label={t('smartArchive.close')} title={t('smartArchive.close')}>
                      ×
                    </button>
                  </div>
                  <div className="nx-workspace-header-divider" />
                  <div className="nx-workspace-content">
                    <div className="client-profile-card">
                      <form
                        className="nx-smart-archive-search"
                        onSubmit={(event) => {
                          event.preventDefault();
                          setPage(1);
                          setSubmitted(draft);
                          applyIdleIfCleared({ submitted: draft });
                        }}
                      >
                        <ArchiveField label={t('smartArchive.search')} className="nx-smart-archive-search-field">
                          <input
                            id="smart-archive-query"
                            ref={inputRef}
                            className="client-field-box-input"
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            placeholder={t('smartArchive.placeholder')}
                            maxLength={200}
                            aria-label={t('smartArchive.search')}
                            data-testid="smart-archive-query"
                            autoComplete="off"
                            style={CLIENT_FIELD_CONTROL_STYLE}
                          />
                        </ArchiveField>
                        {draft || hasActiveSearch ? (
                          <button
                            type="button"
                            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                            onClick={() => {
                              abortRef.current?.abort();
                              resetIdle();
                            }}
                          >
                            {t('smartArchive.clear')}
                          </button>
                        ) : null}
                        <button type="submit" className="nx-btn nx-btn-secondary nx-btn-taxes-compact">
                          {t('smartArchive.search')}
                        </button>
                      </form>
                      {model ? (
                        <p className="nx-smart-archive-scope" data-testid="smart-archive-scope">
                          {model.scope.label}
                          {' · '}
                          <strong>{model.scope.viewer_display_name || model.scope.viewer_email}</strong>
                        </p>
                      ) : null}
                      <div className="nx-smart-archive-filters client-profile-grid">
                        <ArchiveField label={t('smartArchive.client')}>
                          <select
                            id="smart-archive-filter-client"
                            className="client-field-box-input"
                            value={clientId}
                            onChange={(event) => {
                              const value = event.target.value;
                              setClientId(value);
                              setPage(1);
                              applyIdleIfCleared({ clientId: value });
                            }}
                            aria-label={t('smartArchive.client')}
                            style={CLIENT_SELECT_CONTROL_STYLE}
                          >
                            <option value="">{t('smartArchive.all')}</option>
                            {(model?.filters.options.clients ?? []).map((item) => (
                              <option key={item.id} value={item.id}>{item.label}</option>
                            ))}
                          </select>
                        </ArchiveField>
                        <ArchiveField label={t('smartArchive.year')}>
                          <select
                            id="smart-archive-filter-year"
                            className="client-field-box-input"
                            value={year}
                            onChange={(event) => {
                              const value = event.target.value;
                              setYear(value);
                              setPage(1);
                              applyIdleIfCleared({ year: value });
                            }}
                            aria-label={t('smartArchive.year')}
                            style={CLIENT_SELECT_CONTROL_STYLE}
                          >
                            <option value="">{t('smartArchive.all')}</option>
                            {(model?.filters.options.years ?? []).map((item) => (
                              <option key={item} value={item}>{item}</option>
                            ))}
                          </select>
                        </ArchiveField>
                        <ArchiveField label={t('smartArchive.period')}>
                          <select
                            id="smart-archive-filter-period"
                            className="client-field-box-input"
                            value={periodKey}
                            onChange={(event) => {
                              const value = event.target.value;
                              setPeriodKey(value);
                              setPage(1);
                              applyIdleIfCleared({ periodKey: value });
                            }}
                            aria-label={t('smartArchive.period')}
                            style={CLIENT_SELECT_CONTROL_STYLE}
                          >
                            <option value="">{t('smartArchive.all')}</option>
                            {(model?.filters.options.periods ?? []).map((item) => (
                              <option key={item} value={item}>{item}</option>
                            ))}
                          </select>
                        </ArchiveField>
                        <ArchiveField label={t('smartArchive.documentType')}>
                          <select
                            id="smart-archive-filter-type"
                            className="client-field-box-input"
                            value={documentType}
                            onChange={(event) => {
                              const value = event.target.value;
                              setDocumentType(value);
                              setPage(1);
                              applyIdleIfCleared({ documentType: value });
                            }}
                            aria-label={t('smartArchive.documentType')}
                            style={CLIENT_SELECT_CONTROL_STYLE}
                          >
                            <option value="">{t('smartArchive.all')}</option>
                            {(model?.filters.options.document_types ?? []).map((item) => (
                              <option key={item} value={item}>{archiveTypeLabel(t, item)}</option>
                            ))}
                          </select>
                        </ArchiveField>
                        <ArchiveField label={t('smartArchive.folder')}>
                          <select
                            id="smart-archive-filter-folder"
                            className="client-field-box-input"
                            value={folderId}
                            onChange={(event) => {
                              const value = event.target.value;
                              setFolderId(value);
                              setPage(1);
                              applyIdleIfCleared({ folderId: value });
                            }}
                            aria-label={t('smartArchive.folder')}
                            style={CLIENT_SELECT_CONTROL_STYLE}
                          >
                            <option value="">{t('smartArchive.all')}</option>
                            {(model?.filters.options.folders ?? []).map((item) => (
                              <option key={item.id} value={item.id}>{item.label}</option>
                            ))}
                          </select>
                        </ArchiveField>
                        <div className="client-field nx-smart-archive-previous">
                          <div className="client-field-label">{t('smartArchive.previousVersions')}</div>
                          <input
                            id="smart-archive-filter-previous"
                            type="checkbox"
                            checked={includePrevious}
                            disabled={!hasActiveSearch}
                            onChange={(event) => {
                              setIncludePrevious(event.target.checked);
                              setPage(1);
                            }}
                          />
                        </div>
                      </div>
                      {idle ? (
                        <p className="nx-smart-archive-idle" data-testid="smart-archive-idle">
                          {t('smartArchive.idleHint')}
                        </p>
                      ) : null}
                      {loading ? <div className="nx-smart-archive-loading">{t('smartArchive.loading')}</div> : null}
                      {error ? <div className="nx-smart-archive-empty">{error}</div> : null}
                      {!loading && model ? (
                        <div className="nx-smart-archive-count">
                          {t('smartArchive.count')}: {model.results.total}
                        </div>
                      ) : null}
                      {!loading && model?.results.empty_state ? (
                        <div className="nx-smart-archive-empty" data-testid="smart-archive-empty">
                          {model.results.empty_state.label}
                        </div>
                      ) : null}
                      {!idle
                        ? (model?.results.items ?? []).map((item) => (
                            <article key={item.result_key} className="nx-smart-archive-result">
                              <FileGlyph kind={item.file_kind} />
                              <div className="nx-smart-archive-result__body">
                                <p className="nx-smart-archive-result__title">
                                  <Highlight parts={item.title_parts.length ? item.title_parts : [{ text: item.title, highlight: false }]} />
                                </p>
                                <div className="nx-smart-archive-result__meta">
                                  {item.client_name ? <span>{item.client_name}</span> : null}
                                  {item.document_type ? <span>{archiveTypeLabel(t, item.document_type)}</span> : null}
                                  {item.folder_name ? <span>{item.folder_name}</span> : null}
                                  {item.period_key ? <span>{item.period_key}</span> : null}
                                  {item.document_date ? <span>{t('smartArchive.documentDate')}: {item.document_date}</span> : null}
                                  {item.uploaded_at ? <span>{t('smartArchive.uploaded')}: {item.uploaded_at.slice(0, 10)}</span> : null}
                                  {item.version_number != null ? (
                                    <span>
                                      {t('smartArchive.version')} {item.version_number}
                                      {item.version_status === 'previous' ? ` · ${t('smartArchive.previous')}` : ` · ${t('smartArchive.current')}`}
                                    </span>
                                  ) : null}
                                  {item.page_number != null ? (
                                    <span>
                                      {t('smartArchive.page')} {item.page_number}
                                    </span>
                                  ) : null}
                                </div>
                                {item.snippet_parts?.length ? (
                                  <p className="nx-smart-archive-result__snippet">
                                    <Highlight parts={item.snippet_parts} />
                                  </p>
                                ) : null}
                              </div>
                              <div className="nx-smart-archive-result__actions">
                                {item.actions.preview ? (
                                  <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" onClick={() => void openExisting(item, 'preview')}>
                                    {t('smartArchive.preview')}
                                  </button>
                                ) : null}
                                {item.actions.download ? (
                                  <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" onClick={() => void openExisting(item, 'preview')}>
                                    {t('smartArchive.download')}
                                  </button>
                                ) : null}
                                <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" onClick={() => void openExisting(item, 'open')}>
                                  {t('smartArchive.openArchive')}
                                </button>
                              </div>
                            </article>
                          ))
                        : null}
                      {model && !idle && model.results.total > model.results.page_size ? (
                        <div className="nx-smart-archive-pager">
                          <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                            {t('smartArchive.prev')}
                          </button>
                          <span>
                            {t('smartArchive.page')} {model.results.page}
                          </span>
                          <button
                            type="button"
                            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                            disabled={page * model.results.page_size >= model.results.total}
                            onClick={() => setPage((p) => p + 1)}
                          >
                            {t('smartArchive.next')}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </SmartArchiveContext.Provider>
  );
}
