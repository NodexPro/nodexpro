/**
 * BUG-022 lock: existing VAT / עוסק פטור / לא רלוונטי behaviour must stay identical.
 * Do not change these expectations. New טיפול חיצוני coverage lives in a separate spec.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalVatFromBusinessType,
  isOsekPaturBusinessType,
} from '../../src/domains/client-operations/vat-divuach.js';
import {
  resolveVatApplicabilityForOperationalPeriod,
  resolveVatObligationConfigured,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { vatFilingPeriodIdentityForOperationalPeriod } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { clientReportingSetupGaps } from '../../src/domains/client-operations/client-operations-reporting-setup-gaps.pure.js';

test('עוסק פטור canonical VAT stays patur + not_relevant', () => {
  assert.equal(isOsekPaturBusinessType('עוסק פטור'), true);
  assert.equal(isOsekPaturBusinessType('osek_patur'), true);
  assert.deepEqual(
    canonicalVatFromBusinessType({
      business_type: 'עוסק פטור',
      vat_type: 'yes',
      vat_frequency: 'monthly',
    }),
    { vat_type: 'patur', vat_frequency: 'not_relevant' },
  );
});

test('non-פטור business type does not rewrite vat_type or frequency', () => {
  assert.deepEqual(
    canonicalVatFromBusinessType({
      business_type: 'עוסק מורשה',
      vat_type: 'yes',
      vat_frequency: 'monthly',
    }),
    { vat_type: 'yes', vat_frequency: 'monthly' },
  );
});

test('לא רלוונטי / vat_type=no is not configured and not due', () => {
  assert.equal(
    resolveVatObligationConfigured({ vat_type: 'no', vat_frequency: 'not_relevant' }),
    false,
  );
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'no',
      vat_frequency: 'not_relevant',
      operational_period_key: '2026-11',
    }),
    false,
  );
});

test('monthly VAT is due every operational month; bimonthly only even tabs', () => {
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'yes',
      vat_frequency: 'monthly',
      operational_period_key: '2026-11',
    }),
    true,
  );
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'yes',
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-11',
    }),
    false,
  );
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'yes',
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-10',
    }),
    true,
  );
});

test('bimonthly canonical identity stays odd-start pair on even due tab', () => {
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-10',
      vat_type: 'yes',
    }),
    { period_key: '2026-09-10' },
  );
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-11',
      vat_type: 'yes',
    }),
    null,
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'monthly',
      operational_period_key: '2026-11',
      vat_type: 'yes',
    }),
    { period_key: '2026-11' },
  );
});

test('פטור December/January declaration window unchanged', () => {
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'patur',
      vat_frequency: 'not_relevant',
      operational_period_key: '2026-12',
    }),
    true,
  );
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'patur',
      vat_frequency: 'not_relevant',
      operational_period_key: '2027-01',
    }),
    true,
  );
  assert.equal(
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: 'patur',
      vat_frequency: 'not_relevant',
      operational_period_key: '2026-11',
    }),
    false,
  );
});

test('setup gap still requires monthly/bi_monthly when מע״מ=כן and not external', () => {
  const gap = clientReportingSetupGaps({
    business_type: 'עוסק מורשה',
    vat_type: 'yes',
    vat_frequency: null,
    vat_due_type: 'regular',
  });
  assert.ok(gap.missing.includes('vat_frequency'));
});
