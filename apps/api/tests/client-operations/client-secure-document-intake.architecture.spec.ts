import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyApiRequest } from '../../src/shared/api-security.pure.js';
import {
  inspectIntakePdfPasswordProtection,
  intakeActivationEnabled,
  intakeWorkPeriodKey,
} from '../../src/domains/client-operations/client-secure-document-intake.pure.js';
import { decideMalwareScanGate } from '../../src/shared/document-malware-scan.pure.js';
import {
  parseScannerAuthorization,
  scannerWorkerTokenMatches,
} from '../../src/domains/client-operations/client-secure-scanner-auth.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repo = (...parts: string[]) => readFileSync(join(dir, ...parts), 'utf8');

test('new Email intake links are /collect and old /mail compose stays compose-only', () => {
  const send = repo('../../src/domains/client-operations/client-annual-client-document-list.service.ts');
  assert.doesNotMatch(send, /isClientSecureDocumentIntakeProductionReady/);
  assert.match(send, /ensureClientSecureDocumentIntakeLink/);
  assert.match(send, /buildClientSecureIntakeUrl/);
  assert.match(send, /shouldMintClientSecureIntakeCollectHref/);
  assert.match(send, /resolveDocumentListEmailHref/);
  assert.match(send, /normalizeAbsoluteHttpsOrigin/);
  assert.doesNotMatch(send, /collectHref \|\| chooserHref/);
  assert.match(send, /requiresCollect && !resolvedEmail\.href/);
  const compose = repo('../../src/domains/delivery/office-mail-compose-token.pure.ts');
  assert.doesNotMatch(compose, /secure_document_upload/);
  const app = repo('../../../web/src/App.tsx');
  assert.match(app, /path="\/mail"/);
  assert.match(app, /path="\/collect"/);
  const page = repo('../../../web/src/pages/ClientSecureDocumentIntakePage.tsx');
  assert.doesNotMatch(page, /localStorage|sessionStorage|indexedDB/i);
  assert.match(page, /X-Client-Intake-Session/);
  assert.match(page, /ClientDocumentPublicShell/);
  assert.match(page, /mailCompose\.attachAndSend/);
  const shell = repo('../../../web/src/pages/ClientDocumentPublicShell.tsx');
  assert.match(shell, /Powered by NodexPro/);
  const mail = repo('../../../web/src/pages/OfficeMailComposePage.tsx');
  assert.doesNotMatch(mail, /mailto:/);
  assert.doesNotMatch(mail, /PublicSiteShell/);
  assert.doesNotMatch(send, /buildMailtoUrl/);
});

