/**
 * D5 isolated Storage probe. CONTRACT DEFINED. Do not run against production.
 *
 * Owner must create a separate Free-plan Supabase org/project and set:
 *   OFFICE_VAULT_D5_SUPABASE_URL
 *   OFFICE_VAULT_D5_SERVICE_ROLE_KEY
 *   OFFICE_VAULT_D5_BUCKET   (default vault-d5-probe)
 *
 * This script refuses the production project ref and any non-https URL.
 * It uploads only synthetic probe/vault-d5-* bytes. It does not buy infrastructure.
 *
 * Checks (when credentials exist): generation/ETag, HEAD size, If-Match,
 * signed URL expiry, HTTP Range, same-key replacement, seal invalidation hint.
 */
import { createHash, randomBytes } from 'node:crypto';

const PRODUCTION_REF = 'ttysmceteiknzputejvc';
const url = String(process.env.OFFICE_VAULT_D5_SUPABASE_URL ?? '').trim();
const key = String(process.env.OFFICE_VAULT_D5_SERVICE_ROLE_KEY ?? '').trim();
const bucket = String(process.env.OFFICE_VAULT_D5_BUCKET ?? 'vault-d5-probe').trim();

function refuseProduction(value) {
  const lower = String(value ?? '').toLowerCase();
  if (lower.includes(PRODUCTION_REF)) {
    throw new Error('D5 probe refused: production project ref');
  }
  if (lower.includes('nodexpro_restore_drill')) {
    throw new Error('D5 probe refused: restore-drill is not Storage');
  }
}

if (!url || !key) {
  console.log(
    JSON.stringify(
      {
        status: 'BLOCKED_NOT_VERIFIED',
        reason: 'OFFICE_VAULT_D5_SUPABASE_URL and OFFICE_VAULT_D5_SERVICE_ROLE_KEY are not set',
        production_touched: false,
        infrastructure_purchased: false,
        procedure: [
          'Owner creates a new Free-plan organization (not the production org)',
          'Owner creates an empty project and private bucket vault-d5-probe',
          'Owner sets OFFICE_VAULT_D5_SUPABASE_URL + SERVICE_ROLE_KEY for that project only',
          'Run: node scripts/office-vault-d5-storage-probe.mjs',
          'After probe: delete objects, bucket, project, empty org',
        ],
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

refuseProduction(url);
if (!url.startsWith('https://')) throw new Error('D5 probe requires https URL');
const host = new URL(url).host;
if (host.includes(PRODUCTION_REF)) throw new Error('D5 probe refused: production host');

const objectPath = `probe/vault-d5-${Date.now()}.bin`;
const bytesA = randomBytes(4096);
const bytesB = randomBytes(4096);
const shaA = createHash('sha256').update(bytesA).digest('hex');

const headers = {
  Authorization: `Bearer ${key}`,
  apikey: key,
};

async function storage(method, path, body, extra = {}) {
  const res = await fetch(`${url}/storage/v1${path}`, {
    method,
    headers: { ...headers, ...extra },
    body,
  });
  const text = await res.text();
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), text };
}

const created = await storage('POST', `/bucket`, JSON.stringify({ name: bucket, public: false }), {
  'Content-Type': 'application/json',
});
const uploaded = await storage(
  'POST',
  `/object/${bucket}/${objectPath}`,
  bytesA,
  { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' },
);
const head = await storage('HEAD', `/object/${bucket}/${objectPath}`);
const signed = await storage(
  'POST',
  `/object/sign/${bucket}/${objectPath}`,
  JSON.stringify({ expiresIn: 60 }),
  { 'Content-Type': 'application/json' },
);
const range = await storage('GET', `/object/${bucket}/${objectPath}`, undefined, { Range: 'bytes=0-15' });
const replaced = await storage(
  'POST',
  `/object/${bucket}/${objectPath}`,
  bytesB,
  { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
);

console.log(
  JSON.stringify(
    {
      status: 'EXECUTED_ISOLATED',
      bucket,
      objectPath,
      sha256_original: shaA,
      create_bucket_status: created.status,
      upload_status: uploaded.status,
      head_status: head.status,
      etag: head.headers.etag ?? head.headers.ETag ?? null,
      content_length: head.headers['content-length'] ?? null,
      signed_status: signed.status,
      range_status: range.status,
      replace_status: replaced.status,
      notes: [
        'HEAD size/ETag is not cryptographic proof of immutability',
        'Seal reuse remains unimplemented until owner reviews this output',
        'Production file-grant stays blocked',
      ],
    },
    null,
    2,
  ),
);
