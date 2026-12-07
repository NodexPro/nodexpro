/**
 * Local Tesseract OCR for the document worker. No paid APIs, no external document upload.
 * Missing binary is an honest infrastructure blocker — never claimed as working OCR.
 * Scanned PDFs are rasterized locally (pdftoppm / magick) before Tesseract. Bytes stay on disk temp.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OCR_MAX_PAGES,
  OCR_TIMEOUT_MS,
  buildTesseractArgs,
  classifyOcrAvailability,
  shouldAttemptOcr,
  type LocalOcrAvailability,
} from './document-ocr.pure.js';

export type LocalOcrResult =
  | { ok: true; text: string }
  | {
      ok: false;
      reason: 'binary_missing' | 'languages_missing' | 'pdf_rasterizer_missing' | 'timeout' | 'failed' | 'not_attempted';
    };

function findOnPath(executable: string): string | null {
  const command = process.platform === 'win32' ? 'where' : 'which';
  const found = spawnSync(command, [executable], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
  const line = String(found.stdout ?? '')
    .split(/\r?\n/)
    .map((row) => row.trim())
    .find(Boolean);
  return line || null;
}

function listTesseractLanguages(binary: string): string[] {
  const listed = spawnSync(binary, ['--list-langs'], { encoding: 'utf8', timeout: 8_000, windowsHide: true });
  return String(listed.stdout ?? '')
    .split(/\r?\n/)
    .map((row) => row.trim().toLowerCase())
    .filter((row) => /^[a-z]{3}$/.test(row));
}

export function findPdfRasterizer(): string | null {
  return findOnPath('pdftoppm') || findOnPath('magick') || findOnPath('convert');
}

export function probeLocalOcr(): LocalOcrAvailability {
  const binary = findOnPath('tesseract');
  if (!binary) return classifyOcrAvailability({ binary: null, listedLanguages: [] });
  return classifyOcrAvailability({ binary, listedLanguages: listTesseractLanguages(binary) });
}

function isPdf(input: { mimeType: string | null | undefined; fileName: string | null | undefined }): boolean {
  return String(input.fileName ?? '').toLowerCase().endsWith('.pdf') || String(input.mimeType ?? '').includes('pdf');
}

function rasterizePdfPages(input: { rasterizer: string; pdfPath: string; dir: string }): string[] {
  const prefix = join(input.dir, 'raster');
  const name = input.rasterizer.toLowerCase();
  const args = name.includes('pdftoppm')
    ? ['-png', '-f', '1', '-l', String(OCR_MAX_PAGES), '-r', '200', input.pdfPath, prefix]
    : ['-density', '200', `${input.pdfPath}[0-${OCR_MAX_PAGES - 1}]`, `${prefix}.png`];
  const ran = spawnSync(input.rasterizer, args, {
    encoding: 'utf8',
    timeout: OCR_TIMEOUT_MS,
    windowsHide: true,
  });
  if (ran.error || (ran.status !== 0 && ran.status !== null)) return [];
  return readdirSync(input.dir)
    .filter((file) => /^raster(-\d+)?\.png$/i.test(file))
    .sort()
    .slice(0, OCR_MAX_PAGES)
    .map((file) => join(input.dir, file));
}

function ocrImage(binary: string, imagePath: string, outputBase: string): { ok: true; text: string } | { ok: false; reason: 'timeout' | 'failed' } {
  const ran = spawnSync(binary, buildTesseractArgs(imagePath, outputBase), {
    encoding: 'utf8',
    timeout: OCR_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env, TESSDATA_PREFIX: process.env.TESSDATA_PREFIX },
  });
  if (ran.error || ran.status !== 0) {
    return { ok: false, reason: ran.error?.message?.includes('ETIMEDOUT') ? 'timeout' : 'failed' };
  }
  try {
    const text = readFileSync(`${outputBase}.txt`, 'utf8').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').trim();
    if (!text) return { ok: false, reason: 'failed' };
    return { ok: true, text };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export function runLocalOcr(input: {
  bytes: Buffer;
  mimeType: string | null | undefined;
  fileName: string | null | undefined;
  contentStatus: string | null | undefined;
}): LocalOcrResult {
  if (!shouldAttemptOcr({
    contentStatus: input.contentStatus,
    mimeType: input.mimeType,
    fileName: input.fileName,
    bytes: input.bytes.length,
  })) {
    return { ok: false, reason: 'not_attempted' };
  }
  const probe = probeLocalOcr();
  if (!probe.available || !probe.binary) {
    return { ok: false, reason: probe.reason === 'languages_missing' ? 'languages_missing' : 'binary_missing' };
  }
  const dir = mkdtempSync(join(tmpdir(), 'nx-ocr-'));
  const pdf = isPdf(input);
  const sourcePath = join(dir, pdf ? 'page.pdf' : 'page.img');
  try {
    writeFileSync(sourcePath, input.bytes);
    const pages: string[] = [];
    if (pdf) {
      const rasterizer = findPdfRasterizer();
      if (rasterizer) {
        pages.push(...rasterizePdfPages({ rasterizer, pdfPath: sourcePath, dir }));
      }
      if (pages.length === 0) {
        // Some Tesseract builds accept PDF directly. If that fails, report the rasterizer gap.
        const direct = ocrImage(probe.binary, sourcePath, join(dir, 'out-direct'));
        if (direct.ok) return { ok: true, text: direct.text.slice(0, 200_000) };
        return { ok: false, reason: rasterizer ? 'failed' : 'pdf_rasterizer_missing' };
      }
    } else {
      pages.push(sourcePath);
    }
    const chunks: string[] = [];
    for (const [index, page] of pages.entries()) {
      const recognized = ocrImage(probe.binary, page, join(dir, `out-${index}`));
      if (recognized.ok) chunks.push(recognized.text);
      else if (recognized.reason === 'timeout') return { ok: false, reason: 'timeout' };
    }
    const text = chunks.join('\n\n').trim();
    if (!text) return { ok: false, reason: 'failed' };
    return { ok: true, text: text.slice(0, 200_000) };
  } catch {
    return { ok: false, reason: 'failed' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
