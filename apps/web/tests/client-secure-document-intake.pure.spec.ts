import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_SECURE_DOCUMENT_INTAKE_PATH,
  INTAKE_COLLECT_PUT_CONCURRENCY,
  intakeAcceptedCountCopy,
  intakeCollectSelectionStartsSend,
  intakeCollectSendDisabled,
  intakeCollectTransferInFlight,
  intakeSessionHasPendingScan,
  parseClientSecureIntakeSearch,
  runIntakeCollectPool,
} from '../src/pages/client-secure-document-intake.pure.ts';
import {
  blobTypeForPreview,
  mimeFromFilename,
  safeDownloadFilename,
} from '../src/lib/open-storage-file-blob.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('collect page is Deep Ocean, session-in-memory, and separate from /mail', () => {
  assert.equal(CLIENT_SECURE_DOCUMENT_INTAKE_PATH, '/collect');
  assert.deepEqual(parseClientSecureIntakeSearch('?t=abcDEF_-123'), { token: 'abcDEF_-123' });
  assert.equal(parseClientSecureIntakeSearch('?t=abc&redirect=/admin'), null);
  const app = readFileSync(join(dir, '../src/App.tsx'), 'utf8');
  assert.match(app, /path="\/collect"/);
  assert.match(app, /path="\/mail"/);
  const page = readFileSync(join(dir, '../src/pages/ClientSecureDocumentIntakePage.tsx'), 'utf8');
  assert.match(page, /nx-collect/);
  assert.match(page, /ClientDocumentPublicShell/);
  assert.match(page, /mailCompose\.attachAndSend/);
  assert.match(page, /collect\.unavailable/);
  assert.match(page, /collect\.testBanner/);
  assert.match(page, /test_mode/);
  assert.equal(existsSync(join(dir, '../src/pages/OwnerIntakeFixtureSection.tsx')), false);
  const shell = readFileSync(join(dir, '../src/pages/PlatformOwnerShell.tsx'), 'utf8');
  const ownerLegal = readFileSync(join(dir, '../src/pages/PlatformOwnerLegalControl.tsx'), 'utf8');
  assert.doesNotMatch(shell, /intake_fixture|Intake Test/);
  assert.doesNotMatch(ownerLegal, /OwnerIntakeFixtureSection|intake_fixture/);
  assert.doesNotMatch(page, /PublicSiteShell/);
  assert.doesNotMatch(page, /mailto:/);
  assert.doesNotMatch(page, /localStorage|sessionStorage|indexedDB/i);
  assert.match(page, /X-Client-Intake-Session/);
  const css = readFileSync(join(dir, '../src/styles/nx-collect.css'), 'utf8');
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /text-overflow:\s*unset/);
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis/);
  assert.match(css, /\.nx-collect,\s*\.nx-collect \*[\s\S]*font-family:\s*Arial,\s*sans-serif !important;/);
  assert.match(css, /\.nx-collect__powered/);
  assert.doesNotMatch(css, /Georgia|Times New Roman|Playfair|Merriweather|Sora|font-family:\s*serif\b/);
  const tab = readFileSync(join(dir, '../src/components/ClientAnnualReportTab.tsx'), 'utf8');
  assert.match(tab, /ack_client_received_documents/);
  assert.match(tab, /nx-received-unread/);
  assert.match(tab, /received\.intake_command/);
  assert.match(tab, /reopenIntake/);
  assert.doesNotMatch(tab, /intake_test_command/);
  assert.doesNotMatch(tab, /can_authorize_intake_test/);
  assert.doesNotMatch(tab, /downloadTestFile/);
  assert.match(page, /collect\.successTitle/);
  assert.match(page, /collect\.sendMore/);
  assert.match(page, /INTAKE_POLL_MAX_ATTEMPTS/);
  assert.match(page, /isIntakeFileTerminalStatus/);
  assert.match(page, /intakeCollectSendDisabled/);
  assert.match(page, /queued\.length === 0/);
  assert.match(page, /sendLockRef/);
  assert.match(page, /intakeCollectSelectionStartsSend/);
  assert.match(page, /runIntakeCollectPool/);
  assert.match(page, /INTAKE_COLLECT_PUT_CONCURRENCY/);
  assert.match(page, /needsPoll \|\| intakeSessionHasPendingScan\(latest\.session_files\)/);
  assert.doesNotMatch(page, /\[parsed, sessionToken\]/);
  assert.doesNotMatch(
    page,
    /complete_upload[\s\S]*abort_upload/,
  );
  assert.match(page, /putFileToSignedUploadUrl/);
  assert.match(page, /stillScanning/);
  assert.doesNotMatch(page, /setWaitingOnScan\(true\)/);
  assert.doesNotMatch(page, /addFiles\([^\)]*\);\s*void send\(/);
  const blobPure = readFileSync(join(dir, '../src/lib/open-storage-file-blob.pure.ts'), 'utf8');
  assert.match(blobPure, /application\/pdf/);
  assert.match(tab, /onOpenFile\(file.file_asset_id, true, file.file_name\)/);
  assert.match(tab, /nx-annual-received-folder-wrap/);
  assert.match(tab, /nx-annual-received-card/);
  assert.match(tab, /nx-annual-received-toolbar/);
  assert.match(tab, /assign_client_received_document/);
  const annualCss = readFileSync(join(dir, '../src/styles/nx-annual-report-tab.css'), 'utf8');
  assert.match(annualCss, /\.nx-received-unread[\s\S]*border-radius:\s*50%/);
  assert.match(annualCss, /\.nx-received-unread[\s\S]*background:\s*#17547a/);
  assert.match(annualCss, /\.nx-received-unread[\s\S]*color:\s*#ffffff/);
  assert.match(annualCss, /\.nx-annual-received-card \*[\s\S]*font-family:\s*Arial/);
  const sheetCss = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
  assert.match(sheetCss, /\.nx-co-sheet__folder-unread[\s\S]*border-radius:\s*50%/);
  assert.match(sheetCss, /\.nx-co-sheet__folder-unread[\s\S]*background:\s*#17547a/);
  const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
    collect: { acceptedCountOne: string };
  };
  assert.equal(he.collect.acceptedCountOne, 'התקבל מסמך אחד');
  assert.match(page, /stillScanning/);
  const types = readFileSync(join(dir, '../src/components/annual-tab-types.ts'), 'utf8');
  assert.match(types, /open_client_secure_document_intake/);
  assert.match(types, /close_client_secure_document_intake/);
  const registry = readFileSync(join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'), 'utf8');
  assert.match(registry, /unread_intake_batches/);
  assert.match(registry, /nx-co-sheet__folder-unread/);
});

test('queued PDF is ready to send; uploading or scanning keeps attach-and-send disabled', async () => {
  assert.equal(intakeCollectTransferInFlight('queued'), false);
  assert.equal(intakeCollectTransferInFlight('uploading'), true);
  assert.equal(intakeCollectTransferInFlight('scanning'), true);
  assert.equal(
    intakeCollectSendDisabled({ busy: false, hasQueued: true, transferInFlight: false }),
    false,
  );
  assert.equal(
    intakeCollectSendDisabled({ busy: false, hasQueued: false, transferInFlight: false }),
    true,
  );
  assert.equal(
    intakeCollectSendDisabled({ busy: true, hasQueued: true, transferInFlight: false }),
    true,
  );
  assert.equal(
    intakeCollectSendDisabled({ busy: false, hasQueued: true, transferInFlight: true }),
    true,
  );
  const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
    collect: { status: { queued: string } };
  };
  assert.equal(he.collect.status.queued, 'ממתין');
  const page = readFileSync(join(dir, '../src/pages/ClientSecureDocumentIntakePage.tsx'), 'utf8');
  assert.doesNotMatch(
    page,
    /pending = files\.some\(\s*\(row\) => row\.status === 'queued' \|\| row\.status === 'uploading' \|\| row\.status === 'scanning'/,
  );
  assert.match(page, /disabled=\{sendDisabled\}/);
  assert.equal(intakeCollectSelectionStartsSend(), false);
  assert.equal(intakeSessionHasPendingScan([{ status: 'accepted' }]), false);
  assert.equal(intakeSessionHasPendingScan([{ status: 'scanning' }]), true);
  assert.equal(
    intakeAcceptedCountCopy({
      count: 1,
      one: 'התקבל מסמך אחד',
      many: 'התקבלו {{n}} מסמכים',
    }),
    'התקבל מסמך אחד',
  );
  assert.equal(
    intakeAcceptedCountCopy({
      count: 2,
      one: 'התקבל מסמך אחד',
      many: 'התקבלו {{n}} מסמכים',
    }),
    'התקבלו 2 מסמכים',
  );
  assert.equal(INTAKE_COLLECT_PUT_CONCURRENCY, 4);
  let inFlight = 0;
  let maxInFlight = 0;
  const seen: number[] = [];
  await runIntakeCollectPool([1, 2, 3, 4, 5], 2, async (item) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    seen.push(item);
    await new Promise((resolve) => setTimeout(resolve, 8));
    inFlight -= 1;
  });
  assert.deepEqual(seen.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.equal(maxInFlight <= 2, true);
});

test('preview blob uses real document MIME so PDF viewers are not given octet-stream', () => {
  assert.equal(mimeFromFilename('letter.PDF'), 'application/pdf');
  assert.equal(mimeFromFilename('scan.JPEG'), 'image/jpeg');
  assert.equal(mimeFromFilename('sheet.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(blobTypeForPreview('application/octet-stream', 'report.pdf'), 'application/pdf');
  assert.equal(blobTypeForPreview('application/pdf', 'report.pdf'), 'application/pdf');
  assert.equal(safeDownloadFilename('', 'document'), 'document');
  assert.equal(safeDownloadFilename('invoice.xlsx'), 'invoice.xlsx');
});
