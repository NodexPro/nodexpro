/**
 * INC-5 — Internal Accounting Base posting boundary for issued Income documents.
 * Entry, source link, and income_documents accounting columns commit in one
 * SECURITY DEFINER RPC (migration 286). Replay, timeout recovery, and leftovers
 * from the old sequential path go through this RPC only. No sequential PostgREST fallback.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { forSystemRecomputeDerivedSummaries } from './summary.service.js';
import type { IncomeDocumentType } from '../income/income.types.js';
import {
  buildAccountingPostingSignature,
  extractIncomeDocumentPostingAmount,
  resolveIncomeAccountingPostingPlan,
  type IncomeAccountingPostingPlan,
} from '../income/income-accounting-posting.mapping.js';

export const ACCOUNTING_BASE_POST_INCOME_DOCUMENT_RPC = 'accounting_base_post_income_document' as const;

export interface PostIncomeDocumentToAccountingInput {
  income_document_id: string;
  organization_id: string;
  document_type: IncomeDocumentType;
  document_number: string;
  issue_date: string;
  currency: string;
  client_id: string | null;
  totals_snapshot_json: Record<string, unknown>;
  lines_snapshot_json: unknown[];
  description_note?: string | null;
}

export interface PostIncomeDocumentToAccountingResult {
  requires_posting: boolean;
  accounting_posting_status: 'posted' | 'not_required';
  accounting_entry_id: string | null;
  accounting_entry_link_id: string | null;
  accounting_posting_signature: string | null;
  accounting_entry_ids: string[];
  replay?: boolean;
}

type PostIncomeDocumentRpcRow = {
  replay?: boolean;
  accounting_posting_status?: string;
  accounting_entry_id?: string | null;
  accounting_entry_link_id?: string | null;
  accounting_posting_signature?: string | null;
  accounting_period_id?: string | null;
  accounting_entry_ids?: string[];
};

function mapPostIncomeDocumentError(err: { message?: string; code?: string }): never {
  const message = String(err.message ?? 'Accounting Base posting failed');
  if (/amount must be a positive number/i.test(message)) {
    throw badRequest('Cannot post to Accounting Base without a positive amount');
  }
  if (/Income document not found/i.test(message)) {
    throw notFound('Income document not found');
  }
  if (/must be issued to post/i.test(message)) {
    throw badRequest('Income document must be issued to post');
  }
  if (/INCOME_ACCOUNTING_POSTING_MISMATCH/i.test(message)) {
    throw new AppError(409, message, 'INCOME_ACCOUNTING_POSTING_MISMATCH');
  }
  if (/INCOME_ACCOUNTING_POSTING_CONFLICT/i.test(message)) {
    throw new AppError(409, message, 'INCOME_ACCOUNTING_POSTING_CONFLICT');
  }
  throw new AppError(502, message, 'INCOME_ACCOUNTING_POSTING_RPC_FAILED');
}

function asPostedResult(
  row: PostIncomeDocumentRpcRow,
  signature: string,
): PostIncomeDocumentToAccountingResult {
  const entryId = row.accounting_entry_id ? String(row.accounting_entry_id) : null;
  const linkId = row.accounting_entry_link_id ? String(row.accounting_entry_link_id) : null;
  const ids = Array.isArray(row.accounting_entry_ids)
    ? row.accounting_entry_ids.map((id) => String(id)).filter(Boolean)
    : entryId
      ? [entryId]
      : [];
  return {
    requires_posting: true,
    accounting_posting_status: 'posted',
    accounting_entry_id: entryId,
    accounting_entry_link_id: linkId,
    accounting_posting_signature: row.accounting_posting_signature
      ? String(row.accounting_posting_signature)
      : signature,
    accounting_entry_ids: ids,
    replay: Boolean(row.replay),
  };
}

async function postRequiredEntries(
  ctx: RequestContext,
  input: PostIncomeDocumentToAccountingInput,
  plan: IncomeAccountingPostingPlan,
): Promise<PostIncomeDocumentToAccountingResult> {
  const spec = plan.entries[0];
  if (!spec) {
    throw badRequest('Cannot post to Accounting Base without a posting plan');
  }
  const amount = extractIncomeDocumentPostingAmount(
    input.document_type,
    input.totals_snapshot_json,
    input.lines_snapshot_json,
  );
  if (amount <= 0) {
    throw badRequest('Cannot post to Accounting Base without a positive amount');
  }

  const description = [
    `Income ${input.document_type}`,
    input.document_number,
    spec.description_suffix,
    input.description_note?.trim() || null,
  ]
    .filter(Boolean)
    .join(' — ');
  const signature = buildAccountingPostingSignature(input.income_document_id);
  const year = input.issue_date.slice(0, 4);

  const { data, error } = await supabaseAdmin.rpc(ACCOUNTING_BASE_POST_INCOME_DOCUMENT_RPC, {
    p_organization_id: input.organization_id,
    p_income_document_id: input.income_document_id,
    p_created_by: ctx.user.id,
    p_entry_type: spec.entry_type,
    p_direction: spec.direction,
    p_description: description,
    p_amount: amount,
    p_currency: input.currency,
    p_source_type: spec.source_type,
    p_client_id: input.client_id,
    p_issue_date: input.issue_date,
    p_period_label: year,
    p_period_start: `${year}-01-01`,
    p_period_end: `${year}-12-31`,
    p_signature: signature,
  });
  if (error) mapPostIncomeDocumentError(error);

  const row = (data ?? {}) as PostIncomeDocumentRpcRow;
  const result = asPostedResult(row, signature);
  if (!result.accounting_entry_id) {
    throw new AppError(502, 'Accounting Base posting RPC missing entry id', 'INCOME_ACCOUNTING_POSTING_RPC_INVALID');
  }

  const periodId = row.accounting_period_id ? String(row.accounting_period_id) : '';
  if (periodId) {
    await forSystemRecomputeDerivedSummaries(ctx, input.organization_id, { period_id: periodId });
  }

  return result;
}

/**
 * Posts (or skips) Accounting Base entries for an issued income document.
 * Idempotent per income_document_id via document lock + income_document:% source recovery + RPC replay.
 */
export async function postIncomeDocumentToAccountingBase(
  ctx: RequestContext,
  input: PostIncomeDocumentToAccountingInput,
): Promise<PostIncomeDocumentToAccountingResult> {
  const plan = resolveIncomeAccountingPostingPlan(input.document_type);

  if (!plan.requires_posting) {
    return {
      requires_posting: false,
      accounting_posting_status: 'not_required',
      accounting_entry_id: null,
      accounting_entry_link_id: null,
      accounting_posting_signature: null,
      accounting_entry_ids: [],
    };
  }

  return postRequiredEntries(ctx, input, plan);
}
