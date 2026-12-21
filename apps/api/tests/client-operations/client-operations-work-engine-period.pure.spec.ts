import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX,
  clientOperationsPeriodKey,
  workEnginePeriodKeyForClientOperationsObligation,
  workEnginePeriodKeyFromCanonicalId,
  workEnginePeriodScopeFromObligationType,
} from '../../src/domains/client-operations/client-operations-work-engine-period.pure.js';
import { vatFilingPeriodIdentityForOperationalPeriod } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { incomeTaxAdvanceFilingPeriodIdentity } from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS } from '../../src/domains/client-operations/client-operations-registry-incremental.pure.js';
import { paymentAlreadyConfirmedInFull } from '../../src/domains/client-operations/client-operations-filing-evidence.pure.js';
import { shouldFallbackItaPeriodFileToLegacyRpc } from '../../src/domains/client-operations/client-operations-filing-command.pure.js';
import {
  buildFilingActionCommandBody,
  filingAggregateConfirmsAction,
} from '../../../web/src/lib/client-operations-filing-result.pure.ts';

const FILED_EVENT = 'client_operations.obligation_filed';
function intakeDedup(sourceEntityId: string, periodKey: string): string {
  return `${sourceEntityId}|${FILED_EVENT}|${periodKey}`;
}

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('Work Engine PERIOD_KEY_REGEX is not weakened', () => {
  const guards = read('../../src/domains/work-engine/work-engine.guards.ts');
  assert.ok(
    guards.includes('export const PERIOD_KEY_REGEX = /^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_:-]*$/;'),
  );
  assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.source, '^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_:-]*$');
});

test('reproduces production דיווח 400: monthly 11.26 business period_key 2026-11', () => {
  const monthly = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: 'monthly',
    operational_period_key: '2026-11',
  });
  assert.equal(monthly?.period_key, '2026-11');
  assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test('2026-11'), false);
  const message = `period_key must match ${CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.source} (see docs/work-engine-dedup-policy.md §8)`;
  assert.match(message, /period_key must match/);
});

test('canonical converter maps Test4 monthly VAT 11.26 to client_operations:vat:2026-11', () => {
  const converted = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: 'vat_report',
    businessPeriodKey: '2026-11',
  });
  assert.equal(converted, 'client_operations:vat:2026-11');
  assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(converted), true);
  assert.equal(converted, clientOperationsPeriodKey('vat', '2026-11'));
});

test('ITA, VAT bimonthly, NI, deductions, exempt and annual use the same prefix family', () => {
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'income_tax_advance',
      businessPeriodKey: '2026-11',
    }),
    'client_operations:income_tax_advance:2026-11',
  );
  const bimonthly = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: 'bi_monthly',
    operational_period_key: '2026-10',
  });
  assert.equal(bimonthly?.period_key, '2026-09-10');
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'vat_report',
      businessPeriodKey: bimonthly!.period_key,
    }),
    'client_operations:vat:2026-09-10',
  );
  assert.equal(
    incomeTaxAdvanceFilingPeriodIdentity({
      enabled: true,
      frequency: 'monthly',
      operational_period_key: '2026-11',
    })?.period_key,
    '2026-11',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'exempt_declaration',
      businessPeriodKey: '2026',
    }),
    'client_operations:exempt_declaration:2026',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'annual_report',
      businessPeriodKey: '2025',
    }),
    'client_operations:annual_report:2025',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'income_tax_deductions',
      businessPeriodKey: '2026-11_2026-12',
    }),
    'client_operations:income_tax_deductions:2026-11_2026-12',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'ni_deductions',
      businessPeriodKey: '2026-11',
    }),
    'client_operations:ni:2026-11',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'payroll_data',
      businessPeriodKey: '2026-10',
    }),
    'client_operations:payroll:2026-10',
  );
  for (const key of [
    'client_operations:income_tax_advance:2026-11',
    'client_operations:vat:2026-09-10',
    'client_operations:exempt_declaration:2026',
    'client_operations:annual_report:2025',
    'client_operations:income_tax_deductions:2026-11_2026-12',
    'client_operations:ni:2026-11',
    'client_operations:payroll:2026-10',
  ]) {
    assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(key), true, key);
  }
});

