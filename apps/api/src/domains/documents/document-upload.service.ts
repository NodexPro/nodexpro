import { supabaseAdmin } from '../../db/client.js';
import { forbidden, badRequest } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { requireGuardedUpload } from '../../shared/file-content-guard.js';
import { assertCanAccessClientFromContext } from '../client-operations/organization-client-access.js';
import { assertDocumentClientAccess } from './document-client-access.js';
import { assertSafeDocumentStorageKey, sha256Hex } from './document-direct-upload.pure.js';
import { applyOfficeStorageUsageDelta } from './document-storage-ledger.service.js';
import { enqueueSmartArchiveExtractJob } from './smart-archive-index.service.js';

const BUCKET = 'document-files';
const MAX_FILE_SIZE = 20 * 1024 * 1024;

let bucketEnsured = false;
async function ensureBucket(): Promise<void> {
  if (bucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
  if (error && !error.message?.toLowerCase().includes('already exists')) {
    console.warn('[document-upload] Could not create bucket:', error.message);
  }
  bucketEnsured = true;
}

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}
function assertPermission(ctx: RequestContext, permission: string): void {
  if (!ctx.membership?.permissions?.includes(permission)) throw forbidden('Insufficient permission');
}

export async function uploadDocument(
  ctx: RequestContext,
  orgId: string,
  body: {
    file_name: string;
    mime_type?: string | null;
    file_size?: number | null;
    file_base64: string;
    title?: string | null;
    document_type_code?: string;
    primary_client_id?: string | null;
  }
) {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:write');
  const uploadClientId = String(body.primary_client_id ?? '').trim();
  if (uploadClientId) await assertCanAccessClientFromContext(ctx, uploadClientId);

  if (!body.file_name?.trim()) throw badRequest('file_name is required');
  const buf = Buffer.from(body.file_base64 ?? '', 'base64');
  const guarded = await requireGuardedUpload({
    buf,
    fileName: body.file_name,
    claimedMime: body.mime_type,
    maxBytes: MAX_FILE_SIZE,
  });
  const fileName = guarded.fileName;
  const mimeType = guarded.mime;
  const fileSize = buf.length;

  await ensureBucket();
  const storageKey = `${orgId}/documents/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { error: uploadError } = await supabaseAdmin.storage.from(BUCKET).upload(storageKey, buf, {
    contentType: mimeType,
    upsert: false,
  });
  if (uploadError) throw new Error('Failed to upload file to storage');

  const { data: fileAsset, error: fileError } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_key: storageKey,
      file_name: fileName,
      mime_type: mimeType,
      file_size: fileSize,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      storage_bucket: BUCKET,
      scan_status: guarded.scanStatus,
    })
    .select('id')
    .single();
  if (fileError || !fileAsset) throw new Error('Failed to create file asset');

  const { data: doc, error: docError } = await supabaseAdmin
    .from('documents')
    .insert({
      organization_id: orgId,
      title: body.title ?? fileName,
      document_type_code: body.document_type_code ?? 'other',
      primary_client_id: body.primary_client_id ?? null,
      lifecycle_state: 'uploaded',
      status: 'active',
      source_type: 'manual',
      created_by: ctx.user.id,
    })
    .select()
    .single();
  if (docError || !doc) throw new Error('Failed to create document');

  const { data: version, error: versionError } = await supabaseAdmin
    .from('document_versions')
    .insert({
      organization_id: orgId,
      document_id: doc.id,
      version_number: 1,
      file_asset_id: fileAsset.id,
      original_file_name: fileName,
      mime_type: mimeType,
      file_size: fileSize,
      checksum: sha256Hex(buf),
      upload_source: 'manual',
      created_by: ctx.user.id,
      is_current: true,
    })
    .select()
    .single();
  if (versionError || !version) throw new Error('Failed to create document version');

  await supabaseAdmin.from('documents').update({ current_version_id: version.id }).eq('id', doc.id).eq('organization_id', orgId);

  await supabaseAdmin.from('document_status_history').insert({
    organization_id: orgId,
    document_id: doc.id,
    to_status: 'active',
    changed_by: ctx.user.id,
    source_type: 'system',
  });

  await supabaseAdmin.from('document_activity_timeline').insert({
    organization_id: orgId,
    document_id: doc.id,
    event_type: 'uploaded',
    source_module: 'documents',
    actor_user_id: ctx.user.id,
    payload_json: { version_id: version.id, file_name: fileName },
  });

  const searchText = [fileName, body.title, doc.document_type_code].filter(Boolean).join(' ');
  const normalized = searchText.toLowerCase().replace(/\s+/g, ' ').trim();
  await supabaseAdmin.from('document_search_index').upsert(
    {
      organization_id: orgId,
      document_id: doc.id,
      search_text: searchText,
      normalized_search_text: normalized,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,document_id' }
  );

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document',
    entityId: doc.id,
    action: AUDIT_ACTIONS.DOCUMENT_CREATED,
    payload: { version_id: version.id },
  });
  await applyOfficeStorageUsageDelta(orgId, {
    usedBytes: fileSize,
    documentCount: 1,
    versionBytes: fileSize,
  }).catch(() => undefined);
  await enqueueSmartArchiveExtractJob({
    organizationId: orgId,
    sourceKind: 'hub',
    recordId: doc.id,
    versionId: version.id,
    fileAssetId: version.file_asset_id ?? undefined,
  }).catch(() => undefined);

  return { document: doc, version };
}

export async function uploadNewVersion(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  body: { file_name: string; mime_type?: string | null; file_size?: number | null; file_base64: string }
) {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:write');

  const { data: doc } = await supabaseAdmin.from('documents').select('id, current_version_id, is_archived, primary_client_id').eq('id', documentId).eq('organization_id', orgId).single();
  if (!doc) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);
  if ((doc as { is_archived?: boolean }).is_archived) throw badRequest('Cannot add version to archived document');

  if (!body.file_name?.trim()) throw badRequest('file_name is required');
  const buf = Buffer.from(body.file_base64 ?? '', 'base64');
  const guarded = await requireGuardedUpload({
    buf,
    fileName: body.file_name,
    claimedMime: body.mime_type,
    maxBytes: MAX_FILE_SIZE,
  });
  const fileName = guarded.fileName;
  const mimeType = guarded.mime;
  const fileSize = buf.length;

  await ensureBucket();
  const storageKey = `${orgId}/documents/${documentId}/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { error: uploadError } = await supabaseAdmin.storage.from(BUCKET).upload(storageKey, buf, {
    contentType: mimeType,
    upsert: false,
  });
  if (uploadError) throw new Error('Failed to upload file to storage');

  const { data: fileAsset, error: fileError } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_key: storageKey,
      file_name: fileName,
      mime_type: mimeType,
      file_size: fileSize,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      storage_bucket: BUCKET,
      scan_status: guarded.scanStatus,
    })
    .select('id')
    .single();
  if (fileError || !fileAsset) throw new Error('Failed to create file asset');

  const { data: prevVersions } = await supabaseAdmin
    .from('document_versions')
    .select('version_number')
    .eq('document_id', documentId)
    .order('version_number', { ascending: false })
    .limit(1);
  const nextVersion = prevVersions?.length ? ((prevVersions[0] as { version_number: number }).version_number + 1) : 1;

  await supabaseAdmin
    .from('document_versions')
    .update({ is_current: false })
    .eq('document_id', documentId)
    .eq('organization_id', orgId);

  const { data: version, error: versionError } = await supabaseAdmin
    .from('document_versions')
    .insert({
      organization_id: orgId,
      document_id: documentId,
      version_number: nextVersion,
      file_asset_id: fileAsset.id,
      original_file_name: fileName,
      mime_type: mimeType,
      file_size: fileSize,
      checksum: sha256Hex(buf),
      upload_source: 'manual',
      created_by: ctx.user.id,
      is_current: true,
    })
    .select()
    .single();
  if (versionError || !version) throw new Error('Failed to create document version');

  await supabaseAdmin.from('documents').update({ current_version_id: version.id }).eq('id', documentId).eq('organization_id', orgId);

  await supabaseAdmin.from('document_activity_timeline').insert({
    organization_id: orgId,
    document_id: documentId,
    event_type: 'version_added',
    source_module: 'documents',
    actor_user_id: ctx.user.id,
    payload_json: { version_id: version.id, version_number: nextVersion, file_name: fileName },
  });

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document_version',
    entityId: version.id,
    action: AUDIT_ACTIONS.DOCUMENT_VERSION_UPLOADED,
    payload: { document_id: documentId, version_number: nextVersion },
  });
  await applyOfficeStorageUsageDelta(orgId, {
    usedBytes: fileSize,
    versionBytes: fileSize,
  }).catch(() => undefined);

  return version;
}

