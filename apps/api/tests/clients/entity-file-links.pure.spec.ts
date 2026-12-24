import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newClientFileAttachNeedsUpload } from '../../src/domains/clients/entity-file-links.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('new client attachment without file_asset_id requires file bytes', () => {
  assert.deepEqual(newClientFileAttachNeedsUpload({ file_name: '0226.pdf' }), {
    ok: false,
    reason: 'file_base64_required',
  });
  assert.deepEqual(newClientFileAttachNeedsUpload({ file_name: '0226.pdf', file_base64: '' }), {
    ok: false,
    reason: 'file_base64_required',
  });
  assert.deepEqual(newClientFileAttachNeedsUpload({ file_base64: 'AAAA' }), {
    ok: false,
    reason: 'file_name_required',
  });
  assert.deepEqual(newClientFileAttachNeedsUpload({ file_name: '0226.pdf', file_base64: 'AAAA' }), { ok: true });
  assert.deepEqual(newClientFileAttachNeedsUpload({ file_asset_id: 'existing' }), { ok: true });
});

test('attachFileToClient refuses metadata-only insert and writes client-files bucket after upload', () => {
  const src = readFileSync(join(dir, '../../src/domains/clients/entity-file-links.service.ts'), 'utf8');
  assert.match(src, /newClientFileAttachNeedsUpload/);
  assert.match(src, /file_base64 is required when file_asset_id is not provided/);
  assert.match(src, /storage_bucket:\s*BUCKET_CLIENT_FILES/);
  const fn = src.slice(src.indexOf('export async function attachFileToClient'));
  const elseFn = fn.slice(fn.indexOf('} else {'));
  const uploadAt = elseFn.indexOf('.upload(storageKey');
  const insertAt = elseFn.indexOf(".from('file_assets')");
  assert.ok(uploadAt > 0 && insertAt > uploadAt, 'upload must precede file_assets insert');
});

test('removeFileFromClient still deletes only the link and preserves file_asset', () => {
  const src = readFileSync(join(dir, '../../src/domains/clients/entity-file-links.service.ts'), 'utf8');
  const fn = src.slice(src.indexOf('export async function removeFileFromClient'));
  assert.match(fn, /\.from\('entity_file_links'\)/);
  assert.match(fn, /\.delete\(\)/);
  assert.doesNotMatch(fn, /\.from\('file_assets'\)/);
  assert.match(fn, /CLIENT_FILE_LINK_REMOVED/);
});
