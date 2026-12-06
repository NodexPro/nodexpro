import { supabaseAdmin } from '../../db/client.js';
import { forbidden, badRequest } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { assertDocumentClientAccess } from './document-client-access.js';
import { assertFileAssetDownloadable } from '../../shared/document-download-guard.js';
import { enqueueSmartArchiveExtractJob } from './smart-archive-index.service.js';

const BUCKET = 'document-files';
const SIGNED_URL_EXPIRES_SEC = 60;

let bucketEnsured = false;
async function ensureBucket(): Promise<void> {
  if (bucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
  if (error && !error.message?.toLowerCase().includes('already exists')) {
    console.warn('[document-versions] Could not create bucket:', error.message);
  }
  bucketEnsured = true;
}

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}
function assertPermission(ctx: RequestContext, permission: string): void {
  if (!ctx.membership?.permissions?.includes(permission)) throw forbidden('Insufficient permission');
}

export async function listVersions(ctx: RequestContext, orgId: string, documentId: string) {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:read');

  const { data: doc } = await supabaseAdmin
    .from('documents')
    .select('id, primary_client_id')
    .eq('id', documentId)
    .eq('organization_id', orgId)
    .single();
  if (!doc) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);

  const { data } = await supabaseAdmin
    .from('document_versions')
    .select('id, version_number, original_file_name, mime_type, file_size, upload_source, created_by, created_at, is_current')
    .eq('document_id', documentId)
    .eq('organization_id', orgId)
    .order('version_number', { ascending: false });
  return data ?? [];
}

export async function getDocumentOpenUrl(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  versionId?: string
): Promise<{ url: string }> {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:read');

  const { data: doc } = await supabaseAdmin
    .from('documents')
    .select('id, sensitivity_level, current_version_id, primary_client_id')
    .eq('id', documentId)
    .eq('organization_id', orgId)
    .single();
  if (!doc) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);

  const canViewSensitive = ctx.membership?.permissions?.includes('documents:view_sensitive');
  if (!canViewSensitive && ['sensitive', 'restricted'].includes(doc.sensitivity_level)) {
    throw forbidden('Cannot view sensitive document');
  }

  let versionRow: { id: string; file_asset_id: string } | null = null;
  if (versionId) {
    const { data: v } = await supabaseAdmin
      .from('document_versions')
      .select('id, file_asset_id')
      .eq('id', versionId)
      .eq('document_id', documentId)
      .eq('organization_id', orgId)
      .single();
    if (!v) throw forbidden('Version not found');
    versionRow = v as { id: string; file_asset_id: string };
  } else {
    const versionIdToUse = doc.current_version_id;
    if (!versionIdToUse) throw badRequest('Document has no current version');
    const { data: v } = await supabaseAdmin
      .from('document_versions')
      .select('id, file_asset_id')
      .eq('id', versionIdToUse)
      .eq('organization_id', orgId)
      .single();
    if (!v) throw forbidden('Current version not found');
    versionRow = v as { id: string; file_asset_id: string };
  }

  const { data: fileAsset } = await supabaseAdmin
    .from('file_assets')
    .select('id, storage_key, organization_id, scan_status')
    .eq('id', versionRow.file_asset_id)
    .single();
  if (!fileAsset || fileAsset.organization_id !== orgId) throw forbidden('File not found');
  assertFileAssetDownloadable((fileAsset as { scan_status?: string | null }).scan_status);

  await ensureBucket();
  const { data: signed, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(fileAsset.storage_key, SIGNED_URL_EXPIRES_SEC);
  if (error || !signed?.signedUrl) {
    const msg = error?.message ?? 'Unknown storage error';
    console.error('[getDocumentOpenUrl] storage error:', { storage_key: fileAsset.storage_key, error: msg });
    if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('object not found')) {
      throw new Error('File not found in storage.');
    }
    throw new Error(`Failed to create secure download URL: ${msg}`);
  }

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document_version',
    entityId: versionRow.id,
    action: doc.sensitivity_level === 'sensitive' || doc.sensitivity_level === 'restricted' ? AUDIT_ACTIONS.DOCUMENT_SENSITIVE_VIEWED : AUDIT_ACTIONS.DOCUMENT_VERSION_VIEWED,
    payload: { document_id: documentId },
  });

  return { url: signed.signedUrl };
}

export async function restoreDocumentVersion(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  versionId: string,
) {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:write');
  const { data: doc } = await supabaseAdmin
    .from('documents')
    .select('id, is_archived, primary_client_id, current_version_id')
    .eq('id', documentId)
    .eq('organization_id', orgId)
    .single();
  if (!doc) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);
  if ((doc as { is_archived?: boolean }).is_archived) throw badRequest('Cannot restore a version of an archived document');
  const { data: version } = await supabaseAdmin
    .from('document_versions')
    .select('id, version_number, is_current, file_asset_id')
    .eq('id', versionId)
    .eq('document_id', documentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!version) throw forbidden('Version not found');
  if ((version as { is_current?: boolean }).is_current && (doc as { current_version_id?: string | null }).current_version_id === versionId) {
    return version;
  }
  await supabaseAdmin
    .from('document_versions')
    .update({ is_current: false })
    .eq('document_id', documentId)
    .eq('organization_id', orgId);
  await supabaseAdmin
    .from('document_versions')
    .update({ is_current: true })
    .eq('id', versionId)
    .eq('document_id', documentId)
    .eq('organization_id', orgId);
  await supabaseAdmin
    .from('documents')
    .update({ current_version_id: versionId })
    .eq('id', documentId)
    .eq('organization_id', orgId);
  await supabaseAdmin.from('document_activity_timeline').insert({
    organization_id: orgId,
    document_id: documentId,
    event_type: 'version_restored',
    source_module: 'documents',
    actor_user_id: ctx.user.id,
    payload_json: { version_id: versionId, version_number: (version as { version_number: number }).version_number },
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document_version',
    entityId: versionId,
    action: AUDIT_ACTIONS.DOCUMENT_VERSION_RESTORED,
    payload: { document_id: documentId, version_number: (version as { version_number: number }).version_number },
  });
  await enqueueSmartArchiveExtractJob({
    organizationId: orgId,
    sourceKind: 'hub',
    recordId: documentId,
    versionId: versionId,
    fileAssetId: (version as { file_asset_id?: string | null }).file_asset_id ?? null,
  }).catch(() => undefined);
  return version;
}
