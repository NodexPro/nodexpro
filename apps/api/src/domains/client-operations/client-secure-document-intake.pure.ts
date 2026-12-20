/**
 * Secure client document collection — presentation-free policy.
 * Does not own scanner, Delivery, DocFlow, or /mail compose tokens.
 * Client identity matching reuses Core `legal-identity.pure` (not country-pack statutory rules).
 */
import {
  isValidIsraeliTeudatZehutChecksum,
  normalizeIsraeliTzDigits,
} from '../trial/legal-identity.pure.js';

export const CLIENT_SECURE_DOCUMENT_INTAKE_PATH = '/collect';
export const CLIENT_SECURE_DOCUMENT_INTAKE_PURPOSE = 'secure_document_upload';
export const CLIENT_SECURE_DOCUMENT_INTAKE_FOLDER_KEY = 'client_received_from_client';
export const CLIENT_SECURE_DOCUMENT_INTAKE_FOLDER_NAME_HE = 'מסמכים שהתקבלו מהלקוח';
export const CLIENT_SECURE_INTAKE_SESSION_HEADER = 'x-client-intake-session';
export const CLIENT_SECURE_INTAKE_ALLOWED_KINDS = ['pdf', 'jpeg', 'ole', 'zip-office'] as const;

export const CLIENT_SECURE_INTAKE_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const CLIENT_SECURE_INTAKE_MAX_BATCH_BYTES = 50 * 1024 * 1024;
export const CLIENT_SECURE_INTAKE_MAX_BATCH_FILES = 50;
export const CLIENT_SECURE_INTAKE_MAX_LINK_BYTES = 100 * 1024 * 1024;
export const CLIENT_SECURE_INTAKE_MAX_REPORT_BYTES = 100 * 1024 * 1024;
export const CLIENT_SECURE_INTAKE_SCAN_LOCK_MS = 60_000;
export const CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS = 5;
export const CLIENT_SECURE_INTAKE_FILE_PAGE_SIZE = 100;
export const CLIENT_SECURE_INTAKE_FAIR_BATCH = 4;
export const CLIENT_SECURE_INTAKE_SESSION_TTL_MS = 30 * 60 * 1000;
export const CLIENT_SECURE_INTAKE_UPLOAD_TTL_MS = 15 * 60 * 1000;
export const CLIENT_SECURE_INTAKE_IDENTITY_ATTEMPTS = 8;
export const CLIENT_SECURE_INTAKE_IDENTITY_WINDOW_MS = 15 * 60 * 1000;
export const CLIENT_SECURE_INTAKE_GENERIC_IDENTITY_ERROR = 'Identity could not be verified.';

export const CLIENT_SECURE_INTAKE_ALLOWED_EXTENSIONS = [
  '.pdf',
  '.jpg',
  '.jpeg',
  '.xlsx',
  '.xls',
  '.docx',
  '.doc',
] as const;

export type ClientSecureIntakeKind = 'annual' | 'capital';
export type ClientSecureIntakeTabScope = 'annual_report' | 'capital_declaration';

export function tabScopeToIntakeKind(scope: string): ClientSecureIntakeKind {
  return scope === 'capital_declaration' ? 'capital' : 'annual';
}

export function intakeKindToTabScope(kind: ClientSecureIntakeKind): ClientSecureIntakeTabScope {
  return kind === 'capital' ? 'capital_declaration' : 'annual_report';
}

export function parseIntakeToken(raw: string | null | undefined): string | null {
  const token = String(raw ?? '').trim();
  if (!token || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  return token;
}

export function parseIntakeSearch(search: string): { token: string } | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('redirect') || params.get('next') || params.get('url') || params.get('return')) {
    return null;
  }
  const token = parseIntakeToken(params.get('t'));
  if (!token) return null;
  return { token };
}

export function buildClientSecureIntakePath(token: string): string {
  const parsed = parseIntakeToken(token);
  if (!parsed) return '';
  return `${CLIENT_SECURE_DOCUMENT_INTAKE_PATH}?t=${encodeURIComponent(parsed)}`;
}

