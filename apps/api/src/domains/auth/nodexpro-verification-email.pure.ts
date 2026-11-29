/**
 * NodexPro GoTrue (Supabase Auth) email branding.
 * Dashboard templates must use the literal placeholder {{ .ConfirmationURL }}.
 * Never paste token_hash, {{ .Token }}, or SMTP secrets into git, logs, or chat.
 */

export const NODEXPRO_GOTRUE_CONFIRMATION_URL = '{{ .ConfirmationURL }}';

export const NODEXPRO_VERIFICATION_FROM_DISPLAY = 'NodexPro <noreply@nodexpro.com>';
export const NODEXPRO_VERIFICATION_SUBJECT = 'Confirm your NodexPro email';
export const NODEXPRO_VERIFICATION_TOKEN_TTL_HOURS = 24;

export const NODEXPRO_AUTH_SITE_URL = 'https://www.nodexpro.com';
export const NODEXPRO_LOGO_URL = 'https://www.nodexpro.com/nodexpro-logo.png';

export type NodexProGoTrueEmailKind = 'signup' | 'recovery' | 'invite' | 'magic_link' | 'email_change';

export const NODEXPRO_GOTRUE_EMAIL_KINDS: readonly NodexProGoTrueEmailKind[] = [
  'signup',
  'recovery',
  'invite',
  'magic_link',
  'email_change',
];

export const NODEXPRO_AUTH_REDIRECT_PATHS = [
  '/login',
  '/auth/confirm',
  '/auth/callback',
  '/reset-password',
] as const;

export const NODEXPRO_PRODUCTION_AUTH_ORIGINS = ['https://www.nodexpro.com', 'https://nodexpro.com'] as const;

export const NODEXPRO_AUTH_REDIRECT_ALLOWLIST: string[] = NODEXPRO_PRODUCTION_AUTH_ORIGINS.flatMap((origin) =>
  NODEXPRO_AUTH_REDIRECT_PATHS.map((path) => `${origin}${path}`),
);

const DEEP_OCEAN = {
  page: '#061428',
  card: '#0b1f3d',
  border: '#1a3a66',
  accent: '#268cff',
  text: '#e8eef7',
  muted: '#9fb3cc',
  buttonText: '#061428',
} as const;

export type AuthEmailLocale = 'en' | 'he' | 'ru';

type EmailCopy = {
  subject: string;
  title: string;
  intro: string;
  button: string;
  hint: string;
  pasteLink: string;
  footer: string;
};

