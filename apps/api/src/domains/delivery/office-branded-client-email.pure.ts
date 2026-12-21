/**
 * Shared office-branded client email builder.
 * Delivery transport stays generic; callers supply org-scoped facts.
 * Wire new document types here — do not add a second email engine.
 */

export const OFFICE_BRANDED_CLIENT_FROM_EMAIL = 'noreply@mailer.nodexpro.com';
export const NODEXPRO_POWERED_BY_URL = 'https://www.nodexpro.com';
export const NODEXPRO_POWERED_BY_LABEL = 'Powered by NodexPro';
export const OFFICE_LOGO_CONTENT_ID = 'office-logo';
export const OFFICE_MAIL_COMPOSE_PATH = '/mail';
const CHANNEL_BUTTON_BG = '#123756';
const CHANNEL_BUTTON_FG = '#FFFFFF';

export const OFFICE_BRANDED_CLIENT_DOCUMENT_TYPES = [
  'annual_client_document_list',
  'capital_client_document_list',
] as const;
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

export type OfficeBrandedClientEmailChannelId = 'docflow' | 'whatsapp' | 'email';

export type OfficeBrandedClientEmailChannel = {
  id: OfficeBrandedClientEmailChannelId;
  href: string;
  title: string;
  subtitle: string;
  highlight: boolean;
  visibleAddress?: string | null;
};

export type OfficeBrandedClientEmailInput = {
  organizationId: string;
  documentType: OfficeBrandedClientDocumentType;
  reportingPeriodYear?: number | null;
  officeDisplayName: string;
  clientDisplayName?: string | null;
  language: string | null | undefined;
  recipientEmail: string;
  includeOfficeLogo?: boolean;
  officeLogoContentId?: string | null;
  channels?: readonly OfficeBrandedClientEmailChannel[] | null;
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
  includeOfficeLogo: boolean;
  officeLogoContentId: string | null;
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

function parseAbsoluteHttpsUrl(raw: string | null | undefined): URL | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed.replace(/^\/+/, '')}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || !url.hostname) return null;
    if (url.username || url.password) return null;
    if (url.searchParams.get('redirect') || url.searchParams.get('next') || url.searchParams.get('url') || url.searchParams.get('return')) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

/** WHATWG-normalized https URL. Rejects http, mailto, and `https:host` as an HTML href. */
export function normalizeAbsoluteHttpsHref(raw: string | null | undefined): string {
  const url = parseAbsoluteHttpsUrl(raw);
  return url ? url.toString() : '';
}

export function normalizeAbsoluteHttpsOrigin(raw: string | null | undefined): string {
  const url = parseAbsoluteHttpsUrl(raw);
  return url ? url.origin : '';
}

/**
 * Webmail (Walla) treats `https:www.example.com/path` as a relative path of the inbox origin.
 * Encoding the slashes keeps the href absolute after sanitizers strip literal `//`.
 */
export function encodeAbsoluteHttpsHrefForEmailHtml(raw: string | null | undefined): string {
  const normalized = normalizeAbsoluteHttpsHref(raw);
  if (!normalized.toLowerCase().startsWith('https://')) return '';
  return `https:&#47;&#47;${escapeHtml(normalized.slice('https://'.length))}`;
}

export function personalClientEmailGreeting(
  language: OfficeBrandedClientEmailLanguage,
  clientDisplayName?: string | null,
): string {
  const name = String(clientDisplayName ?? '').trim();
  if (language === 'en') return name ? `Hello, ${name},` : 'Hello,';
  if (language === 'ru') return name ? `Здравствуйте, ${name},` : 'Здравствуйте,';
  return name ? `שלום, ${name},` : 'שלום רב,';
}

