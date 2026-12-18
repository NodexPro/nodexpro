/**
 * Document card commands. Metadata write only — not payment settlement.
 * amount_total remains document-face metadata, not Accounting Base payment_status.
 */
import type { RequestContext } from '../../shared/context.js';
import { badRequest } from '../../shared/errors.js';
import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import * as documentsService from './documents.service.js';
import { getDocumentCardData, type DocumentCardData } from './document-card.service.js';
import {
  beginDocumentDirectUpload,
  completeDocumentDirectUpload,
} from './document-direct-upload.service.js';
import { DOCUMENT_PROCESSING_MAX_ATTEMPTS } from './document-direct-upload.pure.js';
import { restoreDocumentVersion } from './document-versions.service.js';

export type UpdateDocumentCommandBody = Partial<{
  title: string;
  document_type_code: string;
  document_date: string | null;
  amount_total: number | null;
  currency: string | null;
}>;

function pickUpdateDocumentBody(body: Record<string, unknown>): UpdateDocumentCommandBody {
  const out: UpdateDocumentCommandBody = {};
  if (body.title !== undefined) out.title = body.title === null ? '' : String(body.title);
  if (typeof body.document_type_code === 'string') out.document_type_code = body.document_type_code;
  if (body.document_date !== undefined) {
    out.document_date = body.document_date === null ? null : String(body.document_date);
  }
  if (body.amount_total !== undefined) {
    if (body.amount_total === null) out.amount_total = null;
    else if (typeof body.amount_total === 'number' && Number.isFinite(body.amount_total)) {
      out.amount_total = body.amount_total;
    }
  }
  if (body.currency !== undefined) out.currency = body.currency === null ? null : String(body.currency);
  return out;
}

export async function executeUpdateDocumentCommand(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  body: Record<string, unknown>,
): Promise<DocumentCardData> {
  await documentsService.updateDocument(ctx, orgId, documentId, pickUpdateDocumentBody(body));
  return getDocumentCardData(ctx, orgId, documentId);
}

export async function executeBeginDocumentDirectUploadCommand(
  ctx: RequestContext,
  orgId: string,
  body: Record<string, unknown>,
) {
  return beginDocumentDirectUpload(ctx, orgId, {
    file_name: typeof body.file_name === 'string' ? body.file_name : '',
    mime_type: typeof body.mime_type === 'string' ? body.mime_type : null,
    file_size: typeof body.file_size === 'number' ? body.file_size : Number(body.file_size),
    primary_client_id: typeof body.primary_client_id === 'string' ? body.primary_client_id : null,
    title: typeof body.title === 'string' ? body.title : null,
    document_type_code: typeof body.document_type_code === 'string' ? body.document_type_code : 'other',
    document_id: typeof body.document_id === 'string' ? body.document_id : null,
  });
}

export async function executeCompleteDocumentDirectUploadCommand(
  ctx: RequestContext,
  orgId: string,
  body: Record<string, unknown>,
) {
  return completeDocumentDirectUpload(ctx, orgId, {
    upload_session_id: typeof body.upload_session_id === 'string' ? body.upload_session_id : '',
    storage_key: typeof body.storage_key === 'string' ? body.storage_key : null,
  });
}

export async function executeRestoreDocumentVersionCommand(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  body: Record<string, unknown>,
): Promise<DocumentCardData> {
  const versionId = typeof body.version_id === 'string' ? body.version_id.trim() : '';
  if (!versionId) throw badRequest('version_id is required');
  await restoreDocumentVersion(ctx, orgId, documentId, versionId);
  return getDocumentCardData(ctx, orgId, documentId);
}

export async function executeRequeueDeadDocumentUploadCommand(
  ctx: RequestContext,
  orgId: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; requeued: boolean; code?: string; upload_session_id: string }> {
  const uploadSessionId = typeof body.upload_session_id === 'string' ? body.upload_session_id.trim() : '';
  if (!uploadSessionId) throw badRequest('upload_session_id is required');
  const { data, error } = await supabaseAdmin.rpc('document_upload_session_requeue_dead', {
    p_id: uploadSessionId,
    p_organization_id: orgId,
    p_max_attempts: DOCUMENT_PROCESSING_MAX_ATTEMPTS,
  });
  if (error) throw error;
  const row = (data ?? {}) as { ok?: boolean; requeued?: boolean; code?: string };
  if (row.requeued) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'documents',
      entityType: 'document_upload_session',
      entityId: uploadSessionId,
      action: AUDIT_ACTIONS.DOCUMENT_PROCESSING_REQUEUED,
      payload: { upload_session_id: uploadSessionId, previous: row },
    });
  }
  return {
    ok: row.ok === true,
    requeued: row.requeued === true,
    code: row.code,
    upload_session_id: uploadSessionId,
  };
}
