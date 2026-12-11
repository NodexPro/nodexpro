import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRODUCTION_REF } from '../../core/constants.mjs';

export async function copyProductionStorage(workDir, env) {
  const url = String(env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '');
  if (!url.includes(PRODUCTION_REF) || !key) throw new Error('Storage credentials not resolved for production.');
  const destRoot = join(workDir, 'storage-objects');
  await mkdir(destRoot, { recursive: true });
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  const bucketsRaw = String(
    env.BACKUP_STORAGE_BUCKETS ?? 'client-files,document-files,organization-assets,income-documents',
  );
  const buckets = bucketsRaw.split(',').map((name) => name.trim()).filter(Boolean);
  const result = {};
  let files = 0;
  for (const bucket of buckets) {
    const copied = await copyBucket(url, headers, bucket, join(destRoot, bucket), '');
    result[bucket] = copied;
    files += copied.files;
  }
  return { result, files };
}

async function copyBucket(base, headers, bucket, localDir, prefix) {
  await mkdir(localDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  let offset = 0;
  while (true) {
    const res = await fetch(`${base}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) return { exit_code: 1, files: 0, bytes: 0 };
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
      } else {
        const encoded = child.split('/').map(encodeURIComponent).join('/');
        const fileRes = await fetch(`${base}/storage/v1/object/${bucket}/${encoded}`, { headers });
        if (!fileRes.ok) continue;
        const buf = Buffer.from(await fileRes.arrayBuffer());
        await writeFile(join(localDir, item.name), buf);
        files += 1;
        bytes += buf.length;
      }
    }
    offset += items.length;
    if (items.length < 100) break;
  }
  return { exit_code: 0, files, bytes };
}

export function countLocalStorageFiles(storageCopy) {
  return Object.values(storageCopy || {}).reduce((sum, row) => sum + Number(row.files || 0), 0);
}