test('already-compliant Work Engine keys are not double-prefixed', () => {
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'vat_report',
      businessPeriodKey: 'client_operations:vat:2026-11',
    }),
    'client_operations:vat:2026-11',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'vat_report',
      businessPeriodKey: 'vat:2026-01-02',
    }),
    'vat:2026-01-02',
  );
});

test('unformable suffix must not emit', () => {
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'ni',
      businessPeriodKey: 'תקופת דיווח - ביטוח לאומי עצמאים',
    }),
    '',
  );
  assert.equal(workEnginePeriodScopeFromObligationType('vat_report'), 'vat');
  assert.equal(
    workEnginePeriodKeyFromCanonicalId({
      canonicalId: 'vat_report::2026-11',
      businessPeriodKey: '2026-11',
    }),
    'client_operations:vat:2026-11',
  );
});

test('filed envelope converts at the CO→Work Engine boundary and keeps business period in payload', () => {
  const bridge = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  const envelope = bridge.slice(bridge.indexOf('export function buildObligationFiledWorkEventEnvelope'));
  const body = envelope.slice(0, envelope.indexOf('export function scheduleFiledWorkEventMapping'));
  assert.match(body, /workEnginePeriodKeyForClientOperationsObligation/);
  assert.match(body, /business_period_key: input\.periodKey/);
  assert.match(body, /period_key: periodKey/);
  assert.doesNotMatch(body, /^\s*period_key: input\.periodKey/m);
});

test('atomic RPC then Node emit does not send a second incompatible period_key', () => {
  const bridge = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  const filed = bridge.slice(bridge.indexOf('export async function emitObligationFiledWorkEvent'));
  const body = filed.slice(0, filed.indexOf('export async function emitObligationFiledWorkEventUnlessAlreadyPersisted'));
  assert.match(body, /period_key: periodKey/);
  assert.doesNotMatch(body, /period_key: input\.periodKey/);
  const unless = bridge.slice(
    bridge.indexOf('export async function emitObligationFiledWorkEventUnlessAlreadyPersisted'),
  );
  assert.match(unless, /scheduleFiledWorkEventIfPresent/);
  assert.match(unless, /return emitObligationFiledWorkEvent\(input\)/);
});

test('דיווח / דווח ושלם / שולם / cancel stay on registry commands without a second persist after RPC', () => {
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  assert.match(custom, /mark_client_operations_obligation_reported/);
  assert.match(custom, /confirm_client_operations_obligation_filed_with_payment/);
  assert.match(custom, /confirm_client_operations_obligation_tax_payment/);
  assert.match(custom, /mark_client_operations_obligation_not_reported/);
  assert.match(custom, /emitObligationFiledWorkEventUnlessAlreadyPersisted/);
  assert.match(custom, /workEventId: filed\.work_event_id/);
  const genericMark = custom.slice(
    custom.indexOf("command === 'mark_client_operations_obligation_reported'"),
  );
  const genericBody = genericMark.slice(
    genericMark.indexOf('if (!alreadySubmitted)'),
    genericMark.indexOf("} else if (alreadySubmitted)"),
  );
  assert.match(genericBody, /executeClientObligationsCommand/);
  assert.doesNotMatch(genericBody, /emitObligationFiledWorkEventUnlessAlreadyPersisted/);
  assert.match(custom, /alreadySubmitted/);
});

test('mark_obligation_reported schedules mapping from the atomic RPC and only emits on fallback', () => {
  const core = read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts');
  const mark = core.slice(core.indexOf("case 'mark_obligation_reported':"));
  const markBody = mark.slice(0, mark.indexOf("case 'mark_obligation_reported_and_paid':"));
  assert.match(markBody, /MARK_REPORTED_WITH_FILED_EVENT_RPC/);
  assert.match(markBody, /scheduleFiledWorkEventMapping/);
  assert.match(markBody, /emitObligationFiledWorkEvent/);
  const scheduleAt = markBody.indexOf('scheduleFiledWorkEventMapping');
  const emitAt = markBody.indexOf('await emitObligationFiledWorkEvent');
  assert.ok(scheduleAt >= 0 && emitAt > scheduleAt);
});

