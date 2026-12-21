export const CLIENT_SECURE_DOCUMENT_INTAKE_PATH = '/collect';
export const CONTENT_REVIEW_SCAN_KIND = 'antivirus_not_performed';
export const INTAKE_POLL_MAX_ATTEMPTS = 20;
export const INTAKE_COLLECT_PUT_CONCURRENCY = 4;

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

/** File picker / drop only queues. Upload starts only from attach-and-send. */
export function intakeCollectSelectionStartsSend(): false {
  return false;
}

export function intakeSessionHasPendingScan(
  files: Array<{ status: string }> | null | undefined,
): boolean {
  return (files ?? []).some(
    (row) =>
      row.status === 'scanning' ||
      row.status === 'queued' ||
      row.status === 'uploading' ||
      row.status === 'pending_upload',
  );
}

export function intakeAcceptedCountCopy(input: {
  count: number;
  one: string;
  many: string;
}): string {
  const n = Number.isFinite(input.count) ? Math.max(0, Math.floor(input.count)) : 0;
  if (n === 1) return input.one;
  return input.many.replace(/\{\{n\}\}/g, String(n));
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

export async function runIntakeCollectPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let next = 0;
  const pump = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) continue;
      await worker(item, index);
    }
  };
  await Promise.all(Array.from({ length: limit }, () => pump()));
}
