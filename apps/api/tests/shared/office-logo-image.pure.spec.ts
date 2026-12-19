import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_OFFICE_LOGO_MAX_EDGE_PX,
  encodeRgbaPng,
  pngBytesToEmailLogoDerivative,
} from '../../src/domains/income/income-document-logo-png.pure.js';
import {
  OFFICE_LOGO_MAX_BYTES,
  buildMailtoUrl,
  buildWhatsappMeUrl,
  detectOfficeLogoKind,
  sanitizeOfficeLogoBuffer,
  sanitizeOfficeWhatsappNumber,
} from '../../src/shared/office-logo-image.pure.js';

function rgba16(): Buffer {
  const buf = Buffer.alloc(16 * 16 * 4, 255);
  return encodeRgbaPng(buf, 16, 16);
}

test('office logo accepts sanitized PNG/JPEG/WebP magic and rejects SVG and tiny images', () => {
  const png = rgba16();
  const sanitized = sanitizeOfficeLogoBuffer(png);
  assert.equal(sanitized.kind, 'png');
  assert.equal(sanitized.mime, 'image/png');
  assert.equal(sanitized.width, 16);
  assert.equal(sanitized.height, 16);
  assert.equal(detectOfficeLogoKind(png), 'png');
  assert.equal(detectOfficeLogoKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.throws(() => sanitizeOfficeLogoBuffer(Buffer.from('<svg></svg>')), /office_logo_type_invalid/);
  const tiny = encodeRgbaPng(Buffer.alloc(4, 255), 1, 1);
  assert.throws(() => sanitizeOfficeLogoBuffer(tiny), /office_logo_dimensions_invalid/);
  assert.throws(() => sanitizeOfficeLogoBuffer(Buffer.alloc(OFFICE_LOGO_MAX_BYTES + 1, 0x89)), /office_logo_too_large/);
});

test('PNG ancillary metadata is stripped while IHDR/IDAT remain', () => {
  const png = rgba16();
  const text = Buffer.from('tEXtComment\0secret', 'binary');
  const chunkLen = Buffer.alloc(4);
  chunkLen.writeUInt32BE(text.length, 0);
  const type = Buffer.from('tEXt');
  const crc = Buffer.alloc(4);
  const iendAt = png.lastIndexOf(Buffer.from('IEND'));
  const withMeta = Buffer.concat([png.subarray(0, iendAt - 4), chunkLen, type, text, crc, png.subarray(iendAt - 4)]);
  const sanitized = sanitizeOfficeLogoBuffer(withMeta);
  assert.equal(sanitized.buffer.includes(Buffer.from('tEXt')), false);
  assert.equal(sanitized.buffer.includes(Buffer.from('secret')), false);
  assert.equal(detectOfficeLogoKind(sanitized.buffer), 'png');
});

test('email logo PNG derivative keeps aspect ratio and stays at or below the original', () => {
  const wide = encodeRgbaPng(Buffer.alloc(1200 * 400 * 4, 180), 1200, 400);
  const derived = pngBytesToEmailLogoDerivative(wide);
  assert.ok(derived);
  assert.ok(derived.length <= wide.length);
  assert.equal(derived.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  const width = derived.readUInt32BE(16);
  const height = derived.readUInt32BE(20);
  assert.ok(width <= EMAIL_OFFICE_LOGO_MAX_EDGE_PX);
  assert.equal(Math.round((width / height) * 10), 30);
});

test('WhatsApp and mailto helpers never copy the office phone and keep wa.me / mailto only', () => {
  assert.equal(sanitizeOfficeWhatsappNumber(''), null);
  assert.equal(sanitizeOfficeWhatsappNumber('+972 50-111-1111'), '972501111111');
  assert.throws(() => sanitizeOfficeWhatsappNumber('03-1234567'), /INVALID_OFFICE_WHATSAPP/);
  assert.throws(() => sanitizeOfficeWhatsappNumber('123'), /INVALID_OFFICE_WHATSAPP/);
  const wa = buildWhatsappMeUrl('972501111111', 'שלום, ברצוני להעביר מסמכים לצורך הכנת הדוח השנתי לשנת 2025.');
  assert.match(wa, /^https:\/\/wa\.me\/972501111111\?text=/);
  assert.match(wa, /2025/);
  const mail = buildMailtoUrl('office@firm.co.il', 'מסמכים לדוח שנתי לשנת 2025');
  assert.equal(mail.startsWith('mailto:office@firm.co.il?subject='), true);
  assert.doesNotMatch(mail, /noreply@mailer/);
});
