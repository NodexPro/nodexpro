import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NODEXPRO_POWERED_BY_LABEL,
  OFFICE_BRANDED_CLIENT_FROM_EMAIL,
  OFFICE_LOGO_CONTENT_ID,
  OFFICE_MAIL_COMPOSE_PATH,
  buildOfficeBrandedClientEmail,
  buildOfficeMailChooserUrl,
  encodeAbsoluteHttpsHrefForEmailHtml,
  normalizeAbsoluteHttpsHref,
  normalizeAbsoluteHttpsOrigin,
  renderOfficeLogoOnReaderLeftHtml,
  officeBrandedSenderOverride,
  parseOfficeBrandedReportingYear,
  personalClientEmailGreeting,
  resolveOfficeBrandedClientEmailLanguage,
  resolveOfficeDocumentDisplayName,
  sanitizeAttachmentFilename,
  sanitizeEmailDisplayName,
} from '../../src/domains/delivery/office-branded-client-email.pure.js';
import { printableReportLang } from '../../src/domains/client-operations/client-operations-printable-reports.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('office document display name matches PDF letterhead fallback', () => {
  assert.equal(
    resolveOfficeDocumentDisplayName({
      displayNameOnDocuments: 'כהן ושות׳',
      organizationName: 'Cohen Ltd',
      organizationsName: 'ignored',
    }),
    'כהן ושות׳',
  );
  assert.equal(
    resolveOfficeDocumentDisplayName({
      displayNameOnDocuments: '  ',
      organizationName: 'Smith Accounting',
      organizationsName: 'Smith Org',
    }),
    'Smith Accounting',
  );
  assert.equal(
    resolveOfficeDocumentDisplayName({
      displayNameOnDocuments: null,
      organizationName: null,
      organizationsName: 'Fallback Org',
    }),
    'Fallback Org',
  );
});

test('two offices get distinct sanitized From names and never use an office mailbox', () => {
  const officeA = buildOfficeBrandedClientEmail({
    organizationId: 'org-a',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2024,
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'client-a@example.com',
  });
  const officeB = buildOfficeBrandedClientEmail({
    organizationId: 'org-b',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2023,
    officeDisplayName: 'Smith Accounting',
    language: 'en',
    recipientEmail: 'client-b@example.com',
  });
  assert.equal(officeA.fromEmail, OFFICE_BRANDED_CLIENT_FROM_EMAIL);
  assert.equal(officeB.fromEmail, OFFICE_BRANDED_CLIENT_FROM_EMAIL);
  assert.equal(officeA.fromDisplayName, 'כהן ושות׳');
  assert.equal(officeB.fromDisplayName, 'Smith Accounting');
  assert.notEqual(officeA.fromDisplayName, officeB.fromDisplayName);
  assert.equal(officeA.to, 'client-a@example.com');
  assert.equal(officeB.to, 'client-b@example.com');
  assert.equal(officeA.replyTo, null);
  assert.equal(officeB.replyTo, null);
  assert.match(officeA.subject, /2024/);
  assert.doesNotMatch(officeA.subject, /2023/);
  assert.match(officeB.subject, /2023/);
  assert.doesNotMatch(officeB.subject, /2024/);
  assert.doesNotMatch(officeA.bodyText, /office@/i);
  assert.doesNotMatch(officeA.bodyHtml, /reply-to/i);
});

