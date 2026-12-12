/**
 * Source contracts for login / dashboard / client-operations request scheduling.
 * Does not change auth, KPI math, or aggregate shape.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const api = (rel: string) => readFileSync(join(dir, '../../src', rel), 'utf8');
const web = (rel: string) => readFileSync(join(dir, '../../../web/src', rel), 'utf8');

test('auth middleware calls live getUser and does not cache revoked access tokens', () => {
  const src = api('middleware/auth.ts');
  assert.match(src, /supabaseAuth\.auth\.getUser\(token\)/);
  assert.doesNotMatch(src, /AUTH_GET_USER_CACHE|authGetUserCache|BoundedTtlCache/);
});

test('dashboard overview still has one aggregate GET and reuses mapped clients for deadlines', () => {
  const dash = web('pages/Dashboard.tsx');
  const office = api('domains/dashboard/providers/dashboard-office.provider.ts');
  assert.match(dash, /dashboardOverview\(\)/);
  assert.doesNotMatch(dash, /moduleClientOperationsCase|fetchWorkEngineQueueAggregate/);
  assert.match(office, /mappedClientsP\.then\(\(mapped\) => loadOfficeUpcomingDeadlines/);
  assert.doesNotMatch(office, /loadOfficeUpcomingDeadlines\(ctx, locale, today\.date\)\s*,/);
});

test('registry personal formatting starts with the selected period before materialization', () => {
  const src = api('domains/client-operations/client-operations.service.ts');
  const list = src.slice(src.indexOf('export async function listClientOperationsRegistry'));
  const personalAt = list.indexOf('const personalFormattingPromise = Promise.all([');
  const materializationAt = list.indexOf('buildClientOperationsRegistryPreSearchMaterialization');
  const awaitPersonalAt = list.indexOf('await personalFormattingPromise');
  assert.ok(personalAt > 0 && materializationAt > personalAt);
  assert.ok(awaitPersonalAt > materializationAt);
  const personalBlock = list.slice(personalAt, personalAt + 600);
  assert.match(personalBlock, /operationalPeriodKey: selectedPeriodKey/);
  assert.match(personalBlock, /loadClientOperationsUserSheetLayoutForUser/);
  assert.match(personalBlock, /loadOrganizationClientsAddedGeneration\(orgId\)/);
});

test('registry NI month settings overlap phase 1 and stay keyed to selectedPeriodKey', () => {
  const src = api('domains/client-operations/client-operations.service.ts');
  const build = src.slice(src.indexOf('async function buildClientOperationsRegistryPreSearchMaterialization'));
  const niEarly = build.indexOf('const niMonthSettingsEarlyPromise = phase1EarlyIds');
  const clientsDone = build.indexOf('const clientIds = safeClients.map((c) => c.id);');
  const niJoin = build.indexOf('const niMonthSettingsPromise =');
  const phase1Await = build.indexOf('? await phase1EarlyPromise');
  const niUse = build.indexOf('const niMonthSettingsByClient = await niMonthSettingsPromise;');
  assert.ok(niEarly > 0 && niEarly < clientsDone);
  assert.ok(niJoin > clientsDone && niJoin < phase1Await);
  assert.ok(niUse > phase1Await);
  const niBlock = build.slice(niEarly, niEarly + 500);
  assert.match(niBlock, /throughPeriodKey: selectedPeriodKey/);
});

test('registry materialization is live and tenant-scoped', () => {
  const src = api('domains/client-operations/client-operations.service.ts');
  assert.match(src, /const orgId = assertOrg\(ctx\)/);
  assert.match(src, /buildClientOperationsRegistryPreSearchMaterialization/);
  assert.doesNotMatch(src, /buildClientOperationsRegistryMaterializationCacheKey/);
});

test('reminders due wait off the login/dashboard/registry critical path', () => {
  const src = web('components/ReminderToasts.tsx');
  assert.doesNotMatch(src, /moduleClientOperationsRemindersDue/);
  const appShell = web('components/layout/AppShell.tsx');
  assert.match(appShell, /<ReminderToasts /);
});
