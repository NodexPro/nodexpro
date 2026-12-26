/**
 * Payroll employee headcount history: merge by operational_period_key,
 * keep legacy jsonb opaque, never invent months, 0 is a stored value.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mergeEmployeesGraphPoint,
  parseEmployeesGraphJson,
  projectEmployeesChartPoints,
} from '../../src/domains/client-operations/client-payroll-employees-graph.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const payrollService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-payroll-tab.service.ts'),
  'utf8',
);

test('different months keep independent points; resave updates only that month', () => {
  const nov = mergeEmployeesGraphPoint(null, '2026-11', 4);
  const dec = mergeEmployeesGraphPoint(nov, '2026-12', 6);
  const novAgain = mergeEmployeesGraphPoint(dec, '2026-11', 3);
  assert.deepEqual(novAgain.points, { '2026-11': 3, '2026-12': 6 });
});

test('past month update does not rewrite later months; zero is stored; missing months stay absent', () => {
  const withZero = mergeEmployeesGraphPoint({ v: 1, points: { '2026-10': 2, '2026-12': 5 } }, '2026-10', 0);
  assert.equal(withZero.points['2026-10'], 0);
  assert.equal(withZero.points['2026-12'], 5);
  assert.equal(Object.prototype.hasOwnProperty.call(withZero.points, '2026-11'), false);
  const points = projectEmployeesChartPoints(withZero);
  assert.deepEqual(
    points.map((p) => p.period_key),
    ['2026-10', '2026-12'],
  );
  assert.equal(points[0]?.count, 0);
  assert.equal(points[0]?.label_he, '10.2026');
});

test('legacy free-text jsonb is preserved and is not scraped into fictitious months', () => {
  const legacy = parseEmployeesGraphJson('3 4 5');
  assert.deepEqual(legacy.points, {});
  assert.equal(legacy.legacy, '3 4 5');
  const merged = mergeEmployeesGraphPoint('3 4 5', '2026-11', 2);
  assert.equal(merged.legacy, '3 4 5');
  assert.deepEqual(merged.points, { '2026-11': 2 });
  assert.deepEqual(projectEmployeesChartPoints('employees: 8, 9'), []);
});

test('v1 json string and object both round-trip; invalid period keys are dropped', () => {
  const asString = '{"v":1,"points":{"2026-01":1,"nope":9}}';
  const parsed = parseEmployeesGraphJson(asString);
  assert.deepEqual(parsed.points, { '2026-01': 1 });
  const asObject = parseEmployeesGraphJson({ v: 1, points: { '2026-02': 0 } });
  assert.equal(asObject.points['2026-02'], 0);
});

test('update_payroll_employees ignores employees_trend overwrite and merges under OCC', () => {
  assert.match(payrollService, /update_payroll_employees: \['employees_count', 'employees_trend'\]/);
  assert.match(payrollService, /Contract-compatible payload alias/);
  assert.match(payrollService, /mergeEmployeesGraphPoint/);
  assert.match(payrollService, /\.eq\('read_model_version', expected\)/);
  assert.match(payrollService, /select\('employees_graph_json'\)/);
  assert.doesNotMatch(payrollService, /fieldPatch\.employees_graph_json =\s*\n?\s*payload\[k\] == null/);
});
