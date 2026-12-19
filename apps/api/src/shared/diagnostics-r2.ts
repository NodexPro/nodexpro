import { createHash, createHmac } from 'node:crypto';
import { fetchWithDeadline } from './fetch-deadline.js';
import { DIAGNOSTIC_PROBE_DEADLINE_MS } from './resilience-deadlines.pure.js';

export type DiagnosticsR2Config = {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucket: string;
  prefix: string;
};

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function sha256Hex(buf: Uint8Array<ArrayBuffer> | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function encodeKey(key: string): string {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

const R2_HOST = /(?:\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/i;

export function normalizeDiagnosticsR2Endpoint(endpoint: string, bucket: string): string {
  const raw = endpoint.trim();
  if (!raw) return raw;
  const url = new URL(raw);
  const pathParts = url.pathname.split('/').filter(Boolean);
  if (pathParts[0] && pathParts[0] === bucket) {
    url.pathname = '/';
  }
  const bucketHost = `${bucket}.`;
  if (
    bucket &&
    url.hostname.toLowerCase().startsWith(bucketHost.toLowerCase()) &&
    R2_HOST.test(url.hostname.slice(bucket.length + 1))
  ) {
    url.hostname = url.hostname.slice(bucket.length + 1);
  }
  url.hash = '';
  url.search = '';
  return url.origin;
}

export function rewriteDiagnosticsR2EndpointToEu(endpoint: string): string {
  const url = new URL(endpoint.trim());
  if (/\.eu\.r2\.cloudflarestorage\.com$/i.test(url.hostname)) return url.origin;
  if (/\.r2\.cloudflarestorage\.com$/i.test(url.hostname)) {
    url.hostname = url.hostname.replace(/\.r2\.cloudflarestorage\.com$/i, '.eu.r2.cloudflarestorage.com');
  }
  return url.origin;
}

export function isR2JurisdictionMismatch(status: number, body: string): boolean {
  if (status < 400 || status >= 500) return false;
  return /eu\.r2\.cloudflarestorage|jurisdiction/i.test(body);
}

export function publicDiagnosticsR2Failure(input: {
  status?: number;
  body?: string;
  message?: string;
  euRetry?: boolean;
}): { status: number | null; reason: string; euRetry: boolean } {
  const body = String(input.body ?? '');
  const message = String(input.message ?? '');
  let reason = 'put_failed';
  if (input.status === 403) reason = 'forbidden';
  else if (input.status === 404) reason = 'not_found';
  else if (input.status === 401) reason = 'unauthorized';
  else if (isR2JurisdictionMismatch(input.status ?? 0, body)) reason = 'eu_jurisdiction_endpoint';
  else if (/deadline|timeout/i.test(message)) reason = 'timeout';
  const redacted = `${body} ${message}`.replace(/AKIA[A-Z0-9]{8,}|[A-Za-z0-9+/]{20,}={0,2}|Bearer\s+\S+/g, '[redacted]');
  if (reason === 'put_failed' && /signature|credential/i.test(redacted)) reason = 'signature';
  return { status: input.status ?? null, reason, euRetry: Boolean(input.euRetry) };
}

export function diagnosticsR2PutUrl(cfg: DiagnosticsR2Config, key: string): { url: string; host: string; canonicalUri: string } {
  const endpoint = normalizeDiagnosticsR2Endpoint(cfg.endpoint, cfg.bucket);
  const parsed = new URL(endpoint);
  const objectKey = `${cfg.prefix}/${key}`.replace(/\/+/g, '/');
  const canonicalUri = `/${cfg.bucket}/${encodeKey(objectKey)}`;
  return { url: `${parsed.origin}${canonicalUri}`, host: parsed.host, canonicalUri };
}

export function parseDiagnosticsR2Config(env: NodeJS.ProcessEnv): DiagnosticsR2Config | { unavailable: string } {
  const accessKeyId = String(env.DIAGNOSTICS_R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = String(env.DIAGNOSTICS_R2_SECRET_ACCESS_KEY ?? '').trim();
  const endpointRaw = String(env.DIAGNOSTICS_R2_ENDPOINT ?? '').trim().replace(/\/$/, '');
  const bucket = String(env.DIAGNOSTICS_R2_BUCKET ?? '').trim();
  const prefix = String(env.DIAGNOSTICS_R2_PREFIX ?? 'diagnostics').trim().replace(/^\/+|\/+$/g, '') || 'diagnostics';
  if (!accessKeyId || !secretAccessKey || !endpointRaw || !bucket) {
    return { unavailable: 'DIAGNOSTICS_R2_* is not configured' };
  }
  if (bucket === 'nodexpro-backups' || bucket.toLowerCase().includes('backup')) {
    return { unavailable: 'diagnostics R2 bucket must be isolated from backups' };
  }
  const backupKey = String(env.R2_ACCESS_KEY_ID ?? '').trim();
  if (backupKey && accessKeyId === backupKey) {
    return { unavailable: 'diagnostics R2 credentials must not reuse backup keys' };
  }
  let endpoint: string;
  try {
    endpoint = normalizeDiagnosticsR2Endpoint(endpointRaw, bucket);
    const host = new URL(endpoint).hostname;
    if (!/\.r2\.cloudflarestorage\.com$/i.test(host) && !/127\.0\.0\.1|localhost/i.test(host)) {
      return { unavailable: 'diagnostics R2 endpoint is not Cloudflare R2 S3 API' };
    }
  } catch {
    return { unavailable: 'diagnostics R2 endpoint is invalid' };
  }
  return { accessKeyId, secretAccessKey, endpoint, bucket, prefix };
}

function signRequest(
  cfg: DiagnosticsR2Config,
  method: 'PUT' | 'GET',
  target: { url: string; host: string; canonicalUri: string },
  payload: Uint8Array<ArrayBuffer>,
) {
  const region = 'auto';
  const service = 's3';
  const now = new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const amz = iso;
  const date = iso.slice(0, 8);
  const payloadHash = sha256Hex(payload);
  const canonicalHeaders = `host:${target.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amz}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = `${method}\n${target.canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amz}\n${credentialScope}\n${sha256Hex(canonical)}`;
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, date);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    authorization,
    amz,
    payloadHash,
  };
}

async function putOnce(cfg: DiagnosticsR2Config, target: { url: string; host: string; canonicalUri: string }, payload: Uint8Array<ArrayBuffer>): Promise<{ ok: boolean; status: number; body: string }> {
  const signed = signRequest(cfg, 'PUT', target, payload);
  const res = await fetchWithDeadline(
    target.url,
    {
      method: 'PUT',
      headers: {
        'x-amz-content-sha256': signed.payloadHash,
        'x-amz-date': signed.amz,
        Authorization: signed.authorization,
      },
      body: payload,
    },
    DIAGNOSTIC_PROBE_DEADLINE_MS,
  );
  const body = await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, body };
}

export async function putDiagnosticsObject(
  cfg: DiagnosticsR2Config,
  key: string,
  body: string,
): Promise<void> {
  const payload: Uint8Array<ArrayBuffer> = new TextEncoder().encode(body);
  const first = diagnosticsR2PutUrl(cfg, key);
  const attempt = await putOnce(cfg, first, payload);
  if (attempt.ok) return;
  if (isR2JurisdictionMismatch(attempt.status, attempt.body)) {
    const euCfg = { ...cfg, endpoint: rewriteDiagnosticsR2EndpointToEu(cfg.endpoint) };
    if (euCfg.endpoint !== cfg.endpoint) {
      const second = diagnosticsR2PutUrl(euCfg, key);
      const retry = await putOnce(euCfg, second, payload);
      if (retry.ok) return;
      const publicFail = publicDiagnosticsR2Failure({
        status: retry.status,
        body: retry.body,
        euRetry: true,
      });
      throw new Error(`diagnostics R2 PUT failed: ${publicFail.status} ${publicFail.reason}`);
    }
  }
  const publicFail = publicDiagnosticsR2Failure({ status: attempt.status, body: attempt.body });
  throw new Error(`diagnostics R2 PUT failed: ${publicFail.status} ${publicFail.reason}`);
}

export async function getDiagnosticsObject(cfg: DiagnosticsR2Config, key: string): Promise<string | null> {
  const empty = new Uint8Array();
  const first = diagnosticsR2PutUrl(cfg, key);
  const signed = signRequest(cfg, 'GET', first, empty);
  const res = await fetchWithDeadline(
    first.url,
    {
      method: 'GET',
      headers: {
        'x-amz-content-sha256': signed.payloadHash,
        'x-amz-date': signed.amz,
        Authorization: signed.authorization,
      },
    },
    DIAGNOSTIC_PROBE_DEADLINE_MS,
  );
  if (res.status === 404) return null;
  if (res.ok) return res.text();
  if (isR2JurisdictionMismatch(res.status, await res.clone().text().catch(() => ''))) {
    const euCfg = { ...cfg, endpoint: rewriteDiagnosticsR2EndpointToEu(cfg.endpoint) };
    const second = diagnosticsR2PutUrl(euCfg, key);
    const retrySigned = signRequest(euCfg, 'GET', second, empty);
    const retry = await fetchWithDeadline(
      second.url,
      {
        method: 'GET',
        headers: {
          'x-amz-content-sha256': retrySigned.payloadHash,
          'x-amz-date': retrySigned.amz,
          Authorization: retrySigned.authorization,
        },
      },
      DIAGNOSTIC_PROBE_DEADLINE_MS,
    );
    if (retry.status === 404) return null;
    if (retry.ok) return retry.text();
  }
  return null;
}
