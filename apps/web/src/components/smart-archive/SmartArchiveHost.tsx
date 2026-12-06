import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { apiJson } from '../../api/client';
import { orgClientFileOpen, orgDocumentOpen, orgSmartArchive } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { useI18n } from '../../i18n/I18nProvider';
import '../../styles/nx-smart-archive.css';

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
      version_number: number | null;
      version_status: string | null;
      actions: { preview: boolean; download: boolean; open_href: string };
    }>;
  };
  suggestions: Array<{ label: string; kind: string }>;
};

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16.2 16.2 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function FileGlyph({ kind }: { kind: string }) {
  const label = kind === 'pdf' ? 'PDF' : kind === 'image' ? 'IMG' : kind === 'word' ? 'DOC' : kind === 'sheet' ? 'XLS' : 'FILE';
  return (
    <span aria-hidden="true" style={{ fontSize: 9, fontWeight: 700, letterSpacing: 0.3 }}>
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

export function SmartArchiveTrigger({
  onOpen,
  appearance = 'navy',
  className = '',
}: {
  onOpen: () => void;
  appearance?: 'navy' | 'light';
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`nx-smart-archive-trigger${appearance === 'light' ? ' nx-smart-archive-trigger--light' : ''}${className ? ` ${className}` : ''}`}
      onClick={onOpen}
      aria-label={t('smartArchive.openShortcut')}
      title={t('smartArchive.title')}
      data-testid="smart-archive-trigger"
    >
      <SearchIcon />
    </button>
  );
}

export function SmartArchiveHost({
  triggerAppearance = 'navy',
  triggerClassName,
  triggerSlot,
}: {
  triggerAppearance?: 'navy' | 'light';
  triggerClassName?: string;
  triggerSlot?: HTMLElement | null;
}) {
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

  const orgId = auth.status === 'authenticated' ? auth.me.activeOrganizationId : null;

  const close = useCallback(() => {
    setOpen(false);
    setError('');
  }, []);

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

  const load = useCallback(
    async (query: string, nextPage: number, suggestionOnly: boolean) => {
      if (!orgId || !open) return;
      const seq = ++requestSeq.current;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const params = new URLSearchParams();
      params.set('locale', lang);
      if (query.trim()) params.set('q', query.trim());
      if (clientId) params.set('client_id', clientId);
      if (year) params.set('year', year);
      if (periodKey) params.set('period_key', periodKey);
      if (documentType) params.set('document_type', documentType);
      if (folderId) params.set('folder_id', folderId);
      if (includePrevious) params.set('include_previous_versions', 'true');
      params.set('page', String(nextPage));
      if (suggestionOnly) params.set('suggestions_only', 'true');
      setLoading(true);
      setError('');
      try {
        const data = await apiJson<SmartArchiveAggregate>(orgSmartArchive(orgId, params), { signal: ac.signal });
        if (seq !== requestSeq.current) return;
        setModel(data);
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return;
        if (seq !== requestSeq.current) return;
        setError(e instanceof Error ? e.message : t('common.errors.failed'));
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
      return ac;
    },
    [orgId, open, lang, clientId, year, periodKey, documentType, folderId, includePrevious, t],
  );

  useEffect(() => {
    if (!open) return;
    void load(submitted, page, false);
  }, [open, submitted, page, load]);

  useEffect(() => {
    if (!open) return undefined;
    const handle = window.setTimeout(() => {
      if (draft.trim().length >= 2 && draft !== submitted) void load(draft, 1, true);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [draft, open, submitted, load]);

  const trigger = (
    <SmartArchiveTrigger onOpen={() => setOpen(true)} appearance={triggerAppearance} className={triggerClassName} />
  );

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

  return (
    <>
      {triggerSlot
        ? createPortal(trigger, triggerSlot)
        : (triggerClassName ?? '').includes('shell')
          ? trigger
          : null}
      {open
        ? createPortal(
            <div className="nx-smart-archive-overlay" role="presentation" dir={dir} lang={lang} onClick={close}>
              <div
                className="nx-smart-archive-modal nx-accounting-editor-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="smart-archive-title"
                data-testid="smart-archive-modal"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="nx-smart-archive-modal__header">
                  <h2 id="smart-archive-title" className="nx-smart-archive-modal__title">
                    {t('smartArchive.title')}
                  </h2>
                  <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={close}>
                    {t('smartArchive.close')}
                  </button>
                </div>
                <div className="nx-smart-archive-modal__body">
                  <form
                    className="nx-smart-archive-search"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setPage(1);
                      setSubmitted(draft);
                    }}
                  >
                    <input
                      ref={inputRef}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder={t('smartArchive.placeholder')}
                      maxLength={200}
                      aria-label={t('smartArchive.search')}
                      data-testid="smart-archive-query"
                      autoComplete="off"
                    />
                    {draft ? (
                      <button
                        type="button"
                        className="nx-btn nx-btn-taxes-compact"
                        onClick={() => {
                          setDraft('');
                          setSubmitted('');
                          setPage(1);
                        }}
                      >
                        {t('smartArchive.clear')}
                      </button>
                    ) : null}
                    <button type="submit" className="nx-btn nx-btn-taxes-compact">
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
                  <div className="nx-smart-archive-filters">
                    <select value={clientId} onChange={(event) => { setClientId(event.target.value); setPage(1); }} aria-label={t('smartArchive.client')}>
                      <option value="">{t('smartArchive.all')}</option>
                      {(model?.filters.options.clients ?? []).map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                    <select value={year} onChange={(event) => { setYear(event.target.value); setPage(1); }} aria-label={t('smartArchive.year')}>
                      <option value="">{t('smartArchive.all')}</option>
                      {(model?.filters.options.years ?? []).map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                    <select value={periodKey} onChange={(event) => { setPeriodKey(event.target.value); setPage(1); }} aria-label={t('smartArchive.period')}>
                      <option value="">{t('smartArchive.all')}</option>
                      {(model?.filters.options.periods ?? []).map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                    <select value={documentType} onChange={(event) => { setDocumentType(event.target.value); setPage(1); }} aria-label={t('smartArchive.documentType')}>
                      <option value="">{t('smartArchive.all')}</option>
                      {(model?.filters.options.document_types ?? []).map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                    <select value={folderId} onChange={(event) => { setFolderId(event.target.value); setPage(1); }} aria-label={t('smartArchive.folder')}>
                      <option value="">{t('smartArchive.all')}</option>
                      {(model?.filters.options.folders ?? []).map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input type="checkbox" checked={includePrevious} onChange={(event) => { setIncludePrevious(event.target.checked); setPage(1); }} />
                      {t('smartArchive.previousVersions')}
                    </label>
                  </div>
                  {model?.suggestions.length ? (
                    <div className="nx-smart-archive-suggestions">
                      {model.suggestions.map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => {
                            setDraft(item.label);
                            setSubmitted(item.label);
                            setPage(1);
                          }}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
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
                  {(model?.results.items ?? []).map((item) => (
                    <article key={item.result_key} className="nx-smart-archive-result">
                      <FileGlyph kind={item.file_kind} />
                      <div>
                        <p className="nx-smart-archive-result__title">
                          <Highlight parts={item.title_parts.length ? item.title_parts : [{ text: item.title, highlight: false }]} />
                        </p>
                        <div className="nx-smart-archive-result__meta">
                          {item.client_name ? <span>{item.client_name}</span> : null}
                          {item.document_type ? <span>{item.document_type}</span> : null}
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
                        </div>
                        {item.snippet_parts?.length ? (
                          <p className="nx-smart-archive-result__meta">
                            <Highlight parts={item.snippet_parts} />
                          </p>
                        ) : null}
                      </div>
                      <div className="nx-smart-archive-result__actions">
                        {item.actions.preview ? (
                          <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => void openExisting(item, 'preview')}>
                            {t('smartArchive.preview')}
                          </button>
                        ) : null}
                        {item.actions.download ? (
                          <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => void openExisting(item, 'preview')}>
                            {t('smartArchive.download')}
                          </button>
                        ) : null}
                        <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => void openExisting(item, 'open')}>
                          {t('smartArchive.openArchive')}
                        </button>
                      </div>
                    </article>
                  ))}
                  {model && model.results.total > model.results.page_size ? (
                    <div className="nx-smart-archive-pager">
                      <button type="button" className="nx-btn nx-btn-taxes-compact" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                        {t('smartArchive.prev')}
                      </button>
                      <span>
                        {t('smartArchive.page')} {model.results.page}
                      </span>
                      <button
                        type="button"
                        className="nx-btn nx-btn-taxes-compact"
                        disabled={page * model.results.page_size >= model.results.total}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        {t('smartArchive.next')}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
