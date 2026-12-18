/**
 * Lease-based idempotency for issue_income_document.
 */

import { supabaseAdmin } from '../../db/client.js';
import { badRequest, conflict } from '../../shared/errors.js';
import { INCOME_COMMAND_ISSUE_DOCUMENT } from './income.types.js';

export type IncomeIssueIdempotencyLease =
  | { kind: 'fresh'; leaseRowId: string }
  | { kind: 'replay'; incomeDocumentId: string };

export async function findIssuedIncomeDocumentIdBySourceDraft(
  organizationId: string,
  sourceDraftId: string,
): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('income_documents')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('source_draft_id', sourceDraftId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return String((data as { id: string }).id);
}

function normalizeIdempotencyKey(raw: unknown): string | null {
  if (raw == null) return null;
  const k = String(raw).trim();
  if (!k) return null;
  if (k.length > 256) throw badRequest('idempotency_key too long', 'idempotency_key_too_long');
  return k;
}

export function parseIssueIdempotencyKey(body: Record<string, unknown>): string | null {
  return normalizeIdempotencyKey(body.idempotency_key);
}

export function canonicalIssueIncomeDocumentKey(draftId: string): string {
  return `issue_income_document:${draftId}`;
}

export async function beginIncomeIssueIdempotency(args: {
  organizationId: string;
  idempotencyKey: string;
  sourceDraftId: string;
}): Promise<IncomeIssueIdempotencyLease> {
  const { organizationId, idempotencyKey, sourceDraftId } = args;
  const insertResp = await supabaseAdmin
    .from('income_command_idempotency')
    .insert({
      organization_id: organizationId,
      idempotency_key: idempotencyKey,
      command_type: INCOME_COMMAND_ISSUE_DOCUMENT,
      source_draft_id: sourceDraftId,
    })
    .select('id')
    .maybeSingle();

  if (!insertResp.error && insertResp.data?.id) {
    return { kind: 'fresh', leaseRowId: String(insertResp.data.id) };
  }

  const code = (insertResp.error as { code?: string } | undefined)?.code;
  if (code !== '23505') {
    if (insertResp.error) throw insertResp.error;
    throw badRequest('Idempotency insert failed', 'idempotency_insert_failed');
  }

  const { data: existing, error: selErr } = await supabaseAdmin
    .from('income_command_idempotency')
    .select('id, command_type, completed_at, income_document_id, source_draft_id')
    .eq('organization_id', organizationId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (selErr) throw selErr;

  const row = existing as {
    id: string;
    command_type: string;
    completed_at: string | null;
    income_document_id: string | null;
    source_draft_id: string | null;
  } | null;
  if (!row) throw insertResp.error ?? badRequest('Idempotency conflict', 'idempotency_conflict');

  if (row.command_type !== INCOME_COMMAND_ISSUE_DOCUMENT) {
    throw badRequest(
      'idempotency_key was already used for a different command',
      'idempotency_key_mismatch',
    );
  }
  if (row.source_draft_id && String(row.source_draft_id) !== sourceDraftId) {
    throw badRequest(
      'idempotency_key was already used for a different command',
      'idempotency_key_mismatch',
    );
  }

  const issuedDocumentId = row.income_document_id
    ? String(row.income_document_id)
    : await findIssuedIncomeDocumentIdBySourceDraft(organizationId, sourceDraftId);

  if (issuedDocumentId) {
    if (!row.completed_at) {
      await completeIncomeIssueIdempotency({
        leaseRowId: String(row.id),
        incomeDocumentId: issuedDocumentId,
        sourceDraftId,
      });
    }
    return { kind: 'replay', incomeDocumentId: issuedDocumentId };
  }

  throw conflict('Duplicate idempotency request in flight', 'idempotency_in_flight');
}

export async function completeIncomeIssueIdempotency(args: {
  leaseRowId: string;
  incomeDocumentId: string;
  sourceDraftId: string;
}): Promise<void> {
  const { error } = await supabaseAdmin
    .from('income_command_idempotency')
    .update({
      completed_at: new Date().toISOString(),
      income_document_id: args.incomeDocumentId,
      source_draft_id: args.sourceDraftId,
    })
    .eq('id', args.leaseRowId);
  if (error) throw error;
}

export async function abortIncomeIssueIdempotency(leaseRowId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('income_command_idempotency')
    .delete()
    .eq('id', leaseRowId);
  if (error) throw error;
}