const COPY: Record<NodexProGoTrueEmailKind, Record<AuthEmailLocale, EmailCopy>> = {
  signup: {
    en: {
      subject: NODEXPRO_VERIFICATION_SUBJECT,
      title: 'Confirm your email',
      intro: 'Welcome to NodexPro. Confirm this email address to activate your account and continue setup.',
      button: 'Confirm Email',
      hint: 'This link expires in 24 hours. If you did not create a NodexPro account, you can ignore this message.',
      pasteLink: 'If the button does not work, copy and paste this link into your browser:',
      footer: 'This message was sent by NodexPro. Please do not reply.',
    },
    he: {
      subject: 'אישור האימייל ב-NodexPro',
      title: 'אישור האימייל',
      intro: 'ברוכים הבאים ל-NodexPro. אשרו את כתובת האימייל כדי להפעיל את החשבון ולהמשיך.',
      button: 'אישור אימייל',
      hint: 'הקישור תקף ל-24 שעות. אם לא יצרתם חשבון NodexPro, אפשר להתעלם מההודעה.',
      pasteLink: 'אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:',
      footer: 'הודעה זו נשלחה על ידי NodexPro. אין להשיב למייל זה.',
    },
    ru: {
      subject: 'Подтвердите email NodexPro',
      title: 'Подтвердите email',
      intro: 'Добро пожаловать в NodexPro. Подтвердите этот адрес, чтобы активировать аккаунт и продолжить.',
      button: 'Подтвердить email',
      hint: 'Ссылка действует 24 часа. Если вы не создавали аккаунт NodexPro, просто проигнорируйте письмо.',
      pasteLink: 'Если кнопка не работает, скопируйте ссылку в браузер:',
      footer: 'Это сообщение отправлено NodexPro. Пожалуйста, не отвечайте на него.',
    },
  },
  recovery: {
    en: {
      subject: 'Reset your NodexPro password',
      title: 'Reset your password',
      intro: 'We received a request to reset the password for your NodexPro account. Use the button below to choose a new password.',
      button: 'Reset Password',
      hint: 'This link expires in 24 hours. If you did not request a password reset, you can ignore this message.',
      pasteLink: 'If the button does not work, copy and paste this link into your browser:',
      footer: 'This message was sent by NodexPro. Please do not reply.',
    },
    he: {
      subject: 'איפוס הסיסמה ב-NodexPro',
      title: 'איפוס הסיסמה',
      intro: 'התקבלה בקשה לאיפוס הסיסמה בחשבון NodexPro. לחצו על הכפתור כדי לבחור סיסמה חדשה.',
      button: 'איפוס סיסמה',
      hint: 'הקישור תקף ל-24 שעות. אם לא ביקשתם איפוס, אפשר להתעלם מההודעה.',
      pasteLink: 'אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:',
      footer: 'הודעה זו נשלחה על ידי NodexPro. אין להשיב למייל זה.',
    },
    ru: {
      subject: 'Сброс пароля NodexPro',
      title: 'Сброс пароля',
      intro: 'Мы получили запрос на сброс пароля аккаунта NodexPro. Нажмите кнопку, чтобы выбрать новый пароль.',
      button: 'Сбросить пароль',
      hint: 'Ссылка действует 24 часа. Если вы не запрашивали сброс, просто проигнорируйте письмо.',
      pasteLink: 'Если кнопка не работает, скопируйте ссылку в браузер:',
      footer: 'Это сообщение отправлено NodexPro. Пожалуйста, не отвечайте на него.',
    },
  },
  invite: {
    en: {
      subject: "You've been invited to NodexPro",
      title: 'You are invited',
      intro: 'You were invited to join an organization on NodexPro. Confirm this email to accept the invitation.',
      button: 'Accept Invitation',
      hint: 'This link expires in 24 hours. If you were not expecting this invitation, you can ignore this message.',
      pasteLink: 'If the button does not work, copy and paste this link into your browser:',
      footer: 'This message was sent by NodexPro. Please do not reply.',
    },
    he: {
      subject: 'הוזמנתם ל-NodexPro',
      title: 'הזמנה ל-NodexPro',
      intro: 'הוזמנתם להצטרף לארגון ב-NodexPro. אשרו את האימייל כדי לקבל את ההזמנה.',
      button: 'קבלת הזמנה',
      hint: 'הקישור תקף ל-24 שעות. אם לא ציפיתם להזמנה, אפשר להתעלם מההודעה.',
      pasteLink: 'אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:',
      footer: 'הודעה זו נשלחה על ידי NodexPro. אין להשיב למייל זה.',
    },
    ru: {
      subject: 'Вас пригласили в NodexPro',
      title: 'Приглашение в NodexPro',
      intro: 'Вас пригласили в организацию на NodexPro. Подтвердите email, чтобы принять приглашение.',
      button: 'Принять приглашение',
      hint: 'Ссылка действует 24 часа. Если вы не ожидали приглашение, просто проигнорируйте письмо.',
      pasteLink: 'Если кнопка не работает, скопируйте ссылку в браузер:',
      footer: 'Это сообщение отправлено NodexPro. Пожалуйста, не отвечайте на него.',
    },
  },
  magic_link: {
    en: {
      subject: 'Sign in to NodexPro',
      title: 'Sign in to NodexPro',
      intro: 'Use the button below to sign in to your NodexPro account. No password is required for this step.',
      button: 'Sign in',
      hint: 'This link expires in 24 hours. If you did not request a sign-in link, you can ignore this message.',
      pasteLink: 'If the button does not work, copy and paste this link into your browser:',
      footer: 'This message was sent by NodexPro. Please do not reply.',
    },
    he: {
      subject: 'כניסה ל-NodexPro',
      title: 'כניסה ל-NodexPro',
      intro: 'לחצו על הכפתור כדי להיכנס לחשבון NodexPro. בשלב זה אין צורך בסיסמה.',
      button: 'כניסה',
      hint: 'הקישור תקף ל-24 שעות. אם לא ביקשתם קישור כניסה, אפשר להתעלם מההודעה.',
      pasteLink: 'אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:',
      footer: 'הודעה זו נשלחה על ידי NodexPro. אין להשיב למייל זה.',
    },
    ru: {
      subject: 'Вход в NodexPro',
      title: 'Вход в NodexPro',
      intro: 'Нажмите кнопку, чтобы войти в аккаунт NodexPro. Пароль на этом шаге не нужен.',
      button: 'Войти',
      hint: 'Ссылка действует 24 часа. Если вы не запрашивали вход, просто проигнорируйте письмо.',
      pasteLink: 'Если кнопка не работает, скопируйте ссылку в браузер:',
      footer: 'Это сообщение отправлено NodexPro. Пожалуйста, не отвечайте на него.',
    },
  },
  email_change: {
    en: {
      subject: 'Confirm your new NodexPro email',
      title: 'Confirm your new email',
      intro: 'Confirm this email address to finish updating the login email on your NodexPro account.',
      button: 'Confirm Email',
      hint: 'This link expires in 24 hours. If you did not request an email change, you can ignore this message.',
      pasteLink: 'If the button does not work, copy and paste this link into your browser:',
      footer: 'This message was sent by NodexPro. Please do not reply.',
    },
    he: {
      subject: 'אישור אימייל חדש ב-NodexPro',
      title: 'אישור האימייל החדש',
      intro: 'אשרו את כתובת האימייל כדי לסיים עדכון כתובת הכניסה בחשבון NodexPro.',
      button: 'אישור אימייל',
      hint: 'הקישור תקף ל-24 שעות. אם לא ביקשתם שינוי אימייל, אפשר להתעלם מההודעה.',
      pasteLink: 'אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:',
      footer: 'הודעה זו נשלחה על ידי NodexPro. אין להשיב למייל זה.',
    },
    ru: {
      subject: 'Подтвердите новый email NodexPro',
      title: 'Подтвердите новый email',
      intro: 'Подтвердите этот адрес, чтобы закончить смену email входа в аккаунт NodexPro.',
      button: 'Подтвердить email',
      hint: 'Ссылка действует 24 часа. Если вы не запрашивали смену email, просто проигнорируйте письмо.',
      pasteLink: 'Если кнопка не работает, скопируйте ссылку в браузер:',
      footer: 'Это сообщение отправлено NodexPro. Пожалуйста, не отвечайте на него.',
    },
  },
};

