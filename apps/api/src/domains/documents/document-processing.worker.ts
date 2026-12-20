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
import { releaseOfficeStorageQuarantineOnce } from './document-storage-ledger.service.js';
import { enqueueSmartArchiveExtractJob, processSmartArchiveJobs } from './smart-archive-index.service.js';
import {
  DOCUMENT_PROCESSING_POLL_MIN_MS,
  nextDocumentProcessingIdleDelay,
} from './document-processing-idle.pure.js';
import { isBackgroundLoadAllowed } from '../../shared/resilience-circuit.service.js';
import { noteWorkerActivity } from '../../shared/independent-diagnostics-counters.js';
import { leaseOwnershipHeld } from './document-processing-lease.pure.js';
import { registerDocumentProcessingWake } from './document-processing-wake.js';
import {
  processClientSecureIntakeScanJobs,
  startClientSecureIntakeScanWorker,
} from '../client-operations/client-secure-document-intake.scan-worker.js';

const BUCKET = 'document-files';
const FAIR_BATCH = 4;

function isMissingRpc(error: { message?: string; code?: string } | null | undefined): boolean {
  return /schema cache|Could not find the function|PGRST202/i.test(
    `${error?.code ?? ''} ${error?.message ?? ''}`,
  );
}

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
  processing_lease_token?: string | null;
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

let claimNextDisabled = false;

async function claimNextSession(excludeOrgs: string[]): Promise<ProcessingSession | null | 'missing'> {
  if (claimNextDisabled) return 'missing';
  const claimed = await supabaseAdmin.rpc('document_upload_session_claim_next_job', {
    p_lock_ms: DOCUMENT_PROCESSING_LOCK_MS,
    p_max_attempts: DOCUMENT_PROCESSING_MAX_ATTEMPTS,
    p_exclude_orgs: excludeOrgs,
  });
  if (claimed.error) {
    if (isMissingRpc(claimed.error) || isMissingRelation(claimed.error)) {
      claimNextDisabled = true;
      return 'missing';
    }
    return null;
  }
  const row = claimed.data && typeof claimed.data === 'object' ? (claimed.data as ProcessingSession) : null;
  return row?.id ? row : null;
}

async function readSessionLease(session: ProcessingSession): Promise<string | null> {
  if (typeof session.processing_lease_token === 'string' && session.processing_lease_token) {
    return session.processing_lease_token;
  }
  const { data } = await supabaseAdmin
    .from('document_upload_sessions')
    .select('processing_lease_token')
    .eq('id', session.id)
    .eq('organization_id', session.organization_id)
    .maybeSingle();
  return typeof data?.processing_lease_token === 'string' && data.processing_lease_token
    ? data.processing_lease_token
    : null;
}

async function touchSessionLease(session: ProcessingSession, lease: string | null): Promise<boolean> {
  if (!lease) return false;
  const touched = await supabaseAdmin.rpc('document_upload_session_touch_lease', {
    p_id: session.id,
    p_organization_id: session.organization_id,
    p_lease: lease,
  });
  if (touched.error) {
    if (isMissingRpc(touched.error)) return false;
    return false;
  }
  return touched.data === true;
}

async function applySessionProcessingResult(
  session: ProcessingSession,
  lease: string | null,
  fileAsset: Record<string, unknown> = {},
  version: Record<string, unknown> = {},
): Promise<boolean> {
  if (!lease) return false;
  const applied = await supabaseAdmin.rpc('document_upload_session_apply_processing_result', {
    p_id: session.id,
    p_organization_id: session.organization_id,
    p_lease: lease,
    p_file_asset: fileAsset,
    p_version: version,
  });
  if (applied.error) {
    if (!isMissingRpc(applied.error)) return false;
    return false;
  }
  return applied.data === true;
}

