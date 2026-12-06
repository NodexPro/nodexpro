import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { badRequest, conflict, forbidden, serviceUnavailable } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { config } from '../../config.js';
import { documentScannerConfigured } from '../../shared/document-malware-scan.service.js';
import { assertCanAccessClientFromContext } from '../client-operations/organization-client-access.js';
import { assertDocumentClientAccess } from './document-client-access.js';
import { commitDocumentFromStoredObject, commitNewVersionFromStoredObject } from './document-upload.service.js';
import { getDocumentCardData, type DocumentCardData } from './document-card.service.js';
import { applyOfficeStorageUsageDelta } from './document-storage-ledger.service.js';
import { freezeUploadedObjectToPublishedKey, processDocumentUploadJobs } from './document-processing.worker.js';
import {
  DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  DOCUMENT_DIRECT_UPLOAD_TTL_MS,
  DOCUMENT_TUS_CHUNK_BYTES,
  assertSafeDocumentStorageKey,
  buildDocumentDirectUploadStorageKey,
  buildPublishedDocumentStorageKey,
  canBeginDocumentUploadSession,
  canCompleteDocumentUploadSession,
  evaluateDocumentDirectUploadGate,
  isExpiredUploadSession,
  objectSizeWithinDeclaredLimit,
  officeStorageUsageSnapshot,
  sanitizeDocumentUploadFileName,
  tusEndpointFromSupabaseUrl,
  type DocumentDirectUploadKind,
} from './document-direct-upload.pure.js';

const BUCKET = 'document-files';

let bucketEnsured = false;
async function ensureBucket(): Promise<void> {
  if (bucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
  if (error && !error.message?.toLowerCase().includes('already exists')) {
    console.warn('[document-direct-upload] Could not create bucket');
  }
  bucketEnsured = true;
}

type UploadSessionRow = {
  id: string;
  organization_id: string;
  actor_user_id: string;
  client_id: string | null;
  document_id: string | null;
  kind: DocumentDirectUploadKind;
  bucket: string;
  storage_key: string;
  file_name: string;
  claimed_mime: string | null;
  declared_size: number;
  reserved_bytes: number;
  status: string;
  scan_status: string | null;
  checksum: string | null;
  file_asset_id: string | null;
  completed_document_id: string | null;
  completed_version_id: string | null;
  expires_at: string;
};

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}

function assertWrite(ctx: RequestContext): void {
  if (!ctx.membership?.permissions?.includes('documents:write')) throw forbidden('Insufficient permission');
}

