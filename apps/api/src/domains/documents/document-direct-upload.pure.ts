/**
 * Direct-to-storage upload session rules.
 * Object keys are server-owned. Completed sessions cannot be reused.
 * Scan pending/quarantined/unavailable files are never treated as downloadable.
 */
import { createHash } from 'node:crypto';
export const DOCUMENT_DIRECT_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const DOCUMENT_DIRECT_UPLOAD_TTL_MS = 15 * 60 * 1000;
export const DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG = 8;
export const DOCUMENT_DIRECT_UPLOAD_MAX_RESERVED_BYTES_PER_ORG = 80 * 1024 * 1024;
export const DOCUMENT_TUS_CHUNK_BYTES = 6 * 1024 * 1024;
export const DOCUMENT_PROCESSING_MAX_ATTEMPTS = 5;
export const DOCUMENT_PROCESSING_LOCK_MS = 10 * 60 * 1000;

export const DOCUMENT_UPLOAD_SESSION_STATUSES = [
  'pending_upload',
  'uploaded',
  'scanning',
  'completed',
  'rejected',
  'expired',
  'failed',
] as const;

export type DocumentUploadSessionStatus = (typeof DOCUMENT_UPLOAD_SESSION_STATUSES)[number];

export type DocumentDirectUploadKind = 'create' | 'new_version';

export function isDocumentUploadSessionStatus(value: string): value is DocumentUploadSessionStatus {
  return (DOCUMENT_UPLOAD_SESSION_STATUSES as readonly string[]).includes(value);
}

export function sanitizeDocumentUploadFileName(raw: string): string {
  const name = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.trim() ?? '';
  const cleaned = name.replace(/[\u0000-\u001f<>:"|?*]/g, '_').slice(0, 180);
  return cleaned || 'document.bin';
}

export function assertSafeDocumentStorageKey(input: {
  organizationId: string;
  storageKey: string;
}): { ok: true } | { ok: false; reason: string } {
  const org = String(input.organizationId ?? '').trim();
  const key = String(input.storageKey ?? '').replace(/\\/g, '/');
  if (!org) return { ok: false, reason: 'organization_id is required' };
  if (!key.startsWith(`${org}/`)) return { ok: false, reason: 'storage key is outside the organization prefix' };
  if (key.includes('..') || key.includes('//')) return { ok: false, reason: 'storage key path is invalid' };
  if (key.split('/').some((part) => part === '.' || part === '..' || part === '')) {
    return { ok: false, reason: 'storage key path is invalid' };
  }
  return { ok: true };
}

export function buildDocumentDirectUploadStorageKey(input: {
  organizationId: string;
  sessionId: string;
  kind: DocumentDirectUploadKind;
  documentId?: string | null;
}): string {
  const org = String(input.organizationId).trim();
  const sessionId = String(input.sessionId).trim();
  const docId = String(input.documentId ?? '').trim();
  if (input.kind === 'new_version' && docId) {
    return `${org}/documents/${docId}/uploads/${sessionId}`;
  }
  return `${org}/documents/uploads/${sessionId}`;
}

export function canBeginDocumentUploadSession(input: {
  declaredSize: number;
  activeSessions: number;
  reservedBytes: number;
  maxBytes?: number;
}): { ok: true; reservedBytes: number } | { ok: false; reason: string; code: string } {
  const size = Math.floor(Number(input.declaredSize));
  const maxBytes = input.maxBytes ?? DOCUMENT_DIRECT_UPLOAD_MAX_BYTES;
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, reason: 'file_size is required', code: 'INVALID_FILE_SIZE' };
  }
  if (size > maxBytes) {
    return { ok: false, reason: 'File exceeds the maximum allowed size', code: 'FILE_TOO_LARGE' };
  }
  if (input.activeSessions >= DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG) {
    return { ok: false, reason: 'Too many concurrent uploads for this office', code: 'UPLOAD_FLOOD' };
  }
  if (input.reservedBytes + size > DOCUMENT_DIRECT_UPLOAD_MAX_RESERVED_BYTES_PER_ORG) {
    return { ok: false, reason: 'Office upload reservation limit reached', code: 'UPLOAD_RESERVATION_FULL' };
  }
  return { ok: true, reservedBytes: size };
}

