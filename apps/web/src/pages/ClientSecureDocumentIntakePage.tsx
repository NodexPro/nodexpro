import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError, apiJsonPublic, userFacingApiMessage } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';
import { putFileToSignedUploadUrl } from '../lib/document-direct-upload.client';
import {
  CONTENT_REVIEW_SCAN_KIND,
  INTAKE_COLLECT_PUT_CONCURRENCY,
  INTAKE_POLL_MAX_ATTEMPTS,
  formatIntakeFileSize,
  intakeAcceptedCountCopy,
  intakeCollectSelectionStartsSend,
  intakeCollectSendDisabled,
  intakeCollectTransferInFlight,
  intakeResultPollBackoffMs,
  intakeSessionHasPendingScan,
  isIntakeFileTerminalStatus,
  parseClientSecureIntakeSearch,
  runIntakeCollectPool,
} from './client-secure-document-intake.pure';
import { ClientDocumentPublicShell } from './ClientDocumentPublicShell';

type IntakeAggregate = {
  aggregate_key: 'client_secure_document_intake';
  state: 'identify' | 'ready' | 'closed' | 'unavailable' | 'invalid';
  office_name: string;
  office_logo_data_url: string | null;
  report_title: { he: string; en: string; ru: string };
  session_active: boolean;
  session_token?: string;
  accepted_files: Array<{ file_name: string; byte_size: number; duplicate: boolean }>;
  session_files?: Array<{ file_name: string; byte_size: number; status: string }>;
  test_mode?: boolean;
  scan_kind?: string | null;
  scan_disclaimer?: { he: string; en: string; ru: string } | null;
  uploads?: Array<{
    upload_id: string;
    signed_url: string;
    storage_key: string;
    method: 'PUT';
    max_bytes: number;
  }>;
};

type LocalFile = {
  id: string;
  file: File;
  status: 'queued' | 'uploading' | 'scanning' | 'accepted' | 'duplicate' | 'rejected' | 'failed' | 'error';
  progress: number;
  reason?: string;
};

const SESSION_HEADER = 'X-Client-Intake-Session';

function reportTitle(aggregate: IntakeAggregate, lang: string): string {
  if (lang === 'en') return aggregate.report_title.en;
  if (lang === 'ru') return aggregate.report_title.ru;
  return aggregate.report_title.he;
}

