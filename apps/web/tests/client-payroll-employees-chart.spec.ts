/**
 * Payroll headcount trend: ready-to-render aggregate series, no placeholder bars,
 * employees_trend is not a client write channel.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const payrollSrc = readFileSync(join(dir, '../src/components/ClientPayrollTab.tsx'), 'utf8');
const typesSrc = readFileSync(join(dir, '../src/components/payroll-tab-types.ts'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clientOperations: { payroll: { turnoverChart: string; turnoverEmpty: string } };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clientOperations: { payroll: { turnoverChart: string; turnoverEmpty: string } };
};

test('payroll chart renders aggregate points only and does not invent placeholder bars', () => {
  assert.match(payrollSrc, /payrollTab\.employees_chart/);
  assert.match(payrollSrc, /points\.length === 0/);
  assert.match(payrollSrc, /point\.period_key/);
  assert.match(payrollSrc, /point\.count/);
  assert.doesNotMatch(payrollSrc, /chartBarsFromTrend/);
  assert.doesNotMatch(payrollSrc, /turnover-bar--placeholder/);
  assert.doesNotMatch(payrollSrc, /heights: \[24, 36, 30, 42, 34\]/);
  assert.match(typesSrc, /employees_chart\?:/);
});

test('employee count save sends selected operational_period_key and not employees_trend', () => {
  assert.match(payrollSrc, /update_payroll_employees/);
  assert.match(payrollSrc, /operational_period_key:/);
  assert.match(payrollSrc, /employees_count: draft\.employees_count/);
  assert.doesNotMatch(payrollSrc, /employees_trend:/);
  assert.match(payrollSrc, /onCaseUpdated\(out\)/);
  assert.doesNotMatch(payrollSrc, /moduleClientOperationsCase\(/);
});

test('headcount trend title is HE/EN from catalog keys', () => {
  assert.equal(he.clientOperations.payroll.turnoverChart, 'מגמת מספר העובדים');
  assert.equal(en.clientOperations.payroll.turnoverChart, 'Employee headcount trend');
  assert.equal(he.clientOperations.payroll.turnoverEmpty, 'אין נתוני מספר עובדים לפי חודשים');
  assert.equal(en.clientOperations.payroll.turnoverEmpty, 'No monthly headcount data yet');
  assert.match(payrollSrc, /clientOperations\.payroll\.turnoverChart/);
});
