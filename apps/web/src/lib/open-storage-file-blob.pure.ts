/** Presentation MIME for office document preview. Not a scan verdict. */

const PREVIEW_MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function extensionFromFilename(filename: string): string {
  const name = String(filename ?? '').trim();
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function mimeFromFilename(filename: string): string | null {
  const ext = extensionFromFilename(filename);
  return PREVIEW_MIME_BY_EXT[ext] ?? null;
}

export function blobTypeForPreview(blobType: string | null | undefined, filename: string): string {
  const current = String(blobType ?? '').trim().toLowerCase();
  if (current && current !== 'application/octet-stream' && current !== 'binary/octet-stream') {
    return current;
  }
  return mimeFromFilename(filename) || current || 'application/octet-stream';
}

export function safeDownloadFilename(filename: string | null | undefined, fallback = 'document'): string {
  const value = String(filename ?? '').trim();
  return value || fallback;
}