async function loadSession(orgId: string, sessionId: string): Promise<UploadSessionRow | null> {
  const { data } = await supabaseAdmin
    .from('document_upload_sessions')
    .select(
      'id, organization_id, actor_user_id, client_id, document_id, kind, bucket, storage_key, file_name, claimed_mime, declared_size, reserved_bytes, status, scan_status, checksum, file_asset_id, completed_document_id, completed_version_id, expires_at',
    )
    .eq('id', sessionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  return (data as UploadSessionRow | null) ?? null;
}

function isMissingRelation(error: { message?: string } | null | undefined): boolean {
  return /schema cache|does not exist|Could not find the table/i.test(String(error?.message ?? ''));
}

async function countActiveReservations(orgId: string): Promise<{ sessions: number; reservedBytes: number }> {
  const { data, error } = await supabaseAdmin
    .from('document_upload_sessions')
    .select('reserved_bytes')
    .eq('organization_id', orgId)
    .in('status', ['pending_upload', 'uploaded', 'scanning']);
  if (error) {
    if (isMissingRelation(error)) {
      throw serviceUnavailable('Direct upload is not available yet', 'DIRECT_UPLOAD_UNAVAILABLE');
    }
    throw new Error(error.message);
  }
  const rows = (data ?? []) as Array<{ reserved_bytes: number | null }>;
  return {
    sessions: rows.length,
    reservedBytes: rows.reduce((sum, row) => sum + Number(row.reserved_bytes ?? 0), 0),
  };
}

function assertDirectUploadActivated(): void {
  const gate = evaluateDocumentDirectUploadGate({
    flagEnabled: config.documentDirectUploadEnabled,
    scannerConfigured: documentScannerConfigured(),
  });
  if (!gate.ok) throw serviceUnavailable(gate.reason, gate.code);
}

export async function loadOfficeStorageUsage(orgId: string) {
  const [summary, reservations] = await Promise.all([
    supabaseAdmin
      .from('office_storage_usage')
      .select('used_bytes, document_count, version_bytes, quarantine_bytes')
      .eq('organization_id', orgId)
      .maybeSingle(),
    countActiveReservations(orgId),
  ]);
  const row = (summary.error && isMissingRelation(summary.error)
    ? { used_bytes: 0, document_count: 0, version_bytes: 0, quarantine_bytes: 0 }
    : (summary.data ?? {
        used_bytes: 0,
        document_count: 0,
        version_bytes: 0,
        quarantine_bytes: 0,
      })) as {
    used_bytes: number;
    document_count: number;
    version_bytes: number;
    quarantine_bytes: number;
  };
  return officeStorageUsageSnapshot({
    usedBytes: Number(row.used_bytes),
    documentCount: Number(row.document_count),
    versionBytes: Number(row.version_bytes),
    quarantineBytes: Number(row.quarantine_bytes),
    pendingUploadBytes: reservations.reservedBytes,
    reservedBytes: reservations.reservedBytes,
  });
}

export async function beginDocumentDirectUpload(
  ctx: RequestContext,
  orgId: string,
  body: {
    file_name?: string;
    mime_type?: string | null;
    file_size?: number;
    primary_client_id?: string | null;
    title?: string | null;
    document_type_code?: string;
    document_id?: string | null;
  },
): Promise<{
  upload_session_id: string;
  signed_url: string;
  token: string;
  storage_key: string;
  expires_at: string;
  method: 'PUT';
  protocols: Array<'signed_put' | 'tus'>;
  tus: { endpoint: string; chunk_bytes: number; bucket: string; object_name: string };
  max_bytes: number;
  usage: ReturnType<typeof officeStorageUsageSnapshot>;
}> {
  assertOrg(ctx, orgId);
  assertWrite(ctx);
  assertDirectUploadActivated();
  const clientId = String(body.primary_client_id ?? '').trim() || null;
  if (clientId) await assertCanAccessClientFromContext(ctx, clientId);
  const documentId = String(body.document_id ?? '').trim() || null;
  const kind: DocumentDirectUploadKind = documentId ? 'new_version' : 'create';
  if (documentId) {
    const { data: doc } = await supabaseAdmin
      .from('documents')
      .select('id, is_archived, primary_client_id')
      .eq('id', documentId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!doc) throw forbidden('Document not found');
    await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);
    if ((doc as { is_archived?: boolean }).is_archived) throw badRequest('Cannot add version to archived document');
  }
  const reservations = await countActiveReservations(orgId);
  const allowed = canBeginDocumentUploadSession({
    declaredSize: Number(body.file_size),
    activeSessions: reservations.sessions,
    reservedBytes: reservations.reservedBytes,
    maxBytes: DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  });
  if (!allowed.ok) throw badRequest(allowed.reason, allowed.code);
  await ensureBucket();
  const sessionId = randomUUID();
  const storageKey = buildDocumentDirectUploadStorageKey({
    organizationId: orgId,
    sessionId,
    kind,
    documentId,
  });
  const keyGuard = assertSafeDocumentStorageKey({ organizationId: orgId, storageKey });
  if (!keyGuard.ok) throw badRequest(keyGuard.reason);
  const expiresAt = new Date(Date.now() + DOCUMENT_DIRECT_UPLOAD_TTL_MS).toISOString();
  const fileName = sanitizeDocumentUploadFileName(String(body.file_name ?? ''));
  const { error: insertError } = await supabaseAdmin.from('document_upload_sessions').insert({
    id: sessionId,
    organization_id: orgId,
    actor_user_id: ctx.user.id,
    client_id: clientId,
    document_id: documentId,
    kind,
    bucket: BUCKET,
    storage_key: storageKey,
    file_name: fileName,
    claimed_mime: body.mime_type ?? null,
    declared_size: allowed.reservedBytes,
    reserved_bytes: allowed.reservedBytes,
    status: 'pending_upload',
    expires_at: expiresAt,
  });
  if (insertError) {
    const msg = String(insertError.message ?? '');
    if (/document_upload_sessions|schema cache|does not exist/i.test(msg)) {
      throw serviceUnavailable('Direct upload is not available yet', 'DIRECT_UPLOAD_UNAVAILABLE');
    }
    throw new Error(insertError.message);
  }
  const afterInsert = await countActiveReservations(orgId);
  const stillAllowed = canBeginDocumentUploadSession({
    declaredSize: allowed.reservedBytes,
    activeSessions: Math.max(0, afterInsert.sessions - 1),
    reservedBytes: Math.max(0, afterInsert.reservedBytes - allowed.reservedBytes),
    maxBytes: DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  });
  if (!stillAllowed.ok) {
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'failed', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('organization_id', orgId)
      .eq('status', 'pending_upload');
    throw badRequest(stillAllowed.reason, stillAllowed.code);
  }
  const signed = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(storageKey, { upsert: false });
  if (signed.error || !signed.data?.signedUrl) {
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('organization_id', orgId);
    throw new Error('Failed to create signed upload URL');
  }
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document_upload_session',
    entityId: sessionId,
    action: AUDIT_ACTIONS.DOCUMENT_CREATED,
    payload: { kind, document_id: documentId },
  });
  return {
    upload_session_id: sessionId,
    signed_url: signed.data.signedUrl,
    token: signed.data.token,
    storage_key: storageKey,
    expires_at: expiresAt,
    method: 'PUT',
    protocols: ['signed_put', 'tus'],
    tus: {
      endpoint: tusEndpointFromSupabaseUrl(config.supabaseUrl),
      chunk_bytes: DOCUMENT_TUS_CHUNK_BYTES,
      bucket: BUCKET,
      object_name: storageKey,
    },
    max_bytes: DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
    usage: await loadOfficeStorageUsage(orgId),
  };
}