function annualCopy(
  language: OfficeBrandedClientEmailLanguage,
  year: number,
): {
  subject: string;
  greeting: string;
  intro: string;
  request: string;
  closing: string;
  footer: string;
  filename: string;
  channelsHeading: string;
  docflowTitle: string;
  docflowSubtitle: string;
  whatsappTitle: string;
  whatsappSubtitle: string;
  emailTitle: string;
  emailSubtitle: string;
  whatsappPreset: string;
  replySubject: string;
} {
  if (language === 'en') {
    return {
      subject: `Document list for filing the ${year} annual tax return`,
      greeting: 'Hello,',
      intro: `In preparation for the ${year} annual tax return, the list of required documents is attached.`,
      request: 'Please send the documents to our office according to the attached list.',
      closing: 'Kind regards,',
      footer: 'This message was sent automatically. Please do not reply to this message.',
      filename: `Documents for ${year} annual tax return.pdf`,
      channelsHeading: 'Choose how to send us the documents',
      docflowTitle: 'DocFlow',
      docflowSubtitle: 'Secure upload',
      whatsappTitle: 'WhatsApp',
      whatsappSubtitle: 'Send documents',
      emailTitle: 'Email',
      emailSubtitle: 'Send documents',
      whatsappPreset: `Hello, I would like to send documents for the ${year} annual tax return.`,
      replySubject: `Documents for the ${year} annual tax return`,
    };
  }
  if (language === 'ru') {
    return {
      subject: `Список документов для подачи годового налогового отчёта за ${year} год`,
      greeting: 'Здравствуйте,',
      intro: `К подготовке годового налогового отчёта за ${year} год прилагается список необходимых документов.`,
      request: 'Просим передать в наш офис документы согласно приложенному списку.',
      closing: 'С уважением,',
      footer: 'Это сообщение отправлено автоматически. Пожалуйста, не отвечайте на это сообщение.',
      filename: `Документы для годового отчёта ${year}.pdf`,
      channelsHeading: 'Выберите, как передать нам документы',
      docflowTitle: 'DocFlow',
      docflowSubtitle: 'Защищённая загрузка',
      whatsappTitle: 'WhatsApp',
      whatsappSubtitle: 'Отправка документов',
      emailTitle: 'Email',
      emailSubtitle: 'Отправка документов',
      whatsappPreset: `Здравствуйте, хочу передать документы для подготовки годового отчёта за ${year} год.`,
      replySubject: `Документы для годового отчёта за ${year} год`,
    };
  }
  return {
    subject: `רשימת מסמכים להגשת דוח שנתי לשנת ${year}`,
    greeting: 'שלום רב,',
    intro: `לקראת הכנת הדוח השנתי לשנת ${year}, מצורפת רשימת המסמכים הנדרשים.`,
    request: 'נבקש להעביר למשרדנו את המסמכים בהתאם לרשימה המצורפת.',
    closing: 'בברכה,',
    footer: 'הודעה זו נשלחה באופן אוטומטי. אין להשיב להודעה זו.',
    filename: `רשימת מסמכים דוח שנתי ${year}.pdf`,
    channelsHeading: 'בחרו כיצד להעביר אלינו את המסמכים',
    docflowTitle: 'DocFlow',
    docflowSubtitle: 'העלאה מאובטחת',
    whatsappTitle: 'WhatsApp',
    whatsappSubtitle: 'שליחת מסמכים',
    emailTitle: 'Email',
    emailSubtitle: 'שליחת מסמכים',
    whatsappPreset: `שלום, ברצוני להעביר מסמכים לצורך הכנת הדוח השנתי לשנת ${year}.`,
    replySubject: `מסמכים לדוח שנתי לשנת ${year}`,
  };
}

export function annualClientDocumentChannelCopy(
  language: string | null | undefined,
  year: number,
): ReturnType<typeof annualCopy> {
  const parsed = parseOfficeBrandedReportingYear(year);
  if (parsed == null) throw new Error('reporting_period_year_required');
  return annualCopy(resolveOfficeBrandedClientEmailLanguage(language), parsed);
}

function capitalCopy(language: OfficeBrandedClientEmailLanguage): ReturnType<typeof annualCopy> {
  const channels = annualCopy(language, 2000);
  if (language === 'en') {
    return {
      ...channels,
      subject: 'Document list for preparing a capital declaration',
      greeting: 'Hello,',
      intro: 'In preparation for the capital declaration, the list of required documents is attached.',
      request: 'Please send the documents to our office according to the attached list.',
      closing: 'Kind regards,',
      filename: 'Documents for capital declaration.pdf',
      whatsappPreset: 'Hello, I would like to send documents for preparing a capital declaration.',
      replySubject: 'Documents for capital declaration',
    };
  }
  if (language === 'ru') {
    return {
      ...channels,
      subject: 'Список документов для подготовки декларации о капитале',
      greeting: 'Здравствуйте,',
      intro: 'К подготовке декларации о капитале прилагается список необходимых документов.',
      request: 'Просим передать в наш офис документы согласно приложенному списку.',
      closing: 'С уважением,',
      filename: 'Документы для декларации о капитале.pdf',
      whatsappPreset: 'Здравствуйте, хочу передать документы для подготовки декларации о капитале.',
      replySubject: 'Документы для декларации о капитале',
    };
  }
  return {
    ...channels,
    subject: 'רשימת מסמכים לצורך הכנת הצהרת הון',
    greeting: 'שלום רב,',
    intro: 'לקראת הכנת הצהרת ההון, מצורפת רשימת המסמכים הנדרשים.',
    request: 'נבקש להעביר למשרדנו את המסמכים בהתאם לרשימה המצורפת.',
    closing: 'בברכה,',
    filename: 'רשימת מסמכים הצהרת הון.pdf',
    whatsappPreset: 'שלום, ברצוני להעביר מסמכים לצורך הכנת הצהרת הון.',
    replySubject: 'מסמכים להצהרת הון',
  };
}

