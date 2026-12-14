import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { badRequest, conflict, forbidden, serviceUnavailable } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { config } from '../../config.js';
import { documentScannerConfigured, documentScannerReady } from '../../shared/document-malware-scan.service.js';
import { assertCanAccessClientFromContext } from '../client-operations/organization-client-access.js';
import { assertDocumentClientAccess } from './document-client-access.js';
import { commitDocumentFromStoredObject, commitNewVersionFromStoredObject } from './document-upload.service.js';
import { getDocumentCardData, type DocumentCardData } from './document-card.service.js';
import { applyOfficeStorageUsageDeltaOnce } from './document-storage-ledger.service.js';
import {
  freezeUploadedObjectToPublishedKey,
  processDocumentUploadJobs,
  wakeDocumentProcessingWorker,
} from './document-processing.worker.js';
import {
  DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG,
  DOCUMENT_DIRECT_UPLOAD_MAX_RESERVED_BYTES_PER_ORG,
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

async function assertDirectUploadActivated(): Promise<void> {
  const scannerConfigured = documentScannerConfigured();
  const scannerReady = config.documentDirectUploadEnabled && scannerConfigured ? await documentScannerReady() : false;
  const gate = evaluateDocumentDirectUploadGate({
    flagEnabled: config.documentDirectUploadEnabled,
    scannerConfigured,
    scannerReady,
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
  await assertDirectUploadActivated();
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
  const reserved = await supabaseAdmin.rpc('document_upload_session_reserve', {
    p_id: sessionId,
    p_organization_id: orgId,
    p_actor_user_id: ctx.user.id,
    p_client_id: clientId,
    p_document_id: documentId,
    p_kind: kind,
    p_bucket: BUCKET,
    p_storage_key: storageKey,
    p_file_name: fileName,
    p_claimed_mime: body.mime_type ?? null,
    p_declared_size: allowed.reservedBytes,
    p_expires_at: expiresAt,
    p_max_concurrent: DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG,
    p_max_reserved_bytes: DOCUMENT_DIRECT_UPLOAD_MAX_RESERVED_BYTES_PER_ORG,
  });
  if (reserved.error) {
    const msg = String(reserved.error.message ?? '');
    if (/document_upload_session_reserve|schema cache|does not exist/i.test(msg)) {
      throw serviceUnavailable('Direct upload is not available yet', 'DIRECT_UPLOAD_UNAVAILABLE');
    }
    throw new Error(reserved.error.message);
  }
  const reservedRow = (reserved.data ?? {}) as { ok?: boolean; code?: string };
  if (reservedRow.ok === false) {
    throw badRequest(
      reservedRow.code === 'UPLOAD_FLOOD'
        ? 'Too many concurrent uploads for this office'
        : reservedRow.code === 'UPLOAD_RESERVATION_FULL'
          ? 'Office upload reservation limit reached'
          : 'file_size is required',
      reservedRow.code || 'INVALID_FILE_SIZE',
    );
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
  await assertDirectUploadActivated();
  const sessionId = String(body.upload_session_id ?? '').trim();
  if (!sessionId) throw badRequest('upload_session_id is required');
  const session = await loadSession(orgId, sessionId);
  if (!session) throw forbidden('Upload session not found');
  if (session.bucket && session.bucket !== BUCKET) {
    throw forbidden('Upload session is not a document-files session');
  }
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
  const recovered = await supabaseAdmin
    .from('document_versions')
    .select('id, document_id, file_asset_id')
    .eq('organization_id', orgId)
    .eq('upload_session_id', session.id)
    .maybeSingle();
  const recoveredRow = recovered.data as { id: string; document_id: string; file_asset_id: string } | null;
  const info = await supabaseAdmin.storage.from(BUCKET).info(session.storage_key);
  const publishedProbe = recoveredRow
    ? await supabaseAdmin.storage
        .from(BUCKET)
        .info(
          buildPublishedDocumentStorageKey({
            organizationId: orgId,
            documentId: recoveredRow.document_id,
            versionId: recoveredRow.id,
          }),
        )
    : { error: true, data: null };
  const objectInfo = info.error || !info.data ? publishedProbe : info;
  if ((objectInfo as { error?: unknown; data?: { size?: number; metadata?: { size?: number } } }).error || !(objectInfo as { data?: unknown }).data) {
    throw badRequest('Uploaded object was not found', 'OBJECT_MISSING');
  }
  const objectSize = Number(
    (objectInfo as { data: { size?: number; metadata?: { size?: number } } }).data.size ??
      (objectInfo as { data: { metadata?: { size?: number } } }).data.metadata?.size ??
      0,
  );
  if (
    !objectSizeWithinDeclaredLimit({
      objectSize,
      declaredSize: Number(session.declared_size),
    })
  ) {
    if (!recoveredRow) {
      await supabaseAdmin.storage.from(BUCKET).remove([session.storage_key]);
      await supabaseAdmin
        .from('document_upload_sessions')
        .update({ status: 'rejected', reserved_bytes: 0, updated_at: new Date().toISOString() })
        .eq('id', session.id)
        .eq('organization_id', orgId)
        .eq('status', session.status);
    }
    throw badRequest('Uploaded object exceeds the declared size', 'OBJECT_SIZE_MISMATCH');
  }
  let documentId = recoveredRow?.document_id ?? '';
  let versionId = recoveredRow?.id ?? '';
  let fileAssetId = recoveredRow?.file_asset_id ?? '';
  let idempotent = Boolean(recoveredRow);
  if (!recoveredRow) {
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
      const raced = await supabaseAdmin
        .from('document_versions')
        .select('id, document_id, file_asset_id')
        .eq('organization_id', orgId)
        .eq('upload_session_id', session.id)
        .maybeSingle();
      if (!raced.data) throw conflict('Upload session is already being completed', 'SESSION_IN_FLIGHT');
      documentId = String((raced.data as { document_id: string }).document_id);
      versionId = String((raced.data as { id: string }).id);
      fileAssetId = String((raced.data as { file_asset_id: string }).file_asset_id);
      idempotent = true;
    } else {
      try {
        const stored = {
          storageKey: session.storage_key,
          fileName: session.file_name,
          mimeType: session.claimed_mime || 'application/octet-stream',
          fileSize: objectSize,
          checksum: '',
          scanStatus: 'pending',
          uploadSessionId: session.id,
        };
        const committed =
          session.kind === 'new_version' && session.document_id
            ? await commitNewVersionFromStoredObject(ctx, orgId, session.document_id, stored)
            : await commitDocumentFromStoredObject(ctx, orgId, {
                ...stored,
                primaryClientId: session.client_id,
              });
        documentId =
          session.kind === 'new_version' && session.document_id
            ? session.document_id
            : String((committed as { document?: { id: string } }).document?.id ?? '');
        versionId =
          'version' in committed
            ? String((committed as { version: { id: string } }).version.id)
            : String((committed as { id: string }).id);
        fileAssetId = committed.file_asset_id;
      } catch (error) {
        await supabaseAdmin
          .from('document_upload_sessions')
          .update({ status: 'failed', reserved_bytes: 0, updated_at: new Date().toISOString() })
          .eq('id', session.id)
          .eq('organization_id', orgId)
          .is('completed_document_id', null);
        throw error;
      }
    }
  }
  if (!documentId || !versionId || !fileAssetId) throw new Error('Document metadata commit did not return identifiers');
  const publishedKey = buildPublishedDocumentStorageKey({
    organizationId: orgId,
    documentId,
    versionId,
  });
  await supabaseAdmin.rpc('document_upload_session_attach_commit', {
    p_id: session.id,
    p_organization_id: orgId,
    p_file_asset_id: fileAssetId,
    p_document_id: documentId,
    p_version_id: versionId,
    p_published_storage_key: publishedKey,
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
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ published_storage_key: publishedKey, updated_at: new Date().toISOString() })
      .eq('id', session.id)
      .eq('organization_id', orgId);
  }
  await applyOfficeStorageUsageDeltaOnce({
    sessionId: session.id,
    orgId,
    usedBytes: objectSize,
    documentCount: session.kind === 'create' ? 1 : 0,
    versionBytes: objectSize,
    quarantineBytes: objectSize,
  }).catch(() => undefined);
  void processDocumentUploadJobs().catch(() => undefined);
  wakeDocumentProcessingWorker();
  const card = await getDocumentCardData(ctx, orgId, documentId);
  return { document_id: documentId, version_id: versionId, card, idempotent };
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
    .select('id, organization_id, expires_at, status, storage_key, bucket, file_asset_id, completed_document_id')
    .in('status', ['pending_upload', 'uploaded', 'scanning'])
    .lt('expires_at', new Date(nowMs).toISOString())
    .limit(50);
  if (error) return 0;
  const rows = (data ?? []) as Array<{
    id: string;
    organization_id: string;
    expires_at: string;
    status: string;
    storage_key: string;
    bucket: string | null;
    file_asset_id: string | null;
    completed_document_id: string | null;
  }>;
  let expired = 0;
  for (const row of rows) {
    if (row.completed_document_id || row.file_asset_id) continue;
    if (!isExpiredUploadSession(row.expires_at, nowMs)) continue;
    if (row.storage_key) {
      const registered = await supabaseAdmin
        .from('file_assets')
        .select('id')
        .eq('organization_id', row.organization_id)
        .eq('storage_key', row.storage_key)
        .maybeSingle();
      if (registered.data) {
        await supabaseAdmin
          .from('document_upload_sessions')
          .update({
            status: 'completed',
            file_asset_id: String((registered.data as { id: string }).id),
            reserved_bytes: 0,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .eq('organization_id', row.organization_id)
          .is('file_asset_id', null);
        continue;
      }
    }
    const expiredRow = await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'expired', reserved_bytes: 0, updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('organization_id', row.organization_id)
      .eq('status', row.status)
      .is('completed_document_id', null)
      .is('file_asset_id', null)
      .select('id')
      .maybeSingle();
    if (!expiredRow.data) continue;
    if (row.storage_key) {
      const bucket = row.bucket === 'client-files' ? 'client-files' : BUCKET;
      await supabaseAdmin.storage.from(bucket).remove([row.storage_key]).catch(() => undefined);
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
