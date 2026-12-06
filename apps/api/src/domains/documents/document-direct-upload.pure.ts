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
