import { supabaseAdmin } from '../../db/client.js';
import { forbidden } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { assertDocumentClientAccess } from '../documents/document-client-access.js';
import { assertFileAssetDownloadable } from '../../shared/document-download-guard.js';

const BUCKET = 'document-files';

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}

function assertDocumentsRead(ctx: RequestContext): void {
  if (!ctx.membership?.permissions?.includes('documents:read')) throw forbidden('Insufficient permission');
}

export async function getDriveDocumentBytes(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
): Promise<{ bytes: Buffer; file_name: string; mime_type: string; byte_size: number }> {
  assertOrg(ctx, orgId);
  assertDocumentsRead(ctx);

  const { data: doc } = await supabaseAdmin
    .from('documents')
    .select('id, sensitivity_level, current_version_id, primary_client_id, is_archived')
    .eq('id', documentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!doc || (doc as { is_archived?: boolean }).is_archived) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);

  const canViewSensitive = ctx.membership?.permissions?.includes('documents:view_sensitive') === true;
  if (!canViewSensitive && ['sensitive', 'restricted'].includes(String((doc as { sensitivity_level?: string }).sensitivity_level))) {
    throw forbidden('Cannot view sensitive document');
  }

  const versionId = (doc as { current_version_id?: string | null }).current_version_id;
  if (!versionId) throw forbidden('Document not found');

  const { data: version } = await supabaseAdmin
    .from('document_versions')
    .select('id, file_asset_id, original_file_name, mime_type, file_size')
    .eq('id', versionId)
    .eq('document_id', documentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!version) throw forbidden('Document not found');

  const { data: fileAsset } = await supabaseAdmin
    .from('file_assets')
    .select('id, storage_key, organization_id, scan_status, file_name, mime_type, file_size')
    .eq('id', (version as { file_asset_id: string }).file_asset_id)
    .maybeSingle();
  if (!fileAsset || (fileAsset as { organization_id: string }).organization_id !== orgId) {
    throw forbidden('File not found');
  }
  assertFileAssetDownloadable((fileAsset as { scan_status?: string | null }).scan_status);

  const downloaded = await supabaseAdmin.storage
    .from(BUCKET)
    .download((fileAsset as { storage_key: string }).storage_key);
  if (downloaded.error || !downloaded.data) throw forbidden('File not found');

  const bytes = Buffer.from(await downloaded.data.arrayBuffer());
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document',
    entityId: documentId,
    action:
      (doc as { sensitivity_level?: string }).sensitivity_level === 'sensitive' ||
      (doc as { sensitivity_level?: string }).sensitivity_level === 'restricted'
        ? AUDIT_ACTIONS.DOCUMENT_SENSITIVE_VIEWED
        : AUDIT_ACTIONS.DOCUMENT_VIEWED,
    payload: { source: 'nodexpro_drive' },
  });

  return {
    bytes,
    file_name:
      (version as { original_file_name?: string | null }).original_file_name ||
      (fileAsset as { file_name?: string | null }).file_name ||
      'document',
    mime_type:
      (version as { mime_type?: string | null }).mime_type ||
      (fileAsset as { mime_type?: string | null }).mime_type ||
      'application/octet-stream',
    byte_size: bytes.length,
  };
}
