/** Public mail chooser: signed token only, no client identity, no open redirect. */

export const OFFICE_MAIL_COMPOSE_PATH = '/mail';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const TOKEN_MAX_LEN = 512;
const YEAR_MIN = 1990;
const YEAR_MAX = 2200;

export type OfficeMailComposeKind = 'annual' | 'capital';

export type OfficeMailComposeQuery = {
  token: string;
};

export function sanitizeOfficeMailAddress(raw: string | null | undefined): string | null {
  const email = String(raw ?? '').trim();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  if (/[\u0000-\u001F\u007F<>"\\]/.test(email)) return null;
  return email;
}

export function parseOfficeMailComposeKind(raw: string | null | undefined): OfficeMailComposeKind | null {
  const kind = String(raw ?? '').trim();
  if (kind === 'capital' || kind === 'annual') return kind;
  return null;
}

export function parseOfficeMailComposeReportingYear(raw: unknown): number | null {
  const year = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(year) || year < YEAR_MIN || year > YEAR_MAX) return null;
  return year;
}

export function parseOfficeMailComposeSearch(search: string): OfficeMailComposeQuery | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('redirect') || params.get('next') || params.get('url') || params.get('return')) {
    return null;
  }
  const token = String(params.get('c') ?? '').trim();
  if (!token || token.length > TOKEN_MAX_LEN || !TOKEN_RE.test(token)) return null;
  return { token };
}

export function officeMailComposeSubject(
  kind: OfficeMailComposeKind,
  language: string,
  reportingYear?: number | null,
): string {
  if (kind === 'capital') {
    if (language === 'en') return 'Documents for capital declaration';
    if (language === 'ru') return 'Документы для декларации о капитале';
    return 'מסמכים להצהרת הון';
  }
  const year = parseOfficeMailComposeReportingYear(reportingYear);
  if (year == null) return '';
  if (language === 'en') return `Documents for the ${year} annual tax return`;
  if (language === 'ru') return `Документы для годового отчёта за ${year} год`;
  return `מסמכים לדוח שנתי לשנת ${year}`;
}

export function buildOfficeMailtoHref(officeEmail: string, subject: string): string {
  const to = sanitizeOfficeMailAddress(officeEmail);
  if (!to || /[\r\n]/.test(subject)) return '';
  return `mailto:${to}?subject=${encodeURIComponent(subject)}`;
}
