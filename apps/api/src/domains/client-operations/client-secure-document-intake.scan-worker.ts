/**
 * Independent intake malware scan worker. Reuses the document-processing worker loop,
 * lease/fencing RPCs, and fail-closed ClamAV adapter. Does not create a second workflow engine.
 */
import { supabaseAdmin } from '../../db/client.js';
import { config } from '../../config.js';
import { requireGuardedUpload } from '../../shared/file-content-guard.js';
import { scanUploadBufferFailClosed } from '../../shared/document-malware-scan.service.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { PLATFORM_EVENT_CLIENT_OPERATIONS_SECURE_DOCUMENT_RECEIVED } from '../../shared/platform-event-catalog.js';
import { persistPendingWorkEventForScheduler } from '../work-engine/work-engine.event-intake.service.js';
import { sha256Hex } from '../documents/document-direct-upload.pure.js';
import { leaseOwnershipHeld } from '../documents/document-processing-lease.pure.js';
import {
  CLIENT_SECURE_INTAKE_ALLOWED_KINDS,
  CLIENT_SECURE_INTAKE_FAIR_BATCH,
  CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
  CLIENT_SECURE_INTAKE_SCAN_LOCK_MS,
  CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS,
  inspectIntakePdfPasswordProtection,
  intakeKindToTabScope,
  intakeScanAdapterMode,
  intakeWorkPeriodKey,
  syntheticFixtureScanVerdict,
  tabScopeToIntakeKind,
} from './client-secure-document-intake.pure.js';

const BUCKET = 'client-files';
const INTAKE_KINDS = [...CLIENT_SECURE_INTAKE_ALLOWED_KINDS];

type ScanJob = {
  id: string;
  organization_id: string;
  intake_id: string;
  session_id: string;
  storage_bucket: string;
  storage_key: string;
  file_name: string;
  declared_bytes: number;
  claimed_mime: string | null;
  comment_text: string | null;
  status: string;
  processing_attempts: number;
  processing_lease_token: string;
};

function isMissingRpc(error: { message?: string; code?: string } | null | undefined): boolean {
  return /schema cache|Could not find the function|PGRST202/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
}

async function claimNext(excludeOrgs: string[]): Promise<ScanJob | null> {
  const claimed = await supabaseAdmin.rpc('client_secure_intake_claim_next_scan', {
    p_lock_ms: CLIENT_SECURE_INTAKE_SCAN_LOCK_MS,
    p_max_attempts: CLIENT_SECURE_INTAKE_SCAN_MAX_ATTEMPTS,
    p_exclude_orgs: excludeOrgs,
  });
  if (claimed.error) {
    if (isMissingRpc(claimed.error)) return null;
    return null;
  }
  const row = claimed.data && typeof claimed.data === 'object' ? (claimed.data as ScanJob) : null;
  return row?.id ? row : null;
}

async function touchLease(job: ScanJob): Promise<boolean> {
  const touched = await supabaseAdmin.rpc('client_secure_intake_touch_scan_lease', {
    p_organization_id: job.organization_id,
    p_upload_id: job.id,
    p_lease: job.processing_lease_token,
  });
  if (touched.error) return false;
  return touched.data === true;
}

async function rejectJob(job: ScanJob, storageKey: string): Promise<void> {
  await supabaseAdmin.rpc('client_secure_intake_release_upload', {
    p_organization_id: job.organization_id,
    p_upload_id: job.id,
    p_status: 'rejected',
  });
  await supabaseAdmin.storage.from(job.storage_bucket || BUCKET).remove([storageKey]).catch(() => undefined);
}

async function accessStillValid(job: ScanJob): Promise<boolean> {
  const [{ data: intake }, { data: session }] = await Promise.all([
    supabaseAdmin
      .from('client_secure_document_intakes')
      .select('id, status, organization_id, client_id, tab_scope, tax_year, capital_instance_id')
      .eq('id', job.intake_id)
      .eq('organization_id', job.organization_id)
      .maybeSingle(),
    supabaseAdmin
      .from('client_secure_document_intake_sessions')
      .select('id, status, expires_at, link_id')
      .eq('id', job.session_id)
      .eq('organization_id', job.organization_id)
      .maybeSingle(),
  ]);
  if (!intake || String((intake as { status: string }).status) !== 'open') return false;
  if (!session || String((session as { status: string }).status) !== 'active') return false;
  if (Date.parse(String((session as { expires_at: string }).expires_at)) <= Date.now()) return false;
  const { data: link } = await supabaseAdmin
    .from('client_secure_document_intake_links')
    .select('status')
    .eq('id', String((session as { link_id: string }).link_id))
    .eq('organization_id', job.organization_id)
    .maybeSingle();
  return String((link as { status?: string } | null)?.status) === 'active';
}

async function scanBuffer(buf: Buffer): Promise<{ status: 'clean' } | { status: 'blocked' | 'unavailable' }> {
  const mode = intakeScanAdapterMode({
    nodeEnv: config.nodeEnv,
    syntheticFlag: process.env.CLIENT_SECURE_INTAKE_SYNTHETIC_FIXTURES,
  });
  if (mode === 'synthetic') {
    const allow = String(process.env.CLIENT_SECURE_INTAKE_SYNTHETIC_SHA256 ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const verdict = syntheticFixtureScanVerdict(sha256Hex(buf), allow);
    if (verdict !== 'clean') return { status: 'unavailable' };
    return { status: 'clean' };
  }
  try {
    const scan = await scanUploadBufferFailClosed(buf);
    if (scan.status !== 'clean') return { status: 'unavailable' };
    return { status: 'clean' };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/malware/i.test(message)) return { status: 'blocked' };
    return { status: 'unavailable' };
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
      emitted_by_id: null,
      payload: {
        tab_scope: intakeKindToTabScope(kind),
        tax_year: input.taxYear,
        capital_instance_id: input.capitalInstanceId,
      },
    },
  );
}

