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

function sha256Hex(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function encodeKey(key: string): string {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

export function parseDiagnosticsR2Config(env: NodeJS.ProcessEnv): DiagnosticsR2Config | { unavailable: string } {
  const accessKeyId = String(env.DIAGNOSTICS_R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = String(env.DIAGNOSTICS_R2_SECRET_ACCESS_KEY ?? '').trim();
  const endpoint = String(env.DIAGNOSTICS_R2_ENDPOINT ?? '').trim().replace(/\/$/, '');
  const bucket = String(env.DIAGNOSTICS_R2_BUCKET ?? '').trim();
  const prefix = String(env.DIAGNOSTICS_R2_PREFIX ?? 'diagnostics').trim().replace(/^\/+|\/+$/g, '') || 'diagnostics';
  if (!accessKeyId || !secretAccessKey || !endpoint || !bucket) {
    return { unavailable: 'DIAGNOSTICS_R2_* is not configured' };
  }
  if (bucket === 'nodexpro-backups' || bucket.toLowerCase().includes('backup')) {
    return { unavailable: 'diagnostics R2 bucket must be isolated from backups' };
  }
  const backupKey = String(env.R2_ACCESS_KEY_ID ?? '').trim();
  if (backupKey && accessKeyId === backupKey) {
    return { unavailable: 'diagnostics R2 credentials must not reuse backup keys' };
  }
  return { accessKeyId, secretAccessKey, endpoint, bucket, prefix };
}

export async function putDiagnosticsObject(
  cfg: DiagnosticsR2Config,
  key: string,
  body: string,
): Promise<void> {
  const url = new URL(cfg.endpoint);
  const host = url.host;
  const region = 'auto';
  const service = 's3';
  const now = new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const amz = iso;
  const date = iso.slice(0, 8);
  const payload = Buffer.from(body);
  const payloadHash = sha256Hex(payload);
  const objectKey = `${cfg.prefix}/${key}`.replace(/\/+/g, '/');
  const canonicalUri = `/${cfg.bucket}/${encodeKey(objectKey)}`;
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amz}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = `PUT\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amz}\n${credentialScope}\n${sha256Hex(canonical)}`;
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, date);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const res = await fetchWithDeadline(
    `${cfg.endpoint}${canonicalUri}`,
    {
      method: 'PUT',
      headers: {
        host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amz,
        Authorization: authorization,
      },
      body: payload,
    },
    DIAGNOSTIC_PROBE_DEADLINE_MS,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`diagnostics R2 PUT failed: ${res.status} ${text.slice(0, 180)}`);
  }
}