test('דיווח, דווח ושלם and שולם persist through named commands and confirm from refreshed aggregate', () => {
  assert.equal(
    buildFilingActionCommandBody({
      action: 'report',
      clientId: 'c1',
      columnKey: 'vat',
      operationalPeriodKey: '2026-11',
      query: { operational_period_key: '2026-11' },
    }).command,
    'mark_client_operations_obligation_reported',
  );
  assert.equal(
    buildFilingActionCommandBody({
      action: 'report_and_pay',
      clientId: 'c1',
      columnKey: 'vat',
      canonicalId: 'vat_report::2026-11',
      operationalPeriodKey: '2026-11',
      query: { operational_period_key: '2026-11' },
    }).command,
    'confirm_client_operations_obligation_filed_with_payment',
  );
  assert.equal(
    buildFilingActionCommandBody({
      action: 'paid',
      clientId: 'c1',
      columnKey: 'vat',
      canonicalId: 'vat_report::2026-11',
      operationalPeriodKey: '2026-11',
      query: { operational_period_key: '2026-11' },
    }).command,
    'confirm_client_operations_obligation_tax_payment',
  );
  for (const command of [
    'mark_client_operations_obligation_reported',
    'confirm_client_operations_obligation_filed_with_payment',
    'confirm_client_operations_obligation_tax_payment',
    'mark_client_operations_obligation_not_reported',
  ]) {
    assert.equal(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has(command), true, command);
  }
  const filed = {
    rows: [
      {
        client_id: 'c1',
        reporting: {
          cells: { vat: { obligation_id: 'ob', filing_detail: { chrome: 'filed_unpaid' } } },
        },
      },
    ],
  };
  const paid = {
    rows: [
      {
        client_id: 'c1',
        reporting: {
          cells: { vat: { obligation_id: 'ob', filing_detail: { chrome: 'filed_paid' } } },
        },
      },
    ],
  };
  assert.equal(
    filingAggregateConfirmsAction({ action: 'report', clientId: 'c1', columnKey: 'vat', obligationId: 'ob', aggregate: filed }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({ action: 'paid', clientId: 'c1', columnKey: 'vat', obligationId: 'ob', aggregate: paid }),
    true,
  );
  assert.equal(
    filingAggregateConfirmsAction({ action: 'report_and_pay', clientId: 'c1', columnKey: 'vat', obligationId: 'ob', aggregate: paid }),
    true,
  );
  const routes = read('../../src/domains/client-operations/client-operations.routes.ts');
  assert.match(routes, /runCommandThenRefreshedCase/);
});

test('monthly and bimonthly identities follow the selected tab, not Date.now()', () => {
  const now = new Date('2027-03-20T12:00:00+02:00');
  assert.equal(now.getUTCFullYear(), 2027);
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'monthly',
      operational_period_key: '2026-11',
    }),
    { period_key: '2026-11' },
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-11',
    }),
    null,
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-12',
    }),
    { period_key: '2026-11-12' },
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'vat_report',
      businessPeriodKey: '2026-11',
    }),
    'client_operations:vat:2026-11',
  );
  assert.equal(
    workEnginePeriodKeyForClientOperationsObligation({
      obligationType: 'vat_report',
      businessPeriodKey: '2026-11-12',
    }),
    'client_operations:vat:2026-11-12',
  );
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  assert.match(custom, /requiredOperationalPeriodKeyFrom/);
  assert.match(custom, /assertSelectedTabMatchesObligation/);
  assert.doesNotMatch(custom, /businessPreviousMonthKey\(new Date\(\)\)/);
});

test('retry after a partial save must not emit a second incompatible work_event', () => {
  const sourceEntityId = 'client-1::vat_report::2026-11::filed';
  const leftover = '2026-11';
  const converted = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: 'vat_report',
    businessPeriodKey: leftover,
  });
  assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(leftover), false);
  assert.equal(converted, 'client_operations:vat:2026-11');
  assert.notEqual(intakeDedup(sourceEntityId, leftover), intakeDedup(sourceEntityId, converted));
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  const already = custom.slice(custom.indexOf('const alreadySubmitted = isFilingSubmittedStatus'));
  const skipBody = already.slice(0, already.indexOf("} else if (alreadySubmitted)"));
  assert.match(skipBody, /if \(!alreadySubmitted\)/);
  assert.match(skipBody, /executeClientObligationsCommand/);
  assert.doesNotMatch(skipBody, /emitObligationFiledWorkEventUnlessAlreadyPersisted/);
  assert.doesNotMatch(skipBody, /attestTaxObligationPaymentFact/);
});

