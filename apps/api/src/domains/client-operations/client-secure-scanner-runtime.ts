/**
 * VPS scanner runtime. No Supabase client, no service_role, no JWT secret.
 * Talks only to the API gateway and local clamd.
 */
import { randomUUID } from 'node:crypto';
import { guardUploadContent } from '../../shared/file-content-guard.pure.js';
import {
  clamdEndpointFromEnv,
  clamdEndpointIsLocal,
  clamdInstream,
  clamdPing,
  clamdVersion,
} from '../../shared/clamd-scan.client.js';
import { sha256Hex } from '../documents/document-direct-upload.pure.js';
import {
  CLIENT_SECURE_CLAM_MAX_SCAN_TIME_MS,
  CLIENT_SECURE_INTAKE_ALLOWED_KINDS,
  CLIENT_SECURE_INTAKE_FAIR_BATCH,
  CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
  CLIENT_SECURE_SCANNER_IDENTITY,
  inspectIntakePdfPasswordProtection,
  intakeClamVerdictIsClean,
  intakeClamVerdictRejects,
  intakeScanAdapterMode,
  parseClamdVersionBuiltAt,
  syntheticFixtureScanVerdict,
} from './client-secure-document-intake.pure.js';
import { SCANNER_AUTHORIZATION_SCHEME } from './client-secure-scanner-auth.pure.js';

const KINDS = [...CLIENT_SECURE_INTAKE_ALLOWED_KINDS];

type ClaimedJob = {
  id: string;
  organization_id: string;
  file_name: string;
  declared_bytes: number;
  claimed_mime: string | null;
  processing_lease_token: string;
  download_url: string;
};

export type ScannerRuntimeEnv = {
  apiBaseUrl: string;
  scannerToken: string;
  nodeEnv: string;
  syntheticFlag: string | null;
  syntheticAllowlist: string;
  clamdSocket: string | null;
  clamdHost: string | null;
  clamdPort: number;
};

function authHeader(token: string): { Authorization: string } {
  return { Authorization: `${SCANNER_AUTHORIZATION_SCHEME} ${token}` };
}

