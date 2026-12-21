/**
 * API-side scanner command gateway. Holds service_role. VPS never receives it.
 * Grants the worker a short-lived GET URL for one claimed quarantine object.
 */
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { supabaseEmbedOne } from '../../shared/supabase-embed.js';
import { config } from '../../config.js';
import { forbidden, serviceUnavailable } from '../../shared/errors.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { PLATFORM_EVENT_CLIENT_OPERATIONS_SECURE_DOCUMENT_RECEIVED } from '../../shared/platform-event-catalog.js';
import { persistPendingWorkEventForScheduler } from '../work-engine/work-engine.event-intake.service.js';
import { enqueueSecurityAlert } from '../../shared/security-alert-delivery.service.js';
import { sha256Hex } from '../documents/document-direct-upload.pure.js';
import {
  CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
  CLIENT_SECURE_INTAKE_SCAN_LOCK_MS,
  CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS,
  CLIENT_SECURE_INTAKE_SIGNED_URL_SEC,
  CLIENT_SECURE_SCANNER_IDENTITY,
  CONTENT_REVIEW_SCAN_KIND,
  claimedObjectIdentityMatches,
  intakeFinalScanStatus,
  intakeSyntheticAllowlistPath,
  intakeKindToTabScope,
  intakeWorkPeriodKey,
  scannerHeartbeatReady,
  tabScopeToIntakeKind,
} from './client-secure-document-intake.pure.js';
import { scannerWorkerTokenMatches } from './client-secure-scanner-auth.pure.js';

const BUCKET = 'client-files';

export type ScannerClaimedJob = {
  id: string;
  organization_id: string;
  intake_id: string;
  session_id: string;
  file_name: string;
  declared_bytes: number;
  claimed_mime: string | null;
  comment_text: string | null;
  processing_attempts: number;
  processing_lease_token: string;
  download_url: string;
  download_expires_sec: number;
};

type StorageIdentity = { etag: string; bytes: number; updatedAt: string | null };

function isMissingRpc(error: { message?: string; code?: string } | null | undefined): boolean {
  return /schema cache|Could not find the function|PGRST202/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
}

export function assertScannerWorker(token: string | null): void {
  if (!config.scannerWorkerToken || !scannerWorkerTokenMatches(config.scannerWorkerToken, token)) {
    throw forbidden('Invalid scanner identity', 'SCANNER_FORBIDDEN');
  }
}

async function readStorageIdentity(bucket: string, key: string): Promise<StorageIdentity | null> {
  const info = await supabaseAdmin.storage.from(bucket).info(key);
  if (info.error || !info.data) return null;
  const row = info.data as { eTag?: string; etag?: string; size?: number; updated_at?: string; last_modified?: string };
  const etag = String(row.eTag ?? row.etag ?? '').trim();
  const bytes = Number(row.size ?? 0);
  const updatedAt = String(row.updated_at ?? row.last_modified ?? '').trim() || null;
  if (!etag || !Number.isFinite(bytes) || bytes <= 0) return null;
  return { etag, bytes, updatedAt };
}

async function mintGetUrl(bucket: string, key: string): Promise<string | null> {
  const signed = await supabaseAdmin.storage.from(bucket).createSignedUrl(key, CLIENT_SECURE_INTAKE_SIGNED_URL_SEC);
  const url = String((signed.data as { signedUrl?: string } | null)?.signedUrl ?? '').trim();
  return signed.error || !url ? null : url;
}

async function claimScanJobRow(
  rpcName:
    | 'client_secure_intake_claim_next_scan'
    | 'client_secure_intake_claim_next_fixture_scan'
    | 'client_secure_intake_claim_next_content_review_scan',
  excludeOrgs: string[],
  organizationId?: string | null,
): Promise<ScannerClaimedJob | null> {
  const claimed = await supabaseAdmin.rpc(rpcName, {
    p_lock_ms: CLIENT_SECURE_INTAKE_SCAN_LOCK_MS,
    p_max_attempts: CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS,
    p_exclude_orgs: excludeOrgs,
    ...(rpcName === 'client_secure_intake_claim_next_content_review_scan'
      ? { p_organization_id: organizationId }
      : {}),
  });
  if (claimed.error) {
    if (isMissingRpc(claimed.error)) return null;
    return null;
  }
  const row = claimed.data && typeof claimed.data === 'object' ? (claimed.data as Record<string, unknown>) : null;
  if (!row?.id) return null;
  return completeClaimedScanJob(row);
}

