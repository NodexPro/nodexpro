/**
 * Backup consistency without long office locks.
 * PostgreSQL uses one REPEATABLE READ snapshot. Storage bytes are copied live
 * and compared to that snapshot catalog (id, path, updated_at, version, size, etag).
 * Dual object-count is never sufficient for COMPLETE.
 */
import { createHash } from 'node:crypto';

export function catalogFingerprint(rows) {
  const parts = (Array.isArray(rows) ? rows : [])
    .map((row) =>
      [
        row.bucket ?? '',
        row.name ?? '',
        row.id ?? '',
        row.updated_at ?? '',
        row.version ?? '',
        row.meta_size ?? '',
        row.meta_etag ?? '',
      ].join('\t'),
    )
    .sort();
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

export function copiedKey(row) {
  return `${row.bucket ?? ''}/${row.name ?? ''}`;
}

/** Unwrap one pair of surrounding quotes. Do not strip inner characters or map weak (W/) to strong. */
export function normalizeEtag(value) {
  const raw = String(value ?? '').trim();
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  return raw;
}

export function evaluateBackupConsistency(input = {}) {
  const snapshotId = String(input.snapshot_id ?? '').trim();
  const catalog = Array.isArray(input.snapshot_catalog) ? input.snapshot_catalog : [];
  const copied = Array.isArray(input.copied_files) ? input.copied_files : [];
  const refs = Array.isArray(input.document_refs) ? input.document_refs : [];
  const skipped = Number(input.skipped_downloads || 0);
  const snapshotFp = input.snapshot_fingerprint || catalogFingerprint(catalog);
  const liveFp = input.live_fingerprint || '';
  const snapshotOk = Boolean(snapshotId) && input.snapshot_error !== true;
  const copiedByKey = new Map(copied.map((row) => [copiedKey(row), row]));
  const catalogByKey = new Map(catalog.map((row) => [copiedKey(row), row]));

  const missingFiles = [];
  const extraFiles = [];
  const contentMismatches = [];
  for (const row of catalog) {
    const file = copiedByKey.get(copiedKey(row));
    if (!file || file.skipped) {
      missingFiles.push(copiedKey(row));
      continue;
    }
    if (row.meta_size && Number(row.meta_size) > 0 && Number(file.bytes) !== Number(row.meta_size)) {
      contentMismatches.push({ key: copiedKey(row), reason: 'size' });
    }
    if (row.meta_etag && file.etag && normalizeEtag(file.etag) !== normalizeEtag(row.meta_etag)) {
      contentMismatches.push({ key: copiedKey(row), reason: 'etag' });
    }
    if (row.id && file.id && String(file.id) !== String(row.id)) {
      contentMismatches.push({ key: copiedKey(row), reason: 'id' });
    }
  }
  for (const row of copied) {
    if (!catalogByKey.has(copiedKey(row))) extraFiles.push(copiedKey(row));
  }

  const missingRefs = [];
  for (const ref of refs) {
    const key = String(ref.key || '');
    if (!key) continue;
    const found = copied.some(
      (file) =>
        file.name === key ||
        String(file.name || '').endsWith(`/${key}`) ||
        copiedKey(file) === `${ref.bucket || file.bucket}/${key}`,
    );
    if (!found) missingRefs.push(key);
  }

  const catalogMatch = missingFiles.length === 0 && extraFiles.length === 0 && skipped === 0;
  const contentMatch = contentMismatches.length === 0;
  const liveMatch = Boolean(liveFp) && liveFp === snapshotFp;
  const refsMatch = missingRefs.length === 0 && input.document_refs_error !== true;
  const countOnly =
    Number(input.objects_before) === Number(input.copied_count) &&
    Number(input.objects_after) === Number(input.objects_before);
  const copyFailed = input.storage_copy_failed === true;
  const ok = Boolean(
    snapshotOk && catalogMatch && contentMatch && liveMatch && refsMatch && skipped === 0 && !copyFailed,
  );
  return {
    snapshot_ok: snapshotOk,
    snapshot_id: snapshotId || null,
    snapshot_fingerprint: snapshotFp,
    live_fingerprint: liveFp || null,
    catalog_match: catalogMatch,
    content_match: contentMatch,
    live_catalog_match: liveMatch,
    document_refs_match: refsMatch,
    missing_files: missingFiles,
    extra_files: extraFiles,
    content_mismatches: contentMismatches,
    missing_document_refs: missingRefs,
    skipped_downloads: skipped,
    content_mismatch_count: contentMismatches.length,
    missing_file_count: missingFiles.length,
    count_only_match: Boolean(countOnly),
    count_only_is_sufficient: false,
    ok,
  };
}

export const STORAGE_COLUMNS_SQL = `
select coalesce(string_agg(a.attname, ',' order by a.attname), '')
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'storage' and c.relname = 'objects' and a.attnum > 0 and not a.attisdropped
`;

export function storageCatalogSelectSql(columnsCsv) {
  const has = new Set(String(columnsCsv || '').split(',').map((name) => name.trim()).filter(Boolean));
  if (!has.has('id') && !has.has('bucket_id')) {
    throw new Error('storage.objects catalog columns unavailable');
  }
  const nameExpr = has.has('name') ? 'o.name' : `''`;
  const updatedExpr = has.has('updated_at') ? 'coalesce(o.updated_at::text, \'\')' : `''`;
  const versionExpr = has.has('version') ? 'coalesce(o.version::text, \'\')' : `''`;
  const sizeExpr = has.has('metadata') ? `coalesce(o.metadata->>'size', '')` : `''`;
  const etagExpr = has.has('metadata')
    ? `coalesce(nullif(o.metadata->>'eTag', ''), nullif(o.metadata->>'etag', ''), '')`
    : `''`;
  const bucketExpr = has.has('bucket_id') ? 'o.bucket_id::text' : `''`;
  const idExpr = has.has('id') ? 'o.id::text' : `''`;
  return `
select coalesce(json_agg(x order by x.bucket, x.name, x.id), '[]'::json)::text
from (
  select
    ${bucketExpr} as bucket,
    ${nameExpr} as name,
    ${idExpr} as id,
    ${updatedExpr} as updated_at,
    ${versionExpr} as version,
    ${sizeExpr} as meta_size,
    ${etagExpr} as meta_etag
  from storage.objects o
) x
`;
}

export const FILE_ASSET_COLUMNS_SQL = `
select coalesce(string_agg(a.attname, ',' order by a.attname), '')
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'file_assets' and a.attnum > 0 and not a.attisdropped
`;

export function fileAssetRefsSelectSql(columnsCsv) {
  const has = new Set(String(columnsCsv || '').split(',').map((name) => name.trim()).filter(Boolean));
  if (!has.has('storage_key')) {
    return `select '[]'`;
  }
  const bucketExpr = has.has('storage_bucket') ? `coalesce(storage_bucket, '')` : `''`;
  const sizeExpr = has.has('file_size') ? `coalesce(file_size, 0)` : `0`;
  return `
select coalesce(json_agg(json_build_object(
  'key', storage_key,
  'bucket', ${bucketExpr},
  'size', ${sizeExpr}
) order by storage_key), '[]'::json)::text
from public.file_assets
where storage_key is not null and storage_key <> ''
`;
}
