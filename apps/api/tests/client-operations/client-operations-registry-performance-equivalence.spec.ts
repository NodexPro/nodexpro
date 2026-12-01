/**
 * Client Operations registry performance — semantic equivalence + cache isolation.
 * Optimizations must not change reporting, due, KPI, or skipped-tab rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyClientOperationsRegistryBusinessFilters,
  normalizeClientOperationsRegistryBusinessFilterQuery,
  overlayClientOperationsRegistryFilterActive,
  buildClientOperationsRegistryFiltersContract,
  type ClientOperationsRegistryRowFilterFacets,
} from '../../src/domains/client-operations/client-operations-registry-filters.pure.js';
import { applyRegistryQueryToRows } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import {
  buildClientObligationsRegistryOrFilter,
  expandOperationalPeriodKeysForObligationLoad,
  shouldKeepObligationFactForRegistryDashboard,
  shiftOperationalPeriodKey,
} from '../../src/domains/client-operations/client-operations-registry-load.pure.js';
import { isFilingSubmittedStatus } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import {
  buildClientOperationsRegistryMaterializationCacheKey,
  clientOperationsRegistryMaterializationCacheOrgPrefix,
} from '../../src/domains/client-operations/client-operations-registry-materialization-cache.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const facets = (
  business_type: ClientOperationsRegistryRowFilterFacets['business_type'],
): ClientOperationsRegistryRowFilterFacets => ({
  operational_reporting: 'not_reported',
  operational_reporting_participating_columns: ['vat'],
  material: 'not_received',
  payroll: 'no_payroll',
  reporting_types: [],
  business_type,
  handler_user_id: null,
});

test('filter-then-search on full rows equals early-filter-then-search (pre-optimization)', () => {
  const rows = [
    {
      client_id: 'c1',
      client_name: 'Alpha Ltd',
      cells: { client_name: 'Alpha Ltd' },
      filter_facets: facets('company'),
    },
    {
      client_id: 'c2',
      client_name: 'ישראל',
      cells: { client_name: 'ישראל' },
      filter_facets: facets('osek_murshe'),
    },
    {
      client_id: 'c3',
      client_name: 'Beta Holdings',
      cells: { client_name: 'Beta Holdings' },
      filter_facets: facets('company'),
    },
  ];
  const active = { ...normalizeClientOperationsRegistryBusinessFilterQuery({}), business_type: 'company' };
  const early = rows.filter((r) => r.filter_facets.business_type === 'company');
  const post = applyClientOperationsRegistryBusinessFilters(rows, active);
  assert.deepEqual(
    applyRegistryQueryToRows(post, { q: 'beta' }).map((r) => r.client_id),
    applyRegistryQueryToRows(early, { q: 'beta' }).map((r) => r.client_id),
  );
  assert.deepEqual(
    applyRegistryQueryToRows(post, { sort_by: 'client_name', sort_dir: 'asc' }).map((r) => r.client_id),
    applyRegistryQueryToRows(early, { sort_by: 'client_name', sort_dir: 'asc' }).map((r) => r.client_id),
  );
});

test('overlay active filters does not change option chrome', () => {
  const idle = normalizeClientOperationsRegistryBusinessFilterQuery({});
  const company = { ...idle, business_type: 'company' };
  const base = buildClientOperationsRegistryFiltersContract({
    active: idle,
    handlerOptions: [{ user_id: 'u1', display_name: 'Dana' }],
  });
  const overlaid = overlayClientOperationsRegistryFilterActive(base, company);
  assert.equal(overlaid.any_business_filter_active, true);
  assert.equal(overlaid.active.business_type, 'company');
  assert.deepEqual(overlaid.definitions, base.definitions);
  assert.equal(overlaid.clear_action.available, true);
});

test('obligation keep: year types, selected months, unsubmitted; drop filed old months', () => {
  const months = new Set(expandOperationalPeriodKeysForObligationLoad(['2026-10', '2026-08']));
  assert.ok(months.has('2026-10'));
  assert.ok(months.has('2026-09'));
  assert.ok(months.has('2026-11'));
  assert.equal(shiftOperationalPeriodKey('2026-01', -1), '2025-12');
  assert.equal(
    shouldKeepObligationFactForRegistryDashboard({
      obligation_type: 'annual_report',
      period_key: '2026',
      status: 'reported',
      monthPeriodKeys: months,
    }),
    true,
  );
  assert.equal(
    shouldKeepObligationFactForRegistryDashboard({
      obligation_type: 'exempt_declaration',
      period_key: '2026',
      status: 'ready_to_report',
      monthPeriodKeys: months,
    }),
    true,
  );
  assert.equal(
    shouldKeepObligationFactForRegistryDashboard({
      obligation_type: 'vat_report',
      period_key: '2026-10',
      status: 'reported',
      monthPeriodKeys: months,
    }),
    true,
  );
  assert.equal(
    shouldKeepObligationFactForRegistryDashboard({
      obligation_type: 'vat_report',
      period_key: '2026-03',
      status: 'ready_to_report',
      monthPeriodKeys: months,
    }),
    true,
  );
  assert.equal(
    shouldKeepObligationFactForRegistryDashboard({
      obligation_type: 'vat_report',
      period_key: '2026-03',
      status: 'reported',
      monthPeriodKeys: months,
    }),
    false,
  );
  assert.equal(isFilingSubmittedStatus('reported'), true);
  const orFilter = buildClientObligationsRegistryOrFilter([...months]);
  assert.match(orFilter, /period_key\.in\./);
  assert.match(orFilter, /annual_report/);
  assert.match(orFilter, /exempt_declaration/);
  assert.match(orFilter, /status\.not\.in\./);
});

test('cache key isolates tenant, workspace, period, legal day; Staff never equals OFFICE', () => {
  const office = buildClientOperationsRegistryMaterializationCacheKey({
    organizationId: 'org-A',
    accessScopeKey: 'OFFICE',
    selectedPeriodKey: '2026-10',
    defaultPeriodKey: '2026-10',
    legalAsOfDay: '2026-11-01',
    canEditRegistry: true,
  });
  const staff = buildClientOperationsRegistryMaterializationCacheKey({
    organizationId: 'org-A',
    accessScopeKey: 'ASSIGNED:user-1',
    selectedPeriodKey: '2026-10',
    defaultPeriodKey: '2026-10',
    legalAsOfDay: '2026-11-01',
    canEditRegistry: true,
  });
  const otherOrg = buildClientOperationsRegistryMaterializationCacheKey({
    organizationId: 'org-B',
    accessScopeKey: 'OFFICE',
    selectedPeriodKey: '2026-10',
    defaultPeriodKey: '2026-10',
    legalAsOfDay: '2026-11-01',
    canEditRegistry: true,
  });
  const nextDay = buildClientOperationsRegistryMaterializationCacheKey({
    organizationId: 'org-A',
    accessScopeKey: 'OFFICE',
    selectedPeriodKey: '2026-10',
    defaultPeriodKey: '2026-10',
    legalAsOfDay: '2026-11-02',
    canEditRegistry: true,
  });
  assert.notEqual(office, staff);
  assert.notEqual(office, otherOrg);
  assert.notEqual(office, nextDay);
  assert.ok(office.startsWith(clientOperationsRegistryMaterializationCacheOrgPrefix('org-A')));
  assert.ok(!otherOrg.startsWith(clientOperationsRegistryMaterializationCacheOrgPrefix('org-A')));
});

test('source: RPC period keys with fallback; obligation or-filter; no GET-write expansion', () => {
  const periodSvc = read('../../src/domains/client-operations/client-operations-operational-period.service.ts');
  assert.match(periodSvc, /list_client_operations_known_period_keys/);
  assert.match(periodSvc, /client_operations_period_applicability_snapshots/);
  const dashboard = read('../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts');
  assert.match(dashboard, /\.or\(obligationOr\)/);
  const registryService = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.doesNotMatch(registryService, /ensurePeriodApplicabilitySnapshots/);
  const getRegistry = read('../../src/domains/client-operations/client-operations.routes.ts');
  const getSlice = getRegistry.slice(
    getRegistry.indexOf("router.get('/registry'"),
    getRegistry.indexOf("router.post('/registry/commands'"),
  );
  assert.doesNotMatch(getSlice, /ensurePeriodApplicabilitySnapshots/);
  const mig = read('../../../../supabase/migrations/229_client_operations_registry_known_period_keys.sql');
  assert.match(mig, /list_client_operations_known_period_keys/);
  assert.match(mig, /grant execute[\s\S]*to service_role/);
  assert.match(mig, /idx_client_obligations_org_period/);
});

test('source: FE skips ensure when backend says slots ready; no planner on the client', () => {
  const page = read('../../../web/src/pages/ClientOperationsRegistry.tsx');
  assert.match(page, /user_slots_ready/);
  assert.match(page, /ensure_client_operations_user_column_slots/);
  assert.doesNotMatch(page, /planClientOperationsUserSlotKeysToCreate/);
  assert.match(page, /userSlotsEnsureRef\.current === 'pending'/);
});