async function completeClaimedScanJob(row: Record<string, unknown>): Promise<ScannerClaimedJob | null> {
  const bucket = String(row.storage_bucket ?? BUCKET);
  const key = String(row.storage_key ?? '');
  const orgId = String(row.organization_id ?? '');
  const uploadId = String(row.id);
  const lease = String(row.processing_lease_token ?? '');
  if (bucket !== BUCKET || !key || !orgId || !lease) {
    await rejectScannerJob({ organizationId: orgId, uploadId, lease, storageKey: key, storageBucket: bucket });
    return null;
  }
  const identity = await readStorageIdentity(bucket, key);
  if (!identity || identity.bytes > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES) {
    await rejectScannerJob({ organizationId: orgId, uploadId, lease, storageKey: key, storageBucket: bucket });
    return null;
  }
  const stamped = await supabaseAdmin.rpc('client_secure_intake_stamp_scan_claim', {
    p_organization_id: orgId,
    p_upload_id: uploadId,
    p_lease: lease,
    p_etag: identity.etag,
    p_storage_bytes: identity.bytes,
    p_storage_updated_at: identity.updatedAt,
  });
  if (stamped.error || stamped.data !== true) return null;
  const downloadUrl = await mintGetUrl(bucket, key);
  if (!downloadUrl) return null;
  return {
    id: uploadId,
    organization_id: orgId,
    intake_id: String(row.intake_id ?? ''),
    session_id: String(row.session_id ?? ''),
    file_name: String(row.file_name ?? 'document'),
    declared_bytes: Number(row.declared_bytes ?? identity.bytes),
    claimed_mime: row.claimed_mime ? String(row.claimed_mime) : null,
    comment_text: row.comment_text ? String(row.comment_text) : null,
    processing_attempts: Number(row.processing_attempts ?? 1),
    processing_lease_token: lease,
    download_url: downloadUrl,
    download_expires_sec: CLIENT_SECURE_INTAKE_SIGNED_URL_SEC,
  };
}

export async function claimScannerJob(excludeOrgs: string[]): Promise<ScannerClaimedJob | null> {
  return claimScanJobRow('client_secure_intake_claim_next_scan', excludeOrgs);
}

export async function claimFixtureScannerJob(excludeOrgs: string[]): Promise<ScannerClaimedJob | null> {
  return claimScanJobRow('client_secure_intake_claim_next_fixture_scan', excludeOrgs);
}

export async function claimContentReviewScannerJob(
  excludeOrgs: string[],
  organizationId?: string | null,
): Promise<ScannerClaimedJob | null> {
  return claimScanJobRow('client_secure_intake_claim_next_content_review_scan', excludeOrgs, organizationId ?? null);
}

export async function lockScanningUploadForContentReview(input: {
  organizationId: string;
  uploadId: string;
}): Promise<ScannerClaimedJob | null> {
  const lease = randomUUID();
  const { data, error } = await supabaseAdmin
    .from('client_secure_document_intake_uploads')
    .update({
      processing_lease_token: lease,
      processing_locked_at: new Date().toISOString(),
    })
    .eq('id', input.uploadId)
    .eq('organization_id', input.organizationId)
    .eq('status', 'scanning')
    .is('processing_lease_token', null)
    .select(
      'id, organization_id, intake_id, session_id, file_name, declared_bytes, claimed_mime, comment_text, processing_attempts, processing_lease_token, storage_bucket, storage_key',
    )
    .maybeSingle();
  if (error || !data) return null;
  return completeClaimedScanJob(data as Record<string, unknown>);
}

export async function touchScannerLease(input: {
  organizationId: string;
  uploadId: string;
  lease: string;
}): Promise<boolean> {
  const touched = await supabaseAdmin.rpc('client_secure_intake_touch_scan_lease', {
    p_organization_id: input.organizationId,
    p_upload_id: input.uploadId,
    p_lease: input.lease,
  });
  return !touched.error && touched.data === true;
}