test('Annual PDF copy is HE / EN / RU with RTL only for Hebrew', () => {
  const he = buildOfficeBrandedClientEmail({
    organizationId: 'org-he',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2025,
    officeDisplayName: 'משרד לוי',
    language: printableReportLang('he'),
    recipientEmail: 'he-client@example.com',
  });
  const en = buildOfficeBrandedClientEmail({
    organizationId: 'org-en',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2025,
    officeDisplayName: 'Levy Office',
    language: printableReportLang('en'),
    recipientEmail: 'en-client@example.com',
  });
  const ru = buildOfficeBrandedClientEmail({
    organizationId: 'org-ru',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2025,
    officeDisplayName: 'Офис Леви',
    language: printableReportLang('ru'),
    recipientEmail: 'ru-client@example.com',
  });
  assert.equal(he.subject, 'רשימת מסמכים להגשת דוח שנתי לשנת 2025');
  assert.equal(en.subject, 'Document list for filing the 2025 annual tax return');
  assert.equal(ru.subject, 'Список документов для подачи годового налогового отчёта за 2025 год');
  assert.match(he.bodyText, /שלום רב,/);
  assert.match(he.bodyText, /לשנת 2025/);
  assert.match(he.bodyText, /משרד לוי/);
  assert.match(he.bodyText, /אין להשיב/);
  assert.match(en.bodyText, /Hello,/);
  assert.match(en.bodyText, /Kind regards/);
  assert.match(ru.bodyText, /Здравствуйте/);
  assert.match(ru.bodyText, /С уважением/);
  assert.equal(he.textDirection, 'rtl');
  assert.match(he.bodyHtml, /dir="rtl"/);
  assert.equal(en.textDirection, 'ltr');
  assert.match(en.bodyHtml, /dir="ltr"/);
  assert.equal(ru.textDirection, 'ltr');
  assert.match(he.attachmentFilename, /2025/);
  assert.match(en.attachmentFilename, /2025/);
  assert.match(ru.attachmentFilename, /2025/);
  assert.match(he.attachmentFilename, /מסמכים/);
  assert.match(en.attachmentFilename, /annual tax return/i);
  assert.match(ru.attachmentFilename, /отчёт/);
});

test('client correspondence language reuses printableReportLang HE/EN/RU mapping', () => {
  assert.equal(resolveOfficeBrandedClientEmailLanguage('he'), printableReportLang('he'));
  assert.equal(resolveOfficeBrandedClientEmailLanguage('en'), printableReportLang('en'));
  assert.equal(resolveOfficeBrandedClientEmailLanguage('ru'), printableReportLang('ru'));
  assert.equal(resolveOfficeBrandedClientEmailLanguage('fr'), printableReportLang('fr'));
  assert.equal(resolveOfficeBrandedClientEmailLanguage(null), 'he');
});

test('reporting year is the annual period, never Date.now', () => {
  assert.equal(parseOfficeBrandedReportingYear(2022), 2022);
  assert.equal(parseOfficeBrandedReportingYear('2026'), 2026);
  assert.equal(parseOfficeBrandedReportingYear(1899), null);
  assert.equal(parseOfficeBrandedReportingYear(2201), null);
  assert.equal(parseOfficeBrandedReportingYear(null), null);
  const built = buildOfficeBrandedClientEmail({
    organizationId: 'org-year',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2019,
    officeDisplayName: 'Year Office',
    language: 'en',
    recipientEmail: 'year@example.com',
  });
  assert.equal(built.subject, 'Document list for filing the 2019 annual tax return');
  assert.doesNotMatch(built.subject, new RegExp(String(new Date().getFullYear())));
  const source = readFileSync(join(dir, '../../src/domains/delivery/office-branded-client-email.pure.ts'), 'utf8');
  assert.doesNotMatch(source, /Date\.now/);
});

test('display name sanitizer blocks header injection', () => {
  assert.equal(sanitizeEmailDisplayName('Office\r\nBcc: stolen@x.com'), 'OfficeBcc: stolen@x.com');
  assert.doesNotMatch(sanitizeEmailDisplayName('A\nB'), /\n/);
  assert.doesNotMatch(sanitizeEmailDisplayName('A<admin@x.com>'), /<|>/);
  assert.equal(sanitizeEmailDisplayName('Name "quoted" \\x'), 'Name quoted x');
  assert.equal(officeBrandedSenderOverride(undefined), null);
  assert.deepEqual(officeBrandedSenderOverride('כהן\r\nX'), {
    fromName: 'כהןX',
    fromEmail: OFFICE_BRANDED_CLIENT_FROM_EMAIL,
  });
  assert.throws(
    () =>
      buildOfficeBrandedClientEmail({
        organizationId: 'org',
        documentType: 'annual_client_document_list',
        reportingPeriodYear: 2024,
        officeDisplayName: '\r\n<>',
        language: 'he',
        recipientEmail: 'a@example.com',
      }),
    /office_display_name_required/,
  );
});

