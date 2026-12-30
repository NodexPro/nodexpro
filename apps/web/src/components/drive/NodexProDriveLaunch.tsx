import { useState } from 'react';
import { apiFetch, ApiError } from '../../api/client';
import { orgDriveInstaller } from '../../api/endpoints';

export type NodexProDriveChrome = {
  visible: boolean;
  label: string;
  download_label: string;
  close_label?: string;
  instruction: string;
  download_error?: string;
  installer_available: boolean;
  installer_file_name: string;
};

function DriveDiskIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <ellipse cx="12" cy="7" rx="7" ry="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

async function downloadInstaller(orgId: string, fileName: string): Promise<void> {
  const res = await apiFetch(orgDriveInstaller(orgId));
  if (!res.ok) {
    throw new ApiError('Drive installer is not available', 'NOT_FOUND', res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName || 'NodexProDriveSetup.zip';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function NodexProDriveLaunch({
  chrome,
  orgId,
  compact = false,
}: {
  chrome: NodexProDriveChrome | null | undefined;
  orgId: string | null;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!chrome?.visible) return null;

  return (
    <div className={`nx-drive-launch${compact ? ' is-compact' : ''}`}>
      <button
        type="button"
        className="nx-drive-launch__btn nx-btn nx-btn-taxes-compact"
        data-testid="nodexpro-drive-open"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <DriveDiskIcon />
        <span>{chrome.label}</span>
      </button>
      {open ? (
        <div className="nx-drive-modal" role="presentation" data-testid="nodexpro-drive-modal">
          <button
            type="button"
            className="nx-drive-modal__backdrop"
            aria-label={chrome.close_label || 'Close'}
            onClick={() => setOpen(false)}
          />
          <div className="nx-drive-modal__panel" role="dialog" aria-labelledby="nodexpro-drive-title">
            <h2 id="nodexpro-drive-title" className="nx-drive-modal__title">
              <DriveDiskIcon />
              {chrome.label}
            </h2>
            <p className="nx-drive-modal__copy">{chrome.instruction}</p>
            {error ? <p className="nx-drive-modal__error">{error}</p> : null}
            <div className="nx-drive-modal__footer">
              {chrome.installer_available && orgId ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-taxes-compact"
                  data-testid="nodexpro-drive-download"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError(null);
                    void downloadInstaller(orgId, chrome.installer_file_name)
                      .catch(() => setError(chrome.download_error || chrome.download_label))
                      .finally(() => setBusy(false));
                  }}
                >
                  {chrome.download_label}
                </button>
              ) : null}
              <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => setOpen(false)}>
                {chrome.close_label || 'OK'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
