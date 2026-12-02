/**
 * Client Operations registry search stays live: no pre-search materialization cache.
 * Search / filter / sort remain post-materialization functions on the live aggregate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyClientOperationsRegistryBusinessFilters,
  normalizeClientOperationsRegistryBusinessFilterQuery,
  type ClientOperationsRegistryRowFilterFacets,
} from '../../src/domains/client-operations/client-operations-registry-filters.pure.js';
import {
  applyRegistryQueryToRows,
  buildRegistryRowCells,
  formatPcnRegistryDisplay,
  mergeCustomCellsIntoRow,
} from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import { materializeClientOperationsManualRows } from '../../src/domains/client-operations/client-operations-manual-rows.pure.js';
import { formatOperationalDateDisplayHe } from '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');
const serviceSource = read('../../src/domains/client-operations/client-operations.service.ts');
const routesSource = read('../../src/domains/client-operations/client-operations.routes.ts');
const customColumnsSource = read(
  '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
);
const notesSource = read('../../src/domains/client-operations/client-operations-notes.service.ts');
const manualRowsSource = read(
  '../../src/domains/client-operations/client-operations-manual-rows.service.ts',
);
const workEngineClientsTabSource = read(
  '../../src/domains/work-engine/work-engine-clients-tab.read-model.service.ts',
);
const cachePath = join(
  dir,
  '../../src/domains/client-operations/client-operations-registry-materialization-cache.ts',
);

const noFilters = () => normalizeClientOperationsRegistryBusinessFilterQuery({});

type Row = { client_id: string; client_name: string | null; cells: Record<string, string> };

function makeRows(): Row[] {
  const mk = (
    id: string,
    name: string,
    taxId: string,
    extra: Partial<Parameters<typeof buildRegistryRowCells>[0]> = {},
  ): Row => ({
    client_id: id,
    client_name: name,
    cells: buildRegistryRowCells({
      client_name: name,
      tax_id: taxId,
      business_type: null,
      payroll_flag: null,
      material_brought_flag: null,
      pcn_display: '',
      vat_status: null,
      vat_due_registry_display_he: null,
      income_tax_advance_status: null,
      national_insurance_status: null,
      national_insurance_deductions_status: null,
      income_tax_deductions_status: null,
      assigned_handler_display_he: null,
      notes_cell_text_he: null,
      ...extra,
    }),
  });
  return [
    mk('c1', 'Alpha Ltd', '512345678', { pcn_display: formatPcnRegistryDisplay('pcn') }),
    mk('c2', 'ישראל ישראלי', '039876543', { notes_cell_text_he: '(1) להתקשר לגבי מקדמות' }),
    mk('c3', 'Beta Holdings', '515555555', {
      annual_report_display_he: formatOperationalDateDisplayHe('2026-11-30'),
    }),
  ];
}

test('registry materialization cache module is deleted and cannot be reconnected', () => {
  assert.equal(existsSync(cachePath), false);
  assert.doesNotMatch(serviceSource, /client-operations-registry-materialization-cache/);
  assert.doesNotMatch(serviceSource, /getOrBuild|materializationCache|replaceMaterializationCache/);
  assert.doesNotMatch(serviceSource, /CLIENT_OPERATIONS_REGISTRY_MATERIALIZATION_CACHE_ENABLED/);
  assert.doesNotMatch(routesSource, /invalidateClientOperationsRegistryMaterializationCache/);
  assert.doesNotMatch(routesSource, /materializationCache:\s*true/);
  assert.doesNotMatch(customColumnsSource, /materializationCache:\s*true/);
  assert.doesNotMatch(notesSource, /invalidateClientOperationsRegistryMaterializationCache/);
  assert.doesNotMatch(workEngineClientsTabSource, /materializationCache:\s*true/);
});

test('search equivalence: q on live rows is the same function regardless of request order', () => {
  const fresh = makeRows();
  const cached = makeRows();
  for (const q of ['alp', 'ALPHA LTD', 'ישראל', '5123', '512345678', 'PCN', 'מקדמות', '30/11/2026', 'zzz', '']) {
    assert.deepEqual(
      applyRegistryQueryToRows(cached, { q }),
      applyRegistryQueryToRows(fresh, { q }),
      `q=${JSON.stringify(q)}`,
    );
  }
});

test('search semantics preserved: full/partial name, Hebrew, tax id, PCN, notes, date, no match', () => {
  const rows = makeRows();
  const ids = (q: string) => applyRegistryQueryToRows(rows, { q }).map((r) => r.client_id);
  assert.deepEqual(ids('Alpha Ltd'), ['c1']);
  assert.deepEqual(ids('alp'), ['c1']);
  assert.deepEqual(ids('ALPHA'), ['c1']);
  assert.deepEqual(ids('ישראל'), ['c2']);
  assert.deepEqual(ids('512345678'), ['c1']);
  assert.deepEqual(ids('5123'), ['c1']);
  assert.deepEqual(ids('pcn'), ['c1']);
  assert.deepEqual(ids('מקדמות'), ['c2']);
  assert.deepEqual(ids('30/11/2026'), ['c3']);
  assert.deepEqual(ids('11/2026'), ['c3']);
  assert.deepEqual(ids('no-such-client'), []);
  assert.deepEqual([...ids('   ')].sort(), ['c1', 'c2', 'c3']);
});

test('search semantics preserved: custom column cells are searchable', () => {
  const rows = makeRows().map((r) =>
    mergeCustomCellsIntoRow(
      r,
      [{ key: 'user_slot_1', id: 'col-1', data_type: 'text' }],
      new Map([[`${r.client_id}:col-1`, { value_text: r.client_id === 'c3' ? 'סניף חיפה' : null }]]),
    ),
  );
  assert.deepEqual(
    applyRegistryQueryToRows(rows, { q: 'חיפה' }).map((r) => r.client_id),
    ['c3'],
  );
});

test('search semantics preserved: manual rows — values map + searchQ applied per request', () => {
  const valuesBySlotColumn = new Map<string, string>([
    ['1:client_name', 'הערה ידנית'],
    ['2:notes', 'follow up March'],
  ]);
  const columnKeys = ['folder', 'client_name', 'notes'];
  const all = materializeClientOperationsManualRows({ columnKeys, valuesBySlotColumn, searchQ: null });
  assert.equal(all.length, 5);
  const heb = materializeClientOperationsManualRows({ columnKeys, valuesBySlotColumn, searchQ: 'ידנית' });
  assert.deepEqual(heb.map((r) => r.manual_row_slot), [1]);
  const eng = materializeClientOperationsManualRows({ columnKeys, valuesBySlotColumn, searchQ: 'MARCH' });
  assert.deepEqual(eng.map((r) => r.manual_row_slot), [2]);
  const none = materializeClientOperationsManualRows({ columnKeys, valuesBySlotColumn, searchQ: 'zzz' });
  assert.deepEqual(none, []);
  assert.deepEqual(
    materializeClientOperationsManualRows({
      columnKeys,
      valuesBySlotColumn: new Map(valuesBySlotColumn),
      searchQ: 'ידנית',
    }),
    heb,
  );
});

test('q + business filters = AND on the same canonical rows', () => {
  const facets = (business_type: ClientOperationsRegistryRowFilterFacets['business_type']) =>
    ({
      operational_reporting: 'not_reported',
      operational_reporting_participating_columns: ['vat'],
      material: 'not_received',
      payroll: 'no_payroll',
      reporting_types: [],
      business_type,
      handler_user_id: null,
    }) satisfies ClientOperationsRegistryRowFilterFacets;
  const seeds = [
    { row: makeRows()[0]!, facets: facets('company') },
    { row: makeRows()[1]!, facets: facets('osek_murshe') },
    { row: makeRows()[2]!, facets: facets('company') },
  ];
  const active = { ...noFilters(), business_type: 'company' };
  const canonical = seeds.map((s) => ({ ...s.row, filter_facets: s.facets }));
  const preSearchRows = applyClientOperationsRegistryBusinessFilters(canonical, active);
  assert.deepEqual(preSearchRows.map((r) => r.client_id), ['c1', 'c3']);
  assert.deepEqual(applyRegistryQueryToRows(preSearchRows, { q: 'beta' }).map((r) => r.client_id), ['c3']);
  assert.deepEqual(applyRegistryQueryToRows(preSearchRows, { q: 'ישראל' }), []);
});

test('sort is post-materialization (same rows, different sort_by/sort_dir)', () => {
  const rows = makeRows();
  const asc = applyRegistryQueryToRows(rows, { sort_by: 'client_name', sort_dir: 'asc' }).map((r) => r.client_id);
  const desc = applyRegistryQueryToRows(rows, { sort_by: 'client_name', sort_dir: 'desc' }).map((r) => r.client_id);
  assert.deepEqual([...asc].reverse(), desc);
  assert.deepEqual(rows.map((r) => r.client_id), ['c1', 'c2', 'c3'], 'source rows are not mutated by sort');
});

test('service: tenant + RBAC + period + filters resolved before live materialization; q applied after', () => {
  const list = serviceSource.slice(
    serviceSource.indexOf('export async function listClientOperationsRegistry('),
    serviceSource.indexOf('async function buildClientOperationsRegistryPreSearchMaterialization('),
  );
  const idx = (re: RegExp) => {
    const m = re.exec(list);
    assert.ok(m, `expected ${re}`);
    return m!.index;
  };
  const org = idx(/const orgId = assertOrg\(ctx\)/);
  const accessScope = idx(/resolveClientOperationsWorkspaceScopeFromContext\(ctx/);
  const period = idx(/resolveRegistryOperationalPeriodKey\(query\.operational_period_key\)/);
  const rbac = idx(/client_operations\.edit/);
  const filters = idx(/normalizeClientOperationsRegistryBusinessFilterQuery\(query\)/);
  const liveBuild = idx(/buildClientOperationsRegistryPreSearchMaterialization\(/);
  const businessFilter = idx(/applyClientOperationsRegistryBusinessFilters\(/);
  const search = idx(/applyRegistryQueryToRows\(filteredCanonicalRows,/);
  const manual = idx(/materializeClientOperationsManualRows\(\{[\s\S]*?searchQ: q/);
  assert.ok(org < liveBuild && accessScope < liveBuild && period < liveBuild && rbac < liveBuild && filters < liveBuild);
  assert.ok(liveBuild < businessFilter && businessFilter < search && liveBuild < manual);
  assert.match(list, /overlayClientOperationsRegistryFilterActive\(/);
  assert.match(list, /query:\s*registryQueryEcho\(/);
  assert.match(list, /selectedPeriodKey/);
  assert.match(list, /allowed_actions: buildRegistryAllowedActions\(ctx\)/);
  assert.doesNotMatch(list, /materialization_cache_hit/);
});

test('service: manual rows keep one pipeline (values pre-search, materialize with searchQ)', () => {
  assert.match(serviceSource, /loadManualRowValuesBySlotColumnForRegistryAggregate\(/);
  assert.match(serviceSource, /manual_rows =\s*isHistoricalSheet \|\| anyBusinessFilter/);
  const wrapper = manualRowsSource.slice(
    manualRowsSource.indexOf('export async function buildManualRowsForRegistryAggregate'),
    manualRowsSource.indexOf('export async function buildManualRowsPeriodSetupForAggregate'),
  );
  assert.match(wrapper, /loadManualRowValuesBySlotColumnForRegistryAggregate\(/);
  assert.match(wrapper, /materializeClientOperationsManualRows\(/);
});

test('route: GET /registry is live; auth middleware still precedes it', () => {
  const get = routesSource.slice(
    routesSource.indexOf("router.get('/registry'"),
    routesSource.indexOf("router.post('/registry/commands'"),
  );
  assert.doesNotMatch(get, /materializationCache/);
  assert.match(routesSource, /clientOperationsModuleRouter\.use\(authMiddleware, requireOrg, requireModuleActive\(MODULE_CODE\), router\)/);
  assert.match(routesSource, /router\.get\('\/registry', \.\.\.withView/);
});

test('commands: registry refresh is a full live aggregate', () => {
  assert.match(customColumnsSource, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(notesSource, /listClientOperationsRegistry\(ctx,/);
  assert.doesNotMatch(notesSource, /materializationCache: true/);
  assert.doesNotMatch(workEngineClientsTabSource, /materializationCache:\s*true/);
});

test('no second source of truth: no separate search endpoint, no FE business filtering', () => {
  assert.doesNotMatch(routesSource, /router\.get\('\/registry\/search'/);
  assert.equal((routesSource.match(/router\.get\('\/registry'/g) ?? []).length, 1);
  const page = read('../../../web/src/pages/ClientOperationsRegistry.tsx');
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  assert.doesNotMatch(page, /rows\.filter\s*\(/);
  assert.doesNotMatch(view, /rows\.filter\s*\(/);
});
