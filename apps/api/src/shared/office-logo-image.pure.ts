/**
 * Office logo byte guard — magic, dimensions, metadata strip.
 * No sharp. SVG and executables are rejected by the upload content guard first.
 */

export const OFFICE_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const OFFICE_LOGO_MAX_EDGE_PX = 4096;
export const OFFICE_LOGO_MIN_EDGE_PX = 16;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SOI = Buffer.from([0xff, 0xd8]);

export type OfficeLogoKind = 'png' | 'jpeg' | 'webp';

export type SanitizedOfficeLogo = {
  kind: OfficeLogoKind;
  mime: string;
  buffer: Buffer;
  width: number;
  height: number;
};

export function detectOfficeLogoKind(buf: Buffer): OfficeLogoKind | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function mimeForOfficeLogoKind(kind: OfficeLogoKind): string {
  if (kind === 'png') return 'image/png';
  if (kind === 'jpeg') return 'image/jpeg';
  return 'image/webp';
}

function assertDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < OFFICE_LOGO_MIN_EDGE_PX ||
    height < OFFICE_LOGO_MIN_EDGE_PX ||
    width > OFFICE_LOGO_MAX_EDGE_PX ||
    height > OFFICE_LOGO_MAX_EDGE_PX
  ) {
    throw new Error('office_logo_dimensions_invalid');
  }
}

function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || !buf.subarray(0, 2).equals(JPEG_SOI)) return null;
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1] ?? 0;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      if (!width || !height) return null;
      return { width, height };
    }
    i += 2 + len;
  }
  return null;
}

function webpSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
    return { width, height };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function stripPngMetadata(buf: Buffer): Buffer {
  const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
  const out: Buffer[] = [buf.subarray(0, 8)];
  let offset = 8;
  let sawIend = false;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const next = offset + 12 + len;
    if (next > buf.length) throw new Error('office_logo_png_truncated');
    if (keep.has(type)) out.push(buf.subarray(offset, next));
    offset = next;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }
  if (!sawIend) throw new Error('office_logo_png_invalid');
  return Buffer.concat(out);
}

function stripJpegMetadata(buf: Buffer): Buffer {
  if (!buf.subarray(0, 2).equals(JPEG_SOI)) throw new Error('office_logo_jpeg_invalid');
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 1 < buf.length) {
    if (buf[i] !== 0xff) throw new Error('office_logo_jpeg_invalid');
    const marker = buf[i + 1] ?? 0;
    if (marker === 0xd9) {
      out.push(buf.subarray(i, i + 2));
      break;
    }
    if (marker === 0xda) {
      out.push(buf.subarray(i));
      break;
    }
    if (marker === 0x00 || marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(buf.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > buf.length) throw new Error('office_logo_jpeg_invalid');
    const len = buf.readUInt16BE(i + 2);
    const next = i + 2 + len;
    if (len < 2 || next > buf.length) throw new Error('office_logo_jpeg_invalid');
    const drop = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!drop) out.push(buf.subarray(i, next));
    i = next;
  }
  const result = Buffer.concat(out);
  if (result.length < 24) throw new Error('office_logo_jpeg_invalid');
  return result;
}

function stripWebpMetadata(buf: Buffer): Buffer {
  if (buf.length < 12) throw new Error('office_logo_webp_invalid');
  const chunks: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const type = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const dataEnd = offset + 8 + size;
    const padded = dataEnd + (size % 2);
    if (padded > buf.length) throw new Error('office_logo_webp_invalid');
    if (type !== 'EXIF' && type !== 'XMP ' && type !== 'XML ') {
      chunks.push(buf.subarray(offset, padded));
    }
    offset = padded;
  }
  const payload = Buffer.concat(chunks);
  const out = Buffer.alloc(12 + payload.length);
  buf.copy(out, 0, 0, 12);
  out.writeUInt32LE(payload.length + 4, 4);
  payload.copy(out, 12);
  return out;
}

export function sanitizeOfficeLogoBuffer(buf: Buffer): SanitizedOfficeLogo {
  if (!buf.length) throw new Error('office_logo_empty');
  if (buf.length > OFFICE_LOGO_MAX_BYTES) throw new Error('office_logo_too_large');
  const kind = detectOfficeLogoKind(buf);
  if (!kind) throw new Error('office_logo_type_invalid');
  const stripped =
    kind === 'png' ? stripPngMetadata(buf) : kind === 'jpeg' ? stripJpegMetadata(buf) : stripWebpMetadata(buf);
  const size =
    kind === 'png' ? pngSize(stripped) : kind === 'jpeg' ? jpegSize(stripped) : webpSize(stripped);
  if (!size) throw new Error('office_logo_undecodable');
  assertDimensions(size.width, size.height);
  if (stripped.length > OFFICE_LOGO_MAX_BYTES) throw new Error('office_logo_too_large');
  return {
    kind,
    mime: mimeForOfficeLogoKind(kind),
    buffer: stripped,
    width: size.width,
    height: size.height,
  };
}

/** Digits-only international WhatsApp id for wa.me. Rejects empty and the general office phone copy. */
export function sanitizeOfficeWhatsappNumber(raw: unknown): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15 || !/^[1-9]\d{7,14}$/.test(digits)) {
    throw new Error('INVALID_OFFICE_WHATSAPP');
  }
  return digits;
}

export function buildWhatsappMeUrl(digits: string, presetText: string): string {
  const id = String(digits ?? '').replace(/\D/g, '');
  return `https://wa.me/${id}?text=${encodeURIComponent(presetText)}`;
}

export function buildMailtoUrl(email: string, subject: string): string {
  const to = String(email ?? '').trim();
  return `mailto:${to}?subject=${encodeURIComponent(subject)}`;
}
