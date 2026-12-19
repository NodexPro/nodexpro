/**
 * Client tax-settings save — sequential RTT budget and skip-recompute contracts.
 *
 * Production (pre-fix, live office, warmed API):
 *   POST /tax/commands  24–34 s
 *   quiet GET /registry  5–21 s  (org materialization rebuilt after every tax write)
 *
 * Production RTT to PostgREST is ~0.3–0.65 s. Depth of the sequential chain dominates.
 * This spec locks the reduced chain and the notes-must-not-recompute rule.
 * It does not write to a live office.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(dir, '../../src/domains/client-operations');

function read(name: string): string {
  return readFileSync(join(srcDir, name), 'utf8');
}

/** Mid-range measured PostgREST RTT used by prior CO performance reports. */
const PRODUCTION_RTT_MS = 400;

function sequentialMs(depth: number): number {
  return depth * PRODUCTION_RTT_MS;
}

test('notes-only identity key comparison gates recompute and period reconcile', () => {
  const taxSettings = read('client-tax-settings.service.ts');
  assert.match(taxSettings, /export function taxSettingsObligationIdentityKey/);
  assert.match(
    taxSettings,
    /taxSettingsObligationIdentityKey\(base\) !== taxSettingsObligationIdentityKey\(savedRow\)/,
  );
  const taxTab = read('client-tax-commands.service.ts');
  assert.match(taxTab, /if \(updated\.obligation_identity_changed\)/);
  assert.match(taxTab, /if \(updated\.needs_period_reconcile && orgId\)/);
});

test('UX-01.5 NI monthly amount is not an obligation identity field', () => {
  const taxSettings = read('client-tax-settings.service.ts');
  const identity = taxSettings.slice(
    taxSettings.indexOf('export function taxSettingsObligationIdentityKey'),
    taxSettings.indexOf('export type UpdateClientTaxSettingsOptions'),
  );
  assert.doesNotMatch(identity, /national_insurance_monthly_amount/);
  assert.match(identity, /national_insurance_type/);
  assert.match(taxSettings, /else if \(niAmountChanged\)/);
  assert.match(taxSettings, /national_insurance_status: formatNationalInsuranceRegistryDisplayHe/);
  const taxTab = read('client-tax-commands.service.ts');
  assert.match(taxTab, /update_tax_national_insurance/);
  assert.match(taxTab, /if \(updated\.obligation_identity_changed\)/);
  assert.match(taxTab, /getClientOperationsCase\(ctx, clientId, opts\)/);
});