export async function rejectScannerJob(input: {
  organizationId: string;
  uploadId: string;
  lease: string;
  storageKey?: string;
  storageBucket?: string;
}): Promise<void> {
  await supabaseAdmin.rpc('client_secure_intake_release_upload', {
    p_organization_id: input.organizationId,
    p_upload_id: input.uploadId,
    p_status: 'rejected',
  });
  const bucket = input.storageBucket || BUCKET;
  const key = String(input.storageKey ?? '').trim();
  if (key) {
    await supabaseAdmin.storage.from(bucket).remove([key]).catch(() => undefined);
  }
}

async function emitReceivedEvent(input: {
  orgId: string;
  clientId: string;
  tabScope: string;
  taxYear: number | null;
  capitalInstanceId: string | null;
  receivedFileId: string;
}): Promise<void> {
  const kind = tabScopeToIntakeKind(input.tabScope);
  const periodKey = intakeWorkPeriodKey({
    kind,
    taxYear: input.taxYear,
    capitalInstanceId: input.capitalInstanceId,
  });
  if (!periodKey) return;
  await persistPendingWorkEventForScheduler(
    { kind: 'secure_document_intake', orgId: input.orgId, auditActorUserId: null },
    {
      event_id: input.receivedFileId,
      org_id: input.orgId,
      client_id: input.clientId,
      source_module: 'client_operations',
      source_entity_type: 'client_secure_received_file',
      source_entity_id: input.receivedFileId,
      event_type: PLATFORM_EVENT_CLIENT_OPERATIONS_SECURE_DOCUMENT_RECEIVED,
      work_type: 'secure_document_received',
      period_key: periodKey,
      occurred_at: new Date().toISOString(),
      schema_version: 1,
      emitted_by_type: 'system',
      emitted_by_id: CLIENT_SECURE_SCANNER_IDENTITY,
      payload: {
        tab_scope: intakeKindToTabScope(kind),
        tax_year: input.taxYear,
        capital_instance_id: input.capitalInstanceId,
      },
    },
  );
}

