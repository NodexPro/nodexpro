import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  extractIncomeDocumentPostingAmount,
  extractPostingAmountFromTotals,
  resolveAccountingDisplayStatus,
  resolveIncomeAccountingPostingPlan,
} from '../../src/domains/income/income-accounting-posting.mapping.js';
import {
  composeCollectibleAfterCredit,
  resolveCanonicalCreditNoteAmount,
} from '../../src/domains/income/income-document-tax-invoice-credit.pure.js';
import { resolveIncomeInvoiceOriginalAmount } from '../../src/domains/accounting-base/accounting-base-income-payment.pure.js';
import { ledgerAmountFromTotalsSnapshot } from '../../src/domains/income/income-client-income-ledger-card.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const postingServiceSource = readFileSync(
  join(dir, '../../src/domains/accounting-base/income-document-posting.service.ts'),
  'utf8',
);
const incomePostingSource = readFileSync(
  join(dir, '../../src/domains/income/income-accounting-posting.service.ts'),
  'utf8',
);

test('tax_invoice posts receivable income credit entry', () => {
  const plan = resolveIncomeAccountingPostingPlan('tax_invoice');
  assert.equal(plan.requires_posting, true);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0]?.entry_type, 'income');
  assert.equal(plan.entries[0]?.direction, 'credit');
  assert.equal(plan.entries[0]?.role, 'receivable');
});

test('receipt posts payment received income credit entry', () => {
  const plan = resolveIncomeAccountingPostingPlan('receipt');
  assert.equal(plan.requires_posting, true);
  assert.equal(plan.entries[0]?.role, 'payment_received');
  assert.equal(plan.entries[0]?.direction, 'credit');
});

test('tax_invoice_receipt uses single combined entry (no duplicate money)', () => {
  const plan = resolveIncomeAccountingPostingPlan('tax_invoice_receipt');
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0]?.role, 'combined_invoice_receipt');
});

test('credit_tax_invoice posts refund debit non-negative amount model', () => {
  const plan = resolveIncomeAccountingPostingPlan('credit_tax_invoice');
  assert.equal(plan.entries[0]?.entry_type, 'refund');
  assert.equal(plan.entries[0]?.direction, 'debit');
});

test('quote does not require Accounting Base posting', () => {
  const plan = resolveIncomeAccountingPostingPlan('quote');
  assert.equal(plan.requires_posting, false);
  assert.equal(plan.display_status_when_skipped, 'not_posted_quote');
  assert.equal(resolveAccountingDisplayStatus('quote', 'not_required'), 'not_posted_quote');
});

test('deal_invoice does not finalize Accounting Base truth', () => {
  const plan = resolveIncomeAccountingPostingPlan('deal_invoice');
  assert.equal(plan.requires_posting, false);
  assert.equal(plan.display_status_when_skipped, 'not_posted_non_final_document');
});

test('extractPostingAmountFromTotals sums line amount_reference', () => {
  const amount = extractPostingAmountFromTotals(null, [
    { amount_reference: 100 },
    { amount_reference: 50 },
  ]);
  assert.equal(amount, 150);
});

test('credit_tax_invoice AB posting uses net subtotal, same as the invoice', () => {
  const invoice = { subtotal_reference: 2000, vat_reference: 360, grand_total_reference: 2360 };
  const credit = { subtotal_reference: 2000, vat_reference: 360, grand_total_reference: 2360 };
  const invoiceAmount = extractIncomeDocumentPostingAmount('tax_invoice', invoice, []);
  const creditAmount = extractIncomeDocumentPostingAmount('credit_tax_invoice', credit, []);
  assert.equal(invoiceAmount, 2000);
  assert.equal(creditAmount, 2000);
  assert.equal(creditAmount, invoiceAmount);
  const plan = resolveIncomeAccountingPostingPlan('credit_tax_invoice');
  const signed =
    (resolveIncomeAccountingPostingPlan('tax_invoice').entries[0]?.direction === 'credit' ? 1 : -1) *
      invoiceAmount +
    (plan.entries[0]?.direction === 'credit' ? 1 : -1) * creditAmount;
  assert.equal(signed, 0);
});