async function gatewayJson(
  env: ScannerRuntimeEnv,
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const base = env.apiBaseUrl.replace(/\/+$/, '');
  const response = await fetch(`${base}/api/v1/internal/scanner${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeader(env.scannerToken) },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(`scanner_gateway_${response.status}`);
  }
  return json;
}

async function downloadClaimed(url: string, maxBytes: number): Promise<Buffer> {
  const response = await fetch(url, { method: 'GET', redirect: 'error' });
  if (!response.ok) throw new Error('download_failed');
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length <= 0 || buf.length > maxBytes) throw new Error('download_size');
  return buf;
}

export async function probeLocalClamd(env: ScannerRuntimeEnv): Promise<{
  ready: boolean;
  signaturesOk: boolean;
  version: string | null;
  builtAt: string | null;
}> {
  const endpoint = clamdEndpointFromEnv({
    socket: env.clamdSocket,
    host: env.clamdHost,
    port: env.clamdPort,
  });
  if (!endpoint || !clamdEndpointIsLocal(endpoint)) {
    return { ready: false, signaturesOk: false, version: null, builtAt: null };
  }
  const ready = await clamdPing(endpoint, 5_000);
  if (!ready) return { ready: false, signaturesOk: false, version: null, builtAt: null };
  const raw = await clamdVersion(endpoint, 5_000);
  const parsed = parseClamdVersionBuiltAt(raw ?? '', Date.now());
  const ageOk = Boolean(parsed.builtAt) && Date.now() - Date.parse(parsed.builtAt!) < 36 * 60 * 60 * 1000;
  return { ready: true, signaturesOk: ageOk, version: parsed.version || raw, builtAt: parsed.builtAt };
}

async function scanBytes(env: ScannerRuntimeEnv, buf: Buffer): Promise<'clean' | 'reject' | 'skip'> {
  const mode = intakeScanAdapterMode({ nodeEnv: env.nodeEnv, syntheticFlag: env.syntheticFlag });
  if (mode === 'synthetic') {
    const allow = env.syntheticAllowlist.split(',').map((item) => item.trim()).filter(Boolean);
    return syntheticFixtureScanVerdict(sha256Hex(buf), allow) === 'clean' ? 'clean' : 'skip';
  }
  const endpoint = clamdEndpointFromEnv({
    socket: env.clamdSocket,
    host: env.clamdHost,
    port: env.clamdPort,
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

export async function processScannerBatch(
  env: ScannerRuntimeEnv,
): Promise<{ processed: number; skipped: number; dead: number; lastSuccess: string | null; lastError: string | null }> {
  const seenOrgs: string[] = [];
  let processed = 0;
  let skipped = 0;
  let dead = 0;
  let lastSuccess: string | null = null;
  let lastError: string | null = null;
  for (let i = 0; i < CLIENT_SECURE_INTAKE_FAIR_BATCH; i += 1) {
    const claimed = await gatewayJson(env, '/claim', { exclude_orgs: seenOrgs });
    const job = claimed.job && typeof claimed.job === 'object' ? (claimed.job as ClaimedJob) : null;
    if (!job?.id) break;
    seenOrgs.push(job.organization_id);
    try {
      await gatewayJson(env, '/touch', {
        organization_id: job.organization_id,
        upload_id: job.id,
        lease: job.processing_lease_token,
      });
      const buf = await downloadClaimed(job.download_url, Math.min(CLIENT_SECURE_INTAKE_MAX_FILE_BYTES, Number(job.declared_bytes) || CLIENT_SECURE_INTAKE_MAX_FILE_BYTES));
      if (inspectIntakePdfPasswordProtection(buf)) {
        await gatewayJson(env, '/reject', {
          organization_id: job.organization_id,
          upload_id: job.id,
          lease: job.processing_lease_token,
        });
        dead += 1;
        lastError = 'encrypted_pdf';
        continue;
      }
      const guarded = guardUploadContent({
        buf,
        fileName: job.file_name,
        claimedMime: job.claimed_mime,
        maxBytes: CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
        allowedKinds: KINDS,
      });
      if (!guarded.ok) {
        await gatewayJson(env, '/reject', {
          organization_id: job.organization_id,
          upload_id: job.id,
          lease: job.processing_lease_token,
        });
        dead += 1;
        lastError = 'content_guard';
        continue;
      }
      const verdict = await scanBytes(env, buf);
      if (verdict === 'skip') {
        skipped += 1;
        lastError = 'scanner_unavailable';
        continue;
      }
      if (verdict === 'reject') {
        await gatewayJson(env, '/reject', {
          organization_id: job.organization_id,
          upload_id: job.id,
          lease: job.processing_lease_token,
        });
        dead += 1;
        lastError = 'scan_rejected';
        continue;
      }
      await gatewayJson(env, '/finalize', {
        verdict: 'clean',
        organization_id: job.organization_id,
        upload_id: job.id,
        lease: job.processing_lease_token,
        sha256: sha256Hex(buf),
        byte_size: buf.length,
        file_name: guarded.fileName,
        mime: guarded.mime,
      });
      processed += 1;
      lastSuccess = new Date().toISOString();
      lastError = null;
    } catch {
      skipped += 1;
      lastError = 'job_error';
    }
  }
  return { processed, skipped, dead, lastSuccess, lastError };
}

export async function reportScannerHeartbeat(
  env: ScannerRuntimeEnv,
  input: { lastSuccess: string | null; lastError: string | null; fencingToken: string },
): Promise<void> {
  const clamd = await probeLocalClamd(env);
  await gatewayJson(env, '/heartbeat', {
    identity: CLIENT_SECURE_SCANNER_IDENTITY,
    worker_available: true,
    clamd_ready: clamd.ready,
    signatures_ok: clamd.signaturesOk,
    signatures_version: clamd.version,
    signatures_built_at: clamd.builtAt,
    last_success_scan_at: input.lastSuccess,
    last_error_code: input.lastError,
    fencing_token: input.fencingToken,
  });
}

export function readScannerRuntimeEnv(source: NodeJS.ProcessEnv = process.env): ScannerRuntimeEnv | null {
  const apiBaseUrl = String(source.SCANNER_API_BASE_URL ?? '').replace(/\/+$/, '');
  const scannerToken = String(source.SCANNER_WORKER_TOKEN ?? '').trim();
  if (!/^https:\/\//i.test(apiBaseUrl) || scannerToken.length < 24) return null;
  return {
    apiBaseUrl,
    scannerToken,
    nodeEnv: String(source.NODE_ENV ?? ''),
    syntheticFlag: source.CLIENT_SECURE_INTAKE_SYNTHETIC_FIXTURES ?? null,
    syntheticAllowlist: String(source.CLIENT_SECURE_INTAKE_SYNTHETIC_SHA256 ?? ''),
    clamdSocket: source.CLAMD_SOCKET ?? null,
    clamdHost: source.CLAMD_HOST ?? null,
    clamdPort: Number.parseInt(source.CLAMD_PORT ?? '3310', 10),
  };
}

export function startScannerRuntimeLoop(env: ScannerRuntimeEnv): void {
  const fencingToken = randomUUID();
  let inFlight = false;
  let lastSuccess: string | null = null;
  let lastError: string | null = null;
  const tick = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const clamd = await probeLocalClamd(env);
      if (!clamd.ready || !clamd.signaturesOk) {
        lastError = clamd.ready ? 'signatures_stale' : 'clamd_unavailable';
      } else {
        const result = await processScannerBatch(env);
        if (result.lastSuccess) lastSuccess = result.lastSuccess;
        if (result.lastError) lastError = result.lastError;
      }
      await reportScannerHeartbeat(env, { lastSuccess, lastError, fencingToken });
    } catch {
      lastError = 'loop_error';
      await reportScannerHeartbeat(env, { lastSuccess, lastError, fencingToken }).catch(() => undefined);
    } finally {
      inFlight = false;
    }
  };
  void tick();
  setInterval(() => {
    void tick();
  }, 10_000).unref?.();
}
