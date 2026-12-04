import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandVatCalendarLookupPeriodKeys,
  vatDueDisplayHeFromCalendarDueMap,
  vatPeriodIdentityForSelectedPeriod,
} from '../../src/domains/client-operations/client-operations-reporting-due.pure.js';

test('VAT identity: monthly keeps the selected month; bi-monthly uses pair start', () => {
  assert.equal(vatPeriodIdentityForSelectedPeriod('monthly', '2026-10'), '2026-10');
  assert.equal(vatPeriodIdentityForSelectedPeriod('bi_monthly', '2026-10'), '2026-09');
  assert.equal(vatPeriodIdentityForSelectedPeriod('bi_monthly', '2026-09'), '2026-09');
});

test('calendar lookup keys include bi-monthly pair-end months', () => {
  assert.deepEqual(expandVatCalendarLookupPeriodKeys(['2026-09', '2026-11']), [
    '2026-09',
    '2026-10',
    '2026-11',
    '2026-12',
  ]);
});

test('VAT due display reads Country Pack calendar map without a second batch', () => {
  const calendarDueByKey = new Map([
    ['vat_regular_income_tax_advances::2026-10', '2026-11-16'],
  ]);
  assert.equal(
    vatDueDisplayHeFromCalendarDueMap({
      selectedPeriodKey: '2026-10',
      vat_type: 'yes',
      vat_due_type: 'regular',
      vat_frequency: 'bi_monthly',
      calendarDueByKey,
    }),
    '16/11/2026',
  );
  assert.equal(
    vatDueDisplayHeFromCalendarDueMap({
      selectedPeriodKey: '2026-11',
      vat_type: 'yes',
      vat_due_type: 'regular',
      vat_frequency: 'bi_monthly',
      calendarDueByKey,
    }),
    '—',
  );
  assert.equal(
    vatDueDisplayHeFromCalendarDueMap({
      selectedPeriodKey: '2026-10',
      vat_type: 'yes',
      vat_due_type: 'regular',
      vat_frequency: 'bi_monthly',
      calendarDueByKey: new Map([['vat_regular_income_tax_advances::2026-10', '2026-10-15']]),
    }),
    '—',
  );
});
