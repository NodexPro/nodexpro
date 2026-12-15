/**
 * Safe external http(s) href. Rejects javascript:, data:, and other schemes.
 * Strips embedded credentials. Host-only values get an https:// prefix so
 * previously stored links without a scheme still open.
 */
export function safeExternalHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (/[\s<>]/.test(trimmed)) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) {
    url.username = '';
    url.password = '';
  }
  if (!url.hostname) return null;
  return url.toString();
}