export async function completeDocumentDirectUpload(
  ctx: RequestContext,
  orgId: string,
  body: { upload_session_id?: string; storage_key?: string | null },
): Promise<{ document_id: string; version_id: string | null; card: DocumentCardData; idempotent: boolean }> {
  assertOrg(ctx, orgId);
  assertWrite(ctx);
  assertDirectUploadActivated();
  const sessionId = String(body.upload_session_id ?? '').trim();
  if (!sessionId) throw badRequest('upload_session_id is required');
  const session = await loadSession(orgId, sessionId);
  if (!session) throw forbidden('Upload session not found');
  if (session.actor_user_id !== ctx.user.id) throw forbidden('Upload session belongs to another user');
  const gate = canCompleteDocumentUploadSession({
    status: session.status,
    expiresAt: session.expires_at,
    nowMs: Date.now(),
    requestedOrganizationId: orgId,
    sessionOrganizationId: session.organization_id,
    requestedStorageKey: body.storage_key ?? null,
    sessionStorageKey: session.storage_key,
  });
  if (!gate.ok) {
    if (gate.code === 'SESSION_EXPIRED') {
      await supabaseAdmin
        .from('document_upload_sessions')
        .update({ status: 'expired', reserved_bytes: 0, updated_at: new Date().toISOString() })
        .eq('id', session.id)
        .eq('organization_id', orgId)
        .eq('status', session.status);
    }
    throw badRequest(gate.reason, gate.code);
  }
  if (session.completed_document_id) {
    const card = await getDocumentCardData(ctx, orgId, session.completed_document_id);
    return {
      document_id: session.completed_document_id,
      version_id: session.completed_version_id,
      card,
      idempotent: true,
    };
  }
  const info = await supabaseAdmin.storage.from(BUCKET).info(session.storage_key);
  if (info.error || !info.data) throw badRequest('Uploaded object was not found', 'OBJECT_MISSING');
  const objectSize = Number(info.data.size ?? info.data.metadata?.size ?? 0);
  if (
    !objectSizeWithinDeclaredLimit({
      objectSize,
      declaredSize: Number(session.declared_size),
    })
  ) {
    await supabaseAdmin.storage.from(BUCKET).remove([session.storage_key]);
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'rejected', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', session.id)
      .eq('organization_id', orgId)
      .eq('status', session.status);
    throw badRequest('Uploaded object exceeds the declared size', 'OBJECT_SIZE_MISMATCH');
  }
  const claimed = await supabaseAdmin
    .from('document_upload_sessions')
    .update({ status: 'uploaded', updated_at: new Date().toISOString() })
    .eq('id', session.id)
    .eq('organization_id', orgId)
    .eq('status', 'pending_upload')
    .is('completed_document_id', null)
    .select('id')
    .maybeSingle();
  if (!claimed.data) {
    const latest = await loadSession(orgId, sessionId);
    if (latest?.completed_document_id) {
      const card = await getDocumentCardData(ctx, orgId, latest.completed_document_id);
      return {
        document_id: latest.completed_document_id,
        version_id: latest.completed_version_id,
        card,
        idempotent: true,
      };
    }
    throw conflict('Upload session is already being completed', 'SESSION_IN_FLIGHT');
  }
  let committed: { document?: { id: string }; version?: { id: string }; id?: string; file_asset_id: string };
  try {
    const stored = {
      storageKey: session.storage_key,
      fileName: session.file_name,
      mimeType: session.claimed_mime || 'application/octet-stream',
      fileSize: objectSize,
      checksum: '',
      scanStatus: 'pending',
    };
    committed =
      session.kind === 'new_version' && session.document_id
        ? await commitNewVersionFromStoredObject(ctx, orgId, session.document_id, stored)
        : await commitDocumentFromStoredObject(ctx, orgId, {
            ...stored,
            primaryClientId: session.client_id,
          });
  } catch (error) {
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'failed', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', session.id)
      .eq('organization_id', orgId);
    throw error;
  }
  const documentId =
    session.kind === 'new_version' && session.document_id
      ? session.document_id
      : String((committed as { document?: { id: string } }).document?.id ?? '');
  const versionId =
    'version' in committed
      ? String((committed as { version: { id: string } }).version.id)
      : String((committed as { id: string }).id);
  if (!documentId || !versionId) throw new Error('Document metadata commit did not return identifiers');
  const fileAssetId = committed.file_asset_id;
  const publishedKey = buildPublishedDocumentStorageKey({
    organizationId: orgId,
    documentId,
    versionId: versionId || session.id,
  });
  const frozen = await freezeUploadedObjectToPublishedKey({
    ephemeralKey: session.storage_key,
    publishedKey,
  });
  if (frozen) {
    await supabaseAdmin
      .from('file_assets')
      .update({ storage_key: publishedKey, storage_bucket: BUCKET })
      .eq('id', fileAssetId)
      .eq('organization_id', orgId);
  }
  await supabaseAdmin
    .from('document_upload_sessions')
    .update({
      status: 'uploaded',
      reserved_bytes: 0,
      scan_status: 'pending',
      file_asset_id: fileAssetId,
      completed_document_id: documentId,
      completed_version_id: versionId || null,
      published_storage_key: frozen ? publishedKey : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', session.id)
    .eq('organization_id', orgId);
  await applyOfficeStorageUsageDelta(orgId, {
    usedBytes: objectSize,
    documentCount: session.kind === 'create' ? 1 : 0,
    versionBytes: objectSize,
    quarantineBytes: objectSize,
  }).catch(() => undefined);
  void processDocumentUploadJobs().catch(() => undefined);
  const card = await getDocumentCardData(ctx, orgId, documentId);
  return { document_id: documentId, version_id: versionId || null, card, idempotent: false };
}

export async function documentStorageObservabilitySnapshot(): Promise<{
  pending_upload_sessions: number;
  pending_scans: number;
}> {
  const [sessions, pendingScans] = await Promise.all([
    supabaseAdmin
      .from('document_upload_sessions')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending_upload', 'uploaded', 'scanning']),
    supabaseAdmin
      .from('file_assets')
      .select('id', { count: 'exact', head: true })
      .in('scan_status', ['pending', 'quarantined', 'unavailable'])
      .is('archived_at', null),
  ]);
  return {
    pending_upload_sessions: isMissingRelation(sessions.error) ? 0 : (sessions.count ?? 0),
    pending_scans: pendingScans.count ?? 0,
  };
}

export async function expireStaleDocumentUploadSessions(nowMs = Date.now()): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('document_upload_sessions')
    .select('id, organization_id, expires_at, status, storage_key, completed_document_id')
    .in('status', ['pending_upload', 'uploaded', 'scanning'])
    .limit(50);
  if (error) return 0;
  const rows = (data ?? []) as Array<{
    id: string;
    organization_id: string;
    expires_at: string;
    status: string;
    storage_key: string;
    completed_document_id: string | null;
  }>;
  let expired = 0;
  for (const row of rows) {
    if (row.completed_document_id) continue;
    if (!isExpiredUploadSession(row.expires_at, nowMs)) continue;
    const expiredRow = await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'expired', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('organization_id', row.organization_id)
      .eq('status', row.status)
      .is('completed_document_id', null)
      .select('id')
      .maybeSingle();
    if (!expiredRow.data) continue;
    if (row.storage_key) {
      await supabaseAdmin.storage.from(BUCKET).remove([row.storage_key]).catch(() => undefined);
    }
    expired += 1;
  }
  return expired;
}

let uploadSweeper: ReturnType<typeof setInterval> | null = null;

export function startDocumentUploadSessionSweeper(): void {
  if (uploadSweeper) return;
  uploadSweeper = setInterval(() => {
    void expireStaleDocumentUploadSessions().catch(() => undefined);
  }, 60_000);
  uploadSweeper.unref?.();
}
