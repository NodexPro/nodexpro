import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRegistryQueryToRows,
  compareRegistryRowsForOperationalPeriod,
} from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
import {
  buildClientOperationsRowWorkPresentation,
  closeOpenInactivityIntervals,
  compareInactiveOfficeClientsLast,
  isInactiveOfficeClient,
  isOfficeWorkInactiveInOperationalPeriod,
  nextOfficeInactivityIntervals,
  openInactivityInterval,
  operationalMonthKeyFromEndedAt,
  resolveInactivityFromPeriod,
} from '../../src/domains/client-operations/client-operations-office-status.pure.js';

test('inactive is not archive and disables work cells while folder stays on', () => {
  const inactive = buildClientOperationsRowWorkPresentation('inactive');
  assert.equal(inactive.office_status, 'inactive');
  assert.equal(inactive.work_cells_enabled, false);
  assert.equal(inactive.folder_enabled, true);
  assert.equal(inactive.row_tone, 'inactive');
  assert.equal(buildClientOperationsRowWorkPresentation('active').work_cells_enabled, true);
  assert.equal(isInactiveOfficeClient('pending'), false);
});

test('ended_at month is last active work month; later periods are inactive', () => {
  assert.equal(operationalMonthKeyFromEndedAt('2026-11-30'), '2026-11');
  assert.equal(operationalMonthKeyFromEndedAt('2026-11-30T00:00:00.000Z'), '2026-11');
  assert.equal(operationalMonthKeyFromEndedAt(null), null);
  assert.equal(resolveInactivityFromPeriod({ selectedPeriodKey: '2026-12', ended_at: '2026-11-30' }), '2026-12');

  const november = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2026-11',
  });
  assert.equal(november.work_cells_enabled, true);
  assert.equal(november.office_status, 'active');
  assert.equal(november.row_tone, 'active');

  const december = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2026-12',
  });
  assert.equal(december.work_cells_enabled, false);
  assert.equal(december.office_status, 'inactive');
  assert.equal(december.folder_enabled, true);

  const january = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2027-01',
  });
  assert.equal(january.work_cells_enabled, false);
});

test('legacy inactive clients without intervals stay inactive in every tab and do not invent dates', () => {
  for (const period of ['2026-11', '2026-12', '2027-01'] as const) {
    const row = buildClientOperationsRowWorkPresentation('inactive', {
      ended_at: null,
      operationalPeriodKey: period,
      intervals: [],
    });
    assert.equal(row.office_status, 'inactive');
    assert.equal(row.work_cells_enabled, false);
    assert.equal(row.folder_enabled, true);
    assert.equal(row.row_tone, 'inactive');
  }
  assert.deepEqual(
    nextOfficeInactivityIntervals({
      previousStatus: 'inactive',
      nextStatus: 'inactive',
      existingIntervals: [],
      selectedPeriodKey: '2026-12',
      ended_at: null,
    }),
    [],
  );
});

test('deactivate without ended_at freezes the selected work period, not today', () => {
  assert.equal(resolveInactivityFromPeriod({ selectedPeriodKey: '2026-12', ended_at: null }), '2026-12');
  const intervals = openInactivityInterval([], '2026-12');
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2026-11',
      intervals,
    }),
    false,
  );
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2026-12',
      intervals,
    }),
    true,
  );
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2027-01',
      intervals,
    }),
    true,
  );
});

test('reactivation keeps prior inactive months and opens later months', () => {
  const opened = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: [],
    selectedPeriodKey: '2026-12',
    ended_at: null,
  });
  assert.deepEqual(opened, [{ from_period_key: '2026-12', to_period_key: null }]);
  assert.deepEqual(
    nextOfficeInactivityIntervals({
      previousStatus: 'inactive',
      nextStatus: 'inactive',
      existingIntervals: opened,
      selectedPeriodKey: '2026-12',
      ended_at: null,
    }),
    opened,
  );
  const closed = closeOpenInactivityIntervals(opened, '2027-02');
  assert.deepEqual(closed, [{ from_period_key: '2026-12', to_period_key: '2027-01' }]);

  const november = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2026-11',
    intervals: closed,
  });
  const december = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2026-12',
    intervals: closed,
  });
  const january = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2027-01',
    intervals: closed,
  });
  const february = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2027-02',
    intervals: closed,
  });
  assert.equal(november.row_tone, 'active');
  assert.equal(november.work_cells_enabled, true);
  assert.equal(december.row_tone, 'inactive');
  assert.equal(december.work_cells_enabled, false);
  assert.equal(december.folder_enabled, true);
  assert.equal(january.row_tone, 'inactive');
  assert.equal(january.work_cells_enabled, false);
  assert.equal(february.row_tone, 'active');
  assert.equal(february.work_cells_enabled, true);

  const mixed = [
    { client_id: 'active-peer', office_status: 'active', work_cells_enabled: true },
    { client_id: 'inactive-dec', office_status: december.office_status, work_cells_enabled: december.work_cells_enabled, row_tone: december.row_tone },
  ];
  const sorted = [...mixed].sort(compareInactiveOfficeClientsLast);
  assert.equal(sorted[0]?.client_id, 'active-peer');
  assert.equal(sorted[1]?.client_id, 'inactive-dec');
});

