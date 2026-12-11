import { createHash, createHmac } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { assertR2Endpoint } from './core/profiles.mjs';

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function amzDate(now) {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amz: iso, date: iso.slice(0, 8) };
}

function encodeKey(key) {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

export function createR2Client(env = process.env) {
  const mode = String(env.BACKUP_R2_MODE ?? 's3').trim().toLowerCase();
  if (mode === 'fs') {
    const root = String(env.BACKUP_R2_FS_ROOT ?? '').trim();
    if (!root) throw new Error('BACKUP_R2_FS_ROOT is required for fs mode.');
    return createFsR2(root, String(env.R2_BUCKET ?? 'nodexpro-backups'));
  }
  const accessKeyId = String(env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const endpoint = String(env.R2_ENDPOINT ?? '').trim().replace(/\/$/, '');
  const bucket = String(env.R2_BUCKET ?? 'nodexpro-backups').trim();
  if (!accessKeyId || !secretAccessKey || !endpoint) {
    throw new Error('R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_ENDPOINT are required.');
  }
  assertR2Endpoint(endpoint, bucket);
  return createS3R2({ accessKeyId, secretAccessKey, endpoint, bucket });
}

function createFsR2(root, bucket) {
  const base = join(root, bucket);
  return {
    kind: 'fs',
    bucket,
    async putObject(key, body) {
      const path = join(base, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    },
    async getObject(key) {
      return readFile(join(base, key));
    },
    async headObject(key) {
      const info = await stat(join(base, key));
      return { contentLength: info.size };
    },
    async objectExists(key) {
      try {
        await stat(join(base, key));
        return true;
      } catch {
        return false;
      }
    },
  };
}

function createS3R2({ accessKeyId, secretAccessKey, endpoint, bucket }) {
  const url = new URL(endpoint);
  const host = url.host;
  const region = 'auto';
  const service = 's3';

  async function request(method, key, body) {
    const now = new Date();
    const { amz, date } = amzDate(now);
    const payload = body ? Buffer.from(body) : Buffer.alloc(0);
    const payloadHash = sha256Hex(payload);
    const canonicalUri = `/${bucket}/${encodeKey(key)}`;
    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amz}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonical = `${method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
    const canonicalHash = sha256Hex(canonical);
    const credentialScope = `${date}/${region}/${service}/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amz}\n${credentialScope}\n${canonicalHash}`;
    const kDate = hmac(`AWS4${secretAccessKey}`, date);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, service);
    const kSigning = hmac(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    const res = await fetch(`${endpoint}${canonicalUri}`, {
      method,
      headers: {
        host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amz,
        Authorization: authorization,
      },
      body: method === 'GET' || method === 'HEAD' ? undefined : payload,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`R2 ${method} ${key} failed: ${res.status}`);
    }
    return res;
  }

  return {
    kind: 's3',
    bucket,
    async putObject(key, body) {
      await request('PUT', key, body);
    },
    async getObject(key) {
      const res = await request('GET', key);
      return Buffer.from(await res.arrayBuffer());
    },
    async headObject(key) {
      const res = await request('HEAD', key);
      return { contentLength: Number(res.headers.get('content-length') ?? 0) };
    },
    async objectExists(key) {
      try {
        await request('HEAD', key);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export async function uniqueObjectKey(client, key) {
  if (!(await client.objectExists(key))) return key;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dot = key.lastIndexOf('.');
  if (dot <= 0) return `${key}.${stamp}`;
  return `${key.slice(0, dot)}_${stamp}${key.slice(dot)}`;
}

export async function putAndVerify(client, key, body, verifyFn) {
  await client.putObject(key, body);
  const downloaded = await client.getObject(key);
  if (downloaded.length !== body.length) {
    throw new Error(`R2 integrity failed for ${key}: length mismatch`);
  }
  if (!downloaded.equals(body)) {
    throw new Error(`R2 integrity failed for ${key}: bytes mismatch`);
  }
  if (verifyFn && !verifyFn(downloaded)) {
    throw new Error(`R2 integrity failed for ${key}: HMAC mismatch`);
  }
  return { key, bytes: downloaded.length };
}