export function buildClientSecureIntakeUrl(publicBaseUrl: string | null | undefined, token: string): string {
  const path = buildClientSecureIntakePath(token);
  const base = String(publicBaseUrl ?? '').replace(/\/+$/, '');
  if (!path || !/^https:\/\//i.test(base)) return '';
  try {
    const url = new URL(`${base}${path}`);
    if (url.searchParams.get('redirect') || url.searchParams.get('next') || url.searchParams.get('url')) {
      return '';
    }
    return url.toString();
  } catch {
    return '';
  }
}

export function intakeReportTitle(kind: ClientSecureIntakeKind, language: string, reportingYear: number | null): string {
  if (kind === 'capital') {
    if (language === 'en') return 'Capital declaration documents';
    if (language === 'ru') return 'Документы декларации о капитале';
    return 'מסמכים להצהרת הון';
  }
  const year = reportingYear != null && Number.isInteger(reportingYear) ? reportingYear : null;
  if (year == null) return '';
  if (language === 'en') return `Documents for the ${year} annual tax return`;
  if (language === 'ru') return `Документы для годового отчёта за ${year} год`;
  return `מסמכים לדוח שנתי לשנת ${year}`;
}

export function identitiesMatchStoredTaxId(submitted: string, stored: string | null | undefined): boolean {
  const rawSubmitted = String(submitted ?? '').trim();
  const rawStored = String(stored ?? '').trim();
  if (!rawSubmitted || !rawStored) return false;
  const submittedDigits = normalizeIsraeliTzDigits(rawSubmitted);
  const storedDigits = normalizeIsraeliTzDigits(rawStored);
  if (
    submittedDigits &&
    storedDigits &&
    isValidIsraeliTeudatZehutChecksum(submittedDigits) &&
    isValidIsraeliTeudatZehutChecksum(storedDigits)
  ) {
    return submittedDigits === storedDigits;
  }
  return rawSubmitted === rawStored;
}

export function unreadReceivedCount(input: {
  receivedAt: string;
  receivedId: string;
  cursorReceivedAt: string | null;
  cursorReceivedId: string | null;
}): boolean {
  const receivedAt = Date.parse(input.receivedAt);
  if (!Number.isFinite(receivedAt)) return false;
  if (!input.cursorReceivedAt) return true;
  const cursorAt = Date.parse(input.cursorReceivedAt);
  if (!Number.isFinite(cursorAt)) return true;
  if (receivedAt > cursorAt) return true;
  if (receivedAt < cursorAt) return false;
  const receivedId = String(input.receivedId ?? '');
  const cursorId = String(input.cursorReceivedId ?? '');
  return Boolean(receivedId && cursorId && receivedId > cursorId);
}

export function countUnreadReceived(
  rows: Array<{ id: string; received_at: string }>,
  cursor: { last_seen_received_at: string | null; last_seen_id: string | null } | null,
): number {
  return rows.filter((row) =>
    unreadReceivedCount({
      receivedAt: row.received_at,
      receivedId: row.id,
      cursorReceivedAt: cursor?.last_seen_received_at ?? null,
      cursorReceivedId: cursor?.last_seen_id ?? null,
    }),
  ).length;
}

export function shouldAdvanceReadCursor(input: {
  viewedThroughAt: string | null;
  viewedThroughId: string | null;
  currentCursorAt: string | null;
  currentCursorId: string | null;
}): boolean {
  if (!input.viewedThroughAt || !input.viewedThroughId) return false;
  return unreadReceivedCount({
    receivedAt: input.viewedThroughAt,
    receivedId: input.viewedThroughId,
    cursorReceivedAt: input.currentCursorAt,
    cursorReceivedId: input.currentCursorId,
  });
}

export function validateIntakeBatchQuota(input: {
  files: Array<{ bytes: number }>;
  acceptedBytes: number;
  reservedBytes: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.files.length) return { ok: false, reason: 'No files selected' };
  if (input.files.length > CLIENT_SECURE_INTAKE_MAX_BATCH_FILES) {
    return { ok: false, reason: 'Too many files in one submission' };
  }
  let batchBytes = 0;
  for (const file of input.files) {
    const bytes = Number(file.bytes);
    if (!Number.isFinite(bytes) || bytes <= 0) return { ok: false, reason: 'Invalid file size' };
    if (bytes > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES) return { ok: false, reason: 'File exceeds 10 MB' };
    batchBytes += bytes;
  }
  if (batchBytes > CLIENT_SECURE_INTAKE_MAX_BATCH_BYTES) {
    return { ok: false, reason: 'Submission exceeds 50 MB' };
  }
  const used = Math.max(0, input.acceptedBytes) + Math.max(0, input.reservedBytes);
  if (used + batchBytes > CLIENT_SECURE_INTAKE_MAX_LINK_BYTES) {
    return { ok: false, reason: 'Collection limit reached' };
  }
  return { ok: true };
}

export function inspectIntakePdfPasswordProtection(buf: Buffer): string | null {
  const sample = buf.subarray(0, Math.min(buf.length, 2 * 1024 * 1024)).toString('latin1');
  if (/\/Encrypt\b/.test(sample)) return 'Password-protected files cannot be inspected';
  return null;
}

export function intakeActivationEnabled(raw: string | null | undefined): boolean {
  return String(raw ?? '').trim().toLowerCase() === 'true';
}

export function intakeWorkPeriodKey(input: {
  kind: ClientSecureIntakeKind;
  taxYear: number | null;
  capitalInstanceId: string | null;
}): string | null {
  if (input.kind === 'annual') {
    if (input.taxYear == null || !Number.isInteger(input.taxYear)) return null;
    return `client_operations:annual_report:${input.taxYear}`;
  }
  const instanceId = String(input.capitalInstanceId ?? '').trim().toLowerCase();
  if (!instanceId) return null;
  return `client_operations:capital_declaration:${instanceId}`;
}

export function intakeWorkItemCoalesceKey(input: {
  clientId: string;
  periodKey: string | null;
}): string | null {
  if (!input.periodKey) return null;
  return `${input.clientId}|client_operations|secure_document_received|${input.periodKey}`;
}

export function canClaimIntakeScanJob(input: {
  status: string;
  attempts: number;
  lockedAt: string | null;
  nowMs: number;
  lockMs?: number;
  maxAttempts?: number;
}): { ok: true } | { ok: false; code: 'SKIP' | 'DEAD_LETTER' } {
  if (input.status !== 'scanning') return { ok: false, code: 'SKIP' };
  const maxAttempts = input.maxAttempts ?? CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS;
  if (Number(input.attempts) >= maxAttempts) return { ok: false, code: 'DEAD_LETTER' };
  if (!input.lockedAt) return { ok: true };
  const lockedAt = Date.parse(input.lockedAt);
  if (!Number.isFinite(lockedAt)) return { ok: true };
  const lockMs = input.lockMs ?? CLIENT_SECURE_INTAKE_SCAN_LOCK_MS;
  if (input.nowMs - lockedAt < lockMs) return { ok: false, code: 'SKIP' };
  return { ok: true };
}

export function intakeScanAdapterMode(input: {
  nodeEnv: string | null | undefined;
  syntheticFlag: string | null | undefined;
}): 'live' | 'synthetic' | 'none' {
  const env = String(input.nodeEnv ?? '').trim().toLowerCase();
  const synthetic = String(input.syntheticFlag ?? '').trim().toLowerCase() === 'true';
  if (env === 'production') return 'live';
  if (synthetic || env === 'test') return 'synthetic';
  return 'live';
}

export function syntheticFixtureScanVerdict(sha256Hex: string, allowlist: readonly string[]): 'clean' | 'unavailable' {
  const digest = String(sha256Hex ?? '').trim().toLowerCase();
  if (digest && allowlist.some((item) => item.toLowerCase() === digest)) return 'clean';
  return 'unavailable';
}

export function sessionFileStatusFromUpload(status: string): 'queued' | 'scanning' | 'accepted' | 'duplicate' | 'failed' {
  if (status === 'pending_upload') return 'queued';
  if (status === 'scanning') return 'scanning';
  if (status === 'accepted') return 'accepted';
  if (status === 'duplicate') return 'duplicate';
  return 'failed';
}
