/**
 * Smart Archive indexing jobs. Technical projection, not Work Engine.
 * Never logs extracted text, tax IDs, or query content.
 */

import { supabaseAdmin } from '../../db/client.js';
import { isFileAssetDownloadable } from '../../shared/document-malware-scan.pure.js';
import { documentScanRequired } from '../../shared/document-malware-scan.service.js';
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
};

function isMissingRelation(error: { message?: string } | null | undefined): boolean {
  return /schema cache|does not exist|Could not find the table|Could not find the function/i.test(String(error?.message ?? ''));
}

export async function enqueueSmartArchiveExtractJob(input: {
  organizationId: string;
  sourceKind: 'hub' | 'workspace';
  recordId: string;
  versionId?: string | null;
  fileAssetId?: string | null;
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc('smart_archive_enqueue_job', {
    p_organization_id: input.organizationId,
    p_source_kind: input.sourceKind,
    p_record_id: input.recordId,
    p_version_id: input.versionId ?? null,
    p_file_asset_id: input.fileAssetId ?? null,
    p_job_kind: 'extract_text',
  });
  if (error && !isMissingRelation(error)) {
    await supabaseAdmin.from('document_smart_archive_jobs').insert({
      organization_id: input.organizationId,
      source_kind: input.sourceKind,
      record_id: input.recordId,
      version_id: input.versionId ?? null,
      file_asset_id: input.fileAssetId ?? null,
      job_kind: 'extract_text',
      status: 'queued',
    }).then(() => undefined, () => undefined);
  }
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

async function finishJob(id: string, status: 'done' | 'failed' | 'skipped' | 'queued', extra?: { errorCode?: string; nextAttemptAt?: string }): Promise<void> {
  await supabaseAdmin
    .from('document_smart_archive_jobs')
    .update({
      status,
      last_error_code: extra?.errorCode ?? null,
      next_attempt_at: extra?.nextAttemptAt ?? new Date().toISOString(),
      claimed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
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
    await finishJob(job.id, 'skipped', { errorCode: 'missing_file' });
    return 'skipped';
  }
  const asset = await loadFileAsset(job.organization_id, job.file_asset_id);
  if (!asset) {
    await finishJob(job.id, 'skipped', { errorCode: 'missing_asset' });
    return 'skipped';
  }
  if (!isFileAssetDownloadable(asset.scan_status, documentScanRequired())) {
    await upsertContent({
      organizationId: job.organization_id,
      sourceKind: job.source_kind,
      recordId: job.record_id,
      versionId: job.version_id,
      contentText: '',
      contentStatus: 'skipped_unscanned',
      sha: job.content_sha256 ?? '',
    });
    await finishJob(job.id, 'skipped', { errorCode: 'unscanned' });
    return 'skipped';
  }
  const bucket = asset.storage_bucket || (job.source_kind === 'workspace' ? 'client-files' : 'document-files');
  const downloaded = await supabaseAdmin.storage.from(bucket).download(asset.storage_key);
  if (downloaded.error || !downloaded.data) {
    if (job.attempts >= MAX_ATTEMPTS) {
      await finishJob(job.id, 'failed', { errorCode: 'download_failed' });
      return 'dead';
    }
    await finishJob(job.id, 'queued', {
      errorCode: 'download_failed',
      nextAttemptAt: new Date(Date.now() + Math.min(15 * 60_000, 2 ** job.attempts * 15_000)).toISOString(),
    });
    return 'skipped';
  }
  const bytes = Buffer.from(await downloaded.data.arrayBuffer());
  const sha = sha256Hex(bytes);
  if (job.content_sha256 && job.content_sha256 === sha) {
    await finishJob(job.id, 'done');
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
  await reprojectSmartArchiveMetadata({
    organizationId: job.organization_id,
    sourceKind: job.source_kind,
    recordId: job.record_id,
  }).catch(() => undefined);
  await upsertContent({
    organizationId: job.organization_id,
    sourceKind: job.source_kind,
    recordId: job.record_id,
    versionId: job.version_id,
    contentText,
    contentStatus,
    sha,
  });
  await finishJob(
    job.id,
    contentStatus === 'failed' ? 'failed' : 'done',
    contentStatus === 'pending_ocr' ? { errorCode: 'ocr_unavailable' } : undefined,
  );
  return 'processed';
}

/** Idempotent enqueue for already-stored versions. Does not copy binaries. Do not run production backfill here. */
export async function enqueueSmartArchiveBackfill(input: {
  organizationId: string;
  limit?: number;
}): Promise<{ queued: number }> {
  const limit = Math.min(Math.max(Number(input.limit ?? 40) || 40, 1), 200);
  const { data, error } = await supabaseAdmin
    .from('document_versions')
    .select('id, document_id, file_asset_id, documents!inner(organization_id)')
    .eq('documents.organization_id', input.organizationId)
    .not('file_asset_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error || !data) return { queued: 0 };
  let queued = 0;
  for (const row of data as Array<{ id: string; document_id: string; file_asset_id: string | null }>) {
    await enqueueSmartArchiveExtractJob({
      organizationId: input.organizationId,
      sourceKind: 'hub',
      recordId: row.document_id,
      versionId: row.id,
      fileAssetId: row.file_asset_id,
    });
    queued += 1;
  }
  const workspace = await supabaseAdmin
    .from('client_documents')
    .select('id, file_asset_id')
    .eq('organization_id', input.organizationId)
    .not('file_asset_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  for (const row of (workspace.data ?? []) as Array<{ id: string; file_asset_id: string | null }>) {
    await enqueueSmartArchiveExtractJob({
      organizationId: input.organizationId,
      sourceKind: 'workspace',
      recordId: row.id,
      fileAssetId: row.file_asset_id,
    });
    queued += 1;
  }
  return { queued };
}

export async function processSmartArchiveJobs(nowMs = Date.now()): Promise<{ processed: number; skipped: number; dead: number }> {
  void nowMs;
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  const seenOrgs = new Set<string>();
  for (let i = 0; i < FAIR_BATCH; i += 1) {
    const claimed = await supabaseAdmin.rpc('document_smart_archive_claim_job', { p_lock_ms: 120000 });
    if (claimed.error) {
      if (isMissingRelation(claimed.error)) return { processed, skipped, dead };
      break;
    }
    const row = Array.isArray(claimed.data) ? claimed.data[0] : claimed.data;
    if (!row) break;
    const job = row as ClaimedJob;
    if (seenOrgs.has(job.organization_id)) {
      await finishJob(job.id, 'queued', { nextAttemptAt: new Date(Date.now() + 5_000).toISOString() });
      skipped += 1;
      continue;
    }
    seenOrgs.add(job.organization_id);
    if (job.job_kind === 'reproject_metadata') {
      try {
        await reprojectSmartArchiveMetadata({
          organizationId: job.organization_id,
          sourceKind: job.source_kind,
          recordId: job.record_id,
        });
        await finishJob(job.id, 'done');
        processed += 1;
      } catch {
        await finishJob(job.id, job.attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', { errorCode: 'reproject_failed' });
        skipped += 1;
      }
      continue;
    }
    if (job.job_kind !== 'extract_text') {
      await finishJob(job.id, 'skipped', { errorCode: 'ocr_deferred_infrastructure' });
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