async function finishSessionJob(
  session: ProcessingSession,
  lease: string | null,
  status: 'completed' | 'failed' | 'rejected' | 'uploaded',
  patch: Record<string, unknown> = {},
): Promise<boolean> {
  if (!lease) return false;
  const finished = await supabaseAdmin.rpc('document_upload_session_finish_job', {
    p_id: session.id,
    p_organization_id: session.organization_id,
    p_lease: lease,
    p_status: status,
    p_patch: patch,
  });
  if (finished.error) {
    if (isMissingRpc(finished.error)) {
      const fallback = await supabaseAdmin
        .from('document_upload_sessions')
        .update({
          status,
          ...patch,
          processing_locked_at: null,
          processing_lease_token: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.id)
        .eq('organization_id', session.organization_id)
        .eq('processing_lease_token', lease)
        .eq('status', 'scanning');
      return !fallback.error;
    }
    return false;
  }
  return finished.data === true;
}

async function processOne(
  session: ProcessingSession,
  nowMs: number,
  alreadyClaimed = false,
): Promise<'processed' | 'skipped' | 'dead'> {
  if (!alreadyClaimed) {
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
    session.processing_lease_token = await readSessionLease(session);
  }
  const lease = await readSessionLease(session);
  if (!leaseOwnershipHeld({ callerLease: session.processing_lease_token ?? lease, rowLease: lease })) {
    return 'skipped';
  }
  if (!(await touchSessionLease(session, lease))) return 'skipped';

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
  if (!(await touchSessionLease(session, lease))) return 'skipped';
  const frozen = await freezeUploadedObjectToPublishedKey({
    ephemeralKey: session.storage_key,
    publishedKey,
  });
  if (!frozen) {
    const attempts = Number(session.processing_attempts ?? 0) + 1;
    const terminal = attempts >= DOCUMENT_PROCESSING_MAX_ATTEMPTS;
    if (!(await applySessionProcessingResult(session, lease, {
      scan_status: terminal ? 'unavailable' : 'pending',
    }))) {
      return 'skipped';
    }
    const finished = await finishSessionJob(session, lease, terminal ? 'failed' : 'uploaded', {
      scan_status: terminal ? 'unavailable' : 'pending',
    });
    if (!finished) return 'skipped';
    return terminal ? 'dead' : 'skipped';
  }
  if (!(await touchSessionLease(session, lease))) return 'skipped';
  const downloaded = await supabaseAdmin.storage.from(BUCKET).download(publishedKey);
  if (downloaded.error || !downloaded.data) {
    await finishSessionJob(session, lease, 'uploaded');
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
    if (!(await applySessionProcessingResult(session, lease, {
      scan_status: 'blocked',
      storage_key: publishedKey,
      storage_bucket: BUCKET,
    }))) {
      return 'skipped';
    }
    await finishSessionJob(session, lease, 'rejected', {
      scan_status: 'blocked',
      published_storage_key: publishedKey,
      reserved_bytes: 0,
    });
    return 'processed';
  }
  const availability = scanStatusForDirectUploadAvailability(guarded.scanStatus);
  const checksum = sha256Hex(buf);
  if (!(await applySessionProcessingResult(
    session,
    lease,
    {
      storage_key: publishedKey,
      storage_bucket: BUCKET,
      mime_type: guarded.mime,
      file_size: buf.length,
      scan_status: availability,
    },
    { checksum, mime_type: guarded.mime, file_size: buf.length },
  ))) {
    return 'skipped';
  }
  const completed = await finishSessionJob(session, lease, 'completed', {
    scan_status: availability,
    checksum,
    published_storage_key: publishedKey,
    reserved_bytes: 0,
  });
  if (!completed) return 'skipped';
  if (availability === 'clean') {
    await releaseOfficeStorageQuarantineOnce({
      sessionId: session.id,
      orgId: session.organization_id,
      quarantineBytes: -buf.length,
    }).catch(() => undefined);
  }
  if (session.completed_document_id) {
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
  const seenOrgs: string[] = [];
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  for (let i = 0; i < FAIR_BATCH; i += 1) {
    const claimed = await claimNextSession(seenOrgs);
    if (claimed === 'missing') {
      const due = await loadDueSessions();
      const seen = new Set<string>();
      for (const session of due) {
        if (processed + skipped + dead >= FAIR_BATCH) break;
        if (seen.has(session.organization_id)) {
          skipped += 1;
          continue;
        }
        seen.add(session.organization_id);
        const result = await processOne(session, nowMs, false);
        if (result === 'processed') processed += 1;
        else if (result === 'dead') dead += 1;
        else skipped += 1;
      }
      break;
    }
    if (!claimed) break;
    seenOrgs.push(claimed.organization_id);
    const result = await processOne(claimed, nowMs, true);
    if (result === 'processed') processed += 1;
    else if (result === 'dead') dead += 1;
    else skipped += 1;
  }
  return { processed, skipped, dead };
}

let processingTimer: ReturnType<typeof setTimeout> | null = null;
let processingInFlight = false;
let idleEmptyStreak = 0;
let pollDelayMs = DOCUMENT_PROCESSING_POLL_MIN_MS;

async function runDocumentProcessingTick(): Promise<void> {
  if (processingInFlight) return;
  if (!isBackgroundLoadAllowed()) {
    scheduleDocumentProcessingTick(DOCUMENT_PROCESSING_POLL_MIN_MS);
    return;
  }
  processingInFlight = true;
  try {
    const upload = await processDocumentUploadJobs();
    const archive = await processSmartArchiveJobs();
    const intakeScan = await processClientSecureIntakeScanJobs();
    const empty = upload.processed + archive.processed + intakeScan.processed + upload.dead + archive.dead + intakeScan.dead === 0
      && upload.skipped + archive.skipped + intakeScan.skipped === 0;
    const next = nextDocumentProcessingIdleDelay({ empty, idleEmptyStreak });
    idleEmptyStreak = next.idleEmptyStreak;
    pollDelayMs = next.delayMs;
    noteWorkerActivity(true);
  } catch {
    idleEmptyStreak = 0;
    pollDelayMs = DOCUMENT_PROCESSING_POLL_MIN_MS;
    noteWorkerActivity(false);
  } finally {
    processingInFlight = false;
    scheduleDocumentProcessingTick(pollDelayMs);
  }
}

function scheduleDocumentProcessingTick(delayMs: number): void {
  if (processingTimer) clearTimeout(processingTimer);
  processingTimer = setTimeout(() => {
    void runDocumentProcessingTick();
  }, delayMs);
  processingTimer.unref?.();
}

export function wakeDocumentProcessingWorker(): void {
  idleEmptyStreak = 0;
  pollDelayMs = DOCUMENT_PROCESSING_POLL_MIN_MS;
  if (processingInFlight) return;
  scheduleDocumentProcessingTick(0);
}

export function startDocumentProcessingWorker(expectedMode: 'embedded' | 'standalone'): void {
  if (config.documentProcessingWorkerMode !== expectedMode) return;
  if (processingTimer) return;
  registerDocumentProcessingWake(wakeDocumentProcessingWorker);
  startClientSecureIntakeScanWorker();
  scheduleDocumentProcessingTick(DOCUMENT_PROCESSING_POLL_MIN_MS);
}
