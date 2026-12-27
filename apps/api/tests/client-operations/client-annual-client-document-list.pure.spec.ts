import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN,
  ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE,
  CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN,
  CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE,
  buildClientDocumentListPdfHtml,
  buildClientDocumentListPdfSnapshot,
  clientDocumentListPdfContainsForbiddenClientContent,
  clientDocumentListPdfTitle,
  defaultIncludeInClientList,
  mergeClientDocumentListCatalogRows,
  overlayClientListSelection,
  projectClientDocumentListItems,
  remapSelectedClientDocumentListRowIds,
  selectedClientDocumentListItems,
} from '../../src/domains/client-operations/client-annual-client-document-list.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('annual PDF email subject is the canonical Hebrew title', () => {
  assert.equal(
    ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE,
    'רשימת מסמכים לצורך הגשת דוח שנתי למס הכנסה',
  );
  assert.equal(clientDocumentListPdfTitle('annual_report'), ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE);
  assert.equal(
    CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE,
    'רשימת מסמכים לצורך הכנת הצהרת הון',
  );
  assert.equal(clientDocumentListPdfTitle('capital_declaration'), CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE);
  assert.doesNotMatch(CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE, /\d{4}/);
  assert.equal(clientDocumentListPdfTitle('annual_report', 'en'), ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN);
  assert.equal(clientDocumentListPdfTitle('capital_declaration', 'en'), CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN);
});

test('Create PDF modal read-model uses ctx.user.uiLanguage — same source as generate PDF', () => {
  const listService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
    'utf8',
  );
  const tabService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-report-tab.service.ts'),
    'utf8',
  );
  const builder = listService.slice(listService.indexOf('export async function buildAnnualClientDocumentListSection'));
  assert.match(builder, /resolveClientDocumentListPdfLang\(input\.lang\)/);
  assert.match(builder, /projectClientDocumentListItems\([^,]+,\s*lang\)/);
  const call = tabService.slice(tabService.indexOf('buildAnnualClientDocumentListSection({'));
  assert.match(call.slice(0, 900), /lang:\s*ctx\.user\.uiLanguage/);
  assert.match(listService, /resolveClientDocumentListPdfLang\(input\.ctx\.user\.uiLanguage\)/);
});

test('EN Create PDF uses standard catalog names and keeps custom / renamed rows', () => {
  const items = projectClientDocumentListItems(
    [
      {
        row_id: 'r1',
        source_type: 'system',
        system_key: 'form_106_owner_all_jobs',
        document_name_he: 'טופס 106 בעל מכל מקומות עבודה',
        description_he: null,
        include_in_client_list: true,
        client_facing_name_he: null,
        client_facing_description_he: null,
      },
      {
        row_id: 'r2',
        source_type: 'system',
        system_key: 'bank_accounts_balances',
        document_name_he: 'אישורים על יתרות בבנקים',
        description_he: 'אישור מהבנקים על יתרות כל החשבונות נכון לתאריך הצהרת ההון.',
        include_in_client_list: true,
        client_facing_name_he: null,
        client_facing_description_he: null,
      },
      {
        row_id: 'r3',
        source_type: 'custom',
        system_key: null,
        document_name_he: 'מסמך מותאם',
        description_he: null,
        include_in_client_list: true,
        client_facing_name_he: null,
        client_facing_description_he: null,
      },
    ],
    'en',
  );
  assert.equal(items[0]?.client_facing_name, 'Form 106 — owner, all workplaces');
  assert.equal(items[1]?.client_facing_name, 'Bank-balance confirmations');
  assert.equal(
    items[1]?.client_facing_description,
    'Bank confirmations of all account balances as of the capital-declaration date.',
  );
  assert.equal(items[2]?.client_facing_name, 'מסמך מותאם');
  const snapshot = buildClientDocumentListPdfSnapshot({
    tabScope: 'capital_declaration',
    officeName: 'Office Name',
    clientName: 'Client Name',
    periodLabel: 'Declaration date: 2026-12-31',
    generatedAt: '2026-12-27T00:00:00.000Z',
    items,
    lang: 'en',
  });
  const html = buildClientDocumentListPdfHtml(snapshot);
  assert.match(html, /lang="en"/);
  assert.match(html, /dir="ltr"/);
  assert.match(html, /Document list for preparing a capital declaration/);
  assert.match(html, /Form 106 — owner, all workplaces/);
  assert.match(html, /Bank-balance confirmations/);
  assert.match(html, /מסמך מותאם/);
  assert.match(html, /Client: Client Name/);
});

