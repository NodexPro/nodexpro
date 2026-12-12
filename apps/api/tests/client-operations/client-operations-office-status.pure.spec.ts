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
  compareInactiveOfficeClientsLast,
  isInactiveOfficeClient,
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
  assert.match(commands, /update_profile/);
  assert.match(commands, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(commands, /client_operations_registry/);
  assert.match(registry, /\.eq\('is_archived', false\)/);
  assert.match(view, /onClientProfileSaved[\s\S]*onApplyAggregate/);
  assert.match(workspace, /onClientProfileSavedRef\.current/);
});
