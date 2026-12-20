import { supabaseAdmin } from '../../db/client.js';
import { scannerHeartbeatReady } from './client-secure-document-intake.pure.js';

function emptyFacts(lastCheckedAt: string) {
  return {
    observed: false,
    worker_available: false,
    clamd_ready: false,
    signatures_ok: false,
    signatures_version: null as string | null,
    signatures_built_at: null as string | null,
    last_success_scan_at: null as string | null,
    heartbeat_at: null as string | null,
    queue_depth: null as number | null,
    oldest_pending_at: null as string | null,
    failed_scans_24h: null as number | null,
    last_check_at: lastCheckedAt,
  };
}

export async function loadScannerHeartbeatReady(nowMs = Date.now()): Promise<boolean> {
  const status = await supabaseAdmin.rpc('client_secure_intake_scanner_status');
  if (status.error || !status.data || typeof status.data !== 'object') return false;
  const row = status.data as Record<string, unknown>;
  if (row.observed !== true) return false;
  return scannerHeartbeatReady({
    nowMs,
    heartbeatAt: row.heartbeat_at ? String(row.heartbeat_at) : null,
    workerAvailable: Boolean(row.worker_available),
    clamdReady: Boolean(row.clamd_ready),
    signaturesOk: Boolean(row.signatures_ok),
    signaturesBuiltAt: row.signatures_built_at ? String(row.signatures_built_at) : null,
  }).ready;
}

export async function loadScannerPlatformFacts(lastCheckedAt: string) {
  const status = await supabaseAdmin.rpc('client_secure_intake_scanner_status');
  if (status.error || !status.data || typeof status.data !== 'object') {
    return emptyFacts(lastCheckedAt);
  }
  const row = status.data as Record<string, unknown>;
  return {
    observed: row.observed === true,
    worker_available: Boolean(row.worker_available),
    clamd_ready: Boolean(row.clamd_ready),
    signatures_ok: Boolean(row.signatures_ok),
    signatures_version: row.signatures_version ? String(row.signatures_version) : null,
    signatures_built_at: row.signatures_built_at ? String(row.signatures_built_at) : null,
    last_success_scan_at: row.last_success_scan_at ? String(row.last_success_scan_at) : null,
    heartbeat_at: row.heartbeat_at ? String(row.heartbeat_at) : null,
    queue_depth: row.queue_depth == null ? null : Number(row.queue_depth),
    oldest_pending_at: row.oldest_pending_at ? String(row.oldest_pending_at) : null,
    failed_scans_24h: row.failed_scans_24h == null ? null : Number(row.failed_scans_24h),
    last_check_at: lastCheckedAt,
  };
}