export async function finalizeScannerJob(input: {
  organizationId: string;
  uploadId: string;
  lease: string;
  sha256: string;
  byteSize: number;
  fileName: string;
  mime: string;
  antivirusPerformed?: boolean;
}): Promise<{ processed: true; duplicate: boolean; received_file_id: string | null } | { skipped: true }> {
  const digest = String(input.sha256 ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(digest)) return { skipped: true };
  if (input.byteSize <= 0 || input.byteSize > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES) {
    await rejectScannerJob({ organizationId: input.organizationId, uploadId: input.uploadId, lease: input.lease });
    return { processed: true, duplicate: false, received_file_id: null };
  }

  const { data: upload } = await supabaseAdmin
    .from('client_secure_document_intake_uploads')
    .select(
      'id, organization_id, intake_id, session_id, storage_bucket, storage_key, claimed_etag, claimed_storage_bytes, claimed_storage_updated_at, processing_lease_token, status, file_name',
    )
    .eq('id', input.uploadId)
    .eq('organization_id', input.organizationId)
    .maybeSingle();
  const row = upload as {
    intake_id: string;
    session_id: string;
    storage_bucket: string;
    storage_key: string;
    claimed_etag: string | null;
    claimed_storage_bytes: number | null;
    claimed_storage_updated_at: string | null;
    processing_lease_token: string | null;
    status: string;
  } | null;
  if (!row || row.processing_lease_token !== input.lease || row.status !== 'scanning') {
    return { skipped: true };
  }
  const live = await readStorageIdentity(row.storage_bucket || BUCKET, row.storage_key);
  if (
    !live ||
    !claimedObjectIdentityMatches({
      claimedEtag: row.claimed_etag,
      claimedBytes: row.claimed_storage_bytes,
      claimedUpdatedAt: row.claimed_storage_updated_at,
      liveEtag: live.etag,
      liveBytes: live.bytes,
      liveUpdatedAt: live.updatedAt,
      scannedBytes: input.byteSize,
    })
  ) {
    await rejectScannerJob({
      organizationId: input.organizationId,
      uploadId: input.uploadId,
      lease: input.lease,
      storageKey: row.storage_key,
      storageBucket: row.storage_bucket,
    });
    return { processed: true, duplicate: false, received_file_id: null };
  }

  const { data: intake } = await supabaseAdmin
    .from('client_secure_document_intakes')
    .select(
      'id, organization_id, client_id, tab_scope, tax_year, capital_instance_id, status, owner_fixture, organizations(owner_intake_fixture), clients(owner_authorized_intake_test)',
    )
    .eq('id', row.intake_id)
    .eq('organization_id', input.organizationId)
    .maybeSingle();
  if (!intake || String((intake as { status: string }).status) !== 'open') {
    await rejectScannerJob({
      organizationId: input.organizationId,
      uploadId: input.uploadId,
      lease: input.lease,
      storageKey: row.storage_key,
      storageBucket: row.storage_bucket,
    });
    return { processed: true, duplicate: false, received_file_id: null };
  }
  const intakeRow = intake as {
    organization_id: string;
    client_id: string;
    tab_scope: string;
    tax_year: number | null;
    capital_instance_id: string | null;
    owner_fixture?: boolean | null;
    organizations?: { owner_intake_fixture?: boolean } | { owner_intake_fixture?: boolean }[] | null;
    clients?: { owner_authorized_intake_test?: boolean } | { owner_authorized_intake_test?: boolean }[] | null;
  };
  const organizationOwnerIntakeFixture =
    supabaseEmbedOne(intakeRow.organizations)?.owner_intake_fixture === true;
  const intakeOwnerFixture = intakeRow.owner_fixture === true;
  const ownerAuthorizedIntakeTest =
    supabaseEmbedOne(intakeRow.clients)?.owner_authorized_intake_test === true;
  if (intakeOwnerFixture !== organizationOwnerIntakeFixture) {
    await rejectScannerJob({
      organizationId: input.organizationId,
      uploadId: input.uploadId,
      lease: input.lease,
      storageKey: row.storage_key,
      storageBucket: row.storage_bucket,
    });
    return { processed: true, duplicate: false, received_file_id: null };
  }
  const ownerFixture = intakeSyntheticAllowlistPath({
    intakeOwnerFixture,
    organizationOwnerIntakeFixture,
    ownerAuthorizedIntakeTest,
  });
  const antivirusPerformed = input.antivirusPerformed === true && !ownerFixture;
  const scanStatus = intakeFinalScanStatus(antivirusPerformed);

  let folderQuery = supabaseAdmin
    .from('client_secure_document_received_folders')
    .select('id')
    .eq('organization_id', input.organizationId)
    .eq('client_id', intakeRow.client_id)
    .eq('tab_scope', intakeRow.tab_scope);
  folderQuery =
    intakeRow.tab_scope === 'annual_report'
      ? folderQuery.eq('tax_year', intakeRow.tax_year)
      : folderQuery.eq('capital_instance_id', intakeRow.capital_instance_id);
  const { data: folder } = await folderQuery.maybeSingle();
  let duplicate = false;
  if (folder) {
    const { data: existing } = await supabaseAdmin
      .from('client_secure_document_received_files')
      .select('id')
      .eq('folder_id', String((folder as { id: string }).id))
      .eq('content_sha256', digest)
      .maybeSingle();
    duplicate = Boolean(existing);
  }

  let fileAssetId = '00000000-0000-0000-0000-000000000000';
  if (!duplicate) {
    const inserted = await supabaseAdmin
      .from('file_assets')
      .insert({
        organization_id: input.organizationId,
        storage_provider: 'supabase',
        storage_key: row.storage_key,
        file_name: input.fileName,
        mime_type: input.mime,
        file_size: input.byteSize,
        uploaded_by: null,
        access_level: 'organization',
        scan_status: scanStatus,
      })
      .select('id')
      .single();
    if (inserted.error || !inserted.data) return { skipped: true };
    fileAssetId = String((inserted.data as { id: string }).id);
  }

  const finalized = await supabaseAdmin.rpc('client_secure_intake_finalize_scanned', {
    p_organization_id: input.organizationId,
    p_upload_id: input.uploadId,
    p_lease: input.lease,
    p_content_sha256: digest,
    p_file_asset_id: fileAssetId,
    p_byte_size: input.byteSize,
    p_original_name: input.fileName,
    p_duplicate: duplicate,
    p_live_etag: live.etag,
    p_live_bytes: live.bytes,
    p_live_updated_at: live.updatedAt,
  });
  if (finalized.error) {
    if (/intake_closed|intake_link_revoked|intake_session_invalid|intake_file_replaced|intake_lease_mismatch/i.test(finalized.error.message)) {
      await rejectScannerJob({
        organizationId: input.organizationId,
        uploadId: input.uploadId,
        lease: input.lease,
        storageKey: row.storage_key,
        storageBucket: row.storage_bucket,
      });
      return { processed: true, duplicate: false, received_file_id: null };
    }
    return { skipped: true };
  }
  const result = finalized.data as { duplicate?: boolean; received_file_id?: string | null; idempotent?: boolean };
  if (result?.idempotent) return { processed: true, duplicate: Boolean(result.duplicate), received_file_id: result.received_file_id ?? null };
  if (!result?.duplicate && result?.received_file_id) {
    if (!ownerFixture) {
      await emitReceivedEvent({
        orgId: intakeRow.organization_id,
        clientId: intakeRow.client_id,
        tabScope: intakeRow.tab_scope,
        taxYear: intakeRow.tax_year,
        capitalInstanceId: intakeRow.capital_instance_id,
        receivedFileId: String(result.received_file_id),
      });
    }
    await writeAudit({
      organizationId: input.organizationId,
      actorUserId: null,
      moduleCode: 'client-operations',
      entityType: 'client_secure_received_file',
      entityId: String(result.received_file_id),
      action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_FILE_ACCEPTED,
      payload: {
        client_id: intakeRow.client_id,
        file_asset_id: fileAssetId,
        scanner: ownerFixture
          ? 'synthetic_fixture'
          : antivirusPerformed
            ? CLIENT_SECURE_SCANNER_IDENTITY
            : CONTENT_REVIEW_SCAN_KIND,
        antivirus_performed: antivirusPerformed,
        scan_status: scanStatus,
      },
    });
  }
  return { processed: true, duplicate: Boolean(result?.duplicate), received_file_id: result?.received_file_id ?? null };
}