export type StoredDocumentObjectInput = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  checksum: string;
  scanStatus: string;
  title?: string | null;
  documentTypeCode?: string;
  primaryClientId?: string | null;
  uploadSessionId?: string | null;
};

export async function commitDocumentFromStoredObject(
  ctx: RequestContext,
  orgId: string,
  input: StoredDocumentObjectInput,
): Promise<{ document: { id: string }; version: { id: string }; file_asset_id: string }> {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:write');
  const keyGuard = assertSafeDocumentStorageKey({
    organizationId: orgId,
    storageKey: input.storageKey,
  });
  if (!keyGuard.ok) throw badRequest(keyGuard.reason);
  const { data: fileAsset, error: fileError } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_key: input.storageKey,
      file_name: input.fileName,
      mime_type: input.mimeType,
      file_size: input.fileSize,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      storage_bucket: BUCKET,
      scan_status: input.scanStatus,
    })
    .select('id')
    .single();
  if (fileError || !fileAsset) throw new Error('Failed to create file asset');

  const { data: doc, error: docError } = await supabaseAdmin
    .from('documents')
    .insert({
      organization_id: orgId,
      title: input.title ?? input.fileName,
      document_type_code: input.documentTypeCode ?? 'other',
      primary_client_id: input.primaryClientId ?? null,
      lifecycle_state: 'uploaded',
      status: 'active',
      source_type: 'manual',
      created_by: ctx.user.id,
    })
    .select()
    .single();
  if (docError || !doc) throw new Error('Failed to create document');

  const { data: version, error: versionError } = await supabaseAdmin
    .from('document_versions')
    .insert({
      organization_id: orgId,
      document_id: doc.id,
      version_number: 1,
      file_asset_id: fileAsset.id,
      original_file_name: input.fileName,
      mime_type: input.mimeType,
      file_size: input.fileSize,
      checksum: input.checksum,
      upload_source: 'manual',
      created_by: ctx.user.id,
      is_current: true,
      ...(input.uploadSessionId ? { upload_session_id: input.uploadSessionId } : {}),
    })
    .select()
    .single();
  if (versionError || !version) throw new Error('Failed to create document version');

  await supabaseAdmin.from('documents').update({ current_version_id: version.id }).eq('id', doc.id).eq('organization_id', orgId);
  await supabaseAdmin.from('document_status_history').insert({
    organization_id: orgId,
    document_id: doc.id,
    to_status: 'active',
    changed_by: ctx.user.id,
    source_type: 'system',
  });
  await supabaseAdmin.from('document_activity_timeline').insert({
    organization_id: orgId,
    document_id: doc.id,
    event_type: 'uploaded',
    source_module: 'documents',
    actor_user_id: ctx.user.id,
    payload_json: { version_id: version.id, file_name: input.fileName },
  });
  const searchText = [input.fileName, input.title, doc.document_type_code].filter(Boolean).join(' ');
  const normalized = searchText.toLowerCase().replace(/\s+/g, ' ').trim();
  await supabaseAdmin.from('document_search_index').upsert(
    {
      organization_id: orgId,
      document_id: doc.id,
      search_text: searchText,
      normalized_search_text: normalized,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,document_id' },
  );
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document',
    entityId: doc.id,
    action: AUDIT_ACTIONS.DOCUMENT_CREATED,
    payload: { version_id: version.id },
  });
  await enqueueSmartArchiveExtractJob({
    organizationId: orgId,
    sourceKind: 'hub',
    recordId: doc.id,
    versionId: version.id,
    fileAssetId: fileAsset.id as string,
  }).catch(() => undefined);
  return { document: doc, version, file_asset_id: fileAsset.id as string };
}

