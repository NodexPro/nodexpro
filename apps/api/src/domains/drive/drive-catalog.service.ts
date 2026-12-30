import { supabaseAdmin } from '../../db/client.js';
import { forbidden } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { documentClientAllowList } from '../documents/document-client-access.js';
import { documentClientAccessible } from '../documents/document-client-access.pure.js';
import {
  driveItemCursor,
  driveRelativePath,
  type DriveCatalogDelta,
  type DriveCatalogItem,
} from './drive-catalog.pure.js';

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}

function assertDocumentsRead(ctx: RequestContext): void {
  if (!ctx.membership?.permissions?.includes('documents:read')) throw forbidden('Insufficient permission');
}

type CatalogRow = {
  id: string;
  title: string | null;
  document_code: string | null;
  primary_client_id: string | null;
  sensitivity_level: string;
  updated_at: string;
  current_version_id: string | null;
};

type VersionRow = {
  id: string;
  document_id: string;
  original_file_name: string | null;
  file_size: number | null;
  created_at: string;
};

export async function getDriveCatalogAggregate(
  ctx: RequestContext,
  orgId: string,
  sinceCursor: string | null,
): Promise<{
  catalog: DriveCatalogDelta;
  allowed_operations: string[];
  denied_operations: string[];
}> {
  assertOrg(ctx, orgId);
  assertDocumentsRead(ctx);

  const allowList = await documentClientAllowList(ctx);
  const canViewSensitive = ctx.membership?.permissions?.includes('documents:view_sensitive') === true;

  const { data: docs, error } = await supabaseAdmin
    .from('documents')
    .select('id, title, document_code, primary_client_id, sensitivity_level, updated_at, current_version_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false);
  if (error) throw new Error('Failed to load Drive catalog');

  const visible = ((docs ?? []) as CatalogRow[]).filter((row) => {
    if (!documentClientAccessible(allowList, row.primary_client_id)) return false;
    if (!canViewSensitive && (row.sensitivity_level === 'sensitive' || row.sensitivity_level === 'restricted')) {
      return false;
    }
    return Boolean(row.current_version_id);
  });

  const versionIds = visible.map((row) => row.current_version_id).filter((id): id is string => Boolean(id));
  const versionsById = new Map<string, VersionRow>();
  if (versionIds.length) {
    const { data: versions, error: versionError } = await supabaseAdmin
      .from('document_versions')
      .select('id, document_id, original_file_name, file_size, created_at')
      .eq('organization_id', orgId)
      .in('id', versionIds);
    if (versionError) throw new Error('Failed to load Drive catalog versions');
    for (const row of (versions ?? []) as VersionRow[]) versionsById.set(row.id, row);
  }

  const clientIds = [...new Set(visible.map((row) => row.primary_client_id).filter((id): id is string => Boolean(id)))];
  const clientNames = new Map<string, string>();
  if (clientIds.length) {
    const { data: clients } = await supabaseAdmin
      .from('clients')
      .select('id, display_name')
      .eq('organization_id', orgId)
      .in('id', clientIds);
    for (const row of (clients ?? []) as Array<{ id: string; display_name: string | null }>) {
      if (row.display_name) clientNames.set(row.id, row.display_name);
    }
  }

  const items: DriveCatalogItem[] = [];
  for (const doc of visible) {
    const version = doc.current_version_id ? versionsById.get(doc.current_version_id) : null;
    if (!version) continue;
    const fileName =
      version.original_file_name ||
      doc.document_code ||
      doc.title ||
      `document-${doc.id.slice(0, 8)}`;
    items.push({
      document_id: doc.id,
      version_id: version.id,
      file_name: fileName,
      relative_path: driveRelativePath({
        client_display_name: doc.primary_client_id ? clientNames.get(doc.primary_client_id) ?? null : null,
        file_name: fileName,
        document_id: doc.id,
      }),
      byte_size: Number(version.file_size ?? 0),
      updated_at: version.created_at > doc.updated_at ? version.created_at : doc.updated_at,
    });
  }

  const currentIds = items.map((item) => item.document_id);
  const changed = sinceCursor
    ? items.filter((item) => driveItemCursor(item) > sinceCursor)
    : items;
  const latest = items.reduce((acc, item) => {
    const cursor = driveItemCursor(item);
    return cursor > acc ? cursor : acc;
  }, sinceCursor ?? '');

  return {
    catalog: {
      cursor: latest,
      changed,
      current_ids: currentIds,
    },
    allowed_operations: ['open', 'copy_out', 'print', 'attach', 'email'],
    denied_operations: ['delete', 'rename', 'move', 'create', 'mkdir', 'write', 'upload', 'edit'],
  };
}