test('custom rows are included by default; annual catalog is opt-in; capital required rows start included', () => {
  assert.equal(defaultIncludeInClientList({ sourceType: 'custom' }), true);
  assert.equal(defaultIncludeInClientList({ sourceType: 'system', tabScope: 'annual_report', required: true }), false);
  assert.equal(defaultIncludeInClientList({ sourceType: 'system', tabScope: 'capital_declaration', required: true }), true);
  assert.equal(defaultIncludeInClientList({ sourceType: 'system', tabScope: 'capital_declaration', required: false }), false);
});

test('client PDF snapshot omits internal codes, statuses and accountant notes', () => {
  const items = projectClientDocumentListItems([
    {
      row_id: 'r1',
      source_type: 'system',
      system_key: 'form_106_owner_all_jobs',
      document_name_he: 'טופס 106 בעל מכל מקומות עבודה',
      description_he: 'internal accountant hint',
      include_in_client_list: true,
      client_facing_name_he: 'טופס 106',
      client_facing_description_he: 'נא לצרף טופס 106 מכל מקומות העבודה',
      received: false,
      row_note: 'wait for client',
      status: 'missing',
    },
    {
      row_id: 'r2',
      source_type: 'custom',
      system_key: null,
      document_name_he: 'מסמך מותאם',
      description_he: null,
      include_in_client_list: false,
      client_facing_name_he: null,
      client_facing_description_he: null,
    },
  ]);
  assert.equal(items[0]?.internal_name, 'form_106_owner_all_jobs');
  assert.equal(selectedClientDocumentListItems(items).length, 1);
  const snapshot = buildClientDocumentListPdfSnapshot({
    tabScope: 'annual_report',
    officeName: 'Office Name',
    officePhone: '03-1234567',
    officeEmail: 'office@example.com',
    clientName: 'Client Name',
    periodLabel: 'שנת מס 2025',
    generatedAt: '2026-11-20T00:00:00.000Z',
    items,
  });
  const html = buildClientDocumentListPdfHtml(snapshot);
  assert.match(html, /dir="rtl"/);
  assert.match(html, /font-family: Arial/);
  assert.match(html, /רשימת מסמכים לצורך הגשת דוח שנתי למס הכנסה/);
  assert.match(html, /Office Name/);
  assert.match(html, /Client Name/);
  assert.match(html, /שנת מס 2025/);
  assert.match(html, /בכבוד רב/);
  assert.match(html, /Office Name/);
  assert.match(html, /03-1234567/);
  assert.match(html, /office@example.com/);
  assert.match(html, /class="signature"/);
  assert.match(html, /page-break-inside: avoid/);
  assert.match(html, /טופס 106/);
  assert.match(html, /נא לצרף טופס 106 מכל מקומות העבודה/);
  assert.doesNotMatch(html, /form_106_owner_all_jobs/);
  assert.doesNotMatch(html, /wait for client/);
  assert.doesNotMatch(html, /missing/);
  assert.equal(clientDocumentListPdfContainsForbiddenClientContent(html), false);
  assert.doesNotMatch(html, /class="logo"/);
  const withLogo = buildClientDocumentListPdfHtml(snapshot, {
    officeLogoDataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  });
  assert.match(withLogo, /class="logo"/);
  assert.doesNotMatch(
    buildClientDocumentListPdfHtml(snapshot, { officeLogoDataUrl: 'javascript:alert(1)' }),
    /class="logo"/,
  );
  assert.doesNotMatch(
    buildClientDocumentListPdfHtml(snapshot, { officeLogoDataUrl: 'data:image/svg+xml;base64,AAAA' }),
    /class="logo"/,
  );
});

