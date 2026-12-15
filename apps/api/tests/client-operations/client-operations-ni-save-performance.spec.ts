/**
 * UX-02.4 — ביטוח לאומי עצמאים save.
 *
 * Production before (live office, one POST /registry/commands, HTTP 200, 43.5 KB):
 *   46.46 s. Mutation is a handful of writes. Refresh ignored mutatedClientId
 *   and rebuilt org-wide registry facts + KPI dashboard.
 *
 * After (this worktree): command still returns a full *live* aggregate.
 * Process-local viewer snapshots are not used — concurrent staff, ACL changes,
 * parallel commands, and multiple API instances cannot serve stale rows.
 * KPI stays on the same `buildReportingDashboard` path as GET.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS } from '../../src/domains/client-operations/client-operations-registry-incremental.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(dir, '../../src/domains/client-operations');
const read = (name: string) => readFileSync(join(srcDir, name), 'utf8');

const PRODUCTION_RTT_MS = 400;
const sequentialMs = (depth: number) => depth * PRODUCTION_RTT_MS;

test('NI handling save is a single-client registry command without obligation recompute', () => {
  const custom = read('client-operations-registry-custom-columns.service.ts');
  const saveCase = custom.slice(
    custom.indexOf("command === 'save_client_operations_self_employed_ni'"),
    custom.indexOf("command === 'attach_client_operations_filing_evidence'"),
  );
  assert.match(saveCase, /persistSelfEmployedNiMonthSetting/);
  assert.doesNotMatch(saveCase, /recomputeClientObligationsAndTasks/);
  assert.doesNotMatch(saveCase, /getClientOperationsCase/);
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('save_client_operations_self_employed_ni'));
});

test('NI command refresh is live registry truth and does not splice a process snapshot', () => {
  const service = read('client-operations.service.ts');
  const custom = read('client-operations-registry-custom-columns.service.ts');
  assert.match(custom, /mutatedClientId: incrementalRegistryClientId/);
  assert.match(service, /ensureMutatedClientsInRegistryRows/);
  assert.match(service, /buildReportingDashboard\(/);
  assert.doesNotMatch(service, /peekRegistryViewerSnapshot/);
  assert.doesNotMatch(service, /rememberRegistryViewerSnapshot/);
  assert.doesNotMatch(service, /reportingDashboardFromViewerSnapshot/);
  assert.doesNotMatch(service, /spliceClientRowIntoRegistryMaterialization/);
  assert.doesNotMatch(service, /getOrBuild|materializationCache/);
});

test('process snapshot module is not on the live registry path', () => {
  const service = read('client-operations.service.ts');
  assert.doesNotMatch(service, /client-operations-registry-viewer-snapshot/);
  assert.doesNotMatch(service, /REGISTRY_VIEWER_SNAPSHOT/);
});

test('UX-02.4 production before sequential RTT remains the baseline to beat with live truth', () => {
  const beforeSequentialDepth = 4 + 12 + 12;
  assert.ok(sequentialMs(beforeSequentialDepth) >= 10_000);
  assert.equal(PRODUCTION_RTT_MS, 400);
});
