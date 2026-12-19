/**
 * Shared office-branded client email builder.
 * Delivery transport stays generic; callers supply org-scoped facts.
 * Wire new document types here — do not add a second email engine.
 */

export const OFFICE_BRANDED_CLIENT_FROM_EMAIL = 'noreply@mailer.nodexpro.com';

export const OFFICE_BRANDED_CLIENT_DOCUMENT_TYPES = ['annual_client_document_list'] as const;
export type OfficeBrandedClientDocumentType = (typeof OFFICE_BRANDED_CLIENT_DOCUMENT_TYPES)[number];

export type OfficeBrandedClientEmailLanguage = 'he' | 'en' | 'ru';
export type OfficeBrandedClientEmailDirection = 'rtl' | 'ltr';

const DISPLAY_NAME_MAX = 78;
const YEAR_MIN = 1990;
const YEAR_MAX = 2200;

export type OfficeDocumentDisplayNameInput = {
  displayNameOnDocuments?: string | null;
  organizationName?: string | null;
  organizationsName?: string | null;
};

export type OfficeBrandedClientEmailInput = {
  organizationId: string;
  documentType: OfficeBrandedClientDocumentType;
  reportingPeriodYear: number;
  officeDisplayName: string;
  language: string | null | undefined;
  recipientEmail: string;
};

export type OfficeBrandedClientEmailBuilt = {
  fromEmail: typeof OFFICE_BRANDED_CLIENT_FROM_EMAIL;
  fromDisplayName: string;
  to: string;
  replyTo: null;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  attachmentFilename: string;
  language: OfficeBrandedClientEmailLanguage;
  textDirection: OfficeBrandedClientEmailDirection;
};

/** Same office letterhead chain as Annual PDF: documents display name → org settings name → organizations.name. */
export function resolveOfficeDocumentDisplayName(input: OfficeDocumentDisplayNameInput): string {
  for (const value of [input.displayNameOnDocuments, input.organizationName, input.organizationsName]) {
    const trimmed = String(value ?? '').trim();
    if (trimmed) return trimmed;
  }
  return '';
}

/** Strip CR/LF, quotes, angles, and controls so a display name cannot inject headers. */
export function sanitizeEmailDisplayName(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\u0080-\u009F]/g, '')
    .replace(/[\r\n]/g, '')
    .replace(/[<>"\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DISPLAY_NAME_MAX);
}

export function sanitizeAttachmentFilename(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\r\n\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return cleaned || 'document.pdf';
}

/** Same HE/EN/RU mapping as Client Operations printable correspondence (`printableReportLang`). */
export function resolveOfficeBrandedClientEmailLanguage(
  value: unknown,
): OfficeBrandedClientEmailLanguage {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'he' || raw === 'en' || raw === 'ru') return raw;
  return 'he';
}

export function officeBrandedClientEmailDirection(
  language: OfficeBrandedClientEmailLanguage,
): OfficeBrandedClientEmailDirection {
  return language === 'he' ? 'rtl' : 'ltr';
}

export function parseOfficeBrandedReportingYear(value: unknown): number | null {
  const year = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(year) || year < YEAR_MIN || year > YEAR_MAX) return null;
  return year;
}

/**
 * When `from_display_name` is set on the Production Resend route, pin From to the
 * shared mailer domain and the sanitized office name. Ignore office mailbox addresses.
 */
export function officeBrandedSenderOverride(
  fromDisplayName: string | null | undefined,
): { fromName: string; fromEmail: typeof OFFICE_BRANDED_CLIENT_FROM_EMAIL } | null {
  if (typeof fromDisplayName !== 'string') return null;
  return {
    fromName: sanitizeEmailDisplayName(fromDisplayName) || 'NodexPro',
    fromEmail: OFFICE_BRANDED_CLIENT_FROM_EMAIL,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function annualCopy(
  language: OfficeBrandedClientEmailLanguage,
  year: number,
): { subject: string; greeting: string; body: string; closing: string; footer: string; filename: string } {
  if (language === 'en') {
    return {
      subject: `Documents required for the ${year} annual tax return`,
      greeting: 'Hello,',
      body: `Attached is the list of documents required for the ${year} annual tax return.`,
      closing: 'Kind regards,',
      footer: 'This message was sent automatically. Please do not reply to this email.',
      filename: `Documents for ${year} annual tax return.pdf`,
    };
  }
  if (language === 'ru') {
    return {
      subject: `Документы для подачи годового налогового отчёта за ${year} год`,
      greeting: 'Здравствуйте,',
      body: `Во вложении список документов, необходимых для подачи годового налогового отчёта за ${year} год.`,
      closing: 'С уважением,',
      footer: 'Это сообщение отправлено автоматически. Пожалуйста, не отвечайте на это письмо.',
      filename: `Документы для годового отчёта ${year}.pdf`,
    };
  }
  return {
    subject: `מסמכים לצורך הגשת דוח שנתי לשנת ${year}`,
    greeting: 'שלום רב,',
    body: `מצורפת רשימת המסמכים הנדרשים לצורך הגשת הדוח השנתי לשנת ${year}.`,
    closing: 'בברכה,',
    footer: 'הודעה זו נשלחה באופן אוטומטי. אין להשיב למייל זה.',
    filename: `רשימת מסמכים דוח שנתי ${year}.pdf`,
  };
}

export function buildOfficeBrandedClientEmail(
  input: OfficeBrandedClientEmailInput,
): OfficeBrandedClientEmailBuilt {
  if (!String(input.organizationId ?? '').trim()) {
    throw new Error('organization_id is required');
  }
  if (input.documentType !== 'annual_client_document_list') {
    throw new Error('office_branded_document_type_unsupported');
  }
  const to = String(input.recipientEmail ?? '').trim();
  if (!to || !to.includes('@')) {
    throw new Error('recipient_email_required');
  }
  const year = parseOfficeBrandedReportingYear(input.reportingPeriodYear);
  if (year == null) {
    throw new Error('reporting_period_year_required');
  }
  const language = resolveOfficeBrandedClientEmailLanguage(input.language);
  const fromDisplayName = sanitizeEmailDisplayName(input.officeDisplayName);
  if (!fromDisplayName) {
    throw new Error('office_display_name_required');
  }
  const copy = annualCopy(language, year);
  const direction = officeBrandedClientEmailDirection(language);
  const bodyText = [copy.greeting, '', copy.body, '', `${copy.closing}`, fromDisplayName, '', copy.footer].join('\n');
  const bodyHtml = [
    `<!DOCTYPE html><html lang="${language}" dir="${direction}"><head><meta charset="utf-8"></head>`,
    `<body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#111111;background:#ffffff;">`,
    `<p>${escapeHtml(copy.greeting)}</p>`,
    `<p>${escapeHtml(copy.body)}</p>`,
    `<p>${escapeHtml(copy.closing)}<br>${escapeHtml(fromDisplayName)}</p>`,
    `<p style="margin-top:24px;font-size:13px;color:#555555;">${escapeHtml(copy.footer)}</p>`,
    `</body></html>`,
  ].join('');
  return {
    fromEmail: OFFICE_BRANDED_CLIENT_FROM_EMAIL,
    fromDisplayName,
    to,
    replyTo: null,
    subject: copy.subject,
    bodyText,
    bodyHtml,
    attachmentFilename: sanitizeAttachmentFilename(copy.filename),
    language,
    textDirection: direction,
  };
}
