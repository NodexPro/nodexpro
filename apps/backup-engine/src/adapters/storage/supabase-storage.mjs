import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeEtag } from '../../core/consistency.mjs';
import { DEFAULT_STORAGE_BUCKETS, PRODUCTION_REF } from '../../core/constants.mjs';

export async function listStorageBuckets(base, headers) {
  const res = await fetch(`${base}/storage/v1/bucket`, { headers });
  if (!res.ok) return { ok: false, names: [], error: `bucket_list_${res.status}` };
  const body = await res.json();
  const items = Array.isArray(body) ? body : [];
  const names = items.map((item) => String(item?.name || '').trim()).filter(Boolean);
  return { ok: true, names };
}

function uniqueNames(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const name of list || []) {
      const trimmed = String(name || '').trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export async function copyProductionStorage(workDir, env, options = {}) {
  const url = String(env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '');
  if (!url.includes(PRODUCTION_REF) || !key) throw new Error('Storage credentials not resolved for production.');
  const destRoot = join(workDir, 'storage-objects');
  await mkdir(destRoot, { recursive: true });
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  const listed = await listStorageBuckets(url, headers);
  const envBuckets = String(env.BACKUP_STORAGE_BUCKETS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const dbBuckets = String(options.dbBucketNames ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const buckets = uniqueNames([
    listed.ok ? listed.names : [],
    dbBuckets,
    envBuckets,
    listed.ok || dbBuckets.length || envBuckets.length ? [] : DEFAULT_STORAGE_BUCKETS,
  ]);
  const discovery = {
    api_list_ok: listed.ok,
    api_list_failed: !listed.ok,
    api_buckets: listed.names,
    db_buckets: dbBuckets,
    copied_buckets: buckets,
  };
  const result = {};
  let files = 0;
  const objects = [];
  for (const bucket of buckets) {
    const copied = await copyBucket(url, headers, bucket, join(destRoot, bucket), '');
    result[bucket] = copied;
    files += copied.files;
    objects.push(...(copied.objects || []));
  }
  return { result, files, objects, discovery };
}

async function copyBucket(base, headers, bucket, localDir, prefix) {
  await mkdir(localDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  let skipped = 0;
  const objects = [];
  let offset = 0;
  while (true) {
    const res = await fetch(`${base}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) return { exit_code: 1, files: 0, bytes: 0, skipped: 0, objects: [] };
    const page = await res.json();
    const items = Array.isArray(page) ? page : [];
    if (items.length === 0) break;
    for (const item of items) {
      if (!item?.name) continue;
      const child = prefix ? `${prefix}${item.name}` : item.name;
      if (item.id == null) {
        const sub = await copyBucket(base, headers, bucket, join(localDir, item.name), `${child}/`);
        files += sub.files;
        bytes += sub.bytes;
        skipped += sub.skipped || 0;
        objects.push(...(sub.objects || []));
      } else {
        const encoded = child.split('/').map(encodeURIComponent).join('/');
        const fileRes = await fetch(`${base}/storage/v1/object/${bucket}/${encoded}`, { headers });
        if (!fileRes.ok) {
          skipped += 1;
          objects.push({
            bucket,
            name: child,
            id: item.id ? String(item.id) : '',
            skipped: true,
            bytes: 0,
            sha256: '',
            etag: '',
          });
          continue;
        }
        const buf = Buffer.from(await fileRes.arrayBuffer());
        await writeFile(join(localDir, item.name), buf);
        files += 1;
        bytes += buf.length;
        objects.push({
          bucket,
          name: child,
          id: item.id ? String(item.id) : '',
          skipped: false,
          bytes: buf.length,
          sha256: createHash('sha256').update(buf).digest('hex'),
          etag: normalizeEtag(fileRes.headers.get('etag') || item.metadata?.eTag || item.metadata?.etag || ''),
        });
      }
    }
    offset += items.length;
    if (items.length < 100) break;
  }
  return { exit_code: 0, files, bytes, skipped, objects };
}

export function countLocalStorageFiles(storageCopy) {
  return Object.values(storageCopy || {}).reduce((sum, row) => sum + Number(row.files || 0), 0);
}
