import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chooseDirectUploadBinaryStrategy,
  isDirectUploadUnavailable,
} from '../src/lib/document-direct-upload.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const helper = readFileSync(join(dir, '../src/lib/document-direct-upload.client.ts'), 'utf8');
const documents = readFileSync(join(dir, '../src/pages/Documents.tsx'), 'utf8');
const card = readFileSync(join(dir, '../src/pages/DocumentCard.tsx'), 'utf8');

test('direct upload falls back to legacy base64 only when the session API is unavailable', () => {
  assert.equal(isDirectUploadUnavailable({ code: 'DIRECT_UPLOAD_UNAVAILABLE' }), true);
  assert.equal(isDirectUploadUnavailable({ code: 'DIRECT_UPLOAD_DISABLED' }), true);
  assert.equal(isDirectUploadUnavailable({ code: 'DIRECT_UPLOAD_SCANNER_NOT_READY' }), true);
  assert.equal(isDirectUploadUnavailable({ code: 'FILE_TOO_LARGE' }), false);
  assert.equal(isDirectUploadUnavailable({ code: 'UPLOAD_FLOOD' }), false);
  assert.match(helper, /file_base64/);
  assert.match(helper, /orgDocumentsUpload/);
  assert.match(helper, /method: 'PUT'/);
  assert.match(helper, /x-signature/);
  assert.match(helper, /Tus-Resumable/);
  assert.match(helper, /tusHeadOffset|HEAD/);
  assert.doesNotMatch(helper, /localStorage|indexedDB|serviceWorker/i);
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: true,
      tusCompleted: false,
      hasResumeLocation: true,
      tokenExpired: false,
    }),
    'tus_resume',
  );
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: false,
      tusCompleted: false,
      hasResumeLocation: false,
      tokenExpired: false,
    }),
    'signed_put',
  );
  assert.match(documents, /uploadOrganizationDocumentFile/);
  assert.match(card, /restore_document_version|orgDocumentRestoreVersionCommand/);
  assert.match(card, /uploadOrganizationDocumentFile/);
  const ru = JSON.parse(readFileSync(join(dir, '../src/i18n/ru.json'), 'utf8')) as {
    documents?: { restore?: string; title?: string };
  };
  assert.equal(typeof ru.documents?.restore, 'string');
  assert.equal(typeof ru.documents?.title, 'string');
});
