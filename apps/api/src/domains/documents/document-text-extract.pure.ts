/**
 * Safe local PDF text-layer extraction. No paid APIs. No OCR.
 * Scanned / image-only PDFs return pending_ocr — architecture only, not claimed as working search.
 */

import { inflateRawSync, inflateSync } from 'node:zlib';
import type { SmartArchiveContentStatus } from './smart-archive.pure.js';

const MAX_EXTRACT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 80_000;

export type PdfTextExtractResult = {
  text: string;
  status: SmartArchiveContentStatus;
};

function isPdf(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}

function decodePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\(\d{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8) % 256));
}

function tryInflate(payload: Buffer): Buffer | null {
  try {
    return inflateSync(payload);
  } catch {
    try {
      return inflateRawSync(payload);
    } catch {
      return null;
    }
  }
}

function collectTjText(source: string): string {
  const chunks: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tj.exec(source))) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'));
    chunks.push(decodePdfLiteral(inner));
  }
  const arrayTj = /\[([\s\S]*?)\]\s*TJ/g;
  while ((match = arrayTj.exec(source))) {
    const inner = match[1] ?? '';
    const literals = inner.matchAll(/\((?:\\.|[^\\)])*\)/g);
    for (const lit of literals) {
      chunks.push(decodePdfLiteral(lit[0].slice(1, -1)));
    }
  }
  return chunks.join(' ');
}

function sanitizeExtractedText(text: string): string {
  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

export function extractPdfTextLayer(buf: Buffer): PdfTextExtractResult {
  if (!isPdf(buf)) return { text: '', status: 'failed' };
  if (buf.length > MAX_EXTRACT_BYTES) return { text: '', status: 'failed' };
  const latin = buf.toString('latin1');
  const pieces: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streams = 0;
  while ((match = streamRe.exec(latin)) && streams < 80) {
    streams += 1;
    const payload = Buffer.from(match[1] ?? '', 'latin1');
    const decoded = tryInflate(payload) ?? payload;
    const asLatin = decoded.toString('latin1');
    const asUtf = decoded.toString('utf8');
    pieces.push(collectTjText(asLatin), collectTjText(asUtf));
  }
  pieces.push(collectTjText(latin));
  const text = sanitizeExtractedText(pieces.join(' '));
  if (text.replace(/\s+/g, '').length < 8) return { text: '', status: 'pending_ocr' };
  return { text, status: 'extracted' };
}

export function extractDocumentTextLayer(input: {
  mimeType: string | null | undefined;
  fileName: string | null | undefined;
  bytes: Buffer;
}): PdfTextExtractResult {
  const mime = String(input.mimeType ?? '').toLowerCase();
  const name = String(input.fileName ?? '').toLowerCase();
  if (mime.includes('pdf') || name.endsWith('.pdf')) return extractPdfTextLayer(input.bytes);
  if (mime.startsWith('text/') || name.endsWith('.txt')) {
    const text = sanitizeExtractedText(input.bytes.toString('utf8'));
    return { text, status: text ? 'extracted' : 'failed' };
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|tif|bmp)$/.test(name)) {
    return { text: '', status: 'pending_ocr' };
  }
  if (mime.includes('word') || mime.includes('officedocument') || /\.(docx?|xlsx?|rtf)$/.test(name)) {
    return { text: '', status: 'pending_ocr' };
  }
  return { text: '', status: 'failed' };
}
