import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  extractDocumentTextLayer,
  extractPdfTextLayer,
  pageNumberFromExtractedContent,
} from '../../src/domains/documents/document-text-extract.pure.js';
import { classifyOcrAvailability, shouldAttemptOcr } from '../../src/domains/documents/document-ocr.pure.js';
import { findPdfRasterizer, probeLocalOcr, runLocalOcr } from '../../src/domains/documents/document-ocr.service.js';
import {
  buildSmartArchiveSnippet,
  documentMatchesSmartArchiveQuery,
  parseSmartArchiveQuery,
  uniqueByDocumentKey,
} from '../../src/domains/documents/smart-archive.pure.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

function latinPdf(body: string): Buffer {
  return Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`, 'latin1');
}

function hexUtf16(text: string): string {
  return [...text].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('');
}

function matchOnlyInsidePdf(text: string, query: string): void {
  const extracted = extractPdfTextLayer(latinPdf(text));
  assert.equal(extracted.status, 'extracted');
  const q = parseSmartArchiveQuery(query);
  assert.equal(
    documentMatchesSmartArchiveQuery(q, {
      clientName: 'Unrelated Client',
      legalName: null,
      taxId: '000000000',
      title: 'cover-letter.pdf',
      documentType: 'letter',
      documentCode: null,
      folderName: 'general',
      periodKey: null,
      year: null,
      fileName: 'cover-letter.pdf',
      contentText: extracted.text,
    }),
    true,
  );
  assert.equal(
    documentMatchesSmartArchiveQuery(q, {
      clientName: 'Unrelated Client',
      legalName: null,
      taxId: '000000000',
      title: 'cover-letter.pdf',
      documentType: 'letter',
      documentCode: null,
      folderName: 'general',
      periodKey: null,
      year: null,
      fileName: 'cover-letter.pdf',
      contentText: null,
    }),
    false,
  );
}

test('pdf-lib English text layer is extracted and searchable without metadata', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('SecretInsidePdf AlphaBank INV-8841 1,250.00 12/03/2026', { x: 48, y: 720, size: 12, font });
  const bytes = Buffer.from(await doc.save());
  const extracted = extractPdfTextLayer(bytes);
  assert.equal(extracted.status, 'extracted');
  assert.match(extracted.text, /SecretInsidePdf/);
  assert.match(extracted.text, /INV-8841/);
  const q = parseSmartArchiveQuery('SecretInsidePdf');
  assert.equal(
    documentMatchesSmartArchiveQuery(q, {
      clientName: 'Other',
      legalName: null,
      taxId: null,
      title: 'scan.pdf',
      documentType: null,
      documentCode: null,
      folderName: null,
      periodKey: null,
      year: null,
      fileName: 'scan.pdf',
      contentText: extracted.text,
    }),
    true,
  );
});

test('OpenAI receipt body is searchable when the filename is unrelated', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('OpenAI Receipt', { x: 48, y: 720, size: 14, font });
  page.drawText('Manual purchase', { x: 48, y: 700, size: 12, font });
  page.drawText('Invoice number 5TRYFDZS-0001', { x: 48, y: 680, size: 12, font });
  const bytes = Buffer.from(await doc.save());
  const extracted = extractDocumentTextLayer({
    mimeType: 'application/pdf',
    fileName: 'scan-file-8831.pdf',
    bytes,
  });
  assert.equal(extracted.status, 'extracted');
  const unrelated = {
    clientName: 'Unrelated Client',
    legalName: null,
    taxId: '000000000',
    title: 'scan-file-8831.pdf',
    documentType: 'receipt',
    documentCode: null,
    folderName: 'general',
    periodKey: null,
    year: null,
    fileName: 'scan-file-8831.pdf',
    contentText: extracted.text,
  };
  for (const query of ['Open AI', 'OpenAI', 'openai', 'Receipt', '5TRYFDZS-0001', 'Manual purchase']) {
    assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery(query), unrelated), true, query);
  }
});

test('1. word present only inside the PDF is found', () => {
  matchOnlyInsidePdf('1 0 obj\n<< /Type /Page >>\nendobj\nstream\nBT (UniqueArchiveToken) Tj ET\nendstream\n', 'UniqueArchiveToken');
});

test('2. Hebrew name inside PDF hex UTF-16BE', () => {
  const name = 'ישראל כהן';
  matchOnlyInsidePdf(
    `1 0 obj\n<< /Type /Page >>\nendobj\nstream\nBT <${hexUtf16(name)}> Tj ET\nendstream\n`,
    'ישראל',
  );
});

test('3. Israeli ID inside PDF', () => {
  matchOnlyInsidePdf('stream\nBT (031234567) Tj ET\nendstream\n', '031234567');
});

test('4. Russian text inside PDF', () => {
  matchOnlyInsidePdf(
    `stream\nBT <${hexUtf16('Счет Петров')}> Tj ET\nendstream\n`,
    'Петров',
  );
});

test('5. English text inside PDF', () => {
  matchOnlyInsidePdf('stream\nBT (Acme Holdings Limited) Tj ET\nendstream\n', 'Acme Holdings');
});

test('6. mixed HE/EN/RU in one PDF', () => {
  const body = `1 0 obj\n<< /Type /Page >>\nendobj\nstream\nBT (Invoice) Tj <${hexUtf16('ישראל')}> Tj <${hexUtf16('Петр')}> Tj ET\nendstream\n`;
  const extracted = extractPdfTextLayer(latinPdf(body));
  assert.equal(extracted.status, 'extracted');
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('ישראל'), {
    clientName: 'x', legalName: null, taxId: null, title: 'a.pdf', documentType: null, documentCode: null,
    folderName: null, periodKey: null, year: null, fileName: 'a.pdf', contentText: extracted.text,
  }), true);
  assert.equal(documentMatchesSmartArchiveQuery(parseSmartArchiveQuery('Петр'), {
    clientName: 'x', legalName: null, taxId: null, title: 'a.pdf', documentType: null, documentCode: null,
    folderName: null, periodKey: null, year: null, fileName: 'a.pdf', contentText: extracted.text,
  }), true);
});

test('7. multi-word combination inside PDF', () => {
  matchOnlyInsidePdf('stream\nBT (Bank Leumi confirmation letter) Tj ET\nendstream\n', 'Bank Leumi');
});

test('8. amount and date inside PDF', () => {
  matchOnlyInsidePdf('stream\nBT (Total 1,250.00 due 12.03.2026) Tj ET\nendstream\n', '1250');
});

test('9. multipage PDF reports a reliable page number', () => {
  const body = `1 0 obj\n<< /Type /Page /Contents 2 0 R >>\nendobj\n2 0 obj\n<< >>\nstream\nBT (first page only) Tj ET\nendstream\nendobj\n3 0 obj\n<< /Type /Page /Contents 4 0 R >>\nendobj\n4 0 obj\n<< >>\nstream\nBT (second page secret) Tj ET\nendstream\nendobj\n`;
  const extracted = extractPdfTextLayer(latinPdf(body));
  assert.equal(extracted.status, 'extracted');
  const snippet = buildSmartArchiveSnippet(extracted.text, parseSmartArchiveQuery('secret'));
  assert.ok(snippet);
  assert.equal(snippet?.page_number, 2);
  assert.equal(pageNumberFromExtractedContent(extracted.text, extracted.text.indexOf('secret')), 2);
});

test('14. duplicate keys collapse to one document', () => {
  assert.equal(uniqueByDocumentKey([{ result_key: 'hub:1:v1' }, { result_key: 'hub:1:v1' }]).length, 1);
});

test('image files stay pending_ocr and do not pretend OCR succeeded', () => {
  const image = extractDocumentTextLayer({ mimeType: 'image/jpeg', fileName: 'scan.jpg', bytes: Buffer.from([0xff, 0xd8, 0xff]) });
  assert.equal(image.status, 'pending_ocr');
  const emptyPdf = extractPdfTextLayer(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n', 'latin1'));
  assert.equal(emptyPdf.status, 'pending_ocr');
});

test('OCR availability is honest when Tesseract is missing', () => {
  assert.equal(classifyOcrAvailability({ binary: null, listedLanguages: [] }).reason, 'binary_missing');
  assert.equal(classifyOcrAvailability({ binary: 'tesseract', listedLanguages: ['eng'] }).available, false);
  assert.equal(classifyOcrAvailability({ binary: 'tesseract', listedLanguages: ['heb', 'eng', 'rus'] }).available, true);
  assert.equal(shouldAttemptOcr({ contentStatus: 'pending_ocr', mimeType: 'application/pdf', fileName: 'a.pdf', bytes: 100 }), true);
  const probe = probeLocalOcr();
  if (!probe.available) {
    assert.ok(probe.reason === 'binary_missing' || probe.reason === 'languages_missing');
  }
  const rasterizer = findPdfRasterizer();
  const ocr = readFileSync(join(root, 'apps/api/src/domains/documents/document-ocr.service.ts'), 'utf8');
  assert.match(ocr, /pdftoppm/);
  assert.match(ocr, /pdf_rasterizer_missing/);
  if (!probe.available) {
    const ran = runLocalOcr({
      bytes: Buffer.from('%PDF-1.4\n', 'latin1'),
      mimeType: 'application/pdf',
      fileName: 'scan.pdf',
      contentStatus: 'pending_ocr',
    });
    assert.equal(ran.ok, false);
    assert.ok(ran.reason === 'binary_missing' || ran.reason === 'languages_missing');
  } else if (!rasterizer) {
    const ran = runLocalOcr({
      bytes: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n', 'latin1'),
      mimeType: 'application/pdf',
      fileName: 'scan.pdf',
      contentStatus: 'pending_ocr',
    });
    assert.equal(ran.ok, false);
    assert.ok(ran.reason === 'pdf_rasterizer_missing' || ran.reason === 'failed');
  }
});

test('backfill helper exists and restore re-enqueues extract jobs', () => {
  const index = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive-index.service.ts'), 'utf8');
  assert.match(index, /export async function enqueueSmartArchiveBackfill/);
  assert.match(index, /export async function runSmartArchiveIndexCommand/);
  assert.match(index, /isFileAssetIndexableForExtract/);
  assert.doesNotMatch(index, /isFileAssetDownloadable/);
  assert.match(index, /runLocalOcr/);
  const versions = readFileSync(join(root, 'apps/api/src/domains/documents/document-versions.service.ts'), 'utf8');
  assert.match(versions, /enqueueSmartArchiveExtractJob/);
  const worker = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive-index.service.ts'), 'utf8');
  assert.match(worker, /skipped_unscanned/);
  assert.match(worker, /ocr_unavailable/);
  const routes = readFileSync(join(root, 'apps/api/src/domains/documents/documents.routes.ts'), 'utf8');
  assert.match(routes, /\/internal\/smart-archive-index/);
  assert.match(routes, /\/internal\/smart-archive-scan/);
  assert.match(routes, /runSmartArchiveIndexCommand/);
  assert.match(routes, /runSmartArchiveScanCommand/);
  assert.match(index, /processSmartArchiveLegacyScans/);
  assert.match(index, /decideStoredAssetScanUpdate/);
  const sql257 = readFileSync(join(root, 'supabase/migrations/257_smart_archive_content_search.sql'), 'utf8');
  assert.match(sql257, /smart_archive_compact/);
  const sql = readFileSync(join(root, 'supabase/migrations/255_smart_archive_index_batch.sql'), 'utf8');
  assert.match(sql, /scan_status = 'clean'/);
  assert.match(sql, /reproject_metadata/);
  assert.match(sql, /v_kind not in \('reproject_metadata', 'extract_text'\)/);
  assert.doesNotMatch(sql, /job_kind,\s*'ocr_placeholder'/);
});