test('HTML escapes office name and filename strips path characters', () => {
  const built = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2024,
    officeDisplayName: 'A & B <script>',
    language: 'en',
    recipientEmail: 'a@example.com',
  });
  assert.match(built.bodyHtml, /A &amp; B script/);
  assert.doesNotMatch(built.bodyHtml, /<script>/);
  assert.equal(sanitizeAttachmentFilename('a/../b.pdf'), 'a .. b.pdf');
});

test('capital declaration mail has no reporting year and a distinct DocFlow intent', () => {
  const he = buildOfficeBrandedClientEmail({
    organizationId: 'org-cap',
    documentType: 'capital_client_document_list',
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'cap@example.com',
  });
  const en = buildOfficeBrandedClientEmail({
    organizationId: 'org-cap',
    documentType: 'capital_client_document_list',
    officeDisplayName: 'Cohen Office',
    language: 'en',
    recipientEmail: 'cap@example.com',
  });
  const ru = buildOfficeBrandedClientEmail({
    organizationId: 'org-cap',
    documentType: 'capital_client_document_list',
    officeDisplayName: 'Офис Коэн',
    language: 'ru',
    recipientEmail: 'cap@example.com',
  });
  assert.equal(he.subject, 'רשימת מסמכים לצורך הכנת הצהרת הון');
  assert.match(he.bodyText, /לקראת הכנת הצהרת ההון/);
  assert.doesNotMatch(he.subject, /\d{4}/);
  assert.doesNotMatch(he.bodyText, /\d{4}/);
  assert.doesNotMatch(he.attachmentFilename, /\d{4}/);
  assert.doesNotMatch(en.subject, /\d{4}/);
  assert.doesNotMatch(en.bodyText, /\d{4}/);
  assert.doesNotMatch(ru.subject, /\d{4}/);
  assert.doesNotMatch(ru.bodyText, /\d{4}/);
  assert.match(he.bodyHtml, /Powered by NodexPro/);
  assert.equal(he.fromEmail, OFFICE_BRANDED_CLIENT_FROM_EMAIL);
  const withChannel = buildOfficeBrandedClientEmail({
    organizationId: 'org-cap',
    documentType: 'capital_client_document_list',
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'cap@example.com',
    channels: [
      {
        id: 'docflow',
        href: 'https://app.example.com/client-portal/docflow?intent=capital_declaration',
        title: 'DocFlow',
        subtitle: 'העלאה מאובטחת',
        highlight: true,
      },
    ],
  });
  assert.match(withChannel.bodyHtml, /intent=capital_declaration/);
  assert.doesNotMatch(withChannel.bodyHtml, /annual_documents/);
});

test('unsupported document types are not silently composed', () => {
  assert.throws(
    () =>
      buildOfficeBrandedClientEmail({
        organizationId: 'org',
        documentType: 'income_invoice' as 'annual_client_document_list',
        reportingPeriodYear: 2024,
        officeDisplayName: 'Office',
        language: 'he',
        recipientEmail: 'a@example.com',
      }),
    /office_branded_document_type_unsupported/,
  );
});