export function canCompleteDocumentUploadSession(input: {
  status: string;
  expiresAt: string;
  nowMs: number;
  requestedOrganizationId: string;
  sessionOrganizationId: string;
  requestedStorageKey?: string | null;
  sessionStorageKey: string;
}): { ok: true; idempotent: boolean } | { ok: false; reason: string; code: string } {
  if (input.requestedOrganizationId !== input.sessionOrganizationId) {
    return { ok: false, reason: 'Upload session belongs to another organization', code: 'TENANT_MISMATCH' };
  }
  if (input.requestedStorageKey && input.requestedStorageKey !== input.sessionStorageKey) {
    return { ok: false, reason: 'Object key cannot be substituted', code: 'OBJECT_KEY_MISMATCH' };
  }
  if (input.status === 'completed') return { ok: true, idempotent: true };
  if (input.status === 'rejected' || input.status === 'expired' || input.status === 'failed') {
    return { ok: false, reason: 'Upload session is no longer usable', code: 'SESSION_CLOSED' };
  }
  if (input.status !== 'pending_upload' && input.status !== 'uploaded' && input.status !== 'scanning') {
    return { ok: false, reason: 'Upload session is not awaiting completion', code: 'SESSION_CLOSED' };
  }
  const expires = Date.parse(input.expiresAt);
  if (!Number.isFinite(expires) || expires <= input.nowMs) {
    return { ok: false, reason: 'Upload session expired', code: 'SESSION_EXPIRED' };
  }
  return { ok: true, idempotent: false };
}

export function scanStatusForDirectUploadAvailability(scanStatus: string): string {
  if (scanStatus === 'clean') return 'clean';
  if (scanStatus === 'blocked') return 'blocked';
  if (scanStatus === 'quarantined') return 'quarantined';
  if (scanStatus === 'pending') return 'pending';
  if (scanStatus === 'unavailable') return 'unavailable';
  return 'pending';
}

export function isExpiredUploadSession(expiresAt: string, nowMs: number): boolean {
  const expires = Date.parse(expiresAt);
  return !Number.isFinite(expires) || expires <= nowMs;
}

export function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function isDocumentDirectUploadFlagEnabled(raw: string | null | undefined): boolean {
  return String(raw ?? '').trim().toLowerCase() === 'true';
}

export function evaluateDocumentDirectUploadGate(input: {
  flagEnabled: boolean;
  scannerConfigured: boolean;
  scannerReady: boolean;
}): { ok: true } | { ok: false; reason: string; code: string } {
  if (!input.flagEnabled) {
    return {
      ok: false,
      reason: 'Direct-to-storage upload is not activated',
      code: 'DIRECT_UPLOAD_DISABLED',
    };
  }
  if (!input.scannerConfigured || !input.scannerReady) {
    return {
      ok: false,
      reason: 'Direct-to-storage upload requires a ready malware scanner',
      code: 'DIRECT_UPLOAD_SCANNER_NOT_READY',
    };
  }
  return { ok: true };
}

export type DocumentProcessingWorkerMode = 'embedded' | 'standalone' | 'disabled';

export function parseDocumentProcessingWorkerMode(raw: string | null | undefined): DocumentProcessingWorkerMode {
  const value = String(raw ?? 'embedded').trim().toLowerCase();
  if (value === 'standalone' || value === 'disabled') return value;
  return 'embedded';
}

export type DirectUploadBinaryStrategy = 'tus_resume' | 'signed_put' | 'complete' | 'fail';

export function chooseDirectUploadBinaryStrategy(input: {
  tusPostStarted: boolean;
  tusCompleted: boolean;
  hasResumeLocation: boolean;
  tokenExpired: boolean;
}): DirectUploadBinaryStrategy {
  if (input.tusCompleted) return 'complete';
  if (input.tokenExpired) return 'fail';
  if (input.tusPostStarted || input.hasResumeLocation) return 'tus_resume';
  return 'signed_put';
}

export function buildPublishedDocumentStorageKey(input: {
  organizationId: string;
  documentId: string;
  versionId: string;
}): string {
  return `${String(input.organizationId).trim()}/documents/${String(input.documentId).trim()}/v/${String(input.versionId).trim()}`;
}

