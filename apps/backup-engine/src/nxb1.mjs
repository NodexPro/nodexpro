/**
 * NXB1 envelope — identical to Windows Kit Protect-NxFileAes / Unprotect-NxFileAes.
 * Magic "NXB1" + AES-256-CBC PKCS7 (IV || ciphertext) + HMAC-SHA256(key, IV||ciphertext).
 * Same 32-byte backup.key. Windows Restore-IsolatedLocal.ps1 can decrypt this output.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

export const NXB1_MAGIC = Buffer.from('NXB1', 'ascii');
const IV_LEN = 16;
const MAC_LEN = 32;
const KEY_LEN = 32;

export function parseBackupKey(raw) {
  if (Buffer.isBuffer(raw)) {
    if (raw.length !== KEY_LEN) throw new Error('Backup key must be 32 bytes.');
    return raw;
  }
  const text = String(raw ?? '').trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return Buffer.from(text, 'hex');
  const b64 = Buffer.from(text, 'base64');
  if (b64.length === KEY_LEN) return b64;
  throw new Error('Backup key must be 32 bytes (hex or base64).');
}

export function protectNxBuffer(plain, key) {
  const keyBuf = parseBackupKey(key);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-cbc', keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const payload = Buffer.concat([iv, encrypted]);
  const mac = createHmac('sha256', keyBuf).update(payload).digest();
  return Buffer.concat([NXB1_MAGIC, payload, mac]);
}

export function unprotectNxBuffer(raw, key) {
  const keyBuf = parseBackupKey(key);
  if (!Buffer.isBuffer(raw) || raw.length < 4 + IV_LEN + MAC_LEN) {
    throw new Error('Encrypted backup is too small.');
  }
  if (!raw.subarray(0, 4).equals(NXB1_MAGIC)) {
    throw new Error('Not a NodexPro encrypted backup.');
  }
  const mac = raw.subarray(raw.length - MAC_LEN);
  const payload = raw.subarray(4, raw.length - MAC_LEN);
  const expect = createHmac('sha256', keyBuf).update(payload).digest();
  if (mac.length !== expect.length || !timingSafeEqual(mac, expect)) {
    throw new Error('HMAC verification failed. Wrong key or corrupt archive.');
  }
  const iv = payload.subarray(0, IV_LEN);
  const encrypted = payload.subarray(IV_LEN);
  const decipher = createDecipheriv('aes-256-cbc', keyBuf, iv);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function verifyNxHmac(raw, key) {
  try {
    unprotectNxBuffer(raw, key);
    return true;
  } catch {
    return false;
  }
}

export async function protectNxFile(inFile, outFile, key) {
  const plain = await readFile(inFile);
  await writeFile(outFile, protectNxBuffer(plain, key));
}

export async function unprotectNxFile(inFile, outFile, key) {
  const raw = await readFile(inFile);
  await writeFile(outFile, unprotectNxBuffer(raw, key));
}

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex').toUpperCase();
}
