/**
 * Local OCR contract. No paid APIs. No document bytes in logs.
 * Actual recognition requires a Tesseract binary with heb/eng/rus tessdata.
 */

export const OCR_MAX_BYTES = 8 * 1024 * 1024;
export const OCR_MAX_PAGES = 8;
export const OCR_TIMEOUT_MS = 45_000;
export const OCR_LANGUAGES = 'heb+eng+rus';

export type LocalOcrAvailability = {
  binary: string | null;
  available: boolean;
  languages: string[];
  reason: 'ready' | 'binary_missing' | 'languages_missing';
};

export function buildTesseractArgs(inputPath: string, outputBase: string): string[] {
  return [inputPath, outputBase, '-l', OCR_LANGUAGES, '--psm', '6', '--oem', '1'];
}

export function classifyOcrAvailability(input: {
  binary: string | null;
  listedLanguages: readonly string[];
}): LocalOcrAvailability {
  const binary = input.binary?.trim() || null;
  const languages = [...input.listedLanguages].map((lang) => lang.trim().toLowerCase()).filter(Boolean);
  if (!binary) return { binary: null, available: false, languages, reason: 'binary_missing' };
  const hasHeb = languages.includes('heb');
  const hasEng = languages.includes('eng');
  const hasRus = languages.includes('rus');
  if (!hasHeb || !hasEng || !hasRus) {
    return { binary, available: false, languages, reason: 'languages_missing' };
  }
  return { binary, available: true, languages, reason: 'ready' };
}

export function shouldAttemptOcr(input: {
  contentStatus: string | null | undefined;
  mimeType: string | null | undefined;
  fileName: string | null | undefined;
  bytes: number;
}): boolean {
  if (input.bytes <= 0 || input.bytes > OCR_MAX_BYTES) return false;
  if (input.contentStatus !== 'pending_ocr') return false;
  const mime = String(input.mimeType ?? '').toLowerCase();
  const name = String(input.fileName ?? '').toLowerCase();
  return mime.includes('pdf') || mime.startsWith('image/') || /\.(pdf|png|jpe?g|tif|tiff|webp|bmp)$/.test(name);
}
