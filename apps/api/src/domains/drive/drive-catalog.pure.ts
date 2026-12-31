/**
 * NodexPro Drive — catalog merge, path safety, mutation deny, cache eviction.
 * Presentation/sync only. Document truth stays in the documents domain.
 */

export const DRIVE_DENIED_OPERATIONS = [
  'delete',
  'rename',
  'move',
  'create',
  'mkdir',
  'write',
  'upload',
  'edit',
] as const;

export type DriveDeniedOperation = (typeof DRIVE_DENIED_OPERATIONS)[number];

export type DriveCatalogItem = {
  document_id: string;
  version_id: string;
  relative_path: string;
  file_name: string;
  byte_size: number;
  updated_at: string;
};

export type DriveCatalogDelta = {
  cursor: string;
  changed: DriveCatalogItem[];
  current_ids: string[];
};

export type DriveHydratedFile = {
  document_id: string;
  byte_size: number;
  last_used_at: number;
  open: boolean;
};

export type DriveCachePolicy = {
  max_bytes: number;
  max_files: number;
  unused_ms: number;
};

/** Conservative defaults from local CFAPI PoC: on-demand hydrate, bounded cache. */
export const DRIVE_CACHE_POLICY: DriveCachePolicy = {
  max_bytes: 512 * 1024 * 1024,
  max_files: 64,
  unused_ms: 15 * 60 * 1000,
};

const WINDOWS_FORBIDDEN = /[<>:"|?*\\]/g;

export function isDriveMutationDenied(operation: string): boolean {
  return (DRIVE_DENIED_OPERATIONS as readonly string[]).includes(operation);
}

export function sanitizeDrivePathSegment(raw: string): string {
  const trimmed = String(raw ?? '').trim() || 'document';
  const cleaned = trimmed.replace(WINDOWS_FORBIDDEN, '_').replace(/\.+/g, '.').replace(/\s+/g, ' ');
  if (cleaned === '.' || cleaned === '..') return 'document';
  return cleaned.slice(0, 120);
}

export function driveRelativePath(input: {
  client_display_name?: string | null;
  file_name: string;
  document_id: string;
}): string {
  const file = sanitizeDrivePathSegment(input.file_name);
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  const unique = `${stem}.${sanitizeDrivePathSegment(input.document_id).slice(0, 8)}${ext}`;
  const folder = input.client_display_name ? sanitizeDrivePathSegment(input.client_display_name) : null;
  return folder ? `${folder}/${unique}` : unique;
}

export function compareDriveCursor(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function driveItemCursor(item: Pick<DriveCatalogItem, 'updated_at' | 'document_id'>): string {
  return `${item.updated_at}|${item.document_id}`;
}

export function applyDriveCatalogDelta(
  localItems: DriveCatalogItem[],
  delta: DriveCatalogDelta,
): {
  next: DriveCatalogItem[];
  added: string[];
  updated: string[];
  removed: string[];
} {
  const byId = new Map(localItems.map((item) => [item.document_id, item]));
  const added: string[] = [];
  const updated: string[] = [];
  for (const change of delta.changed) {
    const prev = byId.get(change.document_id);
    byId.set(change.document_id, change);
    if (!prev) added.push(change.document_id);
    else if (prev.version_id !== change.version_id || prev.updated_at !== change.updated_at) {
      updated.push(change.document_id);
    }
  }
  const live = new Set(delta.current_ids);
  const removed: string[] = [];
  for (const id of [...byId.keys()]) {
    if (!live.has(id)) {
      byId.delete(id);
      removed.push(id);
    }
  }
  return { next: [...byId.values()], added, updated, removed };
}

export function pickDriveDehydrationTargets(
  files: DriveHydratedFile[],
  policy: DriveCachePolicy,
  now: number,
): string[] {
  const victims: string[] = [];
  const eligible = files
    .filter((file) => !file.open)
    .sort((a, b) => a.last_used_at - b.last_used_at);
  let bytes = files.reduce((sum, file) => sum + file.byte_size, 0);
  let count = files.length;

  for (const file of eligible) {
    const stale = now - file.last_used_at >= policy.unused_ms;
    const overBytes = bytes > policy.max_bytes;
    const overFiles = count > policy.max_files;
    if (!stale && !overBytes && !overFiles) break;
    victims.push(file.document_id);
    bytes -= file.byte_size;
    count -= 1;
  }
  return victims;
}

export function driveSingleFlightKey(documentId: string): string {
  return `drive-hydrate:${documentId}`;
}
