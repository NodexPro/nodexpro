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
export const CLIENT_SECURE_INTAKE_SCAN_LOCK_MS = 180_000;
export const CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS = 5;
export const CLIENT_SECURE_INTAKE_SIGNED_URL_SEC = 180;
export const CLIENT_SECURE_SCANNER_IDENTITY = 'nx_document_scanner';
export const CLIENT_SECURE_SCANNER_HEARTBEAT_STALE_MS = 30_000;
export const CLIENT_SECURE_SCANNER_SIGNATURE_MAX_AGE_MS = 36 * 60 * 60 * 1000;
export const CLIENT_SECURE_CLAM_MAX_FILE_BYTES = CLIENT_SECURE_INTAKE_MAX_FILE_BYTES;
export const CLIENT_SECURE_CLAM_MAX_SCAN_BYTES = 200 * 1024 * 1024;
export const CLIENT_SECURE_CLAM_MAX_RECURSION = 12;
export const CLIENT_SECURE_CLAM_MAX_FILES = 10_000;
export const CLIENT_SECURE_CLAM_MAX_SCAN_TIME_MS = 120_000;
export const CLIENT_SECURE_INTAKE_FILE_PAGE_SIZE = 100;
export const CLIENT_SECURE_INTAKE_FAIR_BATCH = 4;
export const CLIENT_SECURE_INTAKE_SCAN_TICK_MS = 2000;
export const CLIENT_SECURE_INTAKE_SCAN_IDLE_TICK_MS = 15_000;
/** Small files only. Max 10 MB download stays on the worker so complete_upload cannot hit the HTTP wall. */
export const CLIENT_SECURE_INTAKE_INLINE_CONTENT_REVIEW_MAX_BYTES = 1 * 1024 * 1024;

/** Idle claim backoff only. Does not change HTTP timeouts. */
export function intakeScanWorkerNextDelayMs(hadWork: boolean): number {
  return hadWork === true ? CLIENT_SECURE_INTAKE_SCAN_TICK_MS : CLIENT_SECURE_INTAKE_SCAN_IDLE_TICK_MS;
}

export function intakeScanWorkerHadWork(input: {
  processed: number;
  skipped: number;
  dead: number;
}): boolean {
  return input.processed + input.skipped + input.dead > 0;
}

export function shouldInlineIntakeContentReview(input: {
  declaredBytes: number;
  ownerFixture: boolean;
}): boolean {
  if (input.ownerFixture === true) return false;
  const bytes = Number(input.declaredBytes);
  if (!Number.isFinite(bytes) || bytes <= 0) return false;
  if (bytes > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES) return false;
  return bytes <= CLIENT_SECURE_INTAKE_INLINE_CONTENT_REVIEW_MAX_BYTES;
}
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
  const origin = String(publicBaseUrl ?? '').trim().replace(/\/+$/, '');
  if (!path || !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin) || origin.includes('@')) return '';
  try {
    const url = new URL(`${origin}${path}`);
    if (url.protocol !== 'https:' || !url.hostname) return '';
    if (url.searchParams.get('redirect') || url.searchParams.get('next') || url.searchParams.get('url')) {
      return '';
    }
    return url.toString();
  } catch {
    return '';
  }
}

export const CONTENT_REVIEW_SCAN_KIND = 'antivirus_not_performed' as const;

const CONTENT_REVIEW_ORG_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseContentReviewOrgId(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!CONTENT_REVIEW_ORG_UUID.test(value)) return null;
  return value;
}

export function contentReviewOrgMatches(
  orgId: string | null | undefined,
  envOrgId: string | null | undefined,
): boolean {
  const org = parseContentReviewOrgId(orgId);
  const allowed = parseContentReviewOrgId(envOrgId);
  return Boolean(org && allowed && org === allowed);
}

export function contentReviewIntakeDisclaimer(): { he: string; en: string; ru: string } {
  return {
    he: 'קבצים אלה התקבלו לאחר בדיקת פורמט, מבנה, גודל ושלמות. בדיקת אנטי־וירוס לא בוצעה.',
    en: 'These files were accepted after format, structure, size, and integrity checks. Antivirus scanning was not performed.',
    ru: 'Файлы приняты после проверки формата, структуры, размера и целостности. Антивирусная проверка не выполнялась.',
  };
}

/** Mint /collect when intake is open. AV readiness is a scan mode, not an email/link gate. */
export function shouldMintClientSecureIntakeCollectHref(input: {
  productionReady?: boolean;
  intakeOpen: boolean;
  contentReviewOrg?: boolean;
}): boolean {
  void input.productionReady;
  void input.contentReviewOrg;
  return input.intakeOpen === true;
}

export function intakeFinalScanStatus(antivirusPerformed: boolean): 'clean' | 'not_configured' {
  return antivirusPerformed === true ? 'clean' : 'not_configured';
}

