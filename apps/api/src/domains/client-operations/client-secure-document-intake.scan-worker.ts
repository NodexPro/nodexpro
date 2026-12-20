/**
 * In-API intake scan loop. Uses the scanner gateway (signed GET + finalize).
 * Does not claim jobs unless a local clamd or isolated synthetic fixture path is available.
 * The production VPS uses scanner-worker.ts and never imports this module.
 */
import { config } from '../../config.js';
import { guardUploadContent } from '../../shared/file-content-guard.pure.js';
import {
  clamdEndpointFromEnv,
  clamdEndpointIsLocal,
  clamdInstream,
} from '../../shared/clamd-scan.client.js';
import {
  CLIENT_SECURE_CLAM_MAX_SCAN_TIME_MS,
  CLIENT_SECURE_INTAKE_ALLOWED_KINDS,
  CLIENT_SECURE_INTAKE_FAIR_BATCH,
  CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
  inspectIntakePdfPasswordProtection,
  intakeClamVerdictIsClean,
  intakeClamVerdictRejects,
  intakeScanAdapterMode,
  syntheticFixtureScanVerdict,
} from './client-secure-document-intake.pure.js';
import {
  claimScannerJob,
  finalizeScannerJob,
  rejectScannerJob,
  sha256Hex,
  touchScannerLease,
  type ScannerClaimedJob,
} from './client-secure-scanner-gateway.service.js';

const KINDS = [...CLIENT_SECURE_INTAKE_ALLOWED_KINDS];

function localScannerConfigured(): boolean {
  const endpoint = clamdEndpointFromEnv({
    socket: config.documentScanner.clamdSocket,
    host: config.documentScanner.clamdHost,
    port: config.documentScanner.clamdPort,
  });
  return Boolean(endpoint && clamdEndpointIsLocal(endpoint));
}

function syntheticAllowed(): boolean {
  return intakeScanAdapterMode({
    nodeEnv: config.nodeEnv,
    syntheticFlag: process.env.CLIENT_SECURE_INTAKE_SYNTHETIC_FIXTURES,
  }) === 'synthetic';
}

async function scanBuffer(buf: Buffer): Promise<'clean' | 'reject' | 'skip'> {
  const mode = intakeScanAdapterMode({
    nodeEnv: config.nodeEnv,
    syntheticFlag: process.env.CLIENT_SECURE_INTAKE_SYNTHETIC_FIXTURES,
  });
  if (mode === 'synthetic') {
    const allow = String(process.env.CLIENT_SECURE_INTAKE_SYNTHETIC_SHA256 ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    return syntheticFixtureScanVerdict(sha256Hex(buf), allow) === 'clean' ? 'clean' : 'skip';
  }
  const endpoint = clamdEndpointFromEnv({
    socket: config.documentScanner.clamdSocket,
    host: config.documentScanner.clamdHost,
    port: config.documentScanner.clamdPort,
  });
  if (!endpoint || !clamdEndpointIsLocal(endpoint)) return 'skip';
  try {
    const scanned = await clamdInstream(endpoint, buf, CLIENT_SECURE_CLAM_MAX_SCAN_TIME_MS);
    if (intakeClamVerdictIsClean(scanned.verdict)) return 'clean';
    if (intakeClamVerdictRejects(scanned.verdict)) return 'reject';
    return 'skip';
  } catch {
    return 'skip';
  }
}

async function processOne(job: ScannerClaimedJob): Promise<'processed' | 'skipped' | 'dead'> {
  if (!(await touchScannerLease({ organizationId: job.organization_id, uploadId: job.id, lease: job.processing_lease_token }))) {
    return 'skipped';
  }
  let buf: Buffer;
  try {
    const downloaded = await fetch(job.download_url, { method: 'GET', redirect: 'error' });
    if (!downloaded.ok) return 'skipped';
    buf = Buffer.from(await downloaded.arrayBuffer());
  } catch {
    return 'skipped';
  }
  if (buf.length <= 0 || buf.length > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES || buf.length > Number(job.declared_bytes)) {
    await rejectScannerJob({ organizationId: job.organization_id, uploadId: job.id, lease: job.processing_lease_token });
    return 'dead';
  }
  if (inspectIntakePdfPasswordProtection(buf)) {
    await rejectScannerJob({ organizationId: job.organization_id, uploadId: job.id, lease: job.processing_lease_token });
    return 'dead';
  }
  const guarded = guardUploadContent({
    buf,
    fileName: job.file_name,
    claimedMime: job.claimed_mime,
    maxBytes: CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
    allowedKinds: KINDS,
  });
  if (!guarded.ok) {
    await rejectScannerJob({ organizationId: job.organization_id, uploadId: job.id, lease: job.processing_lease_token });
    return 'dead';
  }
  const scanned = await scanBuffer(buf);
  if (scanned === 'skip') return 'skipped';
  if (scanned === 'reject') {
    await rejectScannerJob({ organizationId: job.organization_id, uploadId: job.id, lease: job.processing_lease_token });
    return 'dead';
  }
  const finalized = await finalizeScannerJob({
    organizationId: job.organization_id,
    uploadId: job.id,
    lease: job.processing_lease_token,
    sha256: sha256Hex(buf),
    byteSize: buf.length,
    fileName: guarded.fileName,
    mime: guarded.mime,
  });
  if ('skipped' in finalized) return 'skipped';
  return 'processed';
}

let intakeScanTimer: ReturnType<typeof setTimeout> | null = null;
let intakeScanInFlight = false;

export function startClientSecureIntakeScanWorker(): void {
  if (intakeScanTimer) return;
  if (!localScannerConfigured() && !syntheticAllowed()) return;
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
  if (!localScannerConfigured() && !syntheticAllowed()) {
    return { processed: 0, skipped: 0, dead: 0 };
  }
  const seenOrgs: string[] = [];
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  for (let i = 0; i < CLIENT_SECURE_INTAKE_FAIR_BATCH; i += 1) {
    const job = await claimScannerJob(seenOrgs);
    if (!job) break;
    seenOrgs.push(job.organization_id);
    const result = await processOne(job);
    if (result === 'processed') processed += 1;
    else if (result === 'dead') dead += 1;
    else skipped += 1;
  }
  return { processed, skipped, dead };
}
