import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualDocumentListUiScopeKey,
  annualReceivedPeriodKey,
  createSerialAsyncQueue,
  isAnnualDocumentRowBusy,
  isConfirmedAnnualCommandFailure,
  nextExpectedAnnualVersionForScope,
  nextMonotonicAnnualVersion,
  shouldApplyAnnualCommandCase,
  shouldApplyAnnualReturnedCase,
  shouldSkipUnchangedReceivedToggle,
} from '../src/lib/client-operations-annual-command-queue.pure.ts';
import {
  beginOptimisticCheckbox,
  canStartOptimisticCheckboxCommand,
  checkboxOptimisticMarkKey,
  resolveOptimisticCheckboxChecked,
  revertOptimisticCheckbox,
  shouldClearOptimisticCheckboxAfterSuccess,
} from '../src/lib/client-operations-checkbox-optimistic.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const annualSrc = readFileSync(join(dir, '../src/components/ClientAnnualReportTab.tsx'), 'utf8');
const annualBase = readFileSync(join(dir, '../src/styles/nx-annual-report-tab.css'), 'utf8');

test('annual command queue serializes writes and ignores stale aggregates', () => {
  assert.equal(shouldSkipUnchangedReceivedToggle(true, true), true);
  assert.equal(shouldSkipUnchangedReceivedToggle(false, true), false);
  assert.equal(nextMonotonicAnnualVersion(5, 4), 5);
  assert.equal(nextMonotonicAnnualVersion(5, 6), 6);
  assert.equal(shouldApplyAnnualCommandCase({ returnedVersion: 4, currentVersion: 5 }), false);
  assert.equal(shouldApplyAnnualCommandCase({ returnedVersion: 5, currentVersion: 5 }), true);
  assert.equal(isAnnualDocumentRowBusy({ uploadPending: true, removePending: false }), true);
  assert.equal(isAnnualDocumentRowBusy({ uploadPending: false, removePending: false }), false);
  assert.equal(
    shouldApplyAnnualReturnedCase({
      returnedClientId: 'c1',
      viewedClientId: 'c2',
      returnedVersion: 6,
      currentVersion: 5,
    }),
    false,
  );
  assert.equal(
    shouldApplyAnnualReturnedCase({
      returnedClientId: 'c1',
      viewedClientId: 'c1',
      returnedVersion: 6,
      currentVersion: 5,
    }),
    true,
  );
  assert.equal(
    shouldApplyAnnualReturnedCase({
      returnedClientId: 'c1',
      viewedClientId: 'c1',
      returnedVersion: 6,
      currentVersion: 5,
      commandScopeKey: 'org:c1:annual_report:2025',
      viewedScopeKey: 'org:c1:capital_declaration:2025-11',
    }),
    false,
  );
  assert.equal(
    shouldApplyAnnualReturnedCase({
      returnedClientId: 'c1',
      viewedClientId: 'c1',
      returnedVersion: 6,
      currentVersion: 5,
      commandEpoch: 1,
      viewedEpoch: 2,
    }),
    false,
  );
  assert.equal(
    shouldApplyAnnualReturnedCase({
      returnedClientId: 'c1',
      viewedClientId: 'c1',
      returnedVersion: 6,
      currentVersion: 5,
      tabInstanceAlive: false,
    }),
    false,
  );
  assert.equal(isConfirmedAnnualCommandFailure({ status: 403, code: 'FORBIDDEN' }), true);
  assert.equal(isConfirmedAnnualCommandFailure({ name: 'AbortError' }), false);
  assert.equal(isConfirmedAnnualCommandFailure(new TypeError('Failed to fetch')), false);
  const periodKey = annualReceivedPeriodKey({ clientId: 'c1', tabKey: 'annual_report', taxYear: 2025 });
  const markKey = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', periodKey);
  const pending = new Set<string>();
  assert.equal(canStartOptimisticCheckboxCommand(pending, markKey), true);
  pending.add(markKey);
  assert.equal(canStartOptimisticCheckboxCommand(pending, markKey), false);
  const map = new Map();
  const entry = beginOptimisticCheckbox(map, { markKey, periodKey, value: true });
  assert.equal(entry?.value, true);
  assert.equal(
    resolveOptimisticCheckboxChecked({
      aggregateChecked: false,
      entry,
      viewedPeriodKey: periodKey,
    }),
    true,
  );
  assert.equal(shouldClearOptimisticCheckboxAfterSuccess({ entry, seq: entry!.seq }), true);
  assert.equal(revertOptimisticCheckbox(map, markKey, entry!.seq), true);
});