export function capitalClientDocumentChannelCopy(
  language: string | null | undefined,
): ReturnType<typeof annualCopy> {
  return capitalCopy(resolveOfficeBrandedClientEmailLanguage(language));
}

function safeChannelHref(raw: string): string {
  return normalizeAbsoluteHttpsHref(raw);
}

export function buildOfficeMailChooserUrl(
  publicBaseUrl: string | null | undefined,
  signedToken: string,
): string {
  const token = String(signedToken ?? '').trim();
  if (!token || token.length > 512 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return '';
  const origin = normalizeAbsoluteHttpsOrigin(publicBaseUrl);
  if (!origin) return '';
  try {
    const url = new URL(`${origin}${OFFICE_MAIL_COMPOSE_PATH}`);
    url.search = '';
    url.searchParams.set('c', token);
    return normalizeAbsoluteHttpsHref(url.toString());
  } catch {
    return '';
  }
}

function channelIconHtml(id: OfficeBrandedClientEmailChannelId): string {
  if (id === 'docflow') return '&#128274;';
  if (id === 'whatsapp') return '&#128172;';
  return '&#9993;';
}

function renderChannelsHtml(
  channels: readonly OfficeBrandedClientEmailChannel[],
  heading: string,
  align: 'right' | 'left',
): string {
  if (!channels.length) return '';
  const cells = channels
    .map((channel) => {
      const href = safeChannelHref(channel.href);
      if (!href) return '';
      return `<td style="padding:0 4px;width:33%;vertical-align:top;">
        <a href="${encodeAbsoluteHttpsHrefForEmailHtml(href)}" style="display:inline-block;width:100%;box-sizing:border-box;text-decoration:none;background:${CHANNEL_BUTTON_BG};color:${CHANNEL_BUTTON_FG};border-radius:6px;padding:10px 8px;text-align:center;font-size:13px;font-weight:700;line-height:1.2;min-height:44px;">
          <span style="display:block;font-size:16px;line-height:1;margin:0 0 4px;">${channelIconHtml(channel.id)}</span>
          ${escapeHtml(channel.title)}<br>
          <span style="display:inline-block;margin-top:3px;font-size:11px;font-weight:500;color:${CHANNEL_BUTTON_FG};">${escapeHtml(channel.subtitle)}</span>
        </a>
      </td>`;
    })
    .join('');
  const emailFallback = channels
    .filter((channel) => channel.id === 'email')
    .map((channel) => {
      const address = String(channel.visibleAddress ?? '').trim();
      if (!address || !address.includes('@')) return '';
      const href = safeChannelHref(channel.href);
      if (!href) return '';
      return `<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#5A6B70;text-align:center;"><a href="${encodeAbsoluteHttpsHrefForEmailHtml(href)}" style="color:#5A6B70;text-decoration:underline;">${escapeHtml(address)}</a></p>`;
    })
    .find(Boolean) ?? '';
  return `<p style="margin:20px 0 10px;font-size:15px;font-weight:700;text-align:${align};">${escapeHtml(heading)}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0;"><tr>${cells}</tr></table>
    ${emailFallback}`;
}

/** Office logo at the top, reader's physical left, independent of HE/EN/RU direction. */
export function renderOfficeLogoOnReaderLeftHtml(logoHtml: string): string {
  const html = String(logoHtml ?? '').trim();
  if (!html) return '';
  return `<div dir="ltr" style="direction:ltr;text-align:left;margin:0 0 16px;">${html}</div>`;
}

export function renderOfficeBrandedSignatureHtml(signatureNameHtml: string): string {
  return `<div style="margin:18px 0 0;">${signatureNameHtml}</div>`;
}

function renderChannelsText(channels: readonly OfficeBrandedClientEmailChannel[], heading: string): string {
  if (!channels.length) return '';
  const lines = channels.map((channel) => `${channel.title} — ${channel.subtitle}: ${channel.href}`);
  return [heading, ...lines, ''].join('\n');
}

export function buildOfficeBrandedClientEmail(
  input: OfficeBrandedClientEmailInput,
): OfficeBrandedClientEmailBuilt {
  if (!String(input.organizationId ?? '').trim()) {
    throw new Error('organization_id is required');
  }
  if (
    input.documentType !== 'annual_client_document_list' &&
    input.documentType !== 'capital_client_document_list'
  ) {
    throw new Error('office_branded_document_type_unsupported');
  }
  const to = String(input.recipientEmail ?? '').trim();
  if (!to || !to.includes('@')) {
    throw new Error('recipient_email_required');
  }
  const language = resolveOfficeBrandedClientEmailLanguage(input.language);
  const fromDisplayName = sanitizeEmailDisplayName(input.officeDisplayName);
  if (!fromDisplayName) {
    throw new Error('office_display_name_required');
  }
  let copy: ReturnType<typeof annualCopy>;
  if (input.documentType === 'capital_client_document_list') {
    copy = capitalCopy(language);
  } else {
    const year = parseOfficeBrandedReportingYear(input.reportingPeriodYear);
    if (year == null) {
      throw new Error('reporting_period_year_required');
    }
    copy = annualCopy(language, year);
  }
  const direction = officeBrandedClientEmailDirection(language);
  const align = direction === 'rtl' ? 'right' : 'left';
  const channels = (input.channels ?? []).filter((channel) => safeChannelHref(channel.href));
  const includeOfficeLogo = Boolean(input.includeOfficeLogo);
  const logoCid = includeOfficeLogo
    ? String(input.officeLogoContentId ?? OFFICE_LOGO_CONTENT_ID).trim() || OFFICE_LOGO_CONTENT_ID
    : null;
  const greeting = personalClientEmailGreeting(language, input.clientDisplayName);
  const logoHtml = logoCid
    ? `<img src="cid:${escapeHtml(logoCid)}" alt="" width="72" style="display:block;border:0;outline:none;text-decoration:none;max-width:72px;height:auto;margin:0;" />`
    : '';
  const signatureNameHtml = `<p style="margin:0;text-align:${align};">${escapeHtml(copy.closing)}<br>${escapeHtml(fromDisplayName)}</p>`;
  const logoHeaderHtml = renderOfficeLogoOnReaderLeftHtml(logoHtml);
  const signatureHtml = renderOfficeBrandedSignatureHtml(signatureNameHtml);
  const channelsHtml = renderChannelsHtml(channels, copy.channelsHeading, align);
  const bodyText = [
    greeting,
    '',
    copy.intro,
    '',
    copy.request,
    '',
    renderChannelsText(channels, copy.channelsHeading).trimEnd(),
    copy.closing,
    fromDisplayName,
    '',
    copy.footer,
    '',
    `${NODEXPRO_POWERED_BY_LABEL} ${NODEXPRO_POWERED_BY_URL}`,
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
  const bodyHtml = `<!DOCTYPE html>
<html lang="${language}" dir="${direction}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ffffff;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#ffffff;">
    <tr><td align="center" style="padding:16px 8px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#12262B;font-size:16px;line-height:1.6;">
        <tr><td style="padding:20px 24px 8px;text-align:${align};">
          ${logoHeaderHtml}
          <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 12px;">${escapeHtml(copy.intro)}</p>
          <p style="margin:0 0 8px;">${escapeHtml(copy.request)}</p>
          ${channelsHtml}
          ${signatureHtml}
          <p style="margin:20px 0 0;font-size:13px;color:#5A6B70;">${escapeHtml(copy.footer)}</p>
        </td></tr>
        <tr><td style="padding:16px 24px 24px;text-align:${align};border-top:1px solid #E6EEEF;">
          <p style="margin:0;font-size:12px;color:#7A8A8E;">
            <a href="${encodeAbsoluteHttpsHrefForEmailHtml(NODEXPRO_POWERED_BY_URL)}" style="color:#7A8A8E;text-decoration:none;">${NODEXPRO_POWERED_BY_LABEL}</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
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
    includeOfficeLogo,
    officeLogoContentId: logoCid,
  };
}