test('inactive clients sort after every active client for any comparator', () => {
  const rows = [
    { client_id: 'b', client_name: 'ב', office_status: 'inactive', cells: { client_name: 'ב' } },
    { client_id: 'a', client_name: 'א', office_status: 'active', cells: { client_name: 'א' } },
    { client_id: 'c', client_name: 'ג', office_status: 'inactive', cells: { client_name: 'ג' } },
    { client_id: 'd', client_name: 'ד', office_status: 'active', cells: { client_name: 'ד' } },
  ];
  const byName = [...rows].sort((a, b) => {
    const status = compareInactiveOfficeClientsLast(a, b);
    if (status !== 0) return status;
    return compareRegistryRowsForOperationalPeriod(a, b, '2026-12');
  });
  assert.deepEqual(
    byName.map((r) => r.client_id),
    ['a', 'd', 'b', 'c'],
  );
  const applied = applyRegistryQueryToRows(rows, { sort_by: 'client_name', sort_dir: 'asc' });
  assert.deepEqual(
    applied.map((r) => r.office_status),
    ['active', 'active', 'inactive', 'inactive'],
  );
  assert.equal(applied.at(-1)?.client_id, 'c');
});

test('inactive status save returns registry and archived clients stay excluded', () => {
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-commands.service.ts'),
    'utf8',
  );
  const routes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const workspace = readFileSync(
    join(dir, '../../../web/src/components/ClientWorkspacePanel.tsx'),
    'utf8',
  );
  const endpoints = readFileSync(join(dir, '../../../web/src/api/endpoints.ts'), 'utf8');
  assert.match(commands, /update_client_office_status/);
  assert.match(commands, /updateClientOperationsClientOfficeStatus/);
  assert.match(commands, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(commands, /client_operations_registry/);
  assert.match(routes, /profile\/commands\/update_client_office_status/);
  assert.match(endpoints, /update_client_office_status/);
  assert.match(workspace, /moduleClientOperationsUpdateClientOfficeStatus/);
  assert.match(workspace, /commitOfficeStatusFields/);
  assert.doesNotMatch(
    workspace,
    /onChange=\{\(e\) => applyDraftPatch\(\(s\) => \(\{ \.\.\.s, status: e\.target\.value \}\)\)\}/,
  );
  assert.match(registry, /\.eq\('is_archived', false\)/);
  const createClient = readFileSync(
    join(dir, '../../src/domains/clients/clients.service.ts'),
    'utf8',
  );
  assert.match(createClient, /assertContactMethod/);
  assert.match(registry, /if \(!businessType\) throw badRequest/);
  assert.match(registry, /if \(!newPhone && !newEmail\)/);
  assert.match(registry, /client_operations_office_inactivity_periods/);
  assert.match(registry, /apply_client_operations_office_status/);
  assert.match(registry, /isSupabaseMissingRpcError/);
  assert.match(registry, /CLIENT_OFFICE_STATUS_RPC_UNAVAILABLE/);
  assert.doesNotMatch(registry, /applyClientOperationsOfficeStatusSequential/);
  assert.doesNotMatch(registry, /persistOfficeInactivityIntervals/);
  assert.match(registry, /operational_period_key/);
  assert.doesNotMatch(
    readFileSync(join(dir, '../../src/domains/client-operations/client-operations-office-status.pure.ts'), 'utf8'),
    /businessMonthKey\(input\.now/,
  );
  assert.match(view, /onClientProfileSaved[\s\S]*onApplyAggregate/);
  assert.match(view, /is-office-inactive/);
  assert.match(workspace, /onClientProfileSavedRef\.current/);

  const migration = readFileSync(
    join(dir, '../../../../supabase/migrations/260_client_operations_office_inactivity_periods.sql'),
    'utf8',
  );
  assert.match(migration, /enable row level security/);
  assert.match(migration, /organizations_for_current_auth_user/);
  assert.match(migration, /co_office_inactivity_no_overlap/);
  assert.match(migration, /exclude using gist/);
  assert.match(migration, /idx_co_office_inactivity_one_open/);
  assert.match(migration, /apply_client_operations_office_status/);
  assert.match(migration, /grant execute on function public\.apply_client_operations_office_status/);
  assert.match(migration, /revoke all on function public\.apply_client_operations_office_status[\s\S]*from anon, authenticated/);
  assert.doesNotMatch(migration, /insert into public\.client_operations_office_inactivity_periods[\s\S]*select[\s\S]*from public\.clients/);
});
