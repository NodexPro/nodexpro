import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSerialAsyncQueue,
  isAnnualDocumentRowBusy,
  nextMonotonicAnnualVersion,
  shouldApplyAnnualCommandCase,
  shouldSkipUnchangedReceivedToggle,
} from '../src/lib/client-operations-annual-command-queue.pure.ts';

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
  assert.match(annualSrc, /nx-annual-file-progress/);
  assert.match(annualSrc, /retryUpload/);
  assert.doesNotMatch(annualSrc, /method:\s*'PATCH'/);
  assert.doesNotMatch(annualSrc, /if \(busy\) return;/);
  const toggleSlice = annualSrc.slice(
    annualSrc.indexOf('const toggleReceived'),
    annualSrc.indexOf('const runPdfListCommand'),
  );
  assert.doesNotMatch(toggleSlice, /moduleClientOperationsCase\(/);
  const removeSlice = annualSrc.slice(
    annualSrc.indexOf('const removeRowFile'),
    annualSrc.indexOf('const saveNotes'),
  );
  assert.match(removeSlice, /remove_annual_document_file/);
  assert.doesNotMatch(removeSlice, /moduleClientOperationsCase\(/);
  assert.match(annualBase, /nx-annual-file-progress/);
  assert.match(annualBase, /max-height:\s*32px/);
});
