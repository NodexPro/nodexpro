import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { obligationWritePersisted } from '../../src/domains/client-operations/client-operations-filing-command.pure.js';
import {
  ensureMutatedClientsInRegistryRows,
  SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS,
} from '../../src/domains/client-operations/client-operations-registry-incremental.pure.js';
import { vatFilingPeriodIdentityForOperationalPeriod } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import {
  canStartFilingAction,
  filingAggregateConfirmsAction,
  filingCellPresentationClass,
  filingChromeConfirmsAction,
  selfEmployedNiAggregateConfirmsMethod,
  selfEmployedNiShouldPersistSelection,
} from '../../../web/src/lib/client-operations-filing-result.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('obligation status write is persisted only when a row is updated', () => {
  assert.equal(obligationWritePersisted({ error: null, rowCount: 1 }), true);
  assert.equal(obligationWritePersisted({ error: null, rowCount: 0 }), false);
  assert.equal(obligationWritePersisted({ error: new Error('rejected'), rowCount: 1 }), false);
});

test('filing commands refresh one client instead of rebuilding the registry', () => {
  for (const command of [
    'mark_client_operations_obligation_reported',
    'mark_client_operations_obligation_not_reported',
    'confirm_client_operations_obligation_filed_with_payment',
    'confirm_client_operations_obligation_tax_payment',
    'attach_client_operations_filing_evidence',
    'ensure_client_operations_period_vat_obligation',
  ]) {
    assert.equal(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has(command), true, command);
  }
});

test('selected tab period maps to the VAT filing identity before a report is accepted', () => {
  const monthly = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: 'monthly',
    operational_period_key: '2026-10',
  });
  const bimonthly = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: 'bi_monthly',
    operational_period_key: '2026-10',
  });
  assert.equal(monthly?.period_key, '2026-10');
  assert.equal(bimonthly?.period_key, '2026-09-10');
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'חודשי',
      operational_period_key: '2026-10',
    })?.period_key,
    '2026-10',
  );
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'דו חודשי',
      operational_period_key: '2026-10',
    })?.period_key,
    '2026-09-10',
  );
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bimonthly',
      operational_period_key: '2026-10',
    })?.period_key,
    '2026-09-10',
  );
});

test('success is allowed only when the refreshed aggregate chrome matches the action', () => {
  const aggregate = {
    rows: [
      {
        client_id: 'c1',
        reporting: {
          cells: {
            vat: { filing_detail: { chrome: 'filed_unpaid' } },
            income_tax_advance: { filing_detail: { chrome: 'filed_paid' } },
          },
        },
      },
    ],
  };
  assert.equal(filingChromeConfirmsAction('report', 'filed_unpaid'), true);
  assert.equal(filingChromeConfirmsAction('report', 'filed_paid'), true);
  assert.equal(filingChromeConfirmsAction('report', 'pending'), false);
  assert.equal(filingChromeConfirmsAction('paid', 'filed_unpaid'), false);
  assert.equal(filingChromeConfirmsAction('report_and_pay', 'filed_paid'), true);
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'c1',
      columnKey: 'vat',
      aggregate,
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'paid',
      clientId: 'c1',
      columnKey: 'vat',
      aggregate,
    }),
    false,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'other',
      columnKey: 'vat',
      aggregate,
    }),
    false,
  );
});