test('client document list includes optional catalog keys even when they are not persisted', () => {
  const templates = [
    { system_key: 'form_106_owner_all_jobs', document_name_he: 'טופס 106', required: true },
    { system_key: 'donations', document_name_he: 'תרומות', required: false },
  ];
  const merged = mergeClientDocumentListCatalogRows({
    templates,
    persisted: [
      {
        row_id: 'uuid-106',
        source_type: 'system',
        system_key: 'form_106_owner_all_jobs',
        document_name_he: 'טופס 106',
        description_he: null,
        include_in_client_list: true,
        client_facing_name_he: null,
        client_facing_description_he: null,
      },
    ],
    tabScope: 'annual_report',
    taxYear: 2025,
  });
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.row_id, 'uuid-106');
  assert.equal(merged[1]?.system_key, 'donations');
  assert.match(String(merged[1]?.row_id), /^catalog:annual:2025:donations$/);
  const remapped = remapSelectedClientDocumentListRowIds(
    ['catalog:annual:2025:donations', 'uuid-106'],
    [
      { row_id: 'uuid-106', system_key: 'form_106_owner_all_jobs' },
      { row_id: 'uuid-donations', system_key: 'donations' },
    ],
  );
  assert.deepEqual(remapped, ['uuid-donations', 'uuid-106']);
});

test('PDF include overlay does not reorder or rename checklist items', () => {
  const items = projectClientDocumentListItems([
    {
      row_id: 'a',
      source_type: 'system',
      system_key: 'form_1301',
      document_name_he: 'דוח 1301',
      description_he: null,
      include_in_client_list: false,
      client_facing_name_he: 'דוח 1301',
      client_facing_description_he: null,
    },
    {
      row_id: 'b',
      source_type: 'custom',
      system_key: null,
      document_name_he: 'נספח',
      description_he: null,
      include_in_client_list: true,
      client_facing_name_he: 'נספח',
      client_facing_description_he: null,
    },
  ]);
  const overlaid = overlayClientListSelection(items, ['a']);
  assert.equal(overlaid[0]?.row_id, 'a');
  assert.equal(overlaid[1]?.row_id, 'b');
  assert.equal(overlaid[0]?.client_facing_name, 'דוח 1301');
  assert.equal(overlaid[1]?.client_facing_name, 'נספח');
  assert.equal(overlaid[0]?.include_in_client_list, true);
  assert.equal(overlaid[1]?.include_in_client_list, false);
});