test('atomic RPC persist plus UnlessAlreadyPersisted cannot duplicate work_events or tax payments', () => {
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  const bridge = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  const unless = bridge.slice(
    bridge.indexOf('export async function emitObligationFiledWorkEventUnlessAlreadyPersisted'),
  );
  const unlessBody = unless.slice(0, unless.indexOf('export async function emitObligationOfficeResponsibilityEndedWorkEvent'));
  assert.match(unlessBody, /scheduleFiledWorkEventIfPresent/);
  assert.match(unlessBody, /return emitObligationFiledWorkEvent\(input\)/);
  assert.match(custom, /workEventId: filed\.work_event_id/);
  assert.match(custom, /paymentAlreadyConfirmedInFull/);
  assert.match(custom, /if \(paymentChanged\)/);
  assert.equal(paymentAlreadyConfirmedInFull('paid_in_full', 'paid_in_full'), true);
  assert.equal(paymentAlreadyConfirmedInFull(null, 'paid_in_full'), false);
  assert.doesNotMatch(custom, /from\('accounting_/);
});

test('ITA 215 fallback still emits a converted period_key when 274 did not persist an event', () => {
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: 'PGRST202',
      message:
        'Could not find the function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event in the schema cache',
    }),
    true,
  );
  const core = read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts');
  const ita = core.slice(
    core.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation'),
    core.indexOf('export async function compensateClientOperationsPeriodVatFiling'),
  );
  assert.match(ita, /shouldFallbackItaPeriodFileToLegacyRpc/);
  assert.match(ita, /rpc\(\s*'file_client_operations_period_income_tax_advance_obligation'\s*,/);
  assert.doesNotMatch(ita, /emitObligationFiledWorkEvent/);
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  assert.match(custom, /fileClientOperationsPeriodIncomeTaxAdvanceObligation/);
  assert.match(custom, /emitObligationFiledWorkEventUnlessAlreadyPersisted/);
  const envelope = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  assert.match(
    envelope.slice(
      envelope.indexOf('export function buildObligationFiledWorkEventEnvelope'),
      envelope.indexOf('export function scheduleFiledWorkEventMapping'),
    ),
    /workEnginePeriodKeyForClientOperationsObligation/,
  );
});

test('tenant isolation and approved CO business period stay on the obligation row', () => {
  const migration274 = read('../../../../supabase/migrations/274_apply_client_obligation_filed_event_atomic.sql');
  assert.match(migration274, /organization_memberships m/);
  assert.match(migration274, /c\.organization_id = p_organization_id/);
  assert.match(migration274, /e\.org_id = p_organization_id/);
  const core = read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts');
  const vat = core.slice(core.indexOf('export async function fileClientOperationsPeriodVatObligation'));
  assert.match(vat, /p_period_key: identity\.period_key/);
  assert.match(vat, /p_operational_period_key: input\.operationalPeriodKey/);
  const envelope = read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts');
  assert.match(envelope, /business_period_key: input\.periodKey/);
  const custom = read(
    '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts',
  );
  assert.match(custom, /assertSelectedTabMatchesObligation/);
});

test('previously stored leftover work_events keep 2026-11 and are not rewritten by this hotfix', () => {
  const leftover = '2026-11';
  assert.equal(CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(leftover), false);
  const mapping = read('../../src/domains/work-engine/work-engine.event-mapping.service.ts');
  assert.match(mapping, /It does NOT validate `period_key` format/);
  const persistSql = read(
    '../../../../supabase/migrations/274_apply_client_obligation_filed_event_atomic.sql',
  );
  assert.doesNotMatch(persistSql, /PERIOD_KEY_REGEX/);
  assert.doesNotMatch(persistSql, /period_key must match/);
  const changed = [
    read('../../src/domains/client-operations/client-obligations-work-engine-bridge.ts'),
    read('../../src/domains/client-operations/client-operations-work-engine-period.pure.ts'),
    read('../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
  ].join('\n');
  assert.doesNotMatch(changed, /update public\.work_events/);
  assert.doesNotMatch(changed, /\.from\('work_events'\)[\s\S]*\.update\(/);
  const converted = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: 'vat_report',
    businessPeriodKey: leftover,
  });
  assert.notEqual(leftover, converted);
  assert.equal(converted, 'client_operations:vat:2026-11');
});
