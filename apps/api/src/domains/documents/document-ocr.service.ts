/**
 * Local Tesseract OCR for the document worker. No paid APIs, no external document upload.
 * Missing binary is an honest infrastructure blocker — never claimed as working OCR.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  | { ok: false; reason: 'binary_missing' | 'languages_missing' | 'timeout' | 'failed' | 'not_attempted' };

function findTesseractBinary(): string | null {
  const command = process.platform === 'win32' ? 'where' : 'which';
  const found = spawnSync(command, ['tesseract'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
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

export function probeLocalOcr(): LocalOcrAvailability {
  const binary = findTesseractBinary();
  if (!binary) return classifyOcrAvailability({ binary: null, listedLanguages: [] });
  return classifyOcrAvailability({ binary, listedLanguages: listTesseractLanguages(binary) });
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
  const extension = String(input.fileName ?? '').toLowerCase().endsWith('.pdf') || String(input.mimeType ?? '').includes('pdf')
    ? '.pdf'
    : '.img';
  const sourcePath = join(dir, `page${extension}`);
  const outputBase = join(dir, 'out');
  try {
    writeFileSync(sourcePath, input.bytes);
    const ran = spawnSync(probe.binary, [...buildTesseractArgs(sourcePath, outputBase), '-c', `tessedit_page_iterator_limit=${OCR_MAX_PAGES}`], {
      encoding: 'utf8',
      timeout: OCR_TIMEOUT_MS,
      windowsHide: true,
      env: { ...process.env, TESSDATA_PREFIX: process.env.TESSDATA_PREFIX },
    });
    if (ran.error || ran.status !== 0) {
      return { ok: false, reason: ran.error?.message?.includes('ETIMEDOUT') ? 'timeout' : 'failed' };
    }
    const text = readFileSync(`${outputBase}.txt`, 'utf8').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').trim();
    if (!text) return { ok: false, reason: 'failed' };
    return { ok: true, text: text.slice(0, 200_000) };
  } catch {
    return { ok: false, reason: 'failed' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