test('partial and stacked credit notes post net; AR remaining stays on grand_total', () => {
  const invoice = { subtotal_reference: 2000, vat_reference: 360, grand_total_reference: 2360 };
  const first = { subtotal_reference: 800, vat_reference: 144, grand_total_reference: 944 };
  const second = { subtotal_reference: 1200, vat_reference: 216, grand_total_reference: 1416 };
  assert.equal(extractIncomeDocumentPostingAmount('credit_tax_invoice', first, []), 800);
  assert.equal(extractIncomeDocumentPostingAmount('credit_tax_invoice', second, []), 1200);
  assert.equal(
    extractIncomeDocumentPostingAmount('tax_invoice', invoice, []) -
      extractIncomeDocumentPostingAmount('credit_tax_invoice', first, []) -
      extractIncomeDocumentPostingAmount('credit_tax_invoice', second, []),
    0,
  );
  const original = resolveIncomeInvoiceOriginalAmount(invoice);
  const credited =
    resolveCanonicalCreditNoteAmount(first) + resolveCanonicalCreditNoteAmount(second);
  assert.equal(original, 2360);
  assert.equal(credited, 2360);
  const ar = composeCollectibleAfterCredit({
    originalAmount: original,
    creditedAmount: credited,
    allocatedPayments: 0,
  });
  assert.equal(ar.remaining_receivable, 0);
  assert.equal(ledgerAmountFromTotalsSnapshot(invoice), 2360);
  assert.equal(ledgerAmountFromTotalsSnapshot(first), 944);
});

test('credit without VAT posts the same net as grand_total', () => {
  const totals = { subtotal_reference: 2000, vat_reference: 0, grand_total_reference: 2000 };
  assert.equal(extractIncomeDocumentPostingAmount('credit_tax_invoice', totals, []), 2000);
  assert.equal(resolveCanonicalCreditNoteAmount(totals), 2000);
});

test('credit AB posting falls back to positive line amounts, not grand_total', () => {
  assert.equal(
    extractIncomeDocumentPostingAmount(
      'credit_tax_invoice',
      { grand_total_reference: 2360, discount_amount_reference: 1184.85 },
      [{ amount_reference: 800 }, { amount_reference: 200 }],
    ),
    1000,
  );
  assert.equal(
    extractIncomeDocumentPostingAmount('credit_tax_invoice', { grand_total_reference: 2000 }, []),
    0,
  );
});

test('AB posting amount is not rounded here; 286 rounds to 2dp on the document amount', () => {
  assert.equal(
    extractIncomeDocumentPostingAmount(
      'credit_tax_invoice',
      { subtotal_reference: 100.555, grand_total_reference: 118.65 },
      [],
    ),
    100.555,
  );
});

test('tax_invoice posting amount path is unchanged (subtotal/lines, not Credit Note helper)', () => {
  assert.equal(
    extractIncomeDocumentPostingAmount('tax_invoice', { subtotal_reference: 5899, grand_total_reference: 6960.82 }, []),
    5899,
  );
});

test('AB posting mapping does not import the Credit Note grand_total helper', () => {
  const mappingSource = readFileSync(
    join(dir, '../../src/domains/income/income-accounting-posting.mapping.ts'),
    'utf8',
  );
  assert.doesNotMatch(mappingSource, /from '\.\/income-document-tax-invoice-credit/);
  assert.match(mappingSource, /extractPostingAmountFromTotals/);
});

test('Accounting Base posting service uses the atomic income posting RPC', () => {
  assert.match(postingServiceSource, /accounting_base_post_income_document/);
  assert.match(postingServiceSource, /extractIncomeDocumentPostingAmount/);
  assert.doesNotMatch(postingServiceSource, /forCommandCreateEntry/);
  assert.doesNotMatch(postingServiceSource, /forCommandCreateLink/);
  assert.doesNotMatch(postingServiceSource, /\.from\('accounting_entries'\)\.insert/);
});

test('income posting integration has no Work Engine / DocFlow imports', () => {
  assert.doesNotMatch(incomePostingSource, /from\s+['"].*work-engine/i);
  assert.doesNotMatch(incomePostingSource, /from\s+['"].*docflow/i);
});

test('idempotency via RPC replay, not a pre-insert PostgREST lookup', () => {
  assert.doesNotMatch(postingServiceSource, /findExistingPosting/);
  assert.match(postingServiceSource, /buildAccountingPostingSignature/);
  assert.match(postingServiceSource, /replay/);
});

test('posted income document update must not mutate immutable totals_snapshot_json', () => {
  // Regression: updating totals after issue hits income_documents_immutable_after_issue
  // and aborts issue after Accounting Base entries were already created.
  assert.doesNotMatch(
    incomePostingSource,
    /totals_snapshot_json:\s*\{[\s\S]*accounting_entry_ids/,
  );
  assert.match(incomePostingSource, /accounting_posting_status:\s*'posted'/);
  assert.match(incomePostingSource, /Do NOT mutate totals_snapshot_json/);
});