async function processOne(job: ScanJob): Promise<'processed' | 'skipped' | 'dead'> {
  if (!leaseOwnershipHeld({ callerLease: job.processing_lease_token, rowLease: job.processing_lease_token })) {
    return 'skipped';
  }
  if (!(await touchLease(job))) return 'skipped';
  if (!(await accessStillValid(job))) {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  const downloaded = await supabaseAdmin.storage.from(job.storage_bucket || BUCKET).download(job.storage_key);
  if (downloaded.error || !downloaded.data) return 'skipped';
  const buf = Buffer.from(await downloaded.data.arrayBuffer());
  if (buf.length <= 0 || buf.length > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES || buf.length > Number(job.declared_bytes)) {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  if (inspectIntakePdfPasswordProtection(buf)) {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  let guarded: { fileName: string; mime: string };
  try {
    guarded = await requireGuardedUpload({
      buf,
      fileName: job.file_name,
      claimedMime: job.claimed_mime,
      maxBytes: CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
      allowedKinds: INTAKE_KINDS,
      organizationId: job.organization_id,
      sourceIp: null,
    });
  } catch {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  if (!(await touchLease(job))) return 'skipped';
  const scanned = await scanBuffer(buf);
  if (scanned.status !== 'clean') {
    if (scanned.status === 'blocked') {
      await rejectJob(job, job.storage_key);
      return 'dead';
    }
    return 'skipped';
  }
  if (!(await accessStillValid(job))) {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  const digest = sha256Hex(buf);
  const { data: intake } = await supabaseAdmin
    .from('client_secure_document_intakes')
    .select('id, organization_id, client_id, tab_scope, tax_year, capital_instance_id')
    .eq('id', job.intake_id)
    .eq('organization_id', job.organization_id)
    .maybeSingle();
  if (!intake) {
    await rejectJob(job, job.storage_key);
    return 'dead';
  }
  const intakeRow = intake as {
    organization_id: string;
    client_id: string;
    tab_scope: string;
    tax_year: number | null;
    capital_instance_id: string | null;
  };
  let folderQuery = supabaseAdmin
    .from('client_secure_document_received_folders')
    .select('id')
    .eq('organization_id', job.organization_id)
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
        organization_id: job.organization_id,
        storage_provider: 'supabase',
        storage_key: job.storage_key,
        file_name: guarded.fileName,
        mime_type: guarded.mime,
        file_size: buf.length,
        uploaded_by: null,
        access_level: 'organization',
        scan_status: 'clean',
      })
      .select('id')
      .single();
    if (inserted.error || !inserted.data) return 'skipped';
    fileAssetId = String((inserted.data as { id: string }).id);
  }
  const finalized = await supabaseAdmin.rpc('client_secure_intake_finalize_upload', {
    p_organization_id: job.organization_id,
    p_upload_id: job.id,
    p_content_sha256: digest,
    p_file_asset_id: fileAssetId,
    p_byte_size: buf.length,
    p_original_name: guarded.fileName,
    p_duplicate: duplicate,
  });
  if (finalized.error) {
    if (/intake_closed|intake_link_revoked|intake_session_invalid/i.test(finalized.error.message)) {
      await rejectJob(job, job.storage_key);
      return 'dead';
    }
    return 'skipped';
  }
  const result = finalized.data as { duplicate?: boolean; received_file_id?: string | null; idempotent?: boolean };
  if (result?.idempotent) return 'processed';
  if (!result?.duplicate && result?.received_file_id) {
    await emitReceivedEvent({
      orgId: intakeRow.organization_id,
      clientId: intakeRow.client_id,
      tabScope: intakeRow.tab_scope,
      taxYear: intakeRow.tax_year,
      capitalInstanceId: intakeRow.capital_instance_id,
      receivedFileId: String(result.received_file_id),
    });
    await writeAudit({
      organizationId: job.organization_id,
      actorUserId: null,
      moduleCode: 'client-operations',
      entityType: 'client_secure_received_file',
      entityId: String(result.received_file_id),
      action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_FILE_ACCEPTED,
      payload: { client_id: intakeRow.client_id, file_asset_id: fileAssetId },
    });
  }
  return 'processed';
}

let intakeScanTimer: ReturnType<typeof setTimeout> | null = null;
let intakeScanInFlight = false;

export function startClientSecureIntakeScanWorker(): void {
  if (intakeScanTimer) return;
  const tick = async () => {
    if (!intakeScanInFlight) {
      intakeScanInFlight = true;
      try {
        await processClientSecureIntakeScanJobs();
      } catch {
        /* fail-closed: retry next tick */
      } finally {
        intakeScanInFlight = false;
      }
    }
    intakeScanTimer = setTimeout(() => {
      void tick();
    }, 2000);
    intakeScanTimer.unref?.();
  };
  void tick();
}

export async function processClientSecureIntakeScanJobs(): Promise<{ processed: number; skipped: number; dead: number }> {
  const seenOrgs: string[] = [];
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  for (let i = 0; i < CLIENT_SECURE_INTAKE_FAIR_BATCH; i += 1) {
    const job = await claimNext(seenOrgs);
    if (!job) break;
    seenOrgs.push(job.organization_id);
    const result = await processOne(job);
    if (result === 'processed') processed += 1;
    else if (result === 'dead') dead += 1;
    else skipped += 1;
  }
  return { processed, skipped, dead };
}
