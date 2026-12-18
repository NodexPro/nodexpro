import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('PERF-08 document/fees/payroll/obligations commands render the returned case without a success GET', () => {
  const docs = read('../src/components/ClientDocumentsTab.tsx');
  const fees = read('../src/components/ClientFeesTab.tsx');
  const payroll = read('../src/components/ClientPayrollTab.tsx');
  const obligations = read('../src/components/ClientObligationsTab.tsx');
  const panel = read('../src/components/ClientWorkspacePanel.tsx');
  for (const src of [docs, fees, payroll, obligations]) {
    assert.match(src, /onCaseUpdated\(out\)/);
  }
  const docsRun = docs.slice(docs.indexOf('const runCommand'));
  assert.doesNotMatch(docsRun.slice(0, 900), /moduleClientOperationsCase\(/);
  assert.doesNotMatch(payroll, /moduleClientOperationsCase\(/);
  assert.doesNotMatch(obligations, /moduleClientOperationsCase\(/);
  assert.doesNotMatch(panel, /moduleClientOperationsCase\(/);
});

test('PERF-08 annual success path does not GET the case; 409 uses returned case + can_retry', () => {
  const annual = read('../src/components/ClientAnnualReportTab.tsx');
  const send = annual.slice(annual.indexOf('const sendAnnualCommand'), annual.indexOf('const postAnnualCommand'));
  assert.match(send, /isAnnualVersionConflict/);
  assert.match(send, /annualConflictPayloadFromError/);
  assert.match(send, /conflictPayload\.can_retry/);
  assert.doesNotMatch(annual, /moduleClientOperationsCase\(/);
  assert.doesNotMatch(send.slice(0, send.indexOf('catch')), /moduleClientOperationsCase\(/);
});

test('PERF-08 local logout still revokes Core then signs out GoTrue once', () => {
  const auth = read('../src/contexts/AuthContext.tsx');
  const client = read('../src/api/client.ts');
  assert.match(auth, /beginLocalDeviceSignOut\(\)/);
  assert.match(auth, /AUTH\.logout/);
  assert.match(auth, /signOut\(deviceSignOutOptions\(\)\)/);
  assert.match(client, /isLocalDeviceSignOutStarted\(\)/);
  assert.doesNotMatch(auth, /scope:\s*'global'/);
});
