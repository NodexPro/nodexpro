/**
 * Canonical reporting-period identity + obligation-load regression gate.
 * Optimized I/O may not change submitted/paid/document business results.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evidenceForCanonical,
  type FilingEvidenceRow,
} from '../../src/domains/client-operations/client-operations-filing-evidence.pure.js';
import {
  buildReportingCellInputFromFacts,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import {
  evidenceMatchesReportingCell,
  expandOperationalPeriodKeysForObligationLoad,
  naiveObligationFactsForRegistryDashboard,
  optimizedObligationFactsForRegistryDashboard,
  optimizedObligationLoadMatchesNaive,
  reportingCanonicalAliasesForEvidence,
  resolveVatReportingPeriodIdentity,
  type RegistryObligationFact,
} from '../../src/domains/client-operations/client-operations-reporting-period-identity.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

function evidence(
  canonicalId: string,
  kind: 'filing' | 'payment',
  documentId: string,
): FilingEvidenceRow {
  return {
    document_id: documentId,
    file_asset_id: `asset-${documentId}`,
    file_name: `${documentId}.pdf`,
    evidence_kind: kind,
    obligation_canonical_id: canonicalId,
    reporting_period_key: canonicalId.split('::')[1] ?? '',
    reporting_period_display: canonicalId,
    uploaded_at: '2026-10-19T00:00:00.000Z',
  };
}

const GOLDEN: RegistryObligationFact[] = [
  {
    client_id: 'c-vat-monthly',
    obligation_type: 'vat_report',
    period_key: '2026-10',
    status: 'reported',
    last_reported_at: '2026-11-15',
    obligation_id: 'ob-vat-m',
  },
  {
    client_id: 'c-vat-bimonthly',
    obligation_type: 'vat_report',
    period_key: '2026-09-10',
    status: 'reported',
    last_reported_at: '2026-10-19',
    obligation_id: 'ob-vat-bi',
  },
  {
    client_id: 'c-vat-unfiled',
    obligation_type: 'vat_report',
    period_key: '2026-09-10',
    status: 'ready_to_report',
    last_reported_at: null,
    obligation_id: 'ob-vat-open',
  },
  {
    client_id: 'c-ita-month',
    obligation_type: 'income_tax_advance',
    period_key: '2026-10',
    status: 'reported_late',
    last_reported_at: '2026-11-20',
    obligation_id: 'ob-ita',
  },
  {
    client_id: 'c-itd-semi',
    obligation_type: 'income_tax_deductions',
    period_key: '2026-07_2026-12',
    status: 'paid_late',
    last_reported_at: '2027-01-16',
    obligation_id: 'ob-itd',
  },
  {
    client_id: 'c-annual',
    obligation_type: 'annual_report',
    period_key: '2026',
    status: 'reported',
    last_reported_at: '2026-05-31',
    obligation_id: 'ob-annual',
  },
  {
    client_id: 'c-capital',
    obligation_type: 'capital_declaration',
    period_key: '2026',
    status: 'paid_on_time',
    last_reported_at: '2026-10-01',
    obligation_id: 'ob-capital',
  },
  {
    client_id: 'c-old-month',
    obligation_type: 'vat_report',
    period_key: '2026-03',
    status: 'reported',
    last_reported_at: '2026-04-15',
    obligation_id: 'ob-old',
  },
];

test('canonical VAT bi-monthly identity for even tab is YYYY-MM-MM', () => {
  const identity = resolveVatReportingPeriodIdentity({
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
  });
  assert.equal(identity?.identity_period_key, '2026-09-10');
  assert.ok(identity?.canonical_id_aliases.includes('vat_report::2026-09-10'));
});

test('odd VAT bi-monthly tab is not a filing identity', () => {
  const identity = resolveVatReportingPeriodIdentity({
    operationalPeriodKey: '2026-11',
    vatFrequency: 'bi_monthly',
  });
  assert.equal(identity, null);
});

test('load keys include monthly, pair, semi-annual range, and year identities', () => {
  const keys = expandOperationalPeriodKeysForObligationLoad(['2026-10', '2026-12', '2026-07']);
  assert.ok(keys.includes('2026-10'));
  assert.ok(keys.includes('2026-09-10'));
  assert.ok(keys.includes('2026-07_2026-12'));
  assert.ok(keys.includes('2026'));
});

test('regression gate: optimized load matches naive covering for all periodicities', () => {
  const gate = optimizedObligationLoadMatchesNaive({
    allFacts: GOLDEN,
    selectedPeriodKey: '2026-10',
    previousPeriodKeys: ['2026-09', '2026-08', '2026-07', '2026-12'],
  });
  assert.equal(gate.ok, true, JSON.stringify(gate, null, 2));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('2026-09-10')));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('c-vat-monthly')));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('c-ita-month')));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('c-itd-semi')));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('c-annual')));
  assert.ok(gate.optimized.submitted_keys.some((key) => key.includes('c-capital')));
  assert.equal(
    gate.optimized.submitted_keys.some((key) => key.includes('c-old-month')),
    false,
  );
});

test('buggy YYYY-MM-only filter drops submitted pair facts — gate must reject that', () => {
  const naive = naiveObligationFactsForRegistryDashboard({
    allFacts: GOLDEN,
    selectedPeriodKey: '2026-10',
    previousPeriodKeys: ['2026-09'],
  }).filter((fact) => fact.period_key === '2026-09-10' && fact.status === 'reported');
  assert.equal(naive.length, 1);
  const buggyLoaded = GOLDEN.filter((fact) => /^\d{4}-(0[1-9]|1[0-2])$/.test(fact.period_key) || fact.status === 'ready_to_report');
  assert.equal(
    buggyLoaded.some((fact) => fact.period_key === '2026-09-10' && fact.status === 'reported'),
    false,
  );
});

test('filing and payment documents follow pair identity on the even VAT tab', () => {
  const aliases = reportingCanonicalAliasesForEvidence({
    kind: 'vat',
    canonicalId: 'vat_report::2026-10',
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    obligationPeriodKey: '2026-09-10',
  });
  const rows = [
    evidence('vat_report::2026-09-10', 'filing', 'doc-file'),
    evidence('vat_report::2026-09-10', 'payment', 'doc-pay'),
  ];
  const matched = evidenceForCanonical(rows, aliases);
  assert.equal(matched.length, 2);
  assert.ok(evidenceMatchesReportingCell('vat_report::2026-09-10', aliases));
});

test('documents remain visible even if the cell fallback canonical is the operational month', () => {
  const aliases = reportingCanonicalAliasesForEvidence({
    kind: 'vat',
    canonicalId: 'vat_report::2026-10',
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
  });
  const matched = evidenceForCanonical(
    [evidence('vat_report::2026-09-10', 'filing', 'doc-file')],
    aliases,
  );
  assert.equal(matched[0]?.document_id, 'doc-file');
});

test('semi-annual ITD documents match the range identity on December', () => {
  const aliases = reportingCanonicalAliasesForEvidence({
    kind: 'income_tax_deductions',
    canonicalId: 'income_tax_deductions::2026-12',
    operationalPeriodKey: '2026-12',
    obligationPeriodKey: '2026-07_2026-12',
  });
  const matched = evidenceForCanonical(
    [evidence('income_tax_deductions::2026-07_2026-12', 'filing', 'itd-doc')],
    aliases,
  );
  assert.equal(matched[0]?.document_id, 'itd-doc');
});

test('annual documents match year identity', () => {
  const aliases = reportingCanonicalAliasesForEvidence({
    kind: 'annual',
    canonicalId: 'annual_report::2025',
    operationalPeriodKey: '2026-05',
  });
  const matched = evidenceForCanonical(
    [evidence('annual_report::2025', 'filing', 'annual-doc')],
    aliases,
  );
  assert.equal(matched[0]?.document_id, 'annual-doc');
});

test('optimized and naive submitted sets stay equal across historical previous months', () => {
  const gate = optimizedObligationLoadMatchesNaive({
    allFacts: GOLDEN,
    selectedPeriodKey: '2026-12',
    previousPeriodKeys: ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06'],
  });
  assert.equal(gate.ok, true, JSON.stringify(gate, null, 2));
  const optimized = optimizedObligationFactsForRegistryDashboard({
    allFacts: GOLDEN,
    selectedPeriodKey: '2026-12',
    previousPeriodKeys: ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06'],
  });
  assert.ok(optimized.some((fact) => fact.period_key === '2026-07_2026-12'));
});

test('registry/dashboard/commands import the canonical identity module — no second filter owner', () => {
  const load = read('../../src/domains/client-operations/client-operations-registry-load.pure.ts');
  const dashboard = read('../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts');
  const evidence = read('../../src/domains/client-operations/client-operations-filing-evidence.service.ts');
  const identity = read('../../src/domains/client-operations/client-operations-reporting-period-identity.pure.ts');
  assert.match(load, /client-operations-reporting-period-identity/);
  assert.match(dashboard, /reportingCanonicalAliasesForEvidence/);
  assert.match(dashboard, /shouldKeepObligationFactForRegistryDashboard/);
  assert.match(evidence, /resolveVatReportingPeriodIdentity/);
  assert.match(identity, /optimizedObligationLoadMatchesNaive/);
  assert.doesNotMatch(evidence, /period_key\.in\./);
  assert.doesNotMatch(load, /period_key\.in\.\(\$\{months/);
});

test('VAT monthly and bi-monthly cells keep filing date, paid chrome, actions, and documents', () => {
  const monthlyFact = {
    obligation_id: 'ob-vat-m',
    obligation_type: 'vat_report',
    period_key: '2026-10',
    status: 'reported',
    due_date: '2026-11-16',
    last_reported_at: '2026-11-15T00:00:00.000Z',
    is_active: true,
  };
  const pairFact = {
    obligation_id: 'ob-vat-bi',
    obligation_type: 'vat_report',
    period_key: '2026-09-10',
    status: 'reported',
    due_date: '2026-11-19',
    last_reported_at: '2026-10-19T00:00:00.000Z',
    is_active: true,
  };
  const monthly = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [monthlyFact],
    calendarDueDate: '2026-11-16',
    paymentClassification: 'paid_in_full',
  });
  const bimonthly = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [pairFact],
    calendarDueDate: '2026-11-19',
    paymentClassification: 'paid_in_full',
  });
  assert.equal(monthly.submitted, true);
  assert.equal(monthly.can_mark_submitted, false);
  assert.equal(monthly.last_reported_at, '2026-11-15T00:00:00.000Z');
  assert.equal(bimonthly.submitted, true);
  assert.equal(bimonthly.canonical_id, 'vat_report::2026-09-10');
  assert.equal(bimonthly.can_mark_submitted, false);
  assert.equal(bimonthly.last_reported_at, '2026-10-19T00:00:00.000Z');
  const monthlyDocs = evidenceForCanonical(
    [evidence('vat_report::2026-10', 'filing', 'm-file'), evidence('vat_report::2026-10', 'payment', 'm-pay')],
    reportingCanonicalAliasesForEvidence({
      kind: 'vat',
      canonicalId: monthly.canonical_id,
      operationalPeriodKey: '2026-10',
      vatFrequency: 'monthly',
      obligationPeriodKey: '2026-10',
    }),
  );
  const pairDocs = evidenceForCanonical(
    [evidence('vat_report::2026-09-10', 'filing', 'b-file'), evidence('vat_report::2026-09-10', 'payment', 'b-pay')],
    reportingCanonicalAliasesForEvidence({
      kind: 'vat',
      canonicalId: bimonthly.canonical_id,
      operationalPeriodKey: '2026-10',
      vatFrequency: 'bi_monthly',
      obligationPeriodKey: '2026-09-10',
    }),
  );
  assert.equal(monthlyDocs.length, 2);
  assert.equal(pairDocs.length, 2);
});

test('evidence loader keeps filing/payment rows by client, not by submitted obligation filter', () => {
  const evidence = read('../../src/domains/client-operations/client-operations-filing-evidence.service.ts');
  const loadFn = evidence.slice(
    evidence.indexOf('export async function loadClientOperationsFilingEvidenceByClient'),
    evidence.indexOf('return out;\n}'),
  );
  assert.match(loadFn, /client_documents/);
  assert.doesNotMatch(loadFn, /status\.in\./);
  assert.doesNotMatch(loadFn, /reported/);
});
