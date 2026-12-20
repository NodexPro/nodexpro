export const CLIENT_SECURE_DOCUMENT_INTAKE_PATH = '/collect';

export function parseClientSecureIntakeSearch(search: string): { token: string } | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('redirect') || params.get('next') || params.get('url') || params.get('return')) {
    return null;
  }
  const token = String(params.get('t') ?? '').trim();
  if (!token || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  return { token };
}

export function formatIntakeFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}