test('professional template always has Powered by NodexPro and omits empty logo slots', () => {
  const withoutLogo = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2024,
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'a@example.com',
  });
  assert.match(withoutLogo.bodyHtml, /Powered by NodexPro/);
  assert.match(withoutLogo.bodyHtml, /https:&#47;&#47;www\.nodexpro\.com/);
  assert.doesNotMatch(withoutLogo.bodyHtml, /href="https:\/\/www\.nodexpro\.com"/);
  assert.match(withoutLogo.bodyText, new RegExp(NODEXPRO_POWERED_BY_LABEL));
  assert.match(withoutLogo.bodyText, /https:\/\/www\.nodexpro\.com/);
  assert.doesNotMatch(withoutLogo.bodyHtml, /<img /);
  assert.match(withoutLogo.bodyHtml, /כהן ושות׳/);
  assert.match(withoutLogo.bodyHtml, /אין להשיב להודעה זו/);
  const withLogo = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2024,
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'a@example.com',
    includeOfficeLogo: true,
    officeLogoContentId: OFFICE_LOGO_CONTENT_ID,
  });
  assert.match(withLogo.bodyHtml, /cid:office-logo/);
  assert.doesNotMatch(withLogo.bodyHtml, /https:\/\/.*supabase/i);
});

test('delivery channels render only provided links and hide empty slots', () => {
  const both = buildOfficeBrandedClientEmail({
    organizationId: 'org-a',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2022,
    officeDisplayName: 'Office A',
    language: 'he',
    recipientEmail: 'a@example.com',
    channels: [
      {
        id: 'docflow',
        href: 'https://app.example.com/client-portal/docflow?intent=annual_documents&year=2022',
        title: 'DocFlow',
        subtitle: 'העלאה מאובטחת',
        highlight: true,
      },
      {
        id: 'whatsapp',
        href: 'https://wa.me/972501111111?text=hello',
        title: 'WhatsApp',
        subtitle: 'שליחת מסמכים',
        highlight: false,
      },
    ],
  });
  assert.match(both.bodyHtml, /בחרו כיצד להעביר אלינו את המסמכים/);
  assert.match(both.bodyHtml, /DocFlow/);
  assert.match(both.bodyHtml, /wa\.me\/972501111111/);
  assert.doesNotMatch(both.bodyHtml, /mailto:/);
  const none = buildOfficeBrandedClientEmail({
    organizationId: 'org-b',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2021,
    officeDisplayName: 'Office B',
    language: 'en',
    recipientEmail: 'b@example.com',
    channels: [],
  });
  assert.doesNotMatch(none.bodyHtml, /Choose how to send/);
  assert.doesNotMatch(
    both.bodyHtml,
    /javascript:/i,
  );
});

test('greeting uses the client card name and keeps the office name only in the signature', () => {
  const named = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2025,
    officeDisplayName: 'כהן ושות׳',
    clientDisplayName: 'ישראל ישראלי',
    language: 'he',
    recipientEmail: 'a@example.com',
    includeOfficeLogo: true,
    officeLogoContentId: OFFICE_LOGO_CONTENT_ID,
  });
  const fallback = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'capital_client_document_list',
    officeDisplayName: 'כהן ושות׳',
    language: 'he',
    recipientEmail: 'a@example.com',
  });
  assert.equal(personalClientEmailGreeting('he', 'ישראל ישראלי'), 'שלום, ישראל ישראלי,');
  assert.equal(personalClientEmailGreeting('en', 'Dana'), 'Hello, Dana,');
  assert.equal(personalClientEmailGreeting('ru', 'Анна'), 'Здравствуйте, Анна,');
  assert.equal(personalClientEmailGreeting('he', '  '), 'שלום רב,');
  assert.match(named.bodyHtml, /שלום, ישראל ישראלי,/);
  assert.match(named.bodyText, /שלום, ישראל ישראלי,/);
  assert.match(named.bodyHtml, /cid:office-logo/);
  const header = named.bodyHtml.slice(0, named.bodyHtml.indexOf('שלום, ישראל ישראלי,'));
  assert.doesNotMatch(header, /כהן ושות׳/);
  assert.match(header, /cid:office-logo/);
  assert.match(header, /dir="ltr"/);
  assert.match(header, /direction:ltr/);
  assert.match(header, /text-align:left/);
  assert.match(named.bodyHtml, /בברכה,<br>כהן ושות׳/);
  assert.match(named.bodyHtml, /max-width:72px/);
  assert.equal(named.bodyHtml.split('cid:office-logo').length - 1, 1);
  const signatureBlock = named.bodyHtml.slice(named.bodyHtml.indexOf('בברכה,<br>כהן ושות׳') - 80);
  assert.doesNotMatch(signatureBlock, /cid:office-logo/);
  assert.ok(named.bodyHtml.indexOf('cid:office-logo') < named.bodyHtml.indexOf('שלום, ישראל ישראלי,'));
  assert.match(fallback.bodyHtml, /שלום רב,/);
});