test('intake security class, fail-closed scanner, and encrypted PDF rejection', () => {
  assert.equal(classifyApiRequest('GET', '/api/v1/public/client-secure-intake'), 'auth');
  assert.equal(classifyApiRequest('POST', '/api/v1/public/client-secure-intake/commands'), 'upload');
  assert.equal(intakeActivationEnabled('true'), true);
  assert.equal(intakeActivationEnabled(''), false);
  const encrypted = Buffer.from('%PDF-1.4\n1 0 obj\n<</Encrypt 2 0 R>>\nendobj\n%%EOF\n');
  assert.equal(inspectIntakePdfPasswordProtection(encrypted), 'Password-protected files cannot be inspected');
  const cleanPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  assert.equal(inspectIntakePdfPasswordProtection(cleanPdf), null);
  assert.equal(
    decideMalwareScanGate({ required: true, configured: false, available: false, infected: null }).allow,
    false,
  );
  assert.equal(
    decideMalwareScanGate({ required: true, configured: true, available: false, infected: null }).allow,
    false,
  );
  const scanSvc = repo('../../src/shared/document-malware-scan.service.ts');
  assert.match(scanSvc, /export async function scanUploadBufferFailClosed/);
  assert.match(scanSvc, /required: true/);
  const intakeSvc = repo('../../src/domains/client-operations/client-secure-document-intake.service.ts');
  assert.doesNotMatch(intakeSvc, /scanUploadBufferFailClosed/);
  assert.match(intakeSvc, /client_secure_intake_mark_scanning/);
  assert.match(intakeSvc, /loadScannerHeartbeatReady/);
  assert.match(intakeSvc, /processContentReviewUploadNow/);
  assert.match(intakeSvc, /shouldInlineIntakeContentReview/);
  assert.match(intakeSvc, /CLIENT_SECURE_INTAKE_FAIR_BATCH/);
  assert.match(intakeSvc, /Promise\.all/);
  assert.doesNotMatch(intakeSvc, /requestDocumentProcessingWake/);
  assert.doesNotMatch(intakeSvc, /clean\s*=\s*true/);
  const scanWorker = repo('../../src/domains/client-operations/client-secure-document-intake.scan-worker.ts');
  assert.match(scanWorker, /claimScannerJob/);
  assert.match(scanWorker, /processClientSecureIntakeScanJobs/);
  assert.doesNotMatch(scanWorker, /supabaseAdmin/);
  assert.doesNotMatch(scanWorker, /clean\s*=\s*true/);
  const scannerProc = repo('../../src/scanner-worker.ts');
  assert.doesNotMatch(scannerProc, /supabaseAdmin|createClient/);
  assert.match(scannerProc, /must not be present on the scanner VPS/);
  const gateway = repo('../../src/domains/client-operations/client-secure-scanner-gateway.service.ts');
  const scannerRoutes = repo('../../src/domains/client-operations/client-secure-scanner.routes.ts');
  assert.match(scannerRoutes, /verdict !== 'clean'/);
  assert.match(scannerRoutes, /antivirusPerformed: true/);
  assert.match(gateway, /createSignedUrl/);
  assert.doesNotMatch(gateway, /storage\.from\([^\)]+\)\.download/);
  assert.doesNotMatch(gateway, /\.list\(/);
  const runtime = repo('../../src/domains/client-operations/client-secure-scanner-runtime.ts');
  assert.doesNotMatch(runtime, /supabaseAdmin|SERVICE_ROLE|createClient/);
});

test('scanner worker token is a dedicated identity and rejects short or wrong secrets', () => {
  assert.equal(parseScannerAuthorization('NxScanner abcdefghijklmnopqrstuvwxyz012345'), 'abcdefghijklmnopqrstuvwxyz012345');
  assert.equal(parseScannerAuthorization('Bearer abcdefghijklmnopqrstuvwxyz012345'), null);
  assert.equal(scannerWorkerTokenMatches('token-token-token-token-token', 'token-token-token-token-token'), true);
  assert.equal(scannerWorkerTokenMatches('token-token-token-token-token', 'other-token-token-token-token'), false);
  assert.equal(scannerWorkerTokenMatches('', 'token-token-token-token-token'), false);
});

test('intake period keys stay bound to report year or capital instance, not the live tab', () => {
  assert.equal(
    intakeWorkPeriodKey({ kind: 'annual', taxYear: 2025, capitalInstanceId: null }),
    'client_operations:annual_report:2025',
  );
  assert.equal(
    intakeWorkPeriodKey({
      kind: 'capital',
      taxYear: 2025,
      capitalInstanceId: '11111111-1111-1111-1111-111111111111',
    }),
    'client_operations:capital_declaration:11111111-1111-1111-1111-111111111111',
  );
  assert.equal(intakeWorkPeriodKey({ kind: 'annual', taxYear: null, capitalInstanceId: null }), null);
});

