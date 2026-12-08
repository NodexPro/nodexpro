import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPdfTextLayer } from '../../src/domains/documents/document-text-extract.pure.js';
import {
  buildSmartArchiveSearchBlob,
  documentMatchesSmartArchiveQuery,
  highlightTitle,
  normalizeSmartArchiveText,
  parseSmartArchiveQuery,
  resolveSmartArchiveEmptyCode,
  resolveSmartArchiveScopeCode,
  scoreSmartArchiveMatch,
  smartArchiveEmptyLabel,
  smartArchiveScopeLabel,
  uniqueByDocumentKey,
} from '../../src/domains/documents/smart-archive.pure.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('Open AI, OpenAI, and openai match the same receipt body without using the filename', () => {
  const receipt = {
    clientName: 'Unrelated Client',
    legalName: null,
    taxId: '000000000',
    title: 'scan-file-8831.pdf',
    documentType: 'receipt',
    documentCode: null,
    folderName: 'general',
    periodKey: null,
    year: 2024,
    fileName: 'scan-file-8831.pdf',
    contentText: 'OpenAI Receipt\nManual purchase\nInvoice number 5TRYFDZS-0001',
  };
  for (const query of ['Open AI', 'OpenAI', 'openai', 'Receipt', '5TRYFDZS-0001', 'Manual purchase']) {
    assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery(query), receipt), true, query);
  }
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('OpenAI'), { ...receipt, contentText: 'Paid to Open AI' }), true);
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('OpenAI'), { ...receipt, contentText: null }), false);
  const parsed = parseSmartArchiveQuery('Open AI');
  assert.ok(parsed.tokens.includes('openai') || parsed.compactTokens.includes('openai'));
});

test('normalizes Hebrew gershayim, quotes, hyphens, and case without mutating identifiers', () => {
  assert.equal(normalizeSmartArchiveText('מע״מ 11.26'), 'מעמ 11 26');
  assert.equal(normalizeSmartArchiveText('מע"מ 11/2026'), 'מעמ 11 2026');
  assert.equal(normalizeSmartArchiveText('  ישראל   כהן  '), 'ישראל כהן');
  const parsed = parseSmartArchiveQuery('012345678');
  assert.ok(parsed.digitTokens.includes('012345678'));
  assert.ok(parsed.digitTokens.includes('12345678'));
});

test('parses VAT period queries used in the office', () => {
  const a = parseSmartArchiveQuery('מע״מ 11.26');
  assert.ok(a.periodKeys.includes('2026-11'));
  const b = parseSmartArchiveQuery('מעמ 11/2026');
  assert.ok(b.periodKeys.includes('2026-11'));
  assert.ok(b.tokens.includes('מעמ'));
});

test('matches client full name, last name, tax id, and document titles', () => {
  const client = {
    clientName: 'ישראל כהן',
    legalName: 'כהן ייעוץ בע"מ',
    taxId: '012345678',
    title: 'טופס 106',
    documentType: 'tax_document',
    documentCode: 'INV-100',
    folderName: 'מסמכי שכר',
    periodKey: '2026-11',
    year: 2026,
    fileName: 'form-106.pdf',
    contentText: null,
  };
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('ישראל כהן'), client), true);
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('כהן'), client), true);
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('012345678'), client), true);
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('טופס 106'), client), true);
  assert.ok(scoreSmartArchiveMatch(parseSmartArchiveQuery('מע״מ 11.26'), client) > 0);
  assert.ok(buildSmartArchiveSearchBlob(client).includes('ישראל'));
});

test('search blob does not rewrite the original tax id value', () => {
  const blob = buildSmartArchiveSearchBlob({
    clientName: 'A',
    legalName: null,
    taxId: '012345678',
    title: 'x',
    documentType: null,
    documentCode: null,
    folderName: null,
    periodKey: null,
    year: null,
    fileName: null,
    contentText: null,
  });
  assert.match(blob, /012345678|12345678/);
});