test('office logo stays on the reader physical left for HE, EN, and RU', () => {
  const html = renderOfficeLogoOnReaderLeftHtml('<img src="cid:office-logo" alt="" width="72" />');
  assert.match(html, /dir="ltr"/);
  assert.match(html, /direction:ltr/);
  assert.match(html, /text-align:left/);
  assert.equal(renderOfficeLogoOnReaderLeftHtml(''), '');
  for (const language of ['he', 'en', 'ru'] as const) {
    const built = buildOfficeBrandedClientEmail({
      organizationId: 'org',
      documentType: 'capital_client_document_list',
      officeDisplayName: 'Office A',
      language,
      recipientEmail: 'a@example.com',
      includeOfficeLogo: true,
      officeLogoContentId: OFFICE_LOGO_CONTENT_ID,
    });
    const greeting = language === 'en' ? 'Hello,' : language === 'ru' ? 'Здравствуйте,' : 'שלום רב,';
    const header = built.bodyHtml.slice(0, built.bodyHtml.indexOf(greeting));
    assert.match(header, /cid:office-logo/);
    assert.match(header, /dir="ltr"/);
    assert.match(header, /text-align:left/);
    assert.match(header, /width="72"/);
    assert.match(header, /max-width:72px/);
    assert.match(header, /height:auto/);
    assert.equal(built.bodyHtml.split('cid:office-logo').length - 1, 1);
    assert.ok(built.bodyHtml.indexOf('cid:office-logo') < built.bodyHtml.indexOf(greeting));
    assert.ok(built.bodyHtml.indexOf('cid:office-logo') < built.bodyHtml.indexOf('Office A'));
    assert.match(built.bodyHtml, /Powered by NodexPro/);
  }
});