test('owner intake fixture is isolated, Platform Owner only, and does not open the production gate', () => {
  const svc = repo('../../src/domains/client-operations/owner-intake-fixture.service.ts');
  const pure = repo('../../src/domains/client-operations/owner-intake-fixture.pure.ts');
  const intake = repo('../../src/domains/client-operations/client-secure-document-intake.service.ts');
  const scanWorker = repo('../../src/domains/client-operations/client-secure-document-intake.scan-worker.ts');
  const gateway = repo('../../src/domains/client-operations/client-secure-scanner-gateway.service.ts');
  const routes = repo('../../src/routes/owner-country-pack.routes.ts');
  const sql = repo('../../../../supabase/migrations/300_owner_intake_fixture.sql');
  const sql301 = repo('../../../../supabase/migrations/301_owner_authorized_intake_test_client.sql');
  const page = repo('../../../web/src/pages/ClientSecureDocumentIntakePage.tsx');
  const tab = repo('../../../web/src/components/ClientAnnualReportTab.tsx');
  const types = repo('../../../web/src/components/annual-tab-types.ts');
  const annual = repo('../../src/domains/client-operations/client-annual-report-tab.service.ts');
  const send = repo('../../src/domains/client-operations/client-annual-client-document-list.service.ts');
  const shell = repo('../../../web/src/pages/PlatformOwnerShell.tsx');
  const ownerLegal = repo('../../../web/src/pages/PlatformOwnerLegalControl.tsx');
  assert.equal(existsSync(join(dir, '../../../web/src/pages/OwnerIntakeFixtureSection.tsx')), false);
  assert.match(svc, /assertPlatformOwner\(ctx\)/);
  assert.match(svc, /START_OWNER_INTAKE_FIXTURE_COMMAND/);
  assert.match(svc, /ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND/);
  assert.match(pure, /start_owner_intake_fixture/);
  assert.match(pure, /ack_owner_intake_fixture_documents/);
  assert.match(pure, /authorize_client_secure_intake_test/);
  assert.match(pure, /revoke_client_secure_intake_test/);
  assert.match(pure, /123456782/);
  assert.match(pure, /OWNER_INTAKE_FIXTURE_SCAN_KIND/);
  assert.match(intake, /synthetic_fixture|OWNER_INTAKE_FIXTURE_SCAN_KIND/);
  assert.match(intake, /ownerIntakePublicPathOpen/);
  assert.match(intake, /intakeSyntheticAllowlistPath/);
  assert.match(intake, /owner_fixture/);
  assert.match(intake, /owner_authorized_intake_test/);
  assert.match(intake, /mintClientSecureDocumentIntakeLink/);
  assert.match(intake, /token_hash/);
  assert.match(intake, /setOwnerAuthorizedIntakeTestClient/);
  assert.match(intake, /isClientSecureDocumentIntakeProductionReady\(\)/);
  assert.match(intake, /CONTENT_REVIEW_SCAN_KIND/);
  assert.match(intake, /isContentReviewOffice/);
  assert.match(intake, /intake_reopen/);
  assert.doesNotMatch(intake, /isClientSecureDocumentIntakeUiEnabled\(\) \|\| authorized/);
  assert.doesNotMatch(intake, /productionReady \|\| authorized/);
  assert.doesNotMatch(svc, /annual_token|capital_token/);
  assert.match(scanWorker, /claimFixtureScannerJob/);
  assert.match(scanWorker, /processOwnerFixtureIntakeScanJobs/);
  assert.match(scanWorker, /processContentReviewIntakeScanJobs/);
  assert.match(scanWorker, /claimContentReviewScannerJob\(seenOrgs\)/);
  assert.doesNotMatch(scanWorker, /if \(!job\) job = await claimScannerJob/);
  assert.match(scanWorker, /requestIntakeScanWake/);
  assert.match(scanWorker, /intakeScanWakePending/);
  assert.match(scanWorker, /intakeScanWorkerNextDelayMs/);
  assert.match(scanWorker, /intakeScanWorkerHadWork/);
  assert.match(scanWorker, /processContentReviewUploadNow/);
  assert.match(scanWorker, /content_review/);
  assert.doesNotMatch(scanWorker, /CLIENT_SECURE_INTAKE_CONTENT_REVIEW_ORG_ID/);
  const cfg = repo('../../src/config.ts');
  assert.doesNotMatch(cfg, /CLIENT_SECURE_INTAKE_CONTENT_REVIEW_ORG_ID/);
  assert.doesNotMatch(cfg, /clientSecureIntakeContentReviewOrgId/);
  assert.match(scanWorker, /antivirusPerformed: scan === 'live' && liveAntivirusPerformed\(\)/);
  assert.doesNotMatch(scanWorker, /antivirusPerformed:\s*true/);
  assert.match(scanWorker, /ownerIntakeFixtureAllowlist/);
  assert.match(gateway, /claimFixtureScannerJob/);
  assert.match(gateway, /claimContentReviewScannerJob/);
  assert.match(gateway, /intakeSyntheticAllowlistPath/);
  assert.match(gateway, /intakeFinalScanStatus\(antivirusPerformed\)/);
  assert.match(gateway, /scan_status: scanStatus/);
  assert.doesNotMatch(gateway, /scan_status: ownerFixture \? 'not_configured' : 'clean'/);
  assert.match(gateway, /if \(!ownerFixture\) \{/);
  assert.match(gateway, /emitReceivedEvent/);
  assert.match(gateway, /antivirus_performed/);
  assert.match(gateway, /intakeOwnerFixture !== organizationOwnerIntakeFixture/);
  assert.doesNotMatch(routes, /buildOwnerIntakeFixtureAggregate/);
  assert.doesNotMatch(routes, /isOwnerIntakeFixtureCommand/);
  assert.doesNotMatch(routes, /\/intake-fixture/);
  assert.doesNotMatch(shell, /intake_fixture|Intake Test/);
  assert.doesNotMatch(ownerLegal, /OwnerIntakeFixtureSection|intake_fixture/);
  assert.match(annual, /authorize_client_secure_intake_test|AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND/);
  assert.match(annual, /revoke_client_secure_intake_test|REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND/);
  assert.doesNotMatch(send, /clientSecureIntakeContentReviewEnabled/);
  assert.match(send, /loadClientSecureDocumentIntakeIsOpen/);
  assert.match(send, /shouldMintClientSecureIntakeCollectHref\(\{\s*intakeOpen/);
  assert.doesNotMatch(send, /clientHasOwnerAuthorizedIntakeTest/);
  assert.doesNotMatch(tab, /intake_test_command/);
  assert.doesNotMatch(tab, /can_authorize_intake_test/);
  assert.doesNotMatch(tab, /authorizeIntakeTest|downloadTestFile/);
  assert.match(tab, /client-received-documents/);
  assert.match(tab, /reopenIntake/);
  assert.match(tab, /closeIntake/);
  assert.match(tab, /openIntake/);
  assert.match(types, /open_client_secure_document_intake/);
  assert.match(types, /close_client_secure_document_intake/);
  assert.match(sql, /owner_intake_fixture_context/);
  assert.match(sql, /client_secure_intake_claim_next_fixture_scan/);
  assert.match(sql, /i\.owner_fixture = false/);
  assert.match(sql, /i\.owner_fixture = true/);
  assert.match(sql, /o\.owner_intake_fixture = false/);
  assert.match(sql, /o\.owner_intake_fixture = true/);
  assert.match(sql, /owner_intake_fixture_immutable/);
  assert.match(sql, /owner_intake_fixture_intake_org_mismatch/);
  assert.match(sql, /owner_intake_fixture_membership_forbidden/);
  assert.match(sql, /organization_memberships_owner_intake_fixture_forbidden/);
  assert.match(sql, /force row level security/);
  assert.doesNotMatch(sql, /to authenticated/);
  assert.doesNotMatch(sql, /annual_token|capital_token/);
  assert.match(sql301, /owner_authorized_intake_test/);
  assert.match(sql301, /uq_clients_owner_authorized_intake_test/);
  assert.match(sql301, /owner_authorized_intake_test_fixture_org_forbidden/);
  assert.match(sql301, /cx\.owner_authorized_intake_test = false/);
  assert.match(sql301, /cx\.owner_authorized_intake_test = true/);
  assert.match(sql301, /grant execute[^\n]+service_role/);
  assert.doesNotMatch(sql301, /to authenticated/);
  assert.match(page, /test_mode/);
  assert.match(page, /collect\.testBanner/);
  assert.doesNotMatch(intake, /CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED[\s\S]{0,80}true/);
});

test('migration 297 is additive with tenant RLS, unique folders, quota RPCs, and monotonic cursors', () => {
  const sql = repo('../../../../supabase/migrations/297_client_secure_document_intake.sql');
  assert.match(sql, /client_secure_document_intakes/);
  assert.match(sql, /uq_client_received_folder_annual/);
  assert.match(sql, /uq_client_received_folder_capital/);
  assert.match(sql, /unique \(folder_id, content_sha256\)/);
  assert.match(sql, /client_secure_intake_reserve_batch/);
  assert.match(sql, /104857600/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /grant execute[^\n]+service_role/);
  assert.doesNotMatch(sql, /to authenticated/);
  const mapping = repo('../../src/domains/work-engine/work-engine.event-mapping.service.ts');
  assert.match(mapping, /client_operations\.secure_document_received/);
  const annual = repo('../../src/domains/client-operations/client-annual-report-tab.service.ts');
  assert.match(annual, /ack_client_received_documents/);
  assert.match(annual, /open_client_secure_document_intake/);
  assert.doesNotMatch(annual, /toggle_annual_document_received[\s\S]{0,80}received_file/);
  const sql298 = repo('../../../../supabase/migrations/298_client_secure_document_intake_scan_worker.sql');
  assert.match(sql298, /client_secure_intake_claim_next_scan/);
  assert.match(sql298, /client_secure_intake_unread_count/);
  assert.match(sql298, /for update skip locked/);
  const sql302 = repo('../../../../supabase/migrations/302_client_secure_intake_content_review.sql');
  assert.match(sql302, /source_batch_id/);
  assert.match(sql302, /client_secure_intake_claim_next_content_review_scan/);
  assert.match(sql302, /client_secure_intake_registry_unread/);
  assert.match(sql302, /for update of u skip locked/);
  assert.doesNotMatch(sql302, /owner_authorized_intake_test\s*=/);
  assert.match(sql302, /grant execute[^\n]+service_role/);
  assert.doesNotMatch(sql302, /to authenticated/);
  const sql303 = repo('../../../../supabase/migrations/303_client_secure_intake_platform_content_review.sql');
  assert.match(sql303, /source_batch_id/);
  assert.match(sql303, /p_organization_id is null or u.organization_id = p_organization_id/);
  assert.match(sql303, /client_secure_intake_registry_unread/);
  assert.doesNotMatch(sql303, /owner_authorized_intake_test\s*=/);
  assert.match(sql303, /grant execute[^\n]+service_role/);
  assert.doesNotMatch(sql303, /to authenticated/);
  const sql300 = repo('../../../../supabase/migrations/300_owner_intake_fixture.sql');
  assert.match(sql300, /client_secure_intake_claim_next_fixture_scan/);
  assert.match(sql300, /for update of u skip locked/);
  assert.match(mapping, /period_key/);
  const sql299 = repo('../../../../supabase/migrations/299_client_secure_scanner_gateway.sql');
  assert.match(sql299, /create role nx_document_scanner nologin nobypassrls/);
  assert.match(sql299, /client_secure_intake_finalize_scanned/);
  assert.match(sql299, /client_secure_intake_scanner_heartbeat/);
  assert.match(sql299, /intake_file_replaced/);
  assert.doesNotMatch(sql299, /grant execute[^\n]+nx_document_scanner/);
  assert.doesNotMatch(sql299, /grant nx_document_scanner to authenticator/);
});
