import { useEffect, useRef, useState } from 'react';
import { ApiError, apiJson, userFacingApiMessage } from '../api/client';
import {
  moduleClientOperationsDocumentsCommands,
  moduleClientOperationsDocumentsFileOpen,
} from '../api/endpoints';
import { useI18n } from '../i18n/I18nProvider';
import { fillI18n, localizeSystemLabel } from '../lib/co-display-label.pure';
import type { ClientDocumentsTabModel, ClientDocumentsTabFolderCardDto } from './client-documents-tab-types';
import type { ClientOperationsCaseResponse } from './ClientWorkspacePanel';
import { ClientOperationsConfirmDialog } from './client-operations/ClientOperationsChromeDialogs';
import { WorkspaceNestedDialogClose } from './WorkspaceNestedDialogClose';
import '../styles/nx-client-documents-tab.css';
import '../styles/nx-workspace-documents-tab.css';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function IconFolderLarge() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="40" height="40" fill="currentColor" aria-hidden>
      <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

function IconDocSmall() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
      <path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z" />
    </svg>
  );
}

function IconEyeBlue() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
      <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
    </svg>
  );
}

function IconTrashBlue() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

type FolderDialog =
  | null
  | { mode: 'create' }
  | { mode: 'rename'; folder: ClientDocumentsTabFolderCardDto };

function documentCommandMessage(e: unknown, t: (key: string) => string): string {
  if (e instanceof ApiError) {
    const message = e.message ?? '';
    if (e.code === 'missing_client_email') return t('clientOperations.documents.missingEmail');
    if (
      e.code === 'document_file_unavailable' ||
      message === 'document file is not available' ||
      message === 'File is not available for download'
    ) {
      return t('clientOperations.documents.fileUnavailable');
    }
  }
  return userFacingApiMessage(e);
}

function deliveryOutcome(
  out: ClientOperationsCaseResponse,
  documentId: string,
): 'sent' | 'failed' | 'pending' | 'unknown' {
  const result = out.client_documents_tab?.open_folder?.documents.find((row) => row.document_id === documentId)?.delivery?.result;
  if (result === 'sent' || result === 'failed' || result === 'pending') return result;
  return 'unknown';
}

