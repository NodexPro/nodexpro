/**
 * Smart Archive indexing jobs. Technical projection, not Work Engine.
 * Never logs extracted text, tax IDs, or query content.
 */

import { supabaseAdmin } from '../../db/client.js';
import { isFileAssetIndexableForExtract } from '../../shared/document-malware-scan.pure.js';
import { badRequest } from '../../shared/errors.js';
import { sha256Hex } from './document-direct-upload.pure.js';
import { runLocalOcr } from './document-ocr.service.js';
import { extractDocumentTextLayer } from './document-text-extract.pure.js';
import type { SmartArchiveContentStatus } from './smart-archive.pure.js';

const FAIR_BATCH = 4;
const MAX_ATTEMPTS = 8;

type ClaimedJob = {
  id: string;
  organization_id: string;
  source_kind: 'hub' | 'workspace';
  record_id: string;
  version_id: string | null;
  file_asset_id: string | null;
  job_kind: 'reproject_metadata' | 'extract_text' | 'ocr_placeholder';
  attempts: number;
  content_sha256: string | null;
  lease_token?: string | null;
};

function isMissingRelation(error: { message?: string } | null | undefined): boolean {
  return /schema cache|does not exist|Could not find the table|Could not find the function/i.test(String(error?.message ?? ''));
}