/** Received intake files may open while AV is not performed. Never a global scan-gate weaken. */
export function isContentReviewReceivedDownloadable(input: {
  scanStatus: string | null | undefined;
  contentReviewOrg?: boolean;
  receivedFile: boolean;
}): boolean {
  void input.contentReviewOrg;
  if (input.receivedFile !== true) return false;
  return String(input.scanStatus ?? '') === 'not_configured';
}

export function isIntakeUploadTerminalStatus(status: string): boolean {
  return status === 'accepted' || status === 'duplicate' || status === 'failed' || status === 'rejected' || status === 'error';
}

export function intakeResultPollBackoffMs(attempt: number): number {
  const steps = [1000, 2000, 3000, 5000, 8000];
  const index = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return steps[Math.min(index, steps.length - 1)] ?? 8000;
}

/** Authorized/production emails must use /collect. /mail is compose-only fallback when collect is not minted. */
export function resolveDocumentListEmailHref(input: {
  mintCollect: boolean;
  collectHref: string;
  chooserHref: string;
}): { href: string; requiresCollect: boolean } {
  if (input.mintCollect) {
    return { href: String(input.collectHref ?? '').trim(), requiresCollect: true };
  }
  return { href: String(input.chooserHref ?? '').trim(), requiresCollect: false };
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

export function ownerIntakeFixtureBound(input: {
  intakeOwnerFixture: boolean;
  organizationOwnerIntakeFixture: boolean;
}): boolean {
  return input.intakeOwnerFixture === true && input.organizationOwnerIntakeFixture === true;
}

export function intakeSyntheticAllowlistPath(input: {
  intakeOwnerFixture: boolean;
  organizationOwnerIntakeFixture: boolean;
  ownerAuthorizedIntakeTest?: boolean;
}): boolean {
  void input.ownerAuthorizedIntakeTest;
  return ownerIntakeFixtureBound({
    intakeOwnerFixture: input.intakeOwnerFixture,
    organizationOwnerIntakeFixture: input.organizationOwnerIntakeFixture,
  });
}

export function ownerIntakePublicPathOpen(input: {
  ownerFixture: boolean;
  organizationOwnerIntakeFixture: boolean;
  ownerAuthorizedIntakeTest?: boolean;
  productionGateOpen?: boolean;
  contentReviewOrg?: boolean;
}): boolean {
  void input.productionGateOpen;
  void input.contentReviewOrg;
  void input.ownerAuthorizedIntakeTest;
  if (input.ownerFixture !== input.organizationOwnerIntakeFixture) return false;
  if (input.ownerFixture === false) return true;
  return intakeSyntheticAllowlistPath({
    intakeOwnerFixture: input.ownerFixture,
    organizationOwnerIntakeFixture: input.organizationOwnerIntakeFixture,
  });
}

export function parseOwnerFixtureAllowlist(envList: string | null | undefined): string[] {
  return String(envList ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => /^[a-f0-9]{64}$/.test(item));
}

export const OWNER_INTAKE_FIXTURE_SCAN_KIND = 'synthetic_fixture' as const;

export function sessionFileStatusFromUpload(
  status: string,
): 'queued' | 'scanning' | 'accepted' | 'duplicate' | 'rejected' | 'failed' {
  if (status === 'pending_upload') return 'queued';
  if (status === 'scanning') return 'scanning';
  if (status === 'accepted') return 'accepted';
  if (status === 'duplicate') return 'duplicate';
  if (status === 'rejected') return 'rejected';
  return 'failed';
}

export type { ClamAvIntakeVerdict } from '../../shared/document-malware-scan.pure.js';
export {
  parseClamAvIntakeVerdict,
  intakeClamVerdictIsClean,
  intakeClamVerdictRejects,
} from '../../shared/document-malware-scan.pure.js';

export function scannerHeartbeatReady(input: {
  nowMs: number;
  heartbeatAt: string | null | undefined;
  workerAvailable: boolean;
  clamdReady: boolean;
  signaturesOk: boolean;
  signaturesBuiltAt: string | null | undefined;
  staleMs?: number;
  signatureMaxAgeMs?: number;
}): { ready: boolean; reason: string } {
  if (!input.workerAvailable) return { ready: false, reason: 'scanner_worker_unavailable' };
  if (!input.clamdReady) return { ready: false, reason: 'clamd_unavailable' };
  if (!input.signaturesOk) return { ready: false, reason: 'signatures_unverified' };
  const heartbeatAt = Date.parse(String(input.heartbeatAt ?? ''));
  if (!Number.isFinite(heartbeatAt)) return { ready: false, reason: 'heartbeat_missing' };
  const staleMs = input.staleMs ?? CLIENT_SECURE_SCANNER_HEARTBEAT_STALE_MS;
  if (input.nowMs - heartbeatAt > staleMs) return { ready: false, reason: 'heartbeat_stale' };
  const builtAt = Date.parse(String(input.signaturesBuiltAt ?? ''));
  if (!Number.isFinite(builtAt)) return { ready: false, reason: 'signatures_age_unknown' };
  const maxAge = input.signatureMaxAgeMs ?? CLIENT_SECURE_SCANNER_SIGNATURE_MAX_AGE_MS;
  if (input.nowMs - builtAt > maxAge) return { ready: false, reason: 'signatures_stale' };
  return { ready: true, reason: 'ready' };
}

export function claimedObjectIdentityMatches(input: {
  claimedEtag: string | null | undefined;
  claimedBytes: number | null | undefined;
  claimedUpdatedAt: string | null | undefined;
  liveEtag: string | null | undefined;
  liveBytes: number | null | undefined;
  liveUpdatedAt: string | null | undefined;
  scannedBytes: number | null | undefined;
}): boolean {
  const claimedEtag = String(input.claimedEtag ?? '').trim();
  const liveEtag = String(input.liveEtag ?? '').trim();
  if (!claimedEtag || !liveEtag || claimedEtag !== liveEtag) return false;
  const claimedBytes = Number(input.claimedBytes);
  const liveBytes = Number(input.liveBytes);
  const scannedBytes = Number(input.scannedBytes);
  if (!Number.isFinite(claimedBytes) || claimedBytes <= 0) return false;
  if (claimedBytes !== liveBytes || claimedBytes !== scannedBytes) return false;
  const claimedUpdated = String(input.claimedUpdatedAt ?? '').trim();
  const liveUpdated = String(input.liveUpdatedAt ?? '').trim();
  if (claimedUpdated && liveUpdated && claimedUpdated !== liveUpdated) return false;
  return true;
}

export function parseClamdVersionBuiltAt(raw: string, nowMs: number): { version: string; builtAt: string | null } {
  const text = String(raw ?? '').trim();
  const version = text.split('\n')[0]?.slice(0, 120) || '';
  const tail = text.split('/').at(-1)?.trim() ?? '';
  const parsed = Date.parse(tail) || Date.parse(text.replace(/^.*?(\d{1,2}\s+[A-Za-z]{3}\s+\d{4}.*)$/, '$1'));
  if (!Number.isFinite(parsed) || parsed > nowMs + 60_000) return { version, builtAt: null };
  return { version, builtAt: new Date(parsed).toISOString() };
}

export type ScannerPlatformHealthFacts = {
  observed: boolean;
  worker_available: boolean;
  clamd_ready: boolean;
  signatures_ok: boolean;
  signatures_version: string | null;
  signatures_built_at: string | null;
  last_success_scan_at: string | null;
  heartbeat_at: string | null;
  queue_depth: number | null;
  oldest_pending_at: string | null;
  failed_scans_24h: number | null;
  last_check_at: string;
};

export function platformHealthFromScannerFacts(facts: ScannerPlatformHealthFacts): {
  status: 'healthy' | 'degraded' | 'critical' | 'not_monitored';
  problem: string | null;
  recommendation: string | null;
  severity: 'critical' | 'warning' | 'info' | 'none';
} {
  const problem = [
    `Worker: ${facts.worker_available ? 'up' : 'down'}`,
    `clamd: ${facts.clamd_ready ? 'ready' : 'down'}`,
    `Signatures: ${facts.signatures_ok ? facts.signatures_version ?? 'ok' : 'stale/unverified'}`,
    `Queue: ${facts.queue_depth ?? 'unavailable'}`,
    `Oldest pending: ${facts.oldest_pending_at ?? 'none'}`,
    `Failed 24h: ${facts.failed_scans_24h ?? 'unavailable'}`,
    `Last clean scan: ${facts.last_success_scan_at ?? 'none'}`,
  ].join(' · ');
  if (!facts.observed || !facts.heartbeat_at) {
    return {
      status: 'not_monitored',
      problem: `${problem} · Heartbeat absent. Intake stays fail-closed.`,
      recommendation: 'Deploy nx_document_scanner on the dedicated VPS and confirm heartbeat.',
      severity: 'info',
    };
  }
  const ready = scannerHeartbeatReady({
    nowMs: Date.parse(facts.last_check_at) || Date.now(),
    heartbeatAt: facts.heartbeat_at,
    workerAvailable: facts.worker_available,
    clamdReady: facts.clamd_ready,
    signaturesOk: facts.signatures_ok,
    signaturesBuiltAt: facts.signatures_built_at,
  });
  if (!ready.ready) {
    return {
      status: 'critical',
      problem: `${problem} · ${ready.reason}`,
      recommendation: 'Intake is fail-closed. Restore clamd, signatures, and worker heartbeat. Do not mint upload links.',
      severity: 'critical',
    };
  }
  const failed = Number(facts.failed_scans_24h ?? 0);
  const depth = Number(facts.queue_depth ?? 0);
  if (failed > 0 || depth > 20) {
    return {
      status: 'degraded',
      problem,
      recommendation: 'Review rejected scans and scanning queue depth. Heartbeat is not a clean verdict.',
      severity: 'warning',
    };
  }
  return { status: 'healthy', problem, recommendation: null, severity: 'none' };
}