test('דיווח / דווח ושולם / שולם confirm from refreshed chrome and leftover 11.26 פטור stays filed', () => {
  const monthly = {
    rows: [
      {
        client_id: 'from',
        reporting: {
          cells: {
            vat: {
              obligation_id: 'ob-vat-nov',
              filing_detail: { chrome: 'filed_unpaid' },
            },
            income_tax_advance: {
              obligation_id: 'ob-ita-nov',
              filing_detail: { chrome: 'filed_paid' },
            },
          },
        },
      },
    ],
  };
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'from',
      columnKey: 'vat',
      obligationId: 'ob-vat-nov',
      aggregate: monthly,
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report_and_pay',
      clientId: 'from',
      columnKey: 'income_tax_advance',
      obligationId: 'ob-ita-nov',
      aggregate: monthly,
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'paid',
      clientId: 'from',
      columnKey: 'vat',
      obligationId: 'ob-vat-nov',
      aggregate: {
        rows: [
          {
            client_id: 'from',
            reporting: {
              cells: {
                vat: {
                  obligation_id: 'ob-vat-nov',
                  filing_detail: { chrome: 'filed_paid' },
                },
              },
            },
          },
        ],
      },
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'from',
      columnKey: 'vat',
      obligationId: 'ob-exempt-2025',
      aggregate: {
        rows: [
          {
            client_id: 'from',
            reporting: {
              cells: {
                vat: {
                  obligation_id: 'ob-exempt-2025',
                  filing_detail: { chrome: 'filed_paid' },
                },
              },
            },
          },
        ],
      },
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'from',
      columnKey: 'vat',
      aggregate: {
        rows: [
          {
            client_id: 'from',
            reporting: {
              cells: {
                vat: { filing_detail: { chrome: 'pending' } },
              },
            },
          },
        ],
      },
    }),
    false,
  );
});

test('report confirmation finds chrome by obligation id when the column key is missing after refresh', () => {
  const aggregate = {
    rows: [
      {
        client_id: 'test4',
        reporting: {
          cells: {
            vat_report: {
              obligation_id: 'ob-vat-oct',
              filing_detail: { chrome: 'filed_unpaid' },
            },
          },
        },
      },
    ],
  };
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'test4',
      columnKey: 'vat',
      obligationId: 'ob-vat-oct',
      aggregate,
    }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({
      action: 'report',
      clientId: 'test4',
      columnKey: 'vat',
      obligationId: 'other',
      aggregate,
    }),
    false,
  );
});

test('command aggregate keeps the mutated client even when search or KPI hid the row', () => {
  const built = [
    { client_id: 'other', mark: 0 },
    { client_id: 'test4', mark: 1 },
  ];
  const filtered = [{ client_id: 'other', mark: 0 }];
  const rows = ensureMutatedClientsInRegistryRows(filtered, built, ['test4']);
  assert.equal(rows[0]?.client_id, 'test4');
  assert.equal(rows[0]?.mark, 1);
  assert.deepEqual(
    ensureMutatedClientsInRegistryRows(filtered, built, []),
    filtered,
  );
});

test('filed chrome paints a cell state and an open cell does not invent one', () => {
  assert.equal(
    filingCellPresentationClass({ filing_detail: { chrome: 'filed_unpaid' }, tone: 'warning' }),
    'is-filing-chrome-filed_unpaid',
  );
  assert.equal(
    filingCellPresentationClass({ filing_detail: { chrome: 'filed_paid' }, tone: 'submitted' }),
    'is-filing-chrome-filed_paid',
  );
  assert.equal(filingCellPresentationClass({ filing_detail: { chrome: 'pending' }, tone: 'warning' }), '');
  assert.equal(filingCellPresentationClass({ tone: 'warning' }), 'is-reporting-cell-warning');
  assert.equal(
    filingCellPresentationClass({ filing_detail: { chrome: 'action_required' }, tone: 'overdue' }),
    'is-reporting-cell-overdue',
  );
  assert.equal(filingCellPresentationClass({ filing_detail: { chrome: 'pending' }, tone: 'urgent' }), '');
});

test('a filing action already in flight cannot start a second command', () => {
  assert.equal(canStartFilingAction(false), true);
  assert.equal(canStartFilingAction(true), false);
});

