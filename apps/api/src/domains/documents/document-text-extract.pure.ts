/**
 * Local PDF text-layer extraction. No paid APIs.
 * Decodes Tj/TJ literals, UTF-16BE hex strings, and ToUnicode CMaps (HE/EN/RU).
 * Image-only / empty text layers return pending_ocr — OCR is a separate worker path.
 */

import { inflateRawSync, inflateSync } from 'node:zlib';
import type { SmartArchiveContentStatus } from './smart-archive.pure.js';

const MAX_EXTRACT_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_CHARS = 200_000;
const MAX_STREAMS = 240;
const PAGE_MARK = '\f';

export type PdfPageText = { page: number; text: string };

export type PdfTextExtractResult = {
  text: string;
  pages: PdfPageText[];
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

function parseHexBytes(hex: string): number[] {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    out.push(parseInt(padded.slice(i, i + 2), 16));
  }
  return out;
}

function utf16BeFromBytes(bytes: number[]): string {
  let start = 0;
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) start = 2;
  const chars: string[] = [];
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const cp = (bytes[i] << 8) | bytes[i + 1];
    if (cp === 0) continue;
    chars.push(String.fromCharCode(cp));
  }
  return chars.join('');
}

type ToUnicodeMap = Map<string, string>;

function parseToUnicodeCmaps(source: string): ToUnicodeMap {
  const map: ToUnicodeMap = new Map();
  const bfchar = /beginbfchar([\s\S]*?)endbfchar/g;
  let block: RegExpExecArray | null;
  while ((block = bfchar.exec(source))) {
    const pairs = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const pair of pairs) {
      map.set(pair[1].toLowerCase(), utf16BeFromBytes(parseHexBytes(pair[2])));
    }
  }
  const bfrange = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((block = bfrange.exec(source))) {
    const ranges = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const range of ranges) {
      const start = parseInt(range[1], 16);
      const end = parseInt(range[2], 16);
      const dest = parseInt(range[3], 16);
      const width = range[1].length;
      for (let gid = start; gid <= end && gid - start < 4096; gid += 1) {
        const key = gid.toString(16).padStart(width, '0');
        const value = (dest + (gid - start)).toString(16).padStart(4, '0');
        map.set(key, utf16BeFromBytes(parseHexBytes(value)));
      }
    }
  }
  return map;
}

function decodeHexWithMap(hex: string, cmap: ToUnicodeMap): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (!clean) return '';
  if (cmap.size) {
    const chunks: string[] = [];
    let i = 0;
    while (i < clean.length) {
      let matched = '';
      let used = 0;
      for (const width of [4, 2, 6, 8]) {
        const slice = clean.slice(i, i + width);
        if (slice.length === width && cmap.has(slice)) {
          matched = cmap.get(slice) ?? '';
          used = width;
          break;
        }
      }
      if (used) {
        chunks.push(matched);
        i += used;
      } else {
        i += 2;
      }
    }
    const mapped = chunks.join('');
    if (mapped.replace(/\s+/g, '').length >= 1) return mapped;
  }
  const bytes = parseHexBytes(clean);
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    const utf = utf16BeFromBytes(bytes);
    if (/[\u0590-\u05FF\u0400-\u04FF\u00C0-\u024F]/.test(utf) || /[A-Za-z0-9]/.test(utf)) return utf;
  }
  return Buffer.from(bytes).toString('latin1');
}

function collectShowText(source: string, cmap: ToUnicodeMap): string {
  const chunks: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tj.exec(source))) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'));
    chunks.push(decodePdfLiteral(inner));
  }
  const hexTj = /<([0-9a-fA-F\s]+)>\s*Tj/g;
  while ((match = hexTj.exec(source))) {
    chunks.push(decodeHexWithMap(match[1], cmap));
  }
  const arrayTj = /\[([\s\S]*?)\]\s*TJ/g;
  while ((match = arrayTj.exec(source))) {
    const inner = match[1] ?? '';
    for (const lit of inner.matchAll(/\((?:\\.|[^\\)])*\)/g)) {
      chunks.push(decodePdfLiteral(lit[0].slice(1, -1)));
    }
    for (const hex of inner.matchAll(/<([0-9a-fA-F\s]+)>/g)) {
      chunks.push(decodeHexWithMap(hex[1], cmap));
    }
  }
  return chunks.join(' ');
}

function sanitizeExtractedText(text: string): string {
  return text
    .replace(/[^\S\n\f]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[\u0000-\u0008\u000B\u000E-\u001F]/g, '')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

function encodePages(pages: PdfPageText[]): string {
  return pages
    .filter((page) => page.text.trim())
    .map((page) => `${PAGE_MARK}${page.page}\n${page.text}`)
    .join('\n');
}

export function extractPdfTextLayer(buf: Buffer): PdfTextExtractResult {
  if (!isPdf(buf)) return { text: '', pages: [], status: 'failed' };
  if (buf.length > MAX_EXTRACT_BYTES) return { text: '', pages: [], status: 'failed' };
  const latin = buf.toString('latin1');
  const cmap = parseToUnicodeCmaps(latin);
  const pageTexts = new Map<number, string[]>();
  let page = 0;
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streams = 0;
  let cursor = 0;
  while ((match = streamRe.exec(latin)) && streams < MAX_STREAMS) {
    streams += 1;
    const header = latin.slice(cursor, match.index);
    const pageMarks = header.match(/\/Type\s*\/Page\b/g);
    if (pageMarks?.length) page += pageMarks.length;
    cursor = match.index + match[0].length;
    const payload = Buffer.from(match[1] ?? '', 'latin1');
    const decoded = tryInflate(payload) ?? payload;
    const asLatin = decoded.toString('latin1');
    const shown = collectShowText(asLatin, cmap);
    const current = page > 0 ? page : 1;
    if (shown.trim()) {
      const list = pageTexts.get(current) ?? [];
      list.push(shown);
      pageTexts.set(current, list);
    }
  }
  const leftoverHeader = latin.slice(cursor);
  const leftoverPages = leftoverHeader.match(/\/Type\s*\/Page\b/g);
  if (leftoverPages?.length) page += leftoverPages.length;
  const rawCatalog = collectShowText(latin, cmap);
  if (!pageTexts.size && rawCatalog.trim()) {
    pageTexts.set(1, [rawCatalog]);
  }
  const pages: PdfPageText[] = [...pageTexts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([num, parts]) => ({ page: num, text: sanitizeExtractedText(parts.join(' ')) }))
    .filter((row) => row.text.length > 0);
  const text = sanitizeExtractedText(encodePages(pages) || rawCatalog);
  const compact = text.replace(/[\s\f]+/g, '');
  if (compact.length < 2) return { text: '', pages: [], status: 'pending_ocr' };
  return { text, pages, status: 'extracted' };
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
    return { text, pages: text ? [{ page: 1, text }] : [], status: text ? 'extracted' : 'failed' };
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|tif|bmp)$/.test(name)) {
    return { text: '', pages: [], status: 'pending_ocr' };
  }
  if (mime.includes('word') || mime.includes('officedocument') || /\.(docx?|xlsx?|rtf)$/.test(name)) {
    return { text: '', pages: [], status: 'pending_ocr' };
  }
  return { text: '', pages: [], status: 'failed' };
}

export function pageNumberFromExtractedContent(content: string, hitIndex: number): number | null {
  const before = String(content ?? '').slice(0, Math.max(0, hitIndex));
  const marks = [...before.matchAll(/\f(\d+)\n/g)];
  if (!marks.length) return null;
  const value = Number(marks[marks.length - 1][1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}