export async function recordScannerHeartbeat(input: {
  workerAvailable: boolean;
  clamdReady: boolean;
  signaturesOk: boolean;
  signaturesVersion: string | null;
  signaturesBuiltAt: string | null;
  lastSuccessScanAt: string | null;
  lastErrorCode: string | null;
  fencingToken: string | null;
}): Promise<Record<string, unknown>> {
  const heartbeat = await supabaseAdmin.rpc('client_secure_intake_scanner_heartbeat', {
    p_worker_available: input.workerAvailable,
    p_clamd_ready: input.clamdReady,
    p_signatures_ok: input.signaturesOk,
    p_signatures_version: input.signaturesVersion,
    p_signatures_built_at: input.signaturesBuiltAt,
    p_last_success_scan_at: input.lastSuccessScanAt,
    p_last_error_code: input.lastErrorCode,
    p_fencing_token: input.fencingToken,
  });
  if (heartbeat.error) {
    if (isMissingRpc(heartbeat.error)) throw serviceUnavailable('Scanner heartbeat is unavailable', 'SCANNER_HEARTBEAT_UNAVAILABLE');
    throw serviceUnavailable('Scanner heartbeat is unavailable', 'SCANNER_HEARTBEAT_UNAVAILABLE');
  }
  const snapshot = (heartbeat.data ?? {}) as Record<string, unknown>;
  const ready = scannerHeartbeatReady({
    nowMs: Date.now(),
    heartbeatAt: String(snapshot.heartbeat_at ?? new Date().toISOString()),
    workerAvailable: Boolean(snapshot.worker_available),
    clamdReady: Boolean(snapshot.clamd_ready),
    signaturesOk: Boolean(snapshot.signatures_ok),
    signaturesBuiltAt: snapshot.signatures_built_at ? String(snapshot.signatures_built_at) : null,
  });
  if (!ready.ready) {
    await enqueueSecurityAlert({
      eventAction: 'security.document_scanner_unavailable',
      severity: 'high',
      eventKind: 'security',
      dedupeKey: `scanner:${CLIENT_SECURE_SCANNER_IDENTITY}:${ready.reason}`,
      safeContext: { reason: ready.reason, identity: CLIENT_SECURE_SCANNER_IDENTITY },
    }).catch(() => undefined);
  }
  return snapshot;
}

export { sha256Hex };
