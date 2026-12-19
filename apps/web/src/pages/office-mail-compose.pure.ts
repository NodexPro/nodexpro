/** Public mail chooser: office address only, no client identity, no open redirect. */

export const OFFICE_MAIL_COMPOSE_PATH = '/mail';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type OfficeMailComposeKind = 'annual' | 'capital';

export type OfficeMailComposeQuery = {
  officeEmail: string;
  kind: OfficeMailComposeKind;
};

export function sanitizeOfficeMailAddress(raw: string | null | undefined): string | null {
  const email = String(raw ?? '').trim();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  if (/[\u0000-\u001F\u007F<>"\\]/.test(email)) return null;
  return email;
}

export function parseOfficeMailComposeKind(raw: string | null | undefined): OfficeMailComposeKind {
  return String(raw ?? '').trim() === 'capital' ? 'capital' : 'annual';
}

export function parseOfficeMailComposeSearch(search: string): OfficeMailComposeQuery | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('redirect') || params.get('next') || params.get('url') || params.get('return')) {
    return null;
  }
  const officeEmail = sanitizeOfficeMailAddress(params.get('to'));
  if (!officeEmail) return null;
  return {
    officeEmail,
    kind: parseOfficeMailComposeKind(params.get('k')),
  };
}

export function officeMailComposeSubject(kind: OfficeMailComposeKind, language: string): string {
  if (kind === 'capital') {
    if (language === 'en') return 'Documents for capital declaration';
    if (language === 'ru') return 'Документы для декларации о капитале';
    return 'מסמכים להצהרת הון';
  }
  if (language === 'en') return 'Documents for the annual tax return';
  if (language === 'ru') return 'Документы для годового отчёта';
  return 'מסמכים לדוח שנתי';
}

export function buildOfficeMailtoHref(officeEmail: string, subject: string): string {
  const to = sanitizeOfficeMailAddress(officeEmail);
  if (!to) return '';
  return `mailto:${to}?subject=${encodeURIComponent(subject)}`;
}

export function buildOfficeMailChooserPath(officeEmail: string, kind: OfficeMailComposeKind): string {
  const to = sanitizeOfficeMailAddress(officeEmail);
  if (!to) return '';
  const params = new URLSearchParams();
  params.set('to', to);
  params.set('k', kind === 'capital' ? 'capital' : 'annual');
  return `${OFFICE_MAIL_COMPOSE_PATH}?${params.toString()}`;
}
