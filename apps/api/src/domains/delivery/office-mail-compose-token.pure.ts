/**
 * Signed /mail chooser token. The office recipient is bound at send time;
 * the public page never trusts unsigned `to=` query values.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const OFFICE_MAIL_COMPOSE_TOKEN_TTL_MS = 400 * 24 * 60 * 60 * 1000;
export const OFFICE_MAIL_COMPOSE_TOKEN_MAX_LEN = 512;
const HMAC_PURPOSE = 'nx-office-mail-v1';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const YEAR_MIN = 1990;
const YEAR_MAX = 2200;

export type OfficeMailComposeKind = 'annual' | 'capital';

export type OfficeMailComposeVerified = {
  officeEmail: string;
  kind: OfficeMailComposeKind;
  reportingYear: number | null;
};

export type OfficeMailComposeAggregate = {
  aggregate_key: 'office_mail_compose';
  office_email: string;
  kind: OfficeMailComposeKind;
  reporting_year: number | null;
};

export function sanitizeOfficeMailComposeAddress(raw: string | null | undefined): string | null {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  if (/[\u0000-\u001F\u007F<>"\\]/.test(email)) return null;
  return email;
}

export function parseOfficeMailComposeReportingYear(value: unknown): number | null {
  const year = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(year) || year < YEAR_MIN || year > YEAR_MAX) return null;
  return year;
}

export function isOfficeMailComposeTokenShape(raw: string | null | undefined): boolean {
  const token = String(raw ?? '').trim();
  return Boolean(token) && token.length <= OFFICE_MAIL_COMPOSE_TOKEN_MAX_LEN && TOKEN_RE.test(token);
}

function signBody(secret: string, body: string): string {
  return createHmac('sha256', `${HMAC_PURPOSE}:${secret}`).update(body).digest('base64url');
}

function signaturesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function encodePayload(input: {
  officeEmail: string;
  kind: OfficeMailComposeKind;
  reportingYear: number | null;
  exp: number;
}): string {
  const year = input.reportingYear == null ? '' : String(input.reportingYear);
  return Buffer.from(`v1|${input.officeEmail}|${input.kind}|${year}|${input.exp}`, 'utf8').toString('base64url');
}

function decodePayload(body: string): {
  officeEmail: string;
  kind: OfficeMailComposeKind;
  reportingYear: number | null;
  exp: number;
} | null {
  let decoded: string;
  try {
    decoded = Buffer.from(body, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const parts = decoded.split('|');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const officeEmail = sanitizeOfficeMailComposeAddress(parts[1]);
  if (!officeEmail) return null;
  const kindRaw = String(parts[2] ?? '').trim();
  if (kindRaw !== 'annual' && kindRaw !== 'capital') return null;
  const yearPart = String(parts[3] ?? '');
  const reportingYear = yearPart ? parseOfficeMailComposeReportingYear(yearPart) : null;
  if (yearPart && reportingYear == null) return null;
  if (kindRaw === 'annual' && reportingYear == null) return null;
  if (kindRaw === 'capital' && reportingYear != null) return null;
  const exp = Number(parts[4]);
  if (!Number.isInteger(exp) || exp <= 0) return null;
  return { officeEmail, kind: kindRaw, reportingYear, exp };
}

export function signOfficeMailComposeToken(input: {
  secret: string;
  officeEmail: string;
  kind: OfficeMailComposeKind;
  reportingYear?: number | null;
  nowMs: number;
  ttlMs?: number;
}): string {
  const secret = String(input.secret ?? '');
  if (!secret) return '';
  const officeEmail = sanitizeOfficeMailComposeAddress(input.officeEmail);
  if (!officeEmail) return '';
  const kind: OfficeMailComposeKind = input.kind === 'capital' ? 'capital' : 'annual';
  const reportingYear = kind === 'annual' ? parseOfficeMailComposeReportingYear(input.reportingYear) : null;
  if (kind === 'annual' && reportingYear == null) return '';
  const ttlMs = input.ttlMs ?? OFFICE_MAIL_COMPOSE_TOKEN_TTL_MS;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return '';
  const exp = Math.floor((input.nowMs + ttlMs) / 1000);
  const body = encodePayload({ officeEmail, kind, reportingYear, exp });
  return `${body}.${signBody(secret, body)}`;
}

export function verifyOfficeMailComposeToken(input: {
  token: string | null | undefined;
  secret: string;
  nowMs: number;
}): OfficeMailComposeVerified | null {
  const secret = String(input.secret ?? '');
  if (!secret || !isOfficeMailComposeTokenShape(input.token)) return null;
  const token = String(input.token).trim();
  const dot = token.indexOf('.');
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig || !signaturesMatch(sig, signBody(secret, body))) return null;
  const payload = decodePayload(body);
  if (!payload) return null;
  if (payload.exp * 1000 <= input.nowMs) return null;
  return {
    officeEmail: payload.officeEmail,
    kind: payload.kind,
    reportingYear: payload.reportingYear,
  };
}

export function buildOfficeMailComposeAggregate(
  verified: OfficeMailComposeVerified,
): OfficeMailComposeAggregate {
  return {
    aggregate_key: 'office_mail_compose',
    office_email: verified.officeEmail,
    kind: verified.kind,
    reporting_year: verified.reportingYear,
  };
}

export function officeMailComposeQueryIsUnsafe(query: Record<string, unknown> | URLSearchParams): boolean {
  const read = (key: string): string => {
    if (query instanceof URLSearchParams) return String(query.get(key) ?? '');
    const value = query[key];
    if (Array.isArray(value)) return String(value[0] ?? '');
    return value == null ? '' : String(value);
  };
  return Boolean(read('redirect') || read('next') || read('url') || read('return'));
}