test('sent PDF snapshot is frozen; send only records DocFlow message id', () => {
  const service = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
    'utf8',
  );
  const migration = readFileSync(
    join(dir, '../../../../supabase/migrations/222_annual_client_document_list.sql'),
    'utf8',
  );
  assert.match(service, /requireGuardedUpload/);
  assert.match(service, /send_office_message_with_attachment/);
  const sendFn = service.slice(service.indexOf('export async function sendAnnualClientDocumentListViaDocflow'));
  assert.match(sendFn, /idempotency_key: idempotencyKey/);
  assert.match(service, /client-document-list-email:\$\{sendRow\.id\}/);
  assert.match(service, /listAttempts/);
  assert.match(service, /shouldMintNewEmailIdempotencyKey/);
  assert.match(service, /decidePendingEmailDeliveryAction/);
  assert.match(service, /expire_uncertain/);
  assert.match(service, /EMAIL_SEND_RESULT_UNCERTAIN/);
  assert.match(service, /isUncertainEmailDeliveryFailure/);
  assert.match(service, /reusedExisting && attempt.result === 'sent'/);
  assert.match(service, /randomUUID\(\)/);
  const generateCmd = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-report-tab.service.ts'),
    'utf8',
  );
  const generateFn = generateCmd.slice(generateCmd.indexOf("case 'generate_client_document_list_pdf'"));
  assert.match(generateFn, /officePreload/);
  assert.match(generateFn, /Promise\.all\(\[\s*applyP/);
  assert.match(generateFn, /select\('\*'\)/);
  assert.match(sendFn, /skipRefreshedAggregate: true/);
  assert.match(sendFn, /\.update\(\{ docflow_message_id: messageId \}\)/);
  assert.doesNotMatch(sendFn, /\.update\([\s\S]*snapshot_json/);
  assert.match(migration, /client_annual_document_list_sends_freeze/);
  assert.match(migration, /snapshot_json is distinct from old\.snapshot_json/);
  assert.match(migration, /file_asset_id is distinct from old\.file_asset_id/);
  assert.match(service, /sendAnnualClientDocumentListViaEmail/);
  assert.match(service, /organization_settings/);
  assert.match(service, /display_name_on_documents/);
  assert.match(service, /clientDocumentListPdfTitle/);
  assert.match(service, /resolveClientDocumentListPdfLang\(input\.ctx\.user\.uiLanguage\)/);
  assert.match(service, /credentialRoute: PLATFORM_PRODUCTION_RESEND_ROUTE/);
  assert.match(service, /isOrganizationEmailSendingDisabled/);
  assert.match(service, /resolvePlatformProductionResendConfig\(\)/);
  assert.match(service, /buildOfficeBrandedClientEmail/);
  assert.match(service, /printableReportLang\(input\.ctx\.user\.uiLanguage\)/);
  assert.match(service, /from_display_name: branded\.fromDisplayName/);
  assert.match(service, /parseOfficeBrandedReportingYear\(sendRow\.tax_year\)/);
  assert.match(service, /resolveOfficeDocumentDisplayName/);
  assert.match(service, /content_id: branded\.officeLogoContentId/);
  assert.match(service, /client_portal_users/);
  assert.match(service, /whatsapp_number/);
  assert.match(service, /buildOfficeMailChooserUrl/);
  assert.match(service, /signOfficeMailComposeToken/);
  assert.match(service, /config\.supabaseServiceRoleKey/);
  assert.doesNotMatch(service, /buildMailtoUrl/);
  assert.match(service, /\.eq\('tab_scope', input\.tabScope\)/);
  assert.match(service, /highlight: false/);
  assert.match(service, /clientDocumentListCapital/);
  assert.match(service, /clientDisplayName/);
  assert.match(service, /pngBytesToEmailLogoDerivative/);
  assert.match(service, /visibleAddress: branding\.officeEmail/);
  assert.match(service, /sanitizeOfficeWhatsappNumber/);
  assert.match(service, /intent=annual_documents/);
  assert.match(service, /intent=capital_declaration/);
  assert.match(service, /capital_client_document_list/);
  assert.match(service, /client-portal\/docflow/);
  assert.doesNotMatch(service, /resolveEmailProvider/);
  assert.doesNotMatch(service, /NodexPro/);
  assert.doesNotMatch(service, /income_document_branding/);
  assert.doesNotMatch(service, /client_logo/);
  const emailFn = service.slice(service.indexOf('export async function sendAnnualClientDocumentListViaEmail'));
  assert.doesNotMatch(emailFn, /clientDocumentListPdfTitle/);
  assert.doesNotMatch(emailFn, /generateAnnualClientDocumentListPdf/);
  assert.doesNotMatch(emailFn, /renderIncomeDocumentPdfBufferFromHtml/);
  assert.doesNotMatch(emailFn, /reply_to/);
  assert.match(service, /storage_key\.includes\(`\/\$\{input\.clientId\}\/`\)/);
  assert.match(emailFn, /Promise\.all\(\[/);
  const webTab = readFileSync(
    join(dir, '../../../web/src/components/ClientAnnualReportTab.tsx'),
    'utf8',
  );
  assert.match(webTab, /send_client_document_list_via_email',\s*\{\s*send_id: sendId\s*\}/);
  assert.doesNotMatch(webTab, /from_display_name|credentialRoute|noreply@mailer/);
  assert.match(service, /applyAnnualDocumentClientListSelection/);
  assert.doesNotMatch(service, /received:/);
});

test('DocFlow client request overlaps thread-context reads and does not honor JSON skip of refresh', () => {
  const readModels = readFileSync(
    join(dir, '../../src/domains/docflow/docflow-read-models.service.ts'),
    'utf8',
  );
  const commands = readFileSync(
    join(dir, '../../src/domains/docflow/docflow-commands.service.ts'),
    'utf8',
  );
  const threadFn = readModels.slice(readModels.indexOf('export async function buildClientThreadContextAggregate'));
  assert.match(threadFn, /Promise\.all\(\[\s*supabaseAdmin[\s\S]*from\('clients'\)/);
  assert.match(threadFn, /Promise\.all\(\[\s*getThreadMessages\(/);
  assert.match(threadFn, /getThreadAttachments\(/);
  const requestFn = commands.slice(commands.indexOf("case 'create_docflow_document_request'"));
  assert.match(requestFn, /Promise\.all\(\[\s*resolveOrganizationCountryCode/);
  assert.match(commands, /SKIP_DOCFLOW_REFRESHED_AGGREGATE = Symbol/);
  assert.match(commands, /options\?\.skipRefreshedAggregate === true/);
  assert.doesNotMatch(commands, /refresh_target === 'none'/);
});
