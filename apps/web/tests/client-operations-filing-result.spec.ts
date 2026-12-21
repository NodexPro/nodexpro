/**
 * Filing modal clicks: דווח / דווח ושולם without obligation_id stay backend-gated.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFilingActionCommandBody,
  filingActionDisabledReasonKey,
  filingModalActionEnabled,
} from '../src/lib/client-operations-filing-result.pure.ts';

const query = { operational_period_key: '2026-08' };

test('דווח click without obligation_id sends mark_reported for the selected VAT period', () => {
  const body = buildFilingActionCommandBody({
    action: 'report',
    clientId: 'client-1',
    columnKey: 'vat',
    obligationId: null,
    canonicalId: 'vat_report::2026-08',
    operationalPeriodKey: '2026-08',
    query,
  });
  assert.equal(body.command, 'mark_client_operations_obligation_reported');
  assert.equal(body.obligation_id, null);
  assert.equal(body.kind, 'vat');
  assert.equal(body.operational_period_key, '2026-08');
  assert.equal(body.canonical_id, 'vat_report::2026-08');
});

test('דווח ושולם click without obligation_id sends filed_with_payment for the selected VAT period', () => {
  const body = buildFilingActionCommandBody({
    action: 'report_and_pay',
    clientId: 'client-1',
    columnKey: 'vat',
    obligationId: null,
    canonicalId: 'vat_report::2026-07-08',
    operationalPeriodKey: '2026-08',
    query,
  });
  assert.equal(body.command, 'confirm_client_operations_obligation_filed_with_payment');
  assert.equal(body.obligation_id, null);
  assert.equal(body.kind, 'vat');
  assert.equal(body.payment_classification, 'paid_in_full');
});

test('frontend does not enable דווח unless the aggregate can_report is true', () => {
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report',
      can_report: true,
      can_report_and_pay: true,
      can_mark_paid: false,
      hasObligation: false,
    }),
    true,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report_and_pay',
      can_report: true,
      can_report_and_pay: true,
      can_mark_paid: false,
      hasObligation: false,
    }),
    true,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: false,
      hasObligation: false,
    }),
    false,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'paid',
      can_report: true,
      can_report_and_pay: true,
      can_mark_paid: true,
      hasObligation: false,
    }),
    false,
  );
});

test('after דווח only שולם stays enabled; after דווח ושולם every button is locked', () => {
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: true,
      hasObligation: true,
    }),
    false,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report_and_pay',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: true,
      hasObligation: true,
    }),
    false,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'paid',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: true,
      hasObligation: true,
    }),
    true,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'paid',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: false,
      hasObligation: true,
    }),
    false,
  );
});

test('דיווח on 11.26 binds the selected operational period, not the calendar clock', () => {
  const body = buildFilingActionCommandBody({
    action: 'report',
    clientId: 'from',
    columnKey: 'vat',
    obligationId: 'ob-exempt-2025',
    canonicalId: 'exempt_declaration::2025',
    operationalPeriodKey: '2026-11',
    query: { operational_period_key: '2026-11' },
  });
  assert.equal(body.command, 'mark_client_operations_obligation_reported');
  assert.equal(body.kind, 'vat');
  assert.equal(body.operational_period_key, '2026-11');
  assert.equal(body.canonical_id, 'exempt_declaration::2025');
  assert.equal((body.query as { operational_period_key: string }).operational_period_key, '2026-11');

  const ita = buildFilingActionCommandBody({
    action: 'report',
    clientId: 'from',
    columnKey: 'income_tax_advance',
    obligationId: 'ob-ita-nov',
    canonicalId: 'income_tax_advance::2026-11',
    operationalPeriodKey: '2026-11',
    query: { operational_period_key: '2026-11' },
  });
  assert.equal(ita.command, 'mark_client_operations_obligation_reported');
  assert.equal(ita.operational_period_key, '2026-11');
  assert.equal(ita.canonical_id, 'income_tax_advance::2026-11');

  const pay = buildFilingActionCommandBody({
    action: 'paid',
    clientId: 'from',
    columnKey: 'vat',
    obligationId: 'ob-vat-nov',
    canonicalId: 'vat_report::2026-11',
    operationalPeriodKey: '2026-11',
    query: { operational_period_key: '2026-11' },
  });
  assert.equal(pay.command, 'confirm_client_operations_obligation_tax_payment');
  assert.equal(pay.operational_period_key, '2026-11');
});

test('reopening דיווח after filed chrome disables דווח, דווח ושולם and שולם', () => {
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: false,
      hasObligation: true,
    }),
    false,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'report_and_pay',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: false,
      hasObligation: true,
    }),
    false,
  );
  assert.equal(
    filingModalActionEnabled({
      canMutate: true,
      action: 'paid',
      can_report: false,
      can_report_and_pay: false,
      can_mark_paid: false,
      hasObligation: true,
    }),
    false,
  );
});

test('דווח without obligation_id is also the income-tax advance command path', () => {
  const body = buildFilingActionCommandBody({
    action: 'report',
    clientId: 'client-2',
    columnKey: 'income_tax_advance',
    obligationId: null,
    canonicalId: 'income_tax_advance::2026-08',
    operationalPeriodKey: '2026-08',
    query,
  });
  assert.equal(body.command, 'mark_client_operations_obligation_reported');
  assert.equal(body.obligation_id, null);
  assert.equal(body.kind, 'income_tax_advance');
  assert.equal(body.canonical_id, 'income_tax_advance::2026-08');
});

test('disabled filing buttons expose aggregate or permission reason keys', () => {
  assert.equal(
    filingActionDisabledReasonKey({
      enabled: true,
      canMutate: true,
      aggregateReasonKey: 'clientOperations.registry.reporting.filing.alreadyFiled',
      noPermissionKey: 'clientOperations.registry.reporting.filing.noPermission',
    }),
    null,
  );
  assert.equal(
    filingActionDisabledReasonKey({
      enabled: false,
      canMutate: false,
      aggregateReasonKey: 'clientOperations.registry.reporting.filing.alreadyFiled',
      noPermissionKey: 'clientOperations.registry.reporting.filing.noPermission',
    }),
    'clientOperations.registry.reporting.filing.noPermission',
  );
  assert.equal(
    filingActionDisabledReasonKey({
      enabled: false,
      canMutate: true,
      aggregateReasonKey: 'clientOperations.registry.reporting.filing.payRequiresFiling',
      noPermissionKey: 'clientOperations.registry.reporting.filing.noPermission',
    }),
    'clientOperations.registry.reporting.filing.payRequiresFiling',
  );
});

test('דיווח paperclip reuses attach_client_operations_filing_evidence on the bound obligation period', () => {
  const view = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const attach = view.slice(
    view.indexOf('const attachFilingEvidence'),
    view.indexOf('const attachNiEvidence'),
  );
  assert.match(attach, /attach_client_operations_filing_evidence/);
  assert.match(attach, /requireApplied:\s*true/);
  assert.match(attach, /obligation_id:\s*reportingCell\.obligation_id/);
  assert.match(attach, /operational_period_key:\s*boundPeriod/);
  assert.match(attach, /client_id:\s*liveRow\.client_id/);
  assert.match(attach, /uploadClientWorkspaceDocument|readEvidenceFile/);
  assert.match(view, /disabled=\{!canMutate \|\| !hasObligation\}/);
  assert.match(view, /onClick=\{\(\) => filingEvidenceInputRef\.current\?\.click\(\)\}/);
  assert.doesNotMatch(attach, /calendar|new Date\(|businessMonthKey/);
});