test('email channel uses the NodexPro HTTPS chooser and equal navy buttons', () => {
  const signed = 'aaa.bbb';
  const chooser = buildOfficeMailChooserUrl('https://www.nodexpro.com', signed);
  assert.equal(chooser, `https://www.nodexpro.com${OFFICE_MAIL_COMPOSE_PATH}?c=${signed}`);
  assert.equal(buildOfficeMailChooserUrl('www.nodexpro.com', signed), chooser);
  assert.equal(buildOfficeMailChooserUrl('https:www.nodexpro.com', signed), chooser);
  assert.equal(buildOfficeMailChooserUrl('http://localhost:3001', signed), '');
  assert.equal(buildOfficeMailChooserUrl('https://www.nodexpro.com', 'office@firm.co.il'), '');
  const built = buildOfficeBrandedClientEmail({
    organizationId: 'org',
    documentType: 'annual_client_document_list',
    reportingPeriodYear: 2025,
    officeDisplayName: 'Office A',
    language: 'he',
    recipientEmail: 'client@example.com',
    channels: [
      {
        id: 'docflow',
        href: 'https://www.nodexpro.com/client-portal/docflow?intent=annual_documents&year=2025',
        title: 'DocFlow',
        subtitle: 'Secure upload',
        highlight: true,
      },
      {
        id: 'email',
        href: chooser,
        title: 'Email',
        subtitle: 'Send documents',
        highlight: false,
        visibleAddress: 'office@firm.co.il',
      },
    ],
  });
  assert.match(built.bodyHtml, /href="https:&#47;&#47;www\.nodexpro\.com\/mail\?c=aaa\.bbb"/);
  assert.doesNotMatch(built.bodyHtml, /href="www\.nodexpro\.com/);
  assert.doesNotMatch(built.bodyHtml, /href="https:www\.nodexpro\.com/);
  assert.doesNotMatch(built.bodyHtml, /mail\.walla\.co\.il/);
  assert.match(built.bodyHtml, />office@firm\.co\.il</);
  assert.match(built.bodyHtml, /text-align:center/);
  assert.equal((built.bodyHtml.match(/background:#123756/g) ?? []).length, 2);
  assert.doesNotMatch(built.bodyHtml, /background:#0E8A96/);
  assert.doesNotMatch(built.bodyHtml, / · /);
  assert.doesNotMatch(built.bodyHtml, /javascript:/i);
});

test('authorized collect Email href is absolute HTTPS /collect for annual and capital HTML', () => {
  assert.equal(
    normalizeAbsoluteHttpsHref('https:www.nodexpro.com/collect?t=abcDEF_-123'),
    'https://www.nodexpro.com/collect?t=abcDEF_-123',
  );
  assert.equal(normalizeAbsoluteHttpsOrigin('www.nodexpro.com'), 'https://www.nodexpro.com');
  assert.equal(normalizeAbsoluteHttpsHref('http://www.nodexpro.com/collect?t=abcDEF_-123'), '');
  assert.equal(
    encodeAbsoluteHttpsHrefForEmailHtml('https://www.nodexpro.com/collect?t=abcDEF_-123'),
    'https:&#47;&#47;www.nodexpro.com/collect?t=abcDEF_-123',
  );
  const collectHref = 'https://www.nodexpro.com/collect?t=abcDEF_-123';
  for (const documentType of ['annual_client_document_list', 'capital_client_document_list'] as const) {
    const built = buildOfficeBrandedClientEmail({
      organizationId: 'org',
      documentType,
      reportingPeriodYear: documentType === 'annual_client_document_list' ? 2025 : null,
      officeDisplayName: 'Office A',
      language: 'he',
      recipientEmail: 'client@example.com',
      channels: [
        {
          id: 'email',
          href: collectHref,
          title: 'Email',
          subtitle: 'שליחת מסמכים',
          highlight: false,
          visibleAddress: 'office@firm.co.il',
        },
      ],
    });
    assert.match(built.bodyHtml, /href="https:&#47;&#47;www\.nodexpro\.com\/collect\?t=abcDEF_-123"/);
    assert.equal((built.bodyHtml.match(/href="https:&#47;&#47;www\.nodexpro\.com\/collect\?t=abcDEF_-123"/g) ?? []).length, 2);
    assert.match(built.bodyText, /https:\/\/www\.nodexpro\.com\/collect\?t=abcDEF_-123/);
    assert.doesNotMatch(built.bodyHtml, /\/mail\?c=/);
    assert.doesNotMatch(built.bodyText, /\/mail\?c=/);
    assert.doesNotMatch(built.bodyHtml, /href="www\.nodexpro\.com/);
    assert.doesNotMatch(built.bodyHtml, /href="https:www\.nodexpro\.com/);
    assert.doesNotMatch(built.bodyHtml, /mail\.walla\.co\.il/);
    assert.doesNotMatch(built.bodyHtml, /href="https:\/\/www\.nodexpro\.com\/collect/);
  }
});

test('DocFlow, invitations and owner alerts do not import the office-branded builder', () => {
  const src = join(dir, '../../src');
  const docflow = readFileSync(join(src, 'domains/docflow/docflow-commands.service.ts'), 'utf8');
  const invites = readFileSync(join(src, 'shared/email.service.ts'), 'utf8');
  const alerts = readFileSync(join(src, 'shared/owner-resilience-alert.service.ts'), 'utf8');
  assert.doesNotMatch(docflow, /office-branded-client-email/);
  assert.doesNotMatch(invites, /office-branded-client-email/);
  assert.doesNotMatch(alerts, /office-branded-client-email/);
  assert.doesNotMatch(docflow, /OFFICE_BRANDED_CLIENT_FROM_EMAIL/);
});
