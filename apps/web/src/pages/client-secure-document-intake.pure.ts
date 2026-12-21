export const CLIENT_SECURE_DOCUMENT_INTAKE_PATH = '/collect';
export const CONTENT_REVIEW_SCAN_KIND = 'antivirus_not_performed';
export const INTAKE_POLL_MAX_ATTEMPTS = 20;

export function isIntakeFileTerminalStatus(status: string): boolean {
  return status === 'accepted' || status === 'duplicate' || status === 'failed' || status === 'rejected' || status === 'error';
}

export function intakeCollectTransferInFlight(status: string): boolean {
  return status === 'uploading' || status === 'scanning';
}

/** Attach-and-send is for queued local files. Queued ≠ in-flight. */
export function intakeCollectSendDisabled(input: {
  busy: boolean;
  hasQueued: boolean;
  transferInFlight: boolean;
}): boolean {
  return input.busy === true || input.hasQueued !== true || input.transferInFlight === true;
}

export function intakeResultPollBackoffMs(attempt: number): number {
  const steps = [1000, 2000, 3000, 5000, 8000];
  const index = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return steps[Math.min(index, steps.length - 1)] ?? 8000;
}

export function parseClientSecureIntakeSearch(search: string): { token: string } | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('redirect') || params.get('next') || params.get('url') || params.get('return')) {
    return null;
  }
  const token = String(params.get('t') ?? '').trim();
  if (!token || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  return { token };
}

export function formatIntakeFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}