test('the filing modal stays open and success depends on the refreshed aggregate', () => {
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  const action = view.slice(view.indexOf('const runFilingAction'), view.indexOf('const attachFilingEvidence'));
  assert.match(action, /requireApplied: true/);
  assert.match(action, /filingAggregateConfirmsAction/);
  assert.match(action, /obligationId: reportingCell\?\.obligation_id \?\? null/);
  assert.match(action, /filing\.notConfirmed/);
  assert.match(action, /livePeriod !== boundPeriod/);
  const afterPeriodGuard = action.slice(action.indexOf('const clientId'));
  assert.doesNotMatch(afterPeriodGuard, /setFilingModal\(null\)/);
  assert.match(view, /data-testid="client-operations-filing-result"/);
  assert.match(view, /nx-co-filing-details/);
  assert.match(view, /nx-co-filing-actions/);
  const css = read('../../../web/src/styles/nx-client-operations-spreadsheet.css');
  assert.match(css, /\.nx-co-sheet__ni-clip \{[^}]*position:\s*absolute/s);
  assert.doesNotMatch(css, /rgba\(234, 179, 8/);
  assert.match(css, /is-filing-chrome-filed_unpaid/);
  assert.match(css, /rgba\(19, 191, 208, 0\.12\)/);
});

test('self-employed NI standing-order save stays on the viewed month and confirms from the aggregate', () => {
  assert.equal(selfEmployedNiShouldPersistSelection({ selectedMethod: 'standing_order' }), true);
  assert.equal(selfEmployedNiShouldPersistSelection({ selectedMethod: null }), false);
  const saved = {
    rows: [
      {
        client_id: 'test4',
        national_insurance_operations: {
          handling_method: 'standing_order',
          period_key: '2026-10',
        },
      },
    ],
  };
  assert.equal(
    selfEmployedNiAggregateConfirmsMethod({
      clientId: 'test4',
      periodKey: '2026-10',
      method: 'standing_order',
      aggregate: saved,
    }),
    true,
  );
  assert.equal(
    selfEmployedNiAggregateConfirmsMethod({
      clientId: 'test4',
      periodKey: '2026-10',
      method: 'standing_order',
      aggregate: { rows: [] },
    }),
    false,
  );
  assert.equal(
    selfEmployedNiAggregateConfirmsMethod({
      clientId: 'test4',
      periodKey: '2026-11',
      method: 'standing_order',
      aggregate: saved,
    }),
    false,
  );
  const view = read('../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx');
  const confirm = view.slice(
    view.indexOf('const confirmSelfEmployedNiModal'),
    view.indexOf('const setFilingDateWithPending'),
  );
  assert.match(confirm, /save_client_operations_self_employed_ni/);
  assert.match(confirm, /ops\.period_key/);
  assert.match(confirm, /requireApplied: true/);
  assert.match(confirm, /selfEmployedNiAggregateConfirmsMethod/);
  assert.match(confirm, /selfEmployedNiShouldPersistSelection/);
  assert.doesNotMatch(confirm, /setNiModal\(null\)/);
  assert.doesNotMatch(confirm, /methodChanged/);
  assert.match(view, /data-testid="client-operations-ni-result"/);
  assert.match(view, /clientOperations\.registry\.reporting\.ni\.saved/);
});

test('mark reported rejects a write that did not update a row', () => {
  const source = read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts');
  assert.match(source, /obligationWritePersisted/);
  assert.match(source, /OBLIGATION_FILING_NOT_RECORDED/);
  assert.match(source, /\.select\('id'\)/);
});

test('exempt declaration square never compares last_reported_at to the operational tab', () => {
  const dash = read('../../src/domains/client-operations/client-operations-reporting-dashboard.pure.ts');
  const fn = dash.slice(
    dash.indexOf('Selected-tab presentation for הצהרת עוסק פטור'),
    dash.indexOf('export function vatObligationPeriodKeysForOperationalPeriod'),
  );
  assert.doesNotMatch(dash, /export function reportedInOperationalPeriod/);
  assert.doesNotMatch(fn, /reportedInOperationalPeriod/);
  assert.doesNotMatch(fn, /slice\(0,\s*7\)/);
  assert.doesNotMatch(fn, /operationalPeriodRank/);
  assert.match(fn, /last_reported_at` is the accountant clock/);
  assert.match(fn, /never cancels a confirmed filing status/);
  assert.match(fn, /filed_inactive/);
});
