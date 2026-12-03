import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  projectBusinessProfileCanonicalDates,
  toCanonicalIsoDateOnly,
} from '../../src/domains/client-operations/client-business-profile.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const serviceSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-business-profile.service.ts'),
  'utf8',
);

test('canonical ISO date-only keeps YYYY-MM-DD and empty stays empty', () => {
  assert.equal(toCanonicalIsoDateOnly('2019-03-01'), '2019-03-01');
  assert.equal(toCanonicalIsoDateOnly(null), null);
  assert.equal(toCanonicalIsoDateOnly(''), null);
  assert.equal(toCanonicalIsoDateOnly('not-a-date'), null);
});

test('business profile open date projects from Core business_opened_on, never created_at', () => {
  assert.deepEqual(
    projectBusinessProfileCanonicalDates({
      businessOpenedOn: '2019-03-01',
      clientEndedAt: '2026-01-31',
    }),
    { business_open_date: '2019-03-01', business_close_date: '2026-01-31' },
  );
  assert.deepEqual(
    projectBusinessProfileCanonicalDates({ businessOpenedOn: null, clientEndedAt: null }),
    { business_open_date: null, business_close_date: null },
  );
  assert.notEqual(
    projectBusinessProfileCanonicalDates({
      businessOpenedOn: null,
      clientEndedAt: '2026-01-31',
    }).business_open_date,
    '2026-01-31',
  );
});

test('Accounting Settings section edits Core business_opened_on and hides peak months without clearing storage', () => {
  assert.match(serviceSrc, /projectBusinessProfileCanonicalDates/);
  assert.match(serviceSrc, /select\('business_opened_on, ended_at'\)/);
  assert.doesNotMatch(serviceSrc, /select\('created_at, ended_at'\)/);
  assert.match(serviceSrc, /editable: canEdit,\s*\n\s*visible: true,/);
  assert.match(serviceSrc, /const visiblePeakMonths = false/);
  assert.match(serviceSrc, /value: peakMonths/);
  assert.match(serviceSrc, /business_open_date = parseDateOnlyOptional\(body\.business_open_date\)/);
  assert.match(serviceSrc, /peak_months = uniqueSortedMonths\(Array\.isArray\(preservedPeakRaw\)/);
  assert.match(serviceSrc, /persistCoreBusinessOpenedOn/);
  assert.match(serviceSrc, /business_opened_on: businessOpenedOn/);
  assert.match(serviceSrc, /editable: canEdit,\s*\n\s*visible: true,\s*\n\s*group_key: 'general_info',/);
  assert.match(
    serviceSrc,
    /group_label_key: BUSINESS_PROFILE_GROUPS.general_info.label_key,\s*\r?\n\s*group_order: BUSINESS_PROFILE_GROUPS.general_info.order,\s*\r?\n\s*row_order: 2,/,
  );
  assert.match(
    serviceSrc,
    /key: 'business_close_date',\s*\r?\n\s*label: 'סגירת עסק',[\s\S]*?row_order: 3,/,
  );
  assert.doesNotMatch(serviceSrc, /created_at:/);
  assert.doesNotMatch(serviceSrc, /r\.business_open_date as string/);
  assert.doesNotMatch(serviceSrc, /peak_months: is_seasonal_business \? peak_months : null,\s*\n\s*business_open_date/);
});