export function ClientSecureDocumentIntakePage() {
  const { t, lang } = useI18n();
  const location = useLocation();
  const parsed = useMemo(() => parseClientSecureIntakeSearch(location.search), [location.search]);
  const [aggregate, setAggregate] = useState<IntakeAggregate | null>(null);
  const [identity, setIdentity] = useState('');
  const [comment, setComment] = useState('');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dragRef = useRef(false);
  const sendLockRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bootLoadGenRef = useRef(0);

  const load = async (token: string, session: string | null) => {
    const headers: Record<string, string> = {};
    if (session) headers[SESSION_HEADER] = session;
    return apiJsonPublic<IntakeAggregate>(
      `/public/client-secure-intake?t=${encodeURIComponent(token)}`,
      { headers },
    );
  };

  useEffect(() => {
    setSessionToken(null);
    if (!parsed) {
      setAggregate(null);
      return;
    }
    const gen = ++bootLoadGenRef.current;
    void load(parsed.token, null)
      .then((next) => {
        if (bootLoadGenRef.current !== gen) return;
        setAggregate((prev) => (prev?.session_active ? prev : next));
      })
      .catch(() => {
        if (bootLoadGenRef.current !== gen) return;
        setAggregate((prev) => (prev?.session_active ? prev : null));
      });
  }, [parsed]);

  const command = async (type: string, payload: Record<string, unknown>) => {
    if (!parsed) throw new Error('missing token');
    const headers: Record<string, string> = {};
    if (sessionToken) headers[SESSION_HEADER] = sessionToken;
    return apiJsonPublic<IntakeAggregate>('/public/client-secure-intake/commands', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, payload: { ...payload, token: parsed.token } }),
    });
  };

  const onVerify = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await command('verify_identity', { identity });
      bootLoadGenRef.current += 1;
      if (next.session_token) setSessionToken(next.session_token);
      setAggregate(next);
    } catch (e) {
      setError(userFacingApiMessage(e, lang));
      if (e instanceof ApiError && e.status === 429) setError(t('collect.tooMany'));
    } finally {
      setBusy(false);
    }
  };

  const addFiles = (list: FileList | File[]) => {
    if (intakeCollectSelectionStartsSend()) return;
    const next = Array.from(list).map((file) => ({
      id: `${file.name}:${file.size}:${file.lastModified}`,
      file,
      status: 'queued' as const,
      progress: 0,
    }));
    setFiles((prev) => {
      const seen = new Set(prev.map((row) => row.id));
      return [...prev, ...next.filter((row) => !seen.has(row.id))];
    });
  };

  const send = async () => {
    const queued = files.filter((row) => row.status === 'queued');
    if (sendLockRef.current || busy || queued.length === 0) return;
    sendLockRef.current = true;
    setBusy(true);
    setError('');
    try {
      const begun = await command('begin_upload_batch', {
        comment_text: comment,
        files: queued.map((row) => ({
          file_name: row.file.name,
          declared_bytes: row.file.size,
          claimed_mime: row.file.type || null,
        })),
      });
      setAggregate(begun);
      const uploads = begun.uploads ?? [];
      const failedPuts = new Set<string>();
      await runIntakeCollectPool(uploads, INTAKE_COLLECT_PUT_CONCURRENCY, async (grant, i) => {
        const local = queued[i];
        if (!local) return;
        setFiles((prev) =>
          prev.map((row) => (row.id === local.id ? { ...row, status: 'uploading', progress: 0 } : row)),
        );
        try {
          await putFileToSignedUploadUrl(grant.signed_url, local.file, (ratio) => {
            setFiles((prev) =>
              prev.map((row) => (row.id === local.id ? { ...row, progress: Math.round(ratio * 100) } : row)),
            );
          });
          setFiles((prev) =>
            prev.map((row) => (row.id === local.id ? { ...row, status: 'scanning', progress: 100 } : row)),
          );
        } catch (e) {
          failedPuts.add(local.id);
          setFiles((prev) =>
            prev.map((row) =>
              row.id === local.id
                ? { ...row, status: 'failed', reason: userFacingApiMessage(e, lang) }
                : row,
            ),
          );
          await command('abort_upload', { upload_id: grant.upload_id }).catch(() => undefined);
        }
      });
      let latest = begun;
      let needsPoll = false;
      for (let i = 0; i < uploads.length; i += 1) {
        const local = queued[i];
        const grant = uploads[i];
        if (!local || !grant || failedPuts.has(local.id)) continue;
        try {
          const completed = await command('complete_upload', {
            upload_id: grant.upload_id,
            claimed_mime: local.file.type || null,
          });
          latest = completed;
          setAggregate(completed);
          const remote = (completed.session_files ?? []).find((item) => item.file_name === local.file.name);
          const nextStatus =
            remote?.status === 'duplicate'
              ? 'duplicate'
              : remote?.status === 'accepted'
                ? 'accepted'
                : remote?.status === 'rejected'
                  ? 'rejected'
                  : remote?.status === 'failed'
                    ? 'failed'
                    : 'scanning';
          if (nextStatus === 'scanning') needsPoll = true;
          setFiles((prev) =>
            prev.map((row) => (row.id === local.id ? { ...row, status: nextStatus } : row)),
          );
        } catch {
          needsPoll = true;
          setFiles((prev) =>
            prev.map((row) => (row.id === local.id ? { ...row, status: 'scanning', progress: 100 } : row)),
          );
        }
      }
      if (
        parsed &&
        sessionToken &&
        (needsPoll || intakeSessionHasPendingScan(latest.session_files))
      ) {
        for (let n = 0; n < INTAKE_POLL_MAX_ATTEMPTS; n += 1) {
          const next = await load(parsed.token, sessionToken);
          setAggregate(next);
          const pendingScan = intakeSessionHasPendingScan(next.session_files);
          setFiles((prev) =>
            prev.map((row) => {
              const remote = (next.session_files ?? []).find((item) => item.file_name === row.file.name);
              if (!remote) return row;
              if (isIntakeFileTerminalStatus(remote.status)) {
                return {
                  ...row,
                  status: remote.status as LocalFile['status'],
                  reason:
                    remote.status === 'rejected' || remote.status === 'failed'
                      ? t('collect.rejectReason')
                      : row.reason,
                };
              }
              return row;
            }),
          );
          if (!pendingScan) break;
          await new Promise((resolve) => setTimeout(resolve, intakeResultPollBackoffMs(n)));
        }
      }
    } catch (e) {
      setError(userFacingApiMessage(e, lang));
    } finally {
      sendLockRef.current = false;
      setBusy(false);
    }
  };

  const recheck = async () => {
    if (!parsed || !sessionToken || busy) return;
    setBusy(true);
    try {
      for (let n = 0; n < 6; n += 1) {
        const next = await load(parsed.token, sessionToken);
        setAggregate(next);
        const pendingScan = intakeSessionHasPendingScan(next.session_files);
        setFiles((prev) =>
          prev.map((row) => {
            const remote = (next.session_files ?? []).find((item) => item.file_name === row.file.name);
            if (!remote || !isIntakeFileTerminalStatus(remote.status)) return row;
            return { ...row, status: remote.status as LocalFile['status'] };
          }),
        );
        if (!pendingScan) break;
        await new Promise((resolve) => setTimeout(resolve, intakeResultPollBackoffMs(n)));
      }
    } catch (e) {
      setError(userFacingApiMessage(e, lang));
    } finally {
      setBusy(false);
    }
  };

  const title = aggregate ? reportTitle(aggregate, lang) : t('collect.title');
  const transferInFlight = files.some((row) => intakeCollectTransferInFlight(row.status));
  const hasQueued = files.some((row) => row.status === 'queued');
  const stillScanning = files.some((row) => row.status === 'scanning');
  const acceptedCount = files.filter((row) => row.status === 'accepted' || row.status === 'duplicate').length;
  const rejectedCount = files.filter(
    (row) => row.status === 'failed' || row.status === 'rejected' || row.status === 'error',
  ).length;
  const allTerminal = files.length > 0 && files.every((row) => isIntakeFileTerminalStatus(row.status));
  const showSuccess = allTerminal && acceptedCount > 0 && !transferInFlight;
  const sendDisabled = intakeCollectSendDisabled({
    busy,
    hasQueued,
    transferInFlight,
  });
  const scanDisclaimer =
    lang === 'en'
      ? aggregate?.scan_disclaimer?.en
      : lang === 'ru'
        ? aggregate?.scan_disclaimer?.ru
        : aggregate?.scan_disclaimer?.he;

  return (
    <ClientDocumentPublicShell testId="client-secure-intake">
        <div className="nx-collect__brand">
          {aggregate?.office_logo_data_url ? (
            <img className="nx-collect__logo" src={aggregate.office_logo_data_url} alt="" />
          ) : null}
          <p className="nx-collect__office">{aggregate?.office_name || 'NodexPro'}</p>
        </div>
        <h1 className="nx-collect__title">{title}</h1>
        {aggregate?.scan_kind === CONTENT_REVIEW_SCAN_KIND ? (
          <p className="nx-collect__review" role="status">
            {scanDisclaimer || t('collect.antivirusNotPerformed')}
          </p>
        ) : aggregate?.test_mode ? (
          <p className="nx-collect__test" role="status">
            {scanDisclaimer || t('collect.testBanner')}
          </p>
        ) : null}
        {!parsed || aggregate?.state === 'invalid' ? <p className="nx-collect__lead">{t('collect.invalid')}</p> : null}
        {aggregate?.state === 'unavailable' ? (
          <>
            <p className="nx-collect__unavailable" role="status">
              {t('collect.unavailable')}
            </p>
            <div className="nx-collect__actions">
              <button type="button" className="nx-glass-btn nx-glass-btn--purple" disabled>
                {t('mailCompose.attachAndSend')}
              </button>
            </div>
          </>
        ) : null}
        {aggregate?.state === 'closed' ? <p className="nx-collect__lead">{t('collect.closed')}</p> : null}
        {error ? <p className="nx-collect__error">{error}</p> : null}

        {aggregate?.state === 'identify' ? (
          <>
            <label className="nx-collect__field">
              {t('collect.identity')}
              <input
                className="nx-glass-input nx-office-ocean__control"
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
                autoComplete="off"
                inputMode="numeric"
                disabled={busy}
              />
            </label>
            <div className="nx-collect__actions">
              <button type="button" className="nx-glass-btn nx-glass-btn--purple" disabled={busy} onClick={() => void onVerify()}>
                {t('collect.continue')}
              </button>
            </div>
          </>
        ) : null}

        {aggregate?.state === 'ready' && showSuccess ? (
          <div className="nx-collect__success" role="status">
            <span className="nx-collect__success-mark" aria-hidden="true">
              ✓
            </span>
            <h2 className="nx-collect__success-title">{t('collect.successTitle')}</h2>
            <p className="nx-collect__success-count">
              {intakeAcceptedCountCopy({
                count: acceptedCount,
                one: t('collect.acceptedCountOne'),
                many: t('collect.acceptedCount'),
              })}
              {rejectedCount > 0
                ? ` · ${t('collect.rejectedCount').replace('{{n}}', String(rejectedCount))}`
                : ''}
            </p>
            <ul className="nx-collect__files">
              {files.map((row) => (
                <li key={row.id} className="nx-collect__file">
                  <span>
                    {row.status === 'accepted' || row.status === 'duplicate' ? (
                      <span className="nx-collect__file-ok" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                    {row.file.name} · {formatIntakeFileSize(row.file.size)} · {t(`collect.status.${row.status}`)}
                    {row.status === 'rejected' || row.status === 'failed' || row.status === 'error'
                      ? ` — ${row.reason || t('collect.rejectReason')}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
            <div className="nx-collect__actions">
              <button
                type="button"
                className="nx-glass-btn nx-glass-btn--purple"
                disabled={busy}
                onClick={() => {
                  setFiles([]);
                  setComment('');
                }}
              >
                {t('collect.sendMore')}
              </button>
            </div>
          </div>
        ) : null}

        {aggregate?.state === 'ready' && !showSuccess ? (
          <>
            <div
              className="nx-collect__drop"
              onDragOver={(e) => {
                e.preventDefault();
                dragRef.current = true;
              }}
              onDrop={(e) => {
                e.preventDefault();
                addFiles(e.dataTransfer.files);
              }}
            >
              <p>{t('collect.drop')}</p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.xlsx,.xls,.docx,.doc"
                onChange={(e) => {
                  e.preventDefault();
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = '';
                }}
                disabled={busy}
              />
            </div>
            <ul className="nx-collect__files">
              {files.map((row) => (
                <li key={row.id} className="nx-collect__file">
                  <span>
                    {row.status === 'accepted' || row.status === 'duplicate' ? (
                      <span className="nx-collect__file-ok" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                    {row.file.name} · {formatIntakeFileSize(row.file.size)} · {t(`collect.status.${row.status}`)}
                    {row.status === 'rejected' || row.status === 'failed' || row.status === 'error'
                      ? ` — ${row.reason || t('collect.rejectReason')}`
                      : ''}
                  </span>
                  {row.status === 'queued' ? (
                    <button
                      type="button"
                      className="nx-glass-btn nx-glass-btn--secondary"
                      disabled={busy}
                      onClick={() => setFiles((prev) => prev.filter((item) => item.id !== row.id))}
                    >
                      {t('collect.remove')}
                    </button>
                  ) : null}
                  <div className="nx-collect__progress">
                    <span style={{ width: `${row.progress}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            {stillScanning ? (
              <p className="nx-collect__lead" role="status">
                {t('collect.stillChecking')}
              </p>
            ) : null}
            <label className="nx-collect__field">
              {t('collect.comment')}
              <textarea
                className="nx-glass-input nx-office-ocean__control"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                disabled={busy}
                rows={3}
              />
            </label>
            <div className="nx-collect__actions">
              <button
                type="button"
                className="nx-glass-btn nx-glass-btn--purple"
                disabled={sendDisabled}
                onClick={() => void send()}
              >
                {t('mailCompose.attachAndSend')}
              </button>
              {stillScanning ? (
                <button
                  type="button"
                  className="nx-glass-btn nx-glass-btn--secondary"
                  disabled={busy}
                  onClick={() => void recheck()}
                >
                  {t('collect.recheck')}
                </button>
              ) : null}
            </div>
          </>
        ) : null}
    </ClientDocumentPublicShell>
  );
}