export function ClientDocumentsTab({
  clientId,
  documentsTab,
  onCaseUpdated,
}: {
  clientId: string;
  documentsTab: ClientDocumentsTabModel;
  onCaseUpdated: (next: ClientOperationsCaseResponse) => void;
}) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [folderDlg, setFolderDlg] = useState<FolderDialog>(null);
  const [folderNameDraft, setFolderNameDraft] = useState('');
  const [pendingOpenFolder, setPendingOpenFolder] = useState<{
    folder_id: string;
    folder_name_he: string;
    folder_name_key?: string;
  } | null>(null);
  /** Hide folder panel immediately on סגירה; server case catches up in background. */
  const [folderPanelDismissed, setFolderPanelDismissed] = useState(false);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string | null>(null);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  const [sendingDocumentId, setSendingDocumentId] = useState<string | null>(null);
  const [expandedDocumentId, setExpandedDocumentId] = useState<string | null>(null);
  const [confirmDlg, setConfirmDlg] = useState<
    | { kind: 'folder'; folderId: string; message: string }
    | { kind: 'document'; documentId: string; message: string }
    | null
  >(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadLockRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const savedScrollRef = useRef(0);
  const openedFolderRef = useRef<string | null>(null);
  const openFolderInflightRef = useRef<string | null>(null);
  const canEdit = documentsTab.permissions.can_edit;

  useEffect(() => {
    if (!folderDlg) setFolderNameDraft('');
    else if (folderDlg.mode === 'rename') setFolderNameDraft(folderDlg.folder.name_he);
    else setFolderNameDraft('');
  }, [folderDlg]);

  const serverOpenFolderId = documentsTab.open_folder?.folder_id ?? null;
  const serverPeriodKey = documentsTab.open_folder?.period_navigation?.selected_period_key ?? null;
  useEffect(() => {
    setPendingOpenFolder(null);
    setFolderPanelDismissed(false);
    if (openedFolderRef.current !== serverOpenFolderId) {
      openedFolderRef.current = serverOpenFolderId;
      setSelectedPeriodKey(serverPeriodKey);
      savedScrollRef.current = 0;
      setExpandedDocumentId(null);
    }
  }, [serverOpenFolderId, serverPeriodKey]);

  useEffect(() => {
    const top = savedScrollRef.current;
    const frame = window.requestAnimationFrame(() => {
      if (panelRef.current) panelRef.current.scrollTop = top;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [documentsTab.read_model_version, serverOpenFolderId]);

  const rememberPanel = () => {
    if (panelRef.current) savedScrollRef.current = panelRef.current.scrollTop;
  };

  const runCommand = async (
    type: string,
    payload: Record<string, unknown>,
    opts?: { skipBusy?: boolean }
  ): Promise<boolean> => {
    rememberPanel();
    if (!opts?.skipBusy) setBusy(true);
    setErr('');
    try {
      const out = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsDocumentsCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type,
          payload,
          expected_version: documentsTab.read_model_version,
        }),
      });
      onCaseUpdated(out);
      return true;
    } catch (e) {
      setErr(documentCommandMessage(e, t));
      return false;
    } finally {
      if (!opts?.skipBusy) setBusy(false);
    }
  };

  const openFolder = (folder: ClientDocumentsTabFolderCardDto) => {
    const alreadyLoaded = documentsTab.open_folder?.folder_id === folder.folder_id;
    const wasDismissed = folderPanelDismissed;
    setFolderPanelDismissed(false);
    if (alreadyLoaded && !wasDismissed) {
      setPendingOpenFolder(null);
      return;
    }
    if (alreadyLoaded) {
      setPendingOpenFolder(null);
    } else {
      if (openFolderInflightRef.current === folder.folder_id) return;
      setPendingOpenFolder({
        folder_id: folder.folder_id,
        folder_name_he: folder.name_he,
        folder_name_key: folder.name_key,
      });
    }
    openFolderInflightRef.current = folder.folder_id;
    void runCommand('open_client_document_folder', { folder_id: folder.folder_id }, { skipBusy: true }).then((ok) => {
      if (openFolderInflightRef.current === folder.folder_id) openFolderInflightRef.current = null;
      if (!ok) setPendingOpenFolder(null);
    });
  };

  const closeFolder = () => {
    setFolderPanelDismissed(true);
    setPendingOpenFolder(null);
    void runCommand('open_client_document_folder', {}, { skipBusy: true }).then((ok) => {
      if (!ok) {
        setFolderPanelDismissed(false);
        if (documentsTab.open_folder) {
          setPendingOpenFolder({
            folder_id: documentsTab.open_folder.folder_id,
            folder_name_he: documentsTab.open_folder.folder_name_he,
            folder_name_key: documentsTab.open_folder.folder_name_key,
          });
        }
      }
    });
  };

  const openFile = async (fileAssetId: string) => {
    if (openingFileId) return;
    setOpeningFileId(fileAssetId);
    setErr('');
    setNotice('');
    try {
      const { url } = await apiJson<{ url: string }>(moduleClientOperationsDocumentsFileOpen(clientId, fileAssetId), {
        method: 'GET',
      });
      if (!url) {
        setErr(t('clientOperations.documents.fileUnavailable'));
        return;
      }
      const opened = window.open(url, '_blank', 'noopener,noreferrer');
      if (!opened) setErr(t('clientOperations.documents.previewBlocked'));
    } catch (e) {
      setErr(documentCommandMessage(e, t));
    } finally {
      setOpeningFileId(null);
    }
  };

  const onPickDocument = () => {
    fileRef.current?.click();
  };

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const of = documentsTab.open_folder;
    if (!file || !of || !canEdit || uploadLockRef.current) return;
    rememberPanel();
    uploadLockRef.current = true;
    setUploading(true);
    setBusy(true);
    setErr('');
    setNotice('');
    try {
      const file_base64 = await fileToBase64(file);
      const out = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsDocumentsCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type: 'upload_client_document',
          payload: {
            folder_id: of.folder_id,
            file_base64,
            file_name: file.name,
            mime_type: file.type || null,
            display_label_he: file.name,
          },
          expected_version: documentsTab.read_model_version,
        }),
      });
      onCaseUpdated(out);
      setNotice(t('clientOperations.documents.saved'));
    } catch (err2) {
      setErr(documentCommandMessage(err2, t));
    } finally {
      uploadLockRef.current = false;
      setUploading(false);
      setBusy(false);
    }
  };

  const submitFolderDialog = async () => {
    const name = folderNameDraft.trim();
    if (!folderDlg) return;
    const ok =
      folderDlg.mode === 'create'
        ? await runCommand('create_client_document_folder', { name_he: name })
        : await runCommand('rename_client_document_folder', { folder_id: folderDlg.folder.folder_id, name_he: name });
    if (ok) setFolderDlg(null);
  };

  const confirmArchiveFolder = (folder: ClientDocumentsTabFolderCardDto) => {
    if (!folder.actions.can_archive_or_delete) return;
    setConfirmDlg({
      kind: 'folder',
      folderId: folder.folder_id,
      message: t('clientOperations.documents.deleteFolderConfirm'),
    });
  };

  const sendDocument = async (documentId: string) => {
    if (sendingDocumentId || uploadLockRef.current) return;
    rememberPanel();
    setSendingDocumentId(documentId);
    setBusy(true);
    setErr('');
    setNotice('');
    try {
      const out = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsDocumentsCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type: 'send_client_document_to_client',
          payload: { document_id: documentId },
          expected_version: documentsTab.read_model_version,
        }),
      });
      onCaseUpdated(out);
      const outcome = deliveryOutcome(out, documentId);
      const text =
        outcome === 'sent'
          ? t('clientOperations.documents.deliveryHandedToProvider')
          : outcome === 'failed'
            ? t('clientOperations.documents.deliveryFailed')
            : outcome === 'pending'
              ? t('clientOperations.documents.deliveryPending')
              : t('clientOperations.documents.deliveryUnknown');
      if (outcome === 'failed') setErr(text);
      else setNotice(text);
    } catch (e) {
      setErr(documentCommandMessage(e, t));
    } finally {
      setSendingDocumentId(null);
      setBusy(false);
    }
  };

  const confirmDeleteDocument = (documentId: string) => {
    setConfirmDlg({
      kind: 'document',
      documentId,
      message: t('clientOperations.documents.deleteDocumentConfirm'),
    });
  };

  const folders = documentsTab.folders_grid.folders;
  const openFolderView = documentsTab.open_folder;
  const folderPanelTitle = localizeSystemLabel(
    t,
    openFolderView?.folder_name_key ?? pendingOpenFolder?.folder_name_key,
    openFolderView?.folder_name_he ?? pendingOpenFolder?.folder_name_he ?? '',
    lang,
  );
  const showFolderPanel = Boolean((openFolderView || pendingOpenFolder) && !folderPanelDismissed);
  const folderSwitching = Boolean(pendingOpenFolder && pendingOpenFolder.folder_id !== openFolderView?.folder_id);
  const folderPanelLoading = folderSwitching || (!openFolderView && Boolean(pendingOpenFolder));

  return (
    <div className="nx-cdocs-root nx-ws-documents">
      <input ref={fileRef} type="file" style={{ display: 'none' }} disabled={uploading || busy} onChange={(event) => void onFileChange(event)} />

      {err ? (
        <p className="nx-cdocs-err" role="alert">
          {err}
        </p>
      ) : null}
      {notice ? (
        <p className="nx-cdocs-notice" role="status">
          {notice}
        </p>
      ) : null}

      <div className="nx-cdocs-surface">
        <div className="nx-cdocs-head">
          <h2 className="nx-cdocs-title">
            {localizeSystemLabel(t, documentsTab.ui.tab_title_key, documentsTab.ui.tab_title_he)}
          </h2>
          {canEdit ? (
            <button
              type="button"
              className="nx-btn nx-btn-primary nx-btn-taxes-compact"
              disabled={busy}
              onClick={() => setFolderDlg({ mode: 'create' })}
            >
              + {localizeSystemLabel(t, documentsTab.ui.add_folder_label_key, documentsTab.ui.add_folder_label_he)}
            </button>
          ) : null}
        </div>

        {folders.length === 0 ? (
          <p className="nx-cdocs-empty">
            {localizeSystemLabel(t, documentsTab.ui.empty_folders_state_key, documentsTab.ui.empty_folders_state_he)}
          </p>
        ) : (
          <div className="nx-cdocs-folder-grid">
            {folders.map((f) => (
              <div
                key={f.folder_id}
                className="nx-cdocs-folder-card"
                role="presentation"
              >
                <button
                  type="button"
                  className="nx-cdocs-folder-card-main"
                  disabled={busy || !f.actions.can_open}
                  onClick={() => openFolder(f)}
                >
                  <span className="nx-cdocs-folder-icon-wrap" aria-hidden>
                    <IconFolderLarge />
                  </span>
                  <span className="nx-cdocs-folder-name">{localizeSystemLabel(t, f.name_key, f.name_he, lang)}</span>
                  <span className="nx-cdocs-folder-meta">
                    <span className="nx-cdocs-folder-count">
                      {fillI18n(t('clientOperations.documents.documentCount'), { count: f.document_count })}
                    </span>
                  </span>
                </button>
                {(f.actions.can_rename || f.actions.can_archive_or_delete) && canEdit ? (
                  <div className="nx-cdocs-folder-actions">
                    {f.actions.can_rename ? (
                      <button
                        type="button"
                        className="nx-cdocs-linkish"
                        disabled={busy}
                        onClick={() => setFolderDlg({ mode: 'rename', folder: f })}
                      >
                        {t('clientOperations.documents.rename')}
                      </button>
                    ) : null}
                    {f.actions.can_archive_or_delete ? (
                      <button
                        type="button"
                        className="nx-cdocs-icon-action"
                        disabled={busy}
                        onClick={() => confirmArchiveFolder(f)}
                        aria-label={t('clientOperations.documents.deleteFolder')}
                        title={t('clientOperations.delete')}
                      >
                        <IconTrashBlue />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {showFolderPanel ? (
        <div className="nx-cdocs-folder-overlay" role="presentation">
          <div
            ref={panelRef}
            className={`nx-cdocs-folder-panel${openFolderView?.period_navigation ? ' is-filing' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="nx-cdocs-folder-panel-title"
          >
            <div className="nx-cdocs-folder-panel-head">
              <div>
                <h3 id="nx-cdocs-folder-panel-title" className="nx-cdocs-folder-panel-title">
                  {folderPanelTitle}
                </h3>
              </div>
              <div className="nx-cdocs-folder-panel-head-actions">
                {canEdit && openFolderView ? (
                  <button type="button" className="nx-btn nx-btn-primary nx-btn-taxes-compact" disabled={busy} onClick={onPickDocument}>
                    + {localizeSystemLabel(t, documentsTab.ui.add_document_label_key, documentsTab.ui.add_document_label_he)}
                  </button>
                ) : null}
                <WorkspaceNestedDialogClose
                  className="nx-cdocs-folder-panel-close"
                  disabled={busy}
                  onClick={closeFolder}
                />
              </div>
            </div>

            {uploading ? (
              <p className="nx-cdocs-panel-loading" role="status">{t('clientOperations.documents.uploading')}</p>
            ) : null}
            {folderPanelLoading ? (
              <p className="nx-cdocs-panel-loading" role="status" aria-live="polite">
                {t('clientOperations.documents.loading')}
              </p>
            ) : openFolderView && openFolderView.period_navigation ? (
              <div className="nx-cdocs-period-browser">
                <nav className="nx-cdocs-period-nav" aria-label={t('clientOperations.registry.reporting.filing.period')}>
                  {openFolderView.period_navigation.periods.map((period) => (
                    <button
                      key={period.period_key}
                      type="button"
                      className={`nx-cdocs-period-tab${(selectedPeriodKey ?? openFolderView.period_navigation?.selected_period_key) === period.period_key ? ' is-active' : ''}`}
                      onClick={() => setSelectedPeriodKey(period.period_key)}
                    >
                      {period.display_label}
                    </button>
                  ))}
                </nav>
                {(() => {
                  const filingDocs = openFolderView.documents.filter(
                    (d) => !selectedPeriodKey || d.reporting_period_key === selectedPeriodKey || !d.reporting_period_key,
                  );
                  return filingDocs.length === 0 ? (
                    <p className="nx-cdocs-empty nx-cdocs-empty--in-panel">
                      {localizeSystemLabel(t, documentsTab.ui.empty_documents_state_key, documentsTab.ui.empty_documents_state_he)}
                    </p>
                  ) : (
                    <div className="nx-cdocs-file-table-wrap">
                      <table className="nx-cdocs-file-table">
                        <thead>
                          <tr>
                            <th>{t('clientOperations.documents.columns.name')}</th>
                            <th>{t('clientOperations.documents.columns.evidenceType')}</th>
                            <th>{t('clientOperations.documents.columns.date')}</th>
                            <th>{t('clientOperations.documents.columns.period')}</th>
                            <th>{t('clientOperations.documents.columns.actions')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filingDocs.map((d) => {
                            const label = d.display_label_he?.trim() || d.file_name_he?.trim() || '—';
                            const expanded = expandedDocumentId === d.document_id;
                            const opening = Boolean(d.file_asset_id && openingFileId === d.file_asset_id);
                            const sending = sendingDocumentId === d.document_id;
                            return (
                              <tr key={d.document_id}>
                                <td>
                                  <button
                                    type="button"
                                    className={`nx-cdocs-file-table__name${expanded ? ' is-expanded' : ''}`}
                                    title={label}
                                    aria-label={t('clientOperations.documents.showFullName')}
                                    onClick={() => setExpandedDocumentId(expanded ? null : d.document_id)}
                                  >
                                    {label}
                                  </button>
                                </td>
                                <td>{d.evidence_kind_key ? t(d.evidence_kind_key) : '—'}</td>
                                <td>{d.uploaded_display_he}</td>
                                <td>{d.reporting_period_display || '—'}</td>
                                <td>
                                  <div className="nx-cdocs-file-table__actions">
                                    {d.actions.can_view && d.file_asset_id ? (
                                      <button
                                        type="button"
                                        className="nx-cdocs-icon-action is-compact"
                                        disabled={opening || !d.file_open_allowed}
                                        aria-busy={opening}
                                        onClick={() => void openFile(d.file_asset_id!)}
                                        aria-label={opening ? t('clientOperations.documents.opening') : t('clientOperations.documents.viewDocument')}
                                        title={opening ? t('clientOperations.documents.opening') : t('clientOperations.documents.viewDocument')}
                                      >
                                        {opening ? '…' : <IconEyeBlue />}
                                      </button>
                                    ) : null}
                                    {d.actions.can_send ? (
                                      <button
                                        type="button"
                                        className="nx-cdocs-icon-action is-compact"
                                        disabled={busy || sending}
                                        aria-busy={sending}
                                        onClick={() => void sendDocument(d.document_id)}
                                        aria-label={t('clientOperations.documents.sendDocument')}
                                        title={d.delivery?.status_key ? t(d.delivery.status_key) : t('clientOperations.documents.sendDocument')}
                                      >
                                        @
                                      </button>
                                    ) : null}
                                    {d.actions.can_delete ? (
                                      <button
                                        type="button"
                                        className="nx-cdocs-icon-action is-compact"
                                        disabled={busy}
                                        onClick={() => confirmDeleteDocument(d.document_id)}
                                        aria-label={t('clientOperations.documents.deleteDocument')}
                                        title={t('clientOperations.documents.deleteDocument')}
                                      >
                                        ×
                                      </button>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            ) : openFolderView && openFolderView.documents.length === 0 ? (
              <p className="nx-cdocs-empty nx-cdocs-empty--in-panel">
                {localizeSystemLabel(t, documentsTab.ui.empty_documents_state_key, documentsTab.ui.empty_documents_state_he)}
              </p>
            ) : openFolderView ? (
              <ul className="nx-cdocs-doc-list">
                {openFolderView.documents.map((d) => {
                  const label = d.display_label_he?.trim() || d.file_name_he?.trim() || '—';
                  return (
                    <li key={d.document_id} className="nx-cdocs-doc-row">
                      <span className="nx-cdocs-doc-icon" aria-hidden>
                        <IconDocSmall />
                      </span>
                      <div className="nx-cdocs-doc-main">
                        <span className="nx-cdocs-doc-label">{label}</span>
                        <span className="nx-cdocs-doc-sub">{d.uploaded_display_he}</span>
                      </div>
                      <div className="nx-cdocs-doc-actions">
                        {d.actions.can_view && d.file_asset_id ? (
                          <button
                            type="button"
                            className="nx-cdocs-icon-action"
                            disabled={openingFileId === d.file_asset_id || !d.file_open_allowed}
                            aria-busy={openingFileId === d.file_asset_id}
                            onClick={() => void openFile(d.file_asset_id!)}
                            aria-label={openingFileId === d.file_asset_id ? t('clientOperations.documents.opening') : t('clientOperations.documents.viewDocument')}
                            title={openingFileId === d.file_asset_id ? t('clientOperations.documents.opening') : t('clientOperations.documents.view')}
                          >
                            {openingFileId === d.file_asset_id ? '…' : <IconEyeBlue />}
                          </button>
                        ) : null}
                        {d.actions.can_delete ? (
                          <button
                            type="button"
                            className="nx-cdocs-icon-action"
                            disabled={busy}
                            onClick={() => confirmDeleteDocument(d.document_id)}
                            aria-label={t('clientOperations.documents.deleteDocument')}
                            title={t('clientOperations.delete')}
                          >
                            <IconTrashBlue />
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      {folderDlg ? (
        <div
          className="nx-modal-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setFolderDlg(null);
          }}
        >
          <div className="nx-modal nx-cdocs-folder-name-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="nx-modal-header">
              <h2 className="nx-modal-title">
                {folderDlg.mode === 'create'
                  ? t('clientOperations.documents.newFolder')
                  : t('clientOperations.documents.renameFolder')}
              </h2>
              <button type="button" className="nx-modal-close" aria-label={t('clientOperations.close')} disabled={busy} onClick={() => setFolderDlg(null)}>
                ×
              </button>
            </div>
            <div className="nx-modal-body">
              <label className="nx-cdocs-field-label" htmlFor="nx-cdocs-folder-name-inp">
                {t('clientOperations.documents.name')}
              </label>
              <input
                id="nx-cdocs-folder-name-inp"
                className="nx-cdocs-text-inp"
                value={folderNameDraft}
                onChange={(e) => setFolderNameDraft(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="nx-modal-footer nx-tax-nested-modal-footer">
              <button type="button" className="nx-btn nx-btn-primary nx-btn-taxes-compact" disabled={busy} onClick={() => void submitFolderDialog()}>
                {t('clientOperations.save')}
              </button>
              <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" disabled={busy} onClick={() => setFolderDlg(null)}>
                {t('clientOperations.cancel')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDlg ? (
        <ClientOperationsConfirmDialog
          title={confirmDlg.message}
          confirmLabel={t('clientOperations.confirmAction')}
          cancelLabel={t('clientOperations.cancel')}
          busy={busy}
          danger
          onClose={() => setConfirmDlg(null)}
          onConfirm={() => {
            const next = confirmDlg;
            setConfirmDlg(null);
            if (next.kind === 'folder') {
              void runCommand('archive_or_delete_client_document_folder', { folder_id: next.folderId });
            } else {
              void runCommand('delete_client_document', { document_id: next.documentId });
            }
          }}
        />
      ) : null}
    </div>
  );
}