export function objectSizeWithinDeclaredLimit(input: {
  objectSize: number;
  declaredSize: number;
  maxBytes?: number;
}): boolean {
  const size = Number(input.objectSize);
  const declared = Number(input.declaredSize);
  const maxBytes = input.maxBytes ?? DOCUMENT_DIRECT_UPLOAD_MAX_BYTES;
  if (!Number.isFinite(size) || size <= 0 || size > maxBytes) return false;
  return size <= declared * 1.05 + 1024;
}

export function canClaimDocumentProcessingJob(input: {
  status: string;
  attempts: number;
  lockedAt: string | null;
  nowMs: number;
  hasDocument: boolean;
}): { ok: true } | { ok: false; code: string } {
  if (!input.hasDocument) return { ok: false, code: 'NOT_READY' };
  if (input.status !== 'uploaded' && input.status !== 'scanning') return { ok: false, code: 'NOT_READY' };
  if (input.attempts >= DOCUMENT_PROCESSING_MAX_ATTEMPTS) return { ok: false, code: 'DEAD_LETTER' };
  if (input.status === 'scanning' && input.lockedAt) {
    const locked = Date.parse(input.lockedAt);
    if (Number.isFinite(locked) && input.nowMs - locked < DOCUMENT_PROCESSING_LOCK_MS) {
      return { ok: false, code: 'LOCKED' };
    }
  }
  return { ok: true };
}

export function canRequeueDeadDocumentProcessingJob(input: {
  status: string;
  attempts: number;
  maxAttempts?: number;
}): { ok: true } | { ok: false; code: string } {
  const maxAttempts = input.maxAttempts ?? DOCUMENT_PROCESSING_MAX_ATTEMPTS;
  if (input.status === 'completed' || input.status === 'rejected') {
    return { ok: false, code: 'TERMINAL_SUCCESS' };
  }
  if (input.attempts < maxAttempts && input.status !== 'failed') {
    return { ok: false, code: 'NOT_DEAD' };
  }
  return { ok: true };
}

export function officeStorageLedgerDelta(input: {
  usedBytes: number;
  documentCount: number;
  versionBytes: number;
  quarantineBytes: number;
}): {
  used_bytes: number;
  document_count: number;
  version_bytes: number;
  quarantine_bytes: number;
} {
  return {
    used_bytes: Math.trunc(input.usedBytes) || 0,
    document_count: Math.trunc(input.documentCount) || 0,
    version_bytes: Math.trunc(input.versionBytes) || 0,
    quarantine_bytes: Math.trunc(input.quarantineBytes) || 0,
  };
}

export function tusEndpointFromSupabaseUrl(supabaseUrl: string): string {
  const raw = String(supabaseUrl ?? '').trim().replace(/\/$/, '');
  try {
    const url = new URL(raw);
    const host = url.hostname;
    if (host.endsWith('.supabase.co') && !host.includes('storage.supabase.co')) {
      const projectRef = host.split('.')[0];
      return `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;
    }
  } catch {
    return `${raw}/storage/v1/upload/resumable`;
  }
  return `${raw}/storage/v1/upload/resumable`;
}

export function officeStorageUsageSnapshot(input: {
  usedBytes: number;
  documentCount: number;
  versionBytes: number;
  quarantineBytes: number;
  pendingUploadBytes: number;
  reservedBytes: number;
}): {
  used_bytes: number;
  document_count: number;
  version_bytes: number;
  quarantine_bytes: number;
  pending_upload_bytes: number;
  reserved_bytes: number;
  quota_policy: 'existing_plan_unchanged';
} {
  return {
    used_bytes: Math.max(0, Math.floor(input.usedBytes) || 0),
    document_count: Math.max(0, Math.floor(input.documentCount) || 0),
    version_bytes: Math.max(0, Math.floor(input.versionBytes) || 0),
    quarantine_bytes: Math.max(0, Math.floor(input.quarantineBytes) || 0),
    pending_upload_bytes: Math.max(0, Math.floor(input.pendingUploadBytes) || 0),
    reserved_bytes: Math.max(0, Math.floor(input.reservedBytes) || 0),
    quota_policy: 'existing_plan_unchanged',
  };
}