async function enqueueSmartArchiveJob(input: {
  organizationId: string;
  sourceKind: 'hub' | 'workspace';
  recordId: string;
  versionId?: string | null;
  fileAssetId?: string | null;
  jobKind: 'reproject_metadata' | 'extract_text';
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc('smart_archive_enqueue_job', {
    p_organization_id: input.organizationId,
    p_source_kind: input.sourceKind,
    p_record_id: input.recordId,
    p_version_id: input.versionId ?? null,
    p_file_asset_id: input.fileAssetId ?? null,
    p_job_kind: input.jobKind,
  });
  if (error && !isMissingRelation(error)) {
    await supabaseAdmin.from('document_smart_archive_jobs').insert({
      organization_id: input.organizationId,
      source_kind: input.sourceKind,
      record_id: input.recordId,
      version_id: input.versionId ?? null,
      file_asset_id: input.fileAssetId ?? null,
      job_kind: input.jobKind,
      status: 'queued',
    }).then(() => undefined, () => undefined);
  }
}

export async function enqueueSmartArchiveExtractJob(input: {
  organizationId: string;
  sourceKind: 'hub' | 'workspace';
  recordId: string;
  versionId?: string | null;
  fileAssetId?: string | null;
}): Promise<void> {
  await enqueueSmartArchiveJob({ ...input, jobKind: 'reproject_metadata' });
  await enqueueSmartArchiveJob({ ...input, jobKind: 'extract_text' });
}

export async function reprojectSmartArchiveMetadata(input: {
  organizationId: string;
  sourceKind: 'hub' | 'workspace';
  recordId: string;
}): Promise<void> {
  const fn = input.sourceKind === 'hub' ? 'smart_archive_reproject_hub' : 'smart_archive_reproject_workspace';
  const args =
    input.sourceKind === 'hub'
      ? { p_organization_id: input.organizationId, p_document_id: input.recordId }
      : { p_organization_id: input.organizationId, p_client_document_id: input.recordId };
  const { error } = await supabaseAdmin.rpc(fn, args);
  if (error && !isMissingRelation(error)) {
    throw new Error('Smart Archive reproject failed');
  }
}

async function finishJob(
  job: ClaimedJob,
  status: 'done' | 'failed' | 'skipped' | 'queued',
  extra?: { errorCode?: string; nextAttemptAt?: string },
): Promise<boolean> {
  const lease = typeof job.lease_token === 'string' ? job.lease_token.trim() : '';
  if (!lease) return false;
  const finished = await supabaseAdmin.rpc('document_smart_archive_finish_job', {
    p_id: job.id,
    p_organization_id: job.organization_id,
    p_lease: lease,
    p_status: status,
    p_error_code: extra?.errorCode ?? null,
    p_next_attempt_at: extra?.nextAttemptAt ?? new Date().toISOString(),
  });
  if (!finished.error) return finished.data === true;
  if (!isMissingRelation(finished.error)) return false;
  const updated = await supabaseAdmin
    .from('document_smart_archive_jobs')
    .update({
      status,
      last_error_code: extra?.errorCode ?? null,
      next_attempt_at: extra?.nextAttemptAt ?? new Date().toISOString(),
      claimed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', job.id)
    .eq('organization_id', job.organization_id)
    .eq('lease_token', lease)
    .eq('status', 'claimed');
  return !updated.error;
}

async function touchArchiveLease(job: ClaimedJob): Promise<boolean> {
  const lease = typeof job.lease_token === 'string' ? job.lease_token.trim() : '';
  if (!lease) return false;
  const touched = await supabaseAdmin.rpc('document_smart_archive_touch_lease', {
    p_id: job.id,
    p_organization_id: job.organization_id,
    p_lease: lease,
    p_lock_ms: 120000,
  });
  if (!touched.error) return touched.data === true;
  if (!isMissingRelation(touched.error)) return false;
  return false;
}

async function upsertContent(input: {
  organizationId: string;
  sourceKind: 'hub' | 'workspace';
  recordId: string;
  versionId: string | null;
  contentText: string;
  contentStatus: SmartArchiveContentStatus;
  sha: string;
}): Promise<void> {
  const versionId = input.versionId || '00000000-0000-0000-0000-000000000000';
  const { error } = await supabaseAdmin.from('document_smart_archive_projection').upsert(
    {
      organization_id: input.organizationId,
      source_kind: input.sourceKind,
      record_id: input.recordId,
      version_id: versionId,
      content_text: input.contentText,
      content_status: input.contentStatus,
      content_sha256: input.sha,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,source_kind,record_id,version_id' },
  );
  if (error && !isMissingRelation(error)) throw new Error('Smart Archive projection update failed');
}

async function applyArchiveProjection(job: ClaimedJob, input: {
  contentText: string;
  contentStatus: SmartArchiveContentStatus;
  sha: string;
}): Promise<boolean> {
  const lease = typeof job.lease_token === 'string' ? job.lease_token.trim() : '';
  if (!lease) return false;
  if (!(await touchArchiveLease(job))) return false;
  const applied = await supabaseAdmin.rpc('document_smart_archive_apply_projection', {
    p_id: job.id,
    p_organization_id: job.organization_id,
    p_lease: lease,
    p_source_kind: job.source_kind,
    p_record_id: job.record_id,
    p_version_id: job.version_id,
    p_content_text: input.contentText,
    p_content_status: input.contentStatus,
    p_sha: input.sha,
  });
  if (!applied.error) return applied.data === true;
  if (!isMissingRelation(applied.error)) return false;
  return false;
}

async function loadFileAsset(orgId: string, fileAssetId: string): Promise<{
  storage_bucket: string | null;
  storage_key: string;
  mime_type: string | null;
  file_name: string | null;
  scan_status: string | null;
} | null> {
  const { data, error } = await supabaseAdmin
    .from('file_assets')
    .select('storage_bucket, storage_key, mime_type, file_name, scan_status')
    .eq('organization_id', orgId)
    .eq('id', fileAssetId)
    .maybeSingle();
  if (error || !data) return null;
  return data as {
    storage_bucket: string | null;
    storage_key: string;
    mime_type: string | null;
    file_name: string | null;
    scan_status: string | null;
  };
}

async function processExtractJob(job: ClaimedJob): Promise<'processed' | 'skipped' | 'dead'> {
  if (!job.file_asset_id) {
    await finishJob(job, 'skipped', { errorCode: 'missing_file' });
    return 'skipped';
  }
  if (!(await touchArchiveLease(job))) return 'skipped';
  const asset = await loadFileAsset(job.organization_id, job.file_asset_id);
  if (!asset) {
    await finishJob(job, 'skipped', { errorCode: 'missing_asset' });
    return 'skipped';
  }
  if (!isFileAssetIndexableForExtract(asset.scan_status)) {
    if (!(await applyArchiveProjection(job, {
      contentText: '',
      contentStatus: 'skipped_unscanned',
      sha: job.content_sha256 ?? '',
    }))) {
      return 'skipped';
    }
    await finishJob(job, 'skipped', { errorCode: 'unscanned' });
    return 'skipped';
  }
  if (!(await touchArchiveLease(job))) return 'skipped';
  const bucket = asset.storage_bucket || (job.source_kind === 'workspace' ? 'client-files' : 'document-files');
  const downloaded = await supabaseAdmin.storage.from(bucket).download(asset.storage_key);
  if (downloaded.error || !downloaded.data) {
    if (job.attempts >= MAX_ATTEMPTS) {
      await finishJob(job, 'failed', { errorCode: 'download_failed' });
      return 'dead';
    }
    await finishJob(job, 'queued', {
      errorCode: 'download_failed',
      nextAttemptAt: new Date(Date.now() + Math.min(15 * 60_000, 2 ** job.attempts * 15_000)).toISOString(),
    });
    return 'skipped';
  }
  const bytes = Buffer.from(await downloaded.data.arrayBuffer());
  const sha = sha256Hex(bytes);
  if (job.content_sha256 && job.content_sha256 === sha) {
    await finishJob(job, 'done');
    return 'processed';
  }
  const extracted = extractDocumentTextLayer({
    mimeType: asset.mime_type,
    fileName: asset.file_name,
    bytes,
  });
  let contentText = extracted.text;
  let contentStatus = extracted.status;
  if (contentStatus === 'pending_ocr') {
    const ocr = runLocalOcr({
      bytes,
      mimeType: asset.mime_type,
      fileName: asset.file_name,
      contentStatus,
    });
    if (ocr.ok) {
      contentText = ocr.text;
      contentStatus = 'extracted';
    }
  }
  if (!(await touchArchiveLease(job))) return 'skipped';
  await reprojectSmartArchiveMetadata({
    organizationId: job.organization_id,
    sourceKind: job.source_kind,
    recordId: job.record_id,
  }).catch(() => undefined);
  if (!(await applyArchiveProjection(job, { contentText, contentStatus, sha }))) {
    return 'skipped';
  }
  await finishJob(
    job,
    contentStatus === 'failed' ? 'failed' : 'done',
    contentStatus === 'pending_ocr' ? { errorCode: 'ocr_unavailable' } : undefined,
  );
  return 'processed';
}

const INDEX_ORG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function rpcIndexBatch(organizationId: string, jobKind: 'reproject_metadata' | 'extract_text', limit: number): Promise<number | null> {
  const { data, error } = await supabaseAdmin.rpc('smart_archive_enqueue_index_batch', {
    p_organization_id: organizationId,
    p_job_kind: jobKind,
    p_limit: limit,
  });
  if (error) {
    if (isMissingRelation(error)) return null;
    throw new Error('Smart Archive index enqueue failed');
  }
  return Number(data ?? 0);
}

async function enqueueCleanExtractFallback(organizationId: string, limit: number): Promise<number> {
  let queued = 0;
  const hub = await supabaseAdmin
    .from('document_versions')
    .select('id, document_id, file_asset_id, file_assets!inner(scan_status), documents!inner(organization_id)')
    .eq('documents.organization_id', organizationId)
    .eq('file_assets.scan_status', 'clean')
    .not('file_asset_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  for (const row of (hub.data ?? []) as Array<{ id: string; document_id: string; file_asset_id: string | null }>) {
    await enqueueSmartArchiveJob({
      organizationId,
      sourceKind: 'hub',
      recordId: row.document_id,
      versionId: row.id,
      fileAssetId: row.file_asset_id,
      jobKind: 'extract_text',
    });
    queued += 1;
  }
  const workspace = await supabaseAdmin
    .from('client_documents')
    .select('id, file_asset_id, file_assets!inner(scan_status)')
    .eq('organization_id', organizationId)
    .eq('file_assets.scan_status', 'clean')
    .not('file_asset_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  for (const row of (workspace.data ?? []) as Array<{ id: string; file_asset_id: string | null }>) {
    await enqueueSmartArchiveJob({
      organizationId,
      sourceKind: 'workspace',
      recordId: row.id,
      fileAssetId: row.file_asset_id,
      jobKind: 'extract_text',
    });
    queued += 1;
  }
  return queued;
}

async function enqueueReprojectFallback(organizationId: string, limit: number): Promise<number> {
  let queued = 0;
  const hub = await supabaseAdmin
    .from('documents')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('is_archived', false)
    .order('created_at', { ascending: true })
    .limit(limit);
  for (const row of (hub.data ?? []) as Array<{ id: string }>) {
    await enqueueSmartArchiveJob({
      organizationId,
      sourceKind: 'hub',
      recordId: row.id,
      jobKind: 'reproject_metadata',
    });
    queued += 1;
  }
  const workspace = await supabaseAdmin
    .from('client_documents')
    .select('id')
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  for (const row of (workspace.data ?? []) as Array<{ id: string }>) {
    await enqueueSmartArchiveJob({
      organizationId,
      sourceKind: 'workspace',
      recordId: row.id,
      jobKind: 'reproject_metadata',
    });
    queued += 1;
  }
  return queued;
}

/**
 * Protected index command for an existing office archive.
 * Metadata reproject does not read binaries. extract_text is queued only for scan_status=clean.
 */
export async function runSmartArchiveIndexCommand(input: {
  organizationId: string;
  apply: boolean;
  kind?: 'reproject' | 'extract' | 'both';
  limit?: number;
}): Promise<{ applied: boolean; reproject_queued: number; extract_queued: number }> {
  const organizationId = String(input.organizationId ?? '').trim();
  if (!INDEX_ORG_RE.test(organizationId)) throw badRequest('organization_id is required');
  const kind = input.kind === 'reproject' || input.kind === 'extract' ? input.kind : 'both';
  const limit = Math.min(Math.max(Number(input.limit ?? 40) || 40, 1), 200);
  if (!input.apply) {
    return { applied: false, reproject_queued: 0, extract_queued: 0 };
  }
  let reprojectQueued = 0;
  let extractQueued = 0;
  if (kind === 'reproject' || kind === 'both') {
    const rpc = await rpcIndexBatch(organizationId, 'reproject_metadata', limit);
    reprojectQueued = rpc ?? (await enqueueReprojectFallback(organizationId, limit));
  }
  if (kind === 'extract' || kind === 'both') {
    const rpc = await rpcIndexBatch(organizationId, 'extract_text', limit);
    extractQueued = rpc ?? (await enqueueCleanExtractFallback(organizationId, limit));
  }
  return { applied: true, reproject_queued: reprojectQueued, extract_queued: extractQueued };
}

/** Idempotent enqueue for already-stored versions. Does not copy binaries. Extract only for clean scans. */
export async function enqueueSmartArchiveBackfill(input: {
  organizationId: string;
  limit?: number;
}): Promise<{ queued: number }> {
  const result = await runSmartArchiveIndexCommand({
    organizationId: input.organizationId,
    apply: true,
    kind: 'both',
    limit: input.limit,
  });
  return { queued: result.reproject_queued + result.extract_queued };
}

let archiveClaimDisabled = false;

export async function processSmartArchiveJobs(nowMs = Date.now()): Promise<{ processed: number; skipped: number; dead: number }> {
  void nowMs;
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  if (archiveClaimDisabled) return { processed, skipped, dead };
  const seenOrgs = new Set<string>();
  for (let i = 0; i < FAIR_BATCH; i += 1) {
    const claimed = await supabaseAdmin.rpc('document_smart_archive_claim_job', {
      p_lock_ms: 120000,
      p_exclude_orgs: [...seenOrgs],
      p_max_attempts: MAX_ATTEMPTS,
    });
    if (claimed.error) {
      if (isMissingRelation(claimed.error)) {
        archiveClaimDisabled = true;
        return { processed, skipped, dead };
      }
      break;
    }
    const row = Array.isArray(claimed.data) ? claimed.data[0] : claimed.data;
    if (!row) break;
    const job = row as ClaimedJob;
    seenOrgs.add(job.organization_id);
    if (job.job_kind === 'reproject_metadata') {
      try {
        if (!(await touchArchiveLease(job))) {
          skipped += 1;
          continue;
        }
        await reprojectSmartArchiveMetadata({
          organizationId: job.organization_id,
          sourceKind: job.source_kind,
          recordId: job.record_id,
        });
        if (!(await touchArchiveLease(job))) {
          skipped += 1;
          continue;
        }
        await finishJob(job, 'done');
        processed += 1;
      } catch {
        await finishJob(job, job.attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', { errorCode: 'reproject_failed' });
        skipped += 1;
      }
      continue;
    }
    if (job.job_kind !== 'extract_text') {
      await finishJob(job, 'skipped', { errorCode: 'ocr_deferred_infrastructure' });
      skipped += 1;
      continue;
    }
    const result = await processExtractJob(job);
    if (result === 'processed') processed += 1;
    else if (result === 'dead') dead += 1;
    else skipped += 1;
  }
  return { processed, skipped, dead };
}
