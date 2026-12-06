import { supabaseAdmin } from '../../db/client.js';
import { requireGuardedUpload } from '../../shared/file-content-guard.js';
import {
  DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  DOCUMENT_PROCESSING_LOCK_MS,
  DOCUMENT_PROCESSING_MAX_ATTEMPTS,
  assertSafeDocumentStorageKey,
  buildPublishedDocumentStorageKey,
  canClaimDocumentProcessingJob,
  scanStatusForDirectUploadAvailability,
  sha256Hex,
} from './document-direct-upload.pure.js';
import { config } from '../../config.js';
import { isFileAssetDownloadable } from '../../shared/document-malware-scan.pure.js';
import { documentScanRequired } from '../../shared/document-malware-scan.service.js';
import { releaseOfficeStorageQuarantineOnce } from './document-storage-ledger.service.js';
import { enqueueSmartArchiveExtractJob, processSmartArchiveJobs } from './smart-archive-index.service.js';

const BUCKET = 'document-files';
const FAIR_BATCH = 4;

type ProcessingSession = {
  id: string;
  organization_id: string;
  storage_key: string;
  published_storage_key: string | null;
  file_name: string;
  claimed_mime: string | null;
  declared_size: number;
  status: string;
  file_asset_id: string | null;
  completed_document_id: string | null;
  completed_version_id: string | null;
  processing_attempts: number | null;
  processing_locked_at: string | null;
};

export async function freezeUploadedObjectToPublishedKey(input: {
  ephemeralKey: string;
  publishedKey: string;
}): Promise<boolean> {
  const copied = await supabaseAdmin.storage.from(BUCKET).copy(input.ephemeralKey, input.publishedKey);
  if (!copied.error) {
    await supabaseAdmin.storage.from(BUCKET).remove([input.ephemeralKey]).catch(() => undefined);
    return true;
  }
  const dest = await supabaseAdmin.storage.from(BUCKET).info(input.publishedKey);
  return !dest.error && Boolean(dest.data);
}

function isMissingRelation(error: { message?: string } | null | undefined): boolean {
  return /schema cache|does not exist|Could not find the table/i.test(String(error?.message ?? ''));
}

async function loadDueSessions(): Promise<ProcessingSession[]> {
  const { data, error } = await supabaseAdmin
    .from('document_upload_sessions')
    .select(
      'id, organization_id, storage_key, published_storage_key, file_name, claimed_mime, declared_size, status, file_asset_id, completed_document_id, completed_version_id, processing_attempts, processing_locked_at',
    )
    .in('status', ['uploaded', 'scanning'])
    .not('file_asset_id', 'is', null)
    .not('completed_document_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) {
    if (isMissingRelation(error)) return [];
    return [];
  }
  return (data ?? []) as ProcessingSession[];
}

