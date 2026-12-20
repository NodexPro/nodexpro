import { createHash, timingSafeEqual } from 'node:crypto';

export const SCANNER_AUTHORIZATION_SCHEME = 'NxScanner';

export function parseScannerAuthorization(header: string | null | undefined): string | null {
  const raw = String(header ?? '').trim();
  const prefix = `${SCANNER_AUTHORIZATION_SCHEME} `;
  if (!raw.startsWith(prefix)) return null;
  const token = raw.slice(prefix.length).trim();
  if (!token || token.length < 24 || token.length > 256) return null;
  return token;
}

export function scannerWorkerTokenMatches(
  expected: string | null | undefined,
  presented: string | null | undefined,
): boolean {
  const left = String(expected ?? '');
  const right = String(presented ?? '');
  if (!left || !right || left.length !== right.length) return false;
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}