export function signupAuthEmailLanguageMetadata(
  languageCode?: string | null,
): { language_code: AuthEmailLocale } | Record<string, never> {
  const code = String(languageCode ?? '').trim();
  if (code === 'en' || code === 'he' || code === 'ru') return { language_code: code };
  return {};
}

function gotrueIfLang(code: AuthEmailLocale): string {
  return `eq (printf "%v" (index .Data "language_code")) "${code}"`;
}

function gotrueLocalized(he: string, ru: string, en: string): string {
  return `{{ if ${gotrueIfLang('he')} }}${he}{{ else if ${gotrueIfLang('ru')} }}${ru}{{ else }}${en}{{ end }}`;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeAuthEmailHref(raw: string): boolean {
  const value = String(raw ?? '').trim();
  if (value === NODEXPRO_GOTRUE_CONFIRMATION_URL) return true;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

function hrefForTemplate(confirmUrl: string): string {
  const value = String(confirmUrl ?? '').trim();
  if (value === NODEXPRO_GOTRUE_CONFIRMATION_URL) return NODEXPRO_GOTRUE_CONFIRMATION_URL;
  if (!isSafeAuthEmailHref(value)) return '#';
  return escapeHtml(value);
}

export function isAllowedNodexProAuthRedirect(
  raw: string | null | undefined,
  extraOrigins: Array<string | null | undefined> = [],
): boolean {
  const value = String(raw ?? '').trim();
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.hash || url.search) return false;
    const origin = `${url.protocol}//${url.host}`.replace(/\/$/, '');
    const pathOk = (NODEXPRO_AUTH_REDIRECT_PATHS as readonly string[]).includes(url.pathname);
    if (!pathOk) return false;
    if ((NODEXPRO_PRODUCTION_AUTH_ORIGINS as readonly string[]).includes(origin)) {
      return url.protocol === 'https:';
    }
    const extras = extraOrigins
      .map((item) => String(item ?? '').trim().replace(/\/$/, ''))
      .filter((item) => /^https?:\/\//i.test(item));
    if (!extras.includes(origin)) return false;
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (local) return url.protocol === 'http:' || url.protocol === 'https:';
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function nodexproSignupEmailRedirectTo(env: {
  appUrl?: string | null;
  frontendUrl?: string | null;
}): string {
  const fallback = `${NODEXPRO_AUTH_SITE_URL}/auth/confirm`;
  const origins = [env.appUrl, env.frontendUrl]
    .map((item) => String(item ?? '').trim().replace(/\/$/, ''))
    .filter(Boolean);
  for (const origin of origins) {
    const candidate = `${origin}/auth/confirm`;
    if (isAllowedNodexProAuthRedirect(candidate, origins)) return candidate;
  }
  return fallback;
}

/** Token-hash helper for the /auth/confirm page. Do not paste this URL into Dashboard templates. */
export function nodexproVerificationConfirmUrl(appOrigin: string, tokenHash: string): string {
  const origin = String(appOrigin ?? '').trim().replace(/\/$/, '');
  const hash = String(tokenHash ?? '').trim();
  return `${origin}/auth/confirm?token_hash=${encodeURIComponent(hash)}&type=signup`;
}

function localizedField(
  kind: NodexProGoTrueEmailKind,
  locale: AuthEmailLocale | 'gotrue',
  field: keyof EmailCopy,
  html: boolean,
): string {
  const encode = html ? escapeHtml : (value: string) => value;
  const en = encode(COPY[kind].en[field]);
  const he = encode(COPY[kind].he[field]);
  const ru = encode(COPY[kind].ru[field]);
  if (locale === 'gotrue') return gotrueLocalized(he, ru, en);
  if (locale === 'he') return he;
  if (locale === 'ru') return ru;
  return en;
}

function brandedHtml(
  kind: NodexProGoTrueEmailKind,
  confirmUrl: string,
  locale: AuthEmailLocale | 'gotrue',
): string {
  const href = hrefForTemplate(confirmUrl);
  const logo = escapeHtml(NODEXPRO_LOGO_URL);
  const lang = locale === 'gotrue' ? gotrueLocalized('he', 'ru', 'en') : locale;
  const dir = locale === 'gotrue' ? gotrueLocalized('rtl', 'ltr', 'ltr') : locale === 'he' ? 'rtl' : 'ltr';
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${localizedField(kind, locale, 'title', true)}</title>
</head>
<body style="margin:0;padding:0;background:${DEEP_OCEAN.page};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${DEEP_OCEAN.page};">
<tr><td style="padding:32px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:${DEEP_OCEAN.card};border:1px solid ${DEEP_OCEAN.border};border-radius:8px;">
<tr><td style="padding:28px 28px 8px;text-align:center;">
<img src="${logo}" alt="NodexPro" width="160" style="display:inline-block;max-width:160px;height:auto;border:0;outline:none;text-decoration:none;">
<p style="margin:12px 0 0;font-size:13px;letter-spacing:0.18em;text-transform:uppercase;color:${DEEP_OCEAN.accent};font-weight:700;">NodexPro</p>
</td></tr>
<tr><td style="padding:8px 28px 28px;">
<h1 style="margin:16px 0 12px;font-size:22px;line-height:1.25;color:${DEEP_OCEAN.text};font-weight:700;">${localizedField(kind, locale, 'title', true)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:${DEEP_OCEAN.muted};">${localizedField(kind, locale, 'intro', true)}</p>
<p style="margin:0 0 24px;text-align:center;">
<a href="${href}" style="display:inline-block;padding:8px 20px;background:${DEEP_OCEAN.accent};color:${DEEP_OCEAN.buttonText};text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;line-height:1.2;">${localizedField(kind, locale, 'button', true)}</a>
</p>
<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:${DEEP_OCEAN.muted};">${localizedField(kind, locale, 'pasteLink', true)}</p>
<p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;color:${DEEP_OCEAN.accent};">${href}</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:${DEEP_OCEAN.muted};">${localizedField(kind, locale, 'hint', true)}</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid ${DEEP_OCEAN.border};">
<p style="margin:0;font-size:12px;color:${DEEP_OCEAN.muted};">${localizedField(kind, locale, 'footer', true)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function brandedText(
  kind: NodexProGoTrueEmailKind,
  confirmUrl: string,
  locale: AuthEmailLocale | 'gotrue',
): string {
  const href = String(confirmUrl ?? '').trim() || NODEXPRO_GOTRUE_CONFIRMATION_URL;
  return [
    'NodexPro',
    '',
    localizedField(kind, locale, 'title', false),
    '',
    localizedField(kind, locale, 'intro', false),
    '',
    `${localizedField(kind, locale, 'button', false)}: ${href}`,
    '',
    localizedField(kind, locale, 'hint', false),
    '',
    localizedField(kind, locale, 'footer', false),
  ].join('\n');
}

export function nodexproGoTrueEmailSubject(kind: NodexProGoTrueEmailKind): string {
  return localizedField(kind, 'gotrue', 'subject', false);
}

/** Dashboard paste: literal {{ .ConfirmationURL }} only. HE/EN/RU via user_metadata.language_code. */
export function nodexproGoTrueDashboardHtml(kind: NodexProGoTrueEmailKind): string {
  return brandedHtml(kind, NODEXPRO_GOTRUE_CONFIRMATION_URL, 'gotrue');
}

export function nodexproGoTrueDashboardText(kind: NodexProGoTrueEmailKind): string {
  return brandedText(kind, NODEXPRO_GOTRUE_CONFIRMATION_URL, 'gotrue');
}

export function nodexproVerificationEmailHtml(input: { confirmUrl: string; locale?: AuthEmailLocale }): string {
  return brandedHtml('signup', input.confirmUrl, input.locale ?? 'en');
}

export function nodexproVerificationEmailText(input: { confirmUrl: string; locale?: AuthEmailLocale }): string {
  return brandedText('signup', input.confirmUrl, input.locale ?? 'en');
}

export function dashboardTemplateUsesOnlyConfirmationUrl(html: string): boolean {
  const body = String(html ?? '');
  if (!body.includes(NODEXPRO_GOTRUE_CONFIRMATION_URL)) return false;
  if (/\{\{\s*\.\s*Token(Hash)?\s*\}\}/.test(body)) return false;
  if (/token_hash=/i.test(body)) return false;
  return true;
}

/**
 * Manual steps only. Do not apply SMTP, secrets, or Auth Dashboard changes from this codebase.
 * Reuse the existing verified Resend domain. Do not create a second mail stack.
 */
export const NODEXPRO_SUPABASE_AUTH_EMAIL_DASHBOARD_STEPS: string[] = [
  'Resend: confirm that domain nodexpro.com is already verified. Reuse this domain; do not create a second provider or domain for Auth mail.',
  'Resend DNS (existing domain): SPF include for Resend/Amazon SES, DKIM CNAME records from the Resend domain page, and a DMARC TXT at _dmarc.nodexpro.com (start with v=DMARC1; p=none; then tighten after pass).',
  'Supabase Dashboard → Authentication → Emails → SMTP Settings: enable custom SMTP. Host smtp.resend.com, port 465 (SSL) or 587 (STARTTLS), username resend, password = existing Resend API key pasted only in Dashboard (never git or chat).',
  'Sender: display name NodexPro, sender email noreply@nodexpro.com (must match the verified Resend domain).',
  `Site URL: ${NODEXPRO_AUTH_SITE_URL}`,
  `Redirect URLs (exact, no /** wildcard): ${NODEXPRO_AUTH_REDIRECT_ALLOWLIST.join(', ')}`,
  'Confirm signup template: paste nodexproGoTrueDashboardHtml("signup"), nodexproGoTrueDashboardText("signup"), and nodexproGoTrueEmailSubject("signup"). The subject and body pick HE/EN/RU from user_metadata.language_code with English fallback. The only link variable is {{ .ConfirmationURL }}. Do not use {{ .Token }} or {{ .TokenHash }}.',
  'Reset password template: paste recovery HTML/text/subject. Same {{ .ConfirmationURL }} rule and the same language_code switch.',
  'Also replace Magic Link, Invite user, and Change Email Address templates with the matching NodexPro dashboard HTML so unused GoTrue types are not the Supabase default.',
  'Do not log confirmation URLs, token_hash, or SMTP passwords. After save, register a test mailbox on www.nodexpro.com and confirm From is NodexPro <noreply@nodexpro.com>.',
];
