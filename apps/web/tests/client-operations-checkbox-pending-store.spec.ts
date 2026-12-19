import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  beginOptimisticCheckbox,
  checkboxOptimisticMarkKey,
  resolveOptimisticCheckboxChecked,
  revertOptimisticCheckbox,
  shouldClearOptimisticCheckboxAfterSuccess,
} from '../src/lib/client-operations-checkbox-optimistic.pure';
import { isConfirmedAnnualCommandFailure } from '../src/lib/client-operations-annual-command-queue.pure';
import {
  annualReceivedPendingEntries,
  clearClientOperationsOptimisticStores,
} from '../src/lib/client-operations-checkbox-pending-store';

const dir = dirname(fileURLToPath(import.meta.url));
const annual = readFileSync(join(dir, '../src/components/ClientAnnualReportTab.tsx'), 'utf8');
const auth = readFileSync(join(dir, '../src/contexts/AuthContext.tsx'), 'utf8');

test('pending store keys isolate user, org, client, year and document', () => {
  const a = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'c1:annual_report:2025', {
    userId: 'u1',
    organizationId: 'o1',
  });
  const b = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'c1:annual_report:2025', {
    userId: 'u2',
    organizationId: 'o1',
  });
  const c = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'c1:annual_report:2025', {
    userId: 'u1',
    organizationId: 'o2',
  });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.match(annual, /checkboxOptimisticMarkKey\(clientId, `annual-doc:\$\{rowId\}`, periodKey, \{/);
  assert.match(annual, /userId,\s*organizationId/);
});

test('logout and office switch clear the module store; unknown result reconciles without re-running the command', () => {
  clearClientOperationsOptimisticStores();
  const markKey = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'p1', { userId: 'u1', organizationId: 'o1' });
  beginOptimisticCheckbox(annualReceivedPendingEntries(), { markKey, periodKey: 'p1', value: true });
  assert.equal(annualReceivedPendingEntries().size, 1);
  clearClientOperationsOptimisticStores();
  assert.equal(annualReceivedPendingEntries().size, 0);
  assert.equal(
    resolveOptimisticCheckboxChecked({
      aggregateChecked: false,
      entry: annualReceivedPendingEntries().get(markKey),
      viewedPeriodKey: 'p1',
    }),
    false,
  );
  assert.match(auth, /clearClientOperationsOptimisticStores\(\)/);
  const drop = auth.slice(auth.indexOf('const dropAuthenticatedWorkspace'), auth.indexOf('const drainOfficeSwitch'));
  assert.match(drop, /clearClientOperationsOptimisticStores/);
  const drain = auth.slice(auth.indexOf('const drainOfficeSwitch'));
  assert.match(drain, /clearClientOperationsOptimisticStores/);
  const toggle = annual.slice(annual.indexOf('const toggleReceived'), annual.indexOf('const runPdfListCommand'));
  assert.match(toggle, /onUnknownCommandReconcile/);
  assert.doesNotMatch(toggle, /moduleClientOperationsCase\(/);
  assert.equal((toggle.match(/postAnnualCommand\('toggle_annual_document_received'/g) ?? []).length, 1);
  assert.match(toggle, /saveOutcomeUnknown/);
  const caseSrc = readFileSync(join(dir, '../src/pages/ClientOperationsClientCase.tsx'), 'utf8');
  const registrySrc = readFileSync(join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'), 'utf8');
  assert.match(caseSrc, /onUnknownCommandReconcile/);
  assert.match(caseSrc, /moduleClientOperationsCase\(clientId\)/);
  assert.match(registrySrc, /onUnknownCommandReconcile/);
  assert.match(registrySrc, /moduleClientOperationsCase\(modalData\.client\.id\)/);
  const panel = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
  assert.doesNotMatch(panel, /moduleClientOperationsCase\(/);
  assert.match(panel, /onUnknownCommandReconcile=\{onUnknownCommandReconcile\}/);
});

test('browser-equivalent scenarios: isolate keys, logout clear, unknown GET once, no fake success, no retry', async () => {
  clearClientOperationsOptimisticStores();
  const u1 = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'c1:annual_report:2025', {
    userId: 'u1',
    organizationId: 'o1',
  });
  const u2 = checkboxOptimisticMarkKey('c1', 'annual-doc:r1', 'c1:annual_report:2025', {
    userId: 'u2',
    organizationId: 'o1',
  });
  beginOptimisticCheckbox(annualReceivedPendingEntries(), { markKey: u1, periodKey: 'c1:annual_report:2025', value: true });
  beginOptimisticCheckbox(annualReceivedPendingEntries(), { markKey: u2, periodKey: 'c1:annual_report:2025', value: false });
  assert.equal(annualReceivedPendingEntries().get(u1)?.value, true);
  assert.equal(annualReceivedPendingEntries().get(u2)?.value, false);

  const commands: string[] = [];
  const reads: string[] = [];
  const postToggle = async () => {
    commands.push('toggle_annual_document_received');
    throw Object.assign(new TypeError('Failed to fetch'), { name: 'TypeError' });
  };
  const reconcile = async () => {
    reads.push('case');
    return { client: { id: 'c1' }, received: true };
  };

  const entry = annualReceivedPendingEntries().get(u1)!;
  try {
    await postToggle();
  } catch (e) {
    assert.equal(isConfirmedAnnualCommandFailure(e), false);
    const refreshed = await reconcile();
    if (shouldClearOptimisticCheckboxAfterSuccess({ entry: annualReceivedPendingEntries().get(u1), seq: entry.seq })) {
      annualReceivedPendingEntries().delete(u1);
    }
    assert.equal(refreshed.received, true);
  }
  assert.deepEqual(commands, ['toggle_annual_document_received']);
  assert.deepEqual(reads, ['case']);
  assert.equal(annualReceivedPendingEntries().has(u1), false);
  assert.equal(annualReceivedPendingEntries().get(u2)?.value, false);

  beginOptimisticCheckbox(annualReceivedPendingEntries(), { markKey: u1, periodKey: 'c1:annual_report:2025', value: true });
  try {
    throw Object.assign(new Error('forbidden'), { status: 403 });
  } catch (e) {
    assert.equal(isConfirmedAnnualCommandFailure(e), true);
    revertOptimisticCheckbox(annualReceivedPendingEntries(), u1, annualReceivedPendingEntries().get(u1)!.seq);
  }
  assert.deepEqual(commands, ['toggle_annual_document_received']);
  assert.deepEqual(reads, ['case']);
  assert.equal(annualReceivedPendingEntries().has(u1), false);

  beginOptimisticCheckbox(annualReceivedPendingEntries(), { markKey: u1, periodKey: 'c1:annual_report:2025', value: true });
  try {
    throw Object.assign(new TypeError('Failed to fetch'), { name: 'TypeError' });
  } catch {
    try {
      throw new Error('case_get_failed');
    } catch {
      revertOptimisticCheckbox(annualReceivedPendingEntries(), u1, annualReceivedPendingEntries().get(u1)!.seq);
    }
  }
  assert.equal(annualReceivedPendingEntries().has(u1), false);
  assert.deepEqual(commands, ['toggle_annual_document_received']);

  clearClientOperationsOptimisticStores();
  assert.equal(annualReceivedPendingEntries().size, 0);
});