test('scope and empty-state copy is backend-owned for HE/EN/RU', () => {
  assert.equal(smartArchiveScopeLabel('office', 'he'), 'החיפוש מתבצע בכל ארכיון המשרד');
  assert.equal(smartArchiveScopeLabel('assigned', 'en'), 'Search is limited to your assigned clients');
  assert.equal(smartArchiveScopeLabel('permissions', 'ru'), 'Поиск осуществляется в пределах ваших прав доступа');
  assert.equal(smartArchiveEmptyLabel('none_full', 'he'), 'לא נמצאו מסמכים התואמים לחיפוש שלך');
  assert.equal(smartArchiveEmptyLabel('none_restricted', 'en'), 'No documents were found within your access permissions');
  assert.equal(
    smartArchiveEmptyLabel('none_client_documents_forbidden', 'ru'),
    'У вас нет разрешения на просмотр документов этого клиента',
  );
});

test('empty-state does not search hidden documents to choose a message', () => {
  assert.equal(
    resolveSmartArchiveEmptyCode({
      resultCount: 0,
      scopeCode: 'assigned',
      clientFilterVisible: true,
      canSearchClientDocuments: false,
    }),
    'none_client_documents_forbidden',
  );
  assert.equal(
    resolveSmartArchiveEmptyCode({
      resultCount: 0,
      scopeCode: 'assigned',
      clientFilterVisible: false,
      canSearchClientDocuments: false,
    }),
    'none_restricted',
  );
  assert.equal(resolveSmartArchiveScopeCode({ roleCode: 'owner', scopeKind: 'OFFICE', hasDocumentsRead: true }), 'office');
  assert.equal(
    resolveSmartArchiveScopeCode({ roleCode: 'staff', scopeKind: 'ASSIGNED_TO_SELF', hasDocumentsRead: true }),
    'assigned',
  );
});

test('one document is not duplicated by multiple match fields', () => {
  const rows = uniqueByDocumentKey([
    { result_key: 'hub:1:current' },
    { result_key: 'hub:1:current' },
    { result_key: 'hub:2:current' },
  ]);
  assert.equal(rows.length, 2);
});

test('title highlight wraps matches without HTML injection', () => {
  const parts = highlightTitle('טופס 106 לשנת 2024', parseSmartArchiveQuery('טופס 106'));
  assert.ok(parts.some((part) => part.highlight && part.text.includes('טופס')));
  assert.equal(parts.some((part) => part.text.includes('<')), false);
});

test('PDF extractor returns pending_ocr for image-like empty streams and extracts literal Tj text', () => {
  const empty = extractPdfTextLayer(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n', 'latin1'));
  assert.equal(empty.status, 'pending_ocr');
  const withText = extractPdfTextLayer(
    Buffer.from('%PDF-1.4\nBT\n(Hello Israel) Tj\nET\nendstream\n', 'latin1'),
  );
  assert.equal(withText.status, 'extracted');
  assert.match(withText.text, /Hello Israel/);
});

test('migration 253 is a projection and does not copy binaries or add elasticsearch', () => {
  const sql = readFileSync(join(root, 'supabase/migrations/253_smart_archive.sql'), 'utf8');
  assert.match(sql, /document_smart_archive_projection/);
  assert.match(sql, /pg_trgm/);
  assert.match(sql, /smart_archive_search/);
  assert.doesNotMatch(sql, /elasticsearch|opensearch/i);
  assert.match(sql, /Does not copy binaries/);
});

test('migration 255 queues extract only for clean scans and reproject without binaries', () => {
  const sql = readFileSync(join(root, 'supabase/migrations/255_smart_archive_index_batch.sql'), 'utf8');
  assert.match(sql, /smart_archive_enqueue_index_batch/);
  assert.match(sql, /scan_status = 'clean'/);
  assert.match(sql, /reproject_metadata/);
  assert.match(sql, /v_kind not in \('reproject_metadata', 'extract_text'\)/);
  assert.doesNotMatch(sql, /job_kind,\s*'ocr_placeholder'/);
  assert.doesNotMatch(sql, /elasticsearch|opensearch/i);
});

test('search aggregate filters through Core client allow-list before results', () => {
  const source = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive.service.ts'), 'utf8');
  assert.match(source, /resolveOrganizationClientAccessScopeFromContext/);
  assert.match(source, /p_allowed_client_ids/);
  assert.match(source, /QUERY_TOO_LONG/);
  assert.doesNotMatch(source, /console\.(log|info|debug)\(.*q/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/i);
});