export async function commitNewVersionFromStoredObject(
  ctx: RequestContext,
  orgId: string,
  documentId: string,
  input: StoredDocumentObjectInput,
): Promise<{ id: string; file_asset_id: string }> {
  assertOrg(ctx, orgId);
  assertPermission(ctx, 'documents:write');
  const { data: doc } = await supabaseAdmin
    .from('documents')
    .select('id, is_archived, primary_client_id')
    .eq('id', documentId)
    .eq('organization_id', orgId)
    .single();
  if (!doc) throw forbidden('Document not found');
  await assertDocumentClientAccess(ctx, (doc as { primary_client_id?: string | null }).primary_client_id);
  if ((doc as { is_archived?: boolean }).is_archived) throw badRequest('Cannot add version to archived document');
  const keyGuard = assertSafeDocumentStorageKey({
    organizationId: orgId,
    storageKey: input.storageKey,
  });
  if (!keyGuard.ok) throw badRequest(keyGuard.reason);

  const { data: fileAsset, error: fileError } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_key: input.storageKey,
      file_name: input.fileName,
      mime_type: input.mimeType,
      file_size: input.fileSize,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      storage_bucket: BUCKET,
      scan_status: input.scanStatus,
    })
    .select('id')
    .single();
  if (fileError || !fileAsset) throw new Error('Failed to create file asset');

  const { data: prevVersions } = await supabaseAdmin
    .from('document_versions')
    .select('version_number')
    .eq('document_id', documentId)
    .eq('organization_id', orgId)
    .order('version_number', { ascending: false })
    .limit(1);
  const nextVersion = prevVersions?.length ? ((prevVersions[0] as { version_number: number }).version_number + 1) : 1;
  await supabaseAdmin
    .from('document_versions')
    .update({ is_current: false })
    .eq('document_id', documentId)
    .eq('organization_id', orgId);
  const { data: version, error: versionError } = await supabaseAdmin
    .from('document_versions')
    .insert({
      organization_id: orgId,
      document_id: documentId,
      version_number: nextVersion,
      file_asset_id: fileAsset.id,
      original_file_name: input.fileName,
      mime_type: input.mimeType,
      file_size: input.fileSize,
      checksum: input.checksum,
      upload_source: 'manual',
      created_by: ctx.user.id,
      is_current: true,
      ...(input.uploadSessionId ? { upload_session_id: input.uploadSessionId } : {}),
    })
    .select()
    .single();
  if (versionError || !version) throw new Error('Failed to create document version');
  await supabaseAdmin.from('documents').update({ current_version_id: version.id }).eq('id', documentId).eq('organization_id', orgId);
  await supabaseAdmin.from('document_activity_timeline').insert({
    organization_id: orgId,
    document_id: documentId,
    event_type: 'version_added',
    source_module: 'documents',
    actor_user_id: ctx.user.id,
    payload_json: { version_id: version.id, version_number: nextVersion, file_name: input.fileName },
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'document_version',
    entityId: version.id,
    action: AUDIT_ACTIONS.DOCUMENT_VERSION_UPLOADED,
    payload: { document_id: documentId, version_number: nextVersion },
  });
  await enqueueSmartArchiveExtractJob({
    organizationId: orgId,
    sourceKind: 'hub',
    recordId: documentId,
    versionId: version.id as string,
    fileAssetId: fileAsset.id as string,
  }).catch(() => undefined);
  return { id: version.id as string, file_asset_id: fileAsset.id as string };
}