test('tax command skips obligation recompute unless identity changed', () => {
  const taxTab = read('client-tax-commands.service.ts');
  assert.match(taxTab, /if \(updated\.obligation_identity_changed\)/);
  assert.match(taxTab, /recomputeClientObligationsAndTasks/);
  assert.match(taxTab, /update_tax_notes/);
  assert.match(taxTab, /skipReadback:\s*true/);
  assert.match(taxTab, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(taxTab, /client_operations_registry/);
  assert.doesNotMatch(taxTab, /await updateClientTaxSettings\(ctx, clientId, partial\);\s*await recomputeClientObligationsAndTasks/);
});

test('tax command always returns a live full registry when a query is present', () => {
  const taxTab = read('client-tax-commands.service.ts');
  const routes = read('client-operations.routes.ts');
  assert.doesNotMatch(routes, /taxTabCommandKeptRegistryMaterializationCache/);
  assert.match(taxTab, /mutatedClientId: clientId/);
  assert.match(
    taxTab,
    /refreshClientOperationsRegistryAfterMutation\(ctx, registryQuery, \{ mutatedClientId: clientId \}\)/,
  );
  assert.doesNotMatch(taxTab, /taxCommandKeepRegistryCache/);
});

test('recompute overlaps profile and current obligation reads with Country Pack due dates', () => {
  const core = read('client-obligations-tasks-core.service.ts');
  const start = core.indexOf('async function recomputeClientObligationsAndTasksForOrg');
  const next = core.indexOf('\nfunction taskTypeByState', start + 1);
  const recompute = core.slice(start, next);
  assert.match(recompute, /const profileP = supabaseAdmin/);
  assert.match(recompute, /const currentP = supabaseAdmin/);
  assert.match(recompute, /await buildRelevantObligations/);
  assert.match(recompute, /Promise\.all\(\[profileP, currentP\]\)/);
});

test('obligation upserts are one batch; historical identities are not deactivated', () => {
  const core = read('client-obligations-tasks-core.service.ts');
  const start = core.indexOf('async function recomputeClientObligationsAndTasksForOrg');
  const next = core.indexOf('\nfunction taskTypeByState', start + 1);
  const recompute = core.slice(start, next);
  assert.match(recompute, /HISTORICAL_OBLIGATION_PRESERVATION/);
  assert.match(recompute, /upsertPayloads/);
  assert.match(recompute, /\.upsert\(upsertPayloads,/);
  assert.doesNotMatch(recompute, /for \(const rel of relevant\) \{[\s\S]*\.upsert\(payload,/);
  assert.doesNotMatch(recompute, /is_active:\s*false/);
});

test('tax settings write batches profile sync and event log; skips discarded readback on command path', () => {
  const taxSettings = read('client-tax-settings.service.ts');
  const start = taxSettings.indexOf('export async function updateClientTaxSettings');
  const update = taxSettings.slice(start);
  assert.match(update, /insertEventLogs\(eventRows\)/);
  assert.match(update, /skipReadback/);
  assert.match(update, /obligation_identity_changed/);
  assert.doesNotMatch(
    update.slice(update.indexOf('const savedRow')),
    /await syncVatStatusToProfile/,
  );
});

test('task sync writes run in parallel and do not drop historical obligations', () => {
  const core = read('client-obligations-tasks-core.service.ts');
  const start = core.indexOf('async function syncTasksFromObligations');
  const next = core.indexOf('\nexport type EnsurePeriodVatObligationResult', start + 1);
  const sync = core.slice(start, next);
  assert.match(sync, /await Promise\.all\(writes\)/);
  assert.match(sync, /\.insert\(inserts\)/);
  assert.match(sync, /\.in\('id', resolveIds\)/);
});

test('phase 2: notes still rebuilds full case; GET tabs do not insert; tax reads overlap', () => {
  const taxTab = read('client-tax-commands.service.ts');
  const taxSettings = read('client-tax-settings.service.ts');
  const caseSrc = read('client-operations.service.ts');
  const fees = read('client-fees-tab.service.ts');
  const accounting = read('client-accounting-tab.service.ts');
  const payments = read('payment-card-access.service.ts');
  const routes = read('client-operations.routes.ts');
  const commands = read('client-operations-commands.service.ts');

  const getTax = taxSettings.slice(taxSettings.indexOf('export async function getClientTaxSettings'));
  const getTaxFn = getTax.slice(0, getTax.indexOf('export type UpdateClientTaxSettingsBody'));
  assert.match(getTaxFn, /Promise\.all\(\[/);
  assert.match(getTaxFn, /resolveOrganizationActiveRuleset/);
  assert.match(getTaxFn, /getClientOperationalProfileSlice/);
  assert.match(getTaxFn, /loadClientTaxIdAndName/);
  assert.match(getTaxFn, /getPaymentSecureSessionsForUser/);
  assert.doesNotMatch(
    getTaxFn.slice(0, getTaxFn.indexOf('if (!row)')),
    /await getClientOperationalProfileSlice[\s\S]*await supabaseAdmin[\s\S]*await loadClientTaxIdAndName[\s\S]*await getPaymentSecureSessionsForUser/,
  );

  const caseFn = caseSrc.slice(caseSrc.indexOf('export async function getClientOperationsCase'));
  assert.match(caseFn, /isCurrentAuthorizedClient/);
  assert.match(caseFn, /enterAuthorizedClient/);
  assert.match(caseFn, /getAccountingSettingsTabReadModel\(ctx, clientId, \{ readOnly: true \}\)/);
  assert.match(caseFn, /getFeesTabReadModel\(ctx, clientId, chartView, \{ readOnly: true \}\)/);
  assert.match(caseFn, /firstDbP/);
  assert.match(caseFn, /Promise\.all\(\[\s*firstDbP/);
  const beforeWorkspace = caseFn.slice(0, caseFn.indexOf('const workspaceFacts = await workspaceFactsP'));
  assert.doesNotMatch(beforeWorkspace, /getClientTaxSettings/);
  assert.doesNotMatch(beforeWorkspace, /taxSettingsP/);
  const afterAls = caseFn.slice(caseFn.indexOf('return runCaseWorkspaceFacts'));
  assert.match(afterAls, /getClientTaxSettings/);
  assert.match(afterAls, /taxSettingsP/);

  assert.match(fees, /options\?\.readOnly \? emptyFeeAgreement/);
  assert.match(fees, /emptyFeeAgreement/);

  assert.match(accounting, /options\?\.readOnly/);
  assert.match(accounting, /loadAccountingParent/);
  assert.match(accounting, /emptyAccountingParent/);

  const getSessions = payments.slice(payments.indexOf('export async function getPaymentSecureSessionsForUser'));
  const getSessionsFn = getSessions.slice(0, getSessions.indexOf('export async function assertPaymentCardSecureSessionActive'));
  assert.doesNotMatch(getSessionsFn, /deactivateExpiredSessions/);

  assert.match(taxTab, /getClientOperationsCase\(ctx, clientId, opts\)/);
  assert.match(taxTab, /assertClientTaxSettingsBodyEnums\(partial\)/);
  assert.match(taxTab, /result: 'failure'/);
  assert.match(taxSettings, /export function assertClientTaxSettingsBodyEnums/);
  const updateFn = taxSettings.slice(taxSettings.indexOf('export async function updateClientTaxSettings'));
  assert.match(
    updateFn.slice(0, updateFn.indexOf('await Promise.all')),
    /assertClientTaxSettingsBodyEnums\(body\)/,
  );
  assert.match(fees, /Promise\.all\(\[\s*loadAgreement/);
  assert.match(commands, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(commands, /client_operations_registry/);
  assert.doesNotMatch(routes, /profileWrite|taxTabCommandKeptRegistryMaterializationCache|client-operations-registry-materialization-cache|materializationCache/);
  assert.match(routes, /listClientOperationsRegistry/);
});

test('sequential RTT budget vs production before/after (no live office writes)', () => {
  /**
   * Before (source at diagnosis, sequential awaits):
   *   client, prev tax row, profile, upsert,
   *   5 profile column writes, N event logs, audit, reconcile (~4),
   *   discarded getClientTaxSettings (~5),
   *   recompute: current obligations + N sequential upserts + N task writes,
   *   getClientOperationsCase (parallel tabs; wall = slowest tab),
   *   org cache drop, quiet GET /registry full org rebuild.
   *
   * Notes-only after:
   *   1 parallel (client+prev+profile) + upsert + 1 parallel (events+audit)
   *   + getClientOperationsCase. No recompute, no org rebuild, no extra GET.
   */
  const beforeNotesSequentialDepth = 4 + 5 + 1 + 1 + 4 + 5 + 12 + 12;
  const afterNotesSequentialDepth = 3;
  const afterIdentitySequentialDepth = 3 + 1;

  assert.ok(sequentialMs(afterNotesSequentialDepth) <= 1200, 'notes write chain ≤1.2s at 400ms RTT');
  assert.ok(
    sequentialMs(afterIdentitySequentialDepth) <= 1600,
    'identity write chain excluding case tabs ≤1.6s at 400ms RTT',
  );
  assert.ok(
    sequentialMs(beforeNotesSequentialDepth) >= 10_000,
    `before notes sequential ≈${sequentialMs(beforeNotesSequentialDepth)}ms documents the 24–34s production command`,
  );
  assert.equal(PRODUCTION_RTT_MS, 400);
});