test('Annual expected_version and PDF UI scope do not leak into Capital', () => {
  assert.notEqual(
    annualDocumentListUiScopeKey({
      organizationId: 'org',
      clientId: 'c1',
      tabKey: 'annual_report',
      taxYear: 2025,
    }),
    annualDocumentListUiScopeKey({
      organizationId: 'org',
      clientId: 'c1',
      tabKey: 'capital_declaration',
      capitalPeriodKey: '2025-11',
    }),
  );
  const leaked = nextExpectedAnnualVersionForScope({
    scopeKey: 'org:c1:capital_declaration:2025-11',
    previousScopeKey: 'org:c1:annual_report:2025',
    currentExpected: 12,
    incomingVersion: 3,
  });
  assert.equal(leaked.expected, 3);
  const sameTab = nextExpectedAnnualVersionForScope({
    scopeKey: 'org:c1:capital_declaration:2025-11',
    previousScopeKey: 'org:c1:capital_declaration:2025-11',
    currentExpected: 3,
    incomingVersion: 3,
  });
  assert.equal(sameTab.expected, 3);
  const panel = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
  assert.match(panel, /key=\{`annual:\$\{localWorkspace\.client\.id\}`\}/);
  assert.match(panel, /key=\{`equity:\$\{localWorkspace\.client\.id\}`\}/);
  assert.match(annualSrc, /nextExpectedAnnualVersionForScope/);
  assert.match(annualSrc, /setPdfListStatus\(null\)/);
  assert.match(annualSrc, /tabInstanceAliveRef/);
  assert.match(annualSrc, /documentListCommandEpochRef/);
  assert.match(annualSrc, /command\.epoch !== documentListCommandEpochRef\.current/);
  assert.match(annualSrc, /tabInstanceAlive: tabInstanceAliveRef\.current/);
});

test('serial queue runs tasks in order even when they overlap', async () => {
  const enqueue = createSerialAsyncQueue();
  const seen: number[] = [];
  await Promise.all([
    enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      seen.push(1);
    }),
    enqueue(async () => {
      seen.push(2);
    }),
  ]);
  assert.deepEqual(seen, [1, 2]);
});

test('annual tab uses named document commands, row-local progress, and no extra GET after success', () => {
  assert.match(annualSrc, /createSerialAsyncQueue/);
  assert.match(annualSrc, /enqueueAnnualWrite/);
  assert.match(annualSrc, /shouldSkipUnchangedReceivedToggle/);
  assert.match(annualSrc, /applyReturnedCase/);
  assert.match(annualSrc, /begin_annual_document_direct_upload/);
  assert.match(annualSrc, /complete_annual_document_direct_upload/);
  assert.match(annualSrc, /upload_session_id/);
  assert.match(annualSrc, /putFileToSignedUploadUrl/);
  assert.match(annualSrc, /sendAnnualCommand/);
  assert.match(annualSrc, /begin\.read_model_version/);
  const attachSlice = annualSrc.slice(
    annualSrc.indexOf('const attachUploadedFile'),
    annualSrc.indexOf('const onFileChange'),
  );
  assert.match(attachSlice, /enqueueAnnualWrite/);
  assert.match(attachSlice, /completeDirectUpload/);
  assert.doesNotMatch(attachSlice, /postAnnualCommand/);
  assert.match(annualSrc, /remove_annual_document_file/);
  assert.match(annualSrc, /toggle_annual_document_received/);
  assert.match(annualSrc, /beginOptimisticCheckbox/);
  assert.match(annualSrc, /overlayChecked/);
  assert.match(annualSrc, /nx-annual-received-saving/);
  assert.doesNotMatch(annualSrc, /optimisticReceived/);
  assert.match(annualSrc, /isConfirmedAnnualCommandFailure/);
  assert.match(annualSrc, /saveOutcomeUnknown/);
  assert.match(annualSrc, /kind: 'saving'/);
  assert.match(annualSrc, /nx-annual-file-progress/);
  assert.match(annualSrc, /retryUpload/);
  assert.doesNotMatch(annualSrc, /method:\s*'PATCH'/);
  assert.doesNotMatch(annualSrc, /if \(busy\) return;/);
  const toggleSlice = annualSrc.slice(
    annualSrc.indexOf('const toggleReceived'),
    annualSrc.indexOf('const runPdfListCommand'),
  );
  assert.doesNotMatch(toggleSlice, /setBusy\(true\)/);
  const successSlice = toggleSlice.slice(0, toggleSlice.indexOf('isConfirmedAnnualCommandFailure'));
  assert.doesNotMatch(successSlice, /moduleClientOperationsCase\(/);
  assert.doesNotMatch(successSlice, /onUnknownCommandReconcile/);
  assert.match(toggleSlice, /isConfirmedAnnualCommandFailure/);
  assert.match(toggleSlice, /onUnknownCommandReconcile/);
  assert.doesNotMatch(toggleSlice, /moduleClientOperationsCase\(/);
  assert.match(toggleSlice, /saveOutcomeUnknown/);
  assert.equal(
    (toggleSlice.match(/postAnnualCommand\('toggle_annual_document_received'/g) ?? []).length,
    1,
  );
  const removeSlice = annualSrc.slice(
    annualSrc.indexOf('const removeRowFile'),
    annualSrc.indexOf('const saveNotes'),
  );
  assert.match(removeSlice, /remove_annual_document_file/);
  assert.doesNotMatch(removeSlice, /moduleClientOperationsCase\(/);
  assert.match(annualBase, /nx-annual-file-progress/);
  assert.match(annualBase, /max-height:\s*32px/);
});
