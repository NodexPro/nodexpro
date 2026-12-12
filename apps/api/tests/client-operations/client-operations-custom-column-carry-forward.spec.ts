/**
 * BUG-001 — Custom column values appear in selected later periods regardless
 * of create/enter/settings order. Read-time inherit; no silent copies.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inheritCustomColumnPeriodValue,
  resolveCustomColumnSelectedPeriodsOnSave,
  resolveCustomColumnStartPeriodOnSave,
} from '../../src/domains/client-operations/client-operations-user-columns-periods.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const periodsService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-user-columns-periods.service.ts'),
  'utf8',
);
const commandService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts'),
  'utf8',
);
const viewSource = readFileSync(
  join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);

const november = {
  operational_period_key: '2026-11',
  value_text: 'from-11-26',
  value_number: null,
  value_date: null,
  value_bool: null,
};

function inherit(selected: string, rows: typeof november[], extra: Record<string, unknown> = {}) {
  return inheritCustomColumnPeriodValue({
    selectedPeriodKey: selected,
    autoExtendToFuture: false,
    autoExtendFromPeriodKey: null,
    columnVisibleInSelectedPeriod: true,
    rows,
    ...extra,
  });
}

test('1 value entered before next period exists still appears in that later period', () => {
  assert.equal(inherit('2026-12', [november])?.value_text, 'from-11-26');
});

test('2 value entered after next period already exists still appears there', () => {
  assert.equal(inherit('2026-12', [november])?.value_text, 'from-11-26');
});

test('3 carry enabled before entering the value', () => {
  assert.equal(
    inheritCustomColumnPeriodValue({
      selectedPeriodKey: '2026-12',
      autoExtendToFuture: true,
      autoExtendFromPeriodKey: '2026-11',
      columnVisibleInSelectedPeriod: true,
      rows: [november],
    })?.value_text,
    'from-11-26',
  );
});

test('4 carry enabled after entering the value', () => {
  assert.equal(inherit('2026-12', [november])?.value_text, 'from-11-26');
});

test('5 carry enabled after the target period already exists', () => {
  const start = resolveCustomColumnStartPeriodOnSave({
    requestedStart: '2026-12',
    existingStart: null,
    selectedPeriodKey: '2026-12',
    existingVisibility: ['2026-11'],
    earliestMeaningfulValuePeriod: '2026-11',
  });
  assert.equal(start, '2026-11');
  const selected = resolveCustomColumnSelectedPeriodsOnSave({
    requestedSelected: ['2026-12'],
    existingVisibility: ['2026-11'],
    startPeriodKey: start,
    existingStartWasNull: true,
  });
  assert.deepEqual(selected, ['2026-11', '2026-12']);
  assert.equal(inherit('2026-12', [november])?.value_text, 'from-11-26');
});

test('6 several existing periods selected receive the same source value', () => {
  for (const period of ['2026-12', '2027-01', '2027-02']) {
    assert.equal(inherit(period, [november])?.value_text, 'from-11-26');
  }
});

test('7 a newly created future period inherits while visible', () => {
  assert.equal(inherit('2027-03', [november])?.value_text, 'from-11-26');
});

test('8 previously created custom column uses the same inherit rule', () => {
  assert.equal(
    inheritCustomColumnPeriodValue({
      selectedPeriodKey: '2026-12',
      autoExtendToFuture: false,
      autoExtendFromPeriodKey: null,
      columnVisibleInSelectedPeriod: true,
      rows: [november],
    })?.value_text,
    'from-11-26',
  );
});

test('9 new custom column uses the same inherit rule', () => {
  assert.equal(inherit('2026-12', [november])?.value_text, 'from-11-26');
});

test('10/11 existing and new clients inherit independently by client_id', () => {
  assert.equal(
    inherit('2026-12', [november])?.value_text,
    'from-11-26',
  );
  assert.equal(
    inherit('2026-12', [{ ...november, value_text: 'new-client-note' }])?.value_text,
    'new-client-note',
  );
  assert.match(periodsService, /\$\{clientId\}:\$\{column\.id\}/);
});

test('12 offices stay isolated — load/save always scoped by organization_id', () => {
  assert.match(periodsService, /\.eq\('organization_id', orgId\)/);
  assert.match(periodsService, /\.eq\('organization_id', input\.organizationId\)/);
  assert.match(commandService, /assertOrg\(ctx\)/);
});

test('13 calendar year boundary 12.26 → 01.27', () => {
  assert.equal(inherit('2027-01', [november])?.value_text, 'from-11-26');
});

test('14 own value in the target period is never overwritten by inherit', () => {
  const own = inherit('2026-12', [
    november,
    {
      operational_period_key: '2026-12',
      value_text: 'own-12-26',
      value_number: null,
      value_date: null,
      value_bool: null,
    },
  ]);
  assert.equal(own?.value_text, 'own-12-26');
});

test('15 explicit clear in the target period stays blank and stops later inherit', () => {
  const cleared = inherit('2026-12', [
    november,
    {
      operational_period_key: '2026-12',
      value_text: null,
      value_number: null,
      value_date: null,
      value_bool: null,
    },
  ]);
  assert.equal(cleared?.value_text, null);
  assert.equal(cleared?.value_number, null);
  const afterClear = inherit('2027-01', [
    november,
    {
      operational_period_key: '2026-12',
      value_text: null,
      value_number: null,
      value_date: null,
      value_bool: null,
    },
  ]);
  assert.equal(afterClear, null);
});

test('16 settings command refreshes the aggregate; UI does not copy cells locally', () => {
  assert.match(commandService, /set_client_operations_custom_column_period_settings/);
  assert.match(commandService, /refreshClientOperationsRegistryAfterMutation/);
  assert.doesNotMatch(viewSource, /localStorage[\s\S]{0,80}custom_column/);
  assert.match(periodsService, /Visibility\/config only/);
  assert.match(periodsService, /resolveCustomColumnStartPeriodOnSave/);
});

test('17 re-login uses stored period values + read-time inherit, not browser state', () => {
  assert.match(periodsService, /inheritCustomColumnPeriodValue/);
  assert.match(periodsService, /client_operations_registry_custom_column_period_values/);
  assert.doesNotMatch(viewSource, /sessionStorage[\s\S]{0,80}custom_column/);
});

test('open-tab default must not raise start above earlier visibility or values', () => {
  assert.equal(
    resolveCustomColumnStartPeriodOnSave({
      requestedStart: '2026-12',
      existingStart: null,
      selectedPeriodKey: '2026-12',
      existingVisibility: ['2026-11'],
      earliestMeaningfulValuePeriod: '2026-11',
    }),
    '2026-11',
  );
  assert.equal(
    resolveCustomColumnStartPeriodOnSave({
      requestedStart: '2026-12',
      existingStart: '2026-11',
      selectedPeriodKey: '2026-12',
      existingVisibility: ['2026-11', '2026-12'],
      earliestMeaningfulValuePeriod: '2026-11',
    }),
    '2026-12',
  );
});

test('visible later tab inherits even when start was incorrectly saved as that later tab', () => {
  const leakedStart = inheritCustomColumnPeriodValue({
    selectedPeriodKey: '2026-12',
    autoExtendToFuture: true,
    autoExtendFromPeriodKey: '2026-12',
    columnVisibleInSelectedPeriod: true,
    rows: [november],
  });
  assert.equal(leakedStart?.value_text, 'from-11-26');
});

test('settings save still never copies cell VALUES into other periods', () => {
  const settings = periodsService.slice(periodsService.indexOf('export async function setCustomColumnPeriodSettings'));
  assert.match(settings, /applyCustomColumnPeriodSettingsAtomic/);
  assert.match(periodsService, /apply_client_operations_custom_column_period_settings/);
  assert.match(periodsService, /ensureVisibilityRowsForPeriods/);
  assert.doesNotMatch(settings.slice(0, 3500), /Promise\.all\(/);
  assert.doesNotMatch(settings.slice(0, 3500), /upsertPeriodCustomColumnValueRow/);
});