async function processOne(session: ProcessingSession, nowMs: number): Promise<'processed' | 'skipped' | 'dead'> {
  const claimGate = canClaimDocumentProcessingJob({
    status: session.status,
    attempts: Number(session.processing_attempts ?? 0),
    lockedAt: session.processing_locked_at,
    nowMs,
    hasDocument: Boolean(session.file_asset_id && session.completed_document_id),
  });
  if (!claimGate.ok) return claimGate.code === 'DEAD_LETTER' ? 'dead' : 'skipped';
  const claimed = await supabaseAdmin.rpc('document_upload_session_claim_job', {
    p_id: session.id,
    p_organization_id: session.organization_id,
    p_lock_ms: DOCUMENT_PROCESSING_LOCK_MS,
    p_max_attempts: DOCUMENT_PROCESSING_MAX_ATTEMPTS,
  });
  if (claimed.error || claimed.data !== true) return 'skipped';

  const publishedKey =
    String(session.published_storage_key ?? '').trim() ||
    buildPublishedDocumentStorageKey({
      organizationId: session.organization_id,
      documentId: String(session.completed_document_id),
      versionId: String(session.completed_version_id ?? session.id),
    });
  const keyGuard = assertSafeDocumentStorageKey({
    organizationId: session.organization_id,
    storageKey: publishedKey,
  });
  if (!keyGuard.ok) return 'dead';
  const frozen = await freezeUploadedObjectToPublishedKey({
    ephemeralKey: session.storage_key,
    publishedKey,
  });
  if (!frozen) {
    const attempts = Number(session.processing_attempts ?? 0) + 1;
    const terminal = attempts >= DOCUMENT_PROCESSING_MAX_ATTEMPTS;
    await supabaseAdmin
      .from('file_assets')
      .update({ scan_status: terminal ? 'unavailable' : 'pending' })
      .eq('id', session.file_asset_id)
      .eq('organization_id', session.organization_id);
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({
        status: terminal ? 'failed' : 'uploaded',
        scan_status: terminal ? 'unavailable' : 'pending',
        processing_locked_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', session.id)
      .eq('organization_id', session.organization_id);
    return terminal ? 'dead' : 'skipped';
  }
  const downloaded = await supabaseAdmin.storage.from(BUCKET).download(publishedKey);
  if (downloaded.error || !downloaded.data) {
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({ status: 'uploaded', processing_locked_at: null, updated_at: new Date().toISOString() })
      .eq('id', session.id)
      .eq('organization_id', session.organization_id)
      .eq('status', 'scanning');
    return 'skipped';
  }
  const buf = Buffer.from(await downloaded.data.arrayBuffer());
  let guarded: { fileName: string; mime: string; scanStatus: string };
  try {
    guarded = await requireGuardedUpload({
      buf,
      fileName: session.file_name,
      claimedMime: session.claimed_mime,
      maxBytes: DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
      organizationId: session.organization_id,
    });
  } catch {
    await supabaseAdmin
      .from('file_assets')
      .update({ scan_status: 'blocked', storage_key: publishedKey, storage_bucket: BUCKET })
      .eq('id', session.file_asset_id)
      .eq('organization_id', session.organization_id);
    await supabaseAdmin
      .from('document_upload_sessions')
      .update({
        status: 'rejected',
        scan_status: 'blocked',
        published_storage_key: publishedKey,
        reserved_bytes: 0,
        processing_locked_at: null,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', session.id)
      .eq('organization_id', session.organization_id);
    return 'processed';
  }
  const availability = scanStatusForDirectUploadAvailability(guarded.scanStatus);
  const checksum = sha256Hex(buf);
  await supabaseAdmin
    .from('file_assets')
    .update({
      storage_key: publishedKey,
      storage_bucket: BUCKET,
      mime_type: guarded.mime,
      file_size: buf.length,
      scan_status: availability,
    })
    .eq('id', session.file_asset_id)
    .eq('organization_id', session.organization_id);
  await supabaseAdmin
    .from('document_versions')
    .update({ checksum, mime_type: guarded.mime, file_size: buf.length })
    .eq('id', session.completed_version_id)
    .eq('organization_id', session.organization_id);
  await supabaseAdmin
    .from('document_upload_sessions')
    .update({
      status: 'completed',
      scan_status: availability,
      checksum,
      published_storage_key: publishedKey,
      reserved_bytes: 0,
      processing_locked_at: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', session.id)
    .eq('organization_id', session.organization_id);
  if (availability === 'clean') {
    await releaseOfficeStorageQuarantineOnce({
      sessionId: session.id,
      orgId: session.organization_id,
      quarantineBytes: -buf.length,
    }).catch(() => undefined);
  }
  if (session.completed_document_id && isFileAssetDownloadable(availability, documentScanRequired())) {
    await enqueueSmartArchiveExtractJob({
      organizationId: session.organization_id,
      sourceKind: 'hub',
      recordId: session.completed_document_id,
      versionId: session.completed_version_id,
      fileAssetId: session.file_asset_id,
    }).catch(() => undefined);
  }
  return 'processed';
}

export async function processDocumentUploadJobs(nowMs = Date.now()): Promise<{ processed: number; skipped: number; dead: number }> {
  const due = await loadDueSessions();
  const seenOrgs = new Set<string>();
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  for (const session of due) {
    if (processed + skipped + dead >= FAIR_BATCH) break;
    if (seenOrgs.has(session.organization_id)) {
      skipped += 1;
      continue;
    }
    seenOrgs.add(session.organization_id);
    const result = await processOne(session, nowMs);
    if (result === 'processed') processed += 1;
    else if (result === 'dead') dead += 1;
    else skipped += 1;
  }
  return { processed, skipped, dead };
}

let processingTimer: ReturnType<typeof setInterval> | null = null;

export function startDocumentProcessingWorker(expectedMode: 'embedded' | 'standalone'): void {
  if (config.documentProcessingWorkerMode !== expectedMode) return;
  if (processingTimer) return;
  processingTimer = setInterval(() => {
    void processDocumentUploadJobs()
      .then(() => processSmartArchiveJobs())
      .catch(() => undefined);
  }, 15_000);
  processingTimer.unref?.();
}
