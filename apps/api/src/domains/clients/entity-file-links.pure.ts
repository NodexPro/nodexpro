/**
 * Client card attachments must point at real Storage bytes.
 * Linking an existing tenant file_asset is allowed; creating a new row is not.
 */

export function newClientFileAttachNeedsUpload(input: {
  file_asset_id?: string | null;
  file_name?: string | null;
  file_base64?: unknown;
}): { ok: true } | { ok: false; reason: 'file_name_required' | 'file_base64_required' } {
  if (String(input.file_asset_id ?? '').trim()) return { ok: true };
  if (!String(input.file_name ?? '').trim()) return { ok: false, reason: 'file_name_required' };
  if (typeof input.file_base64 !== 'string' || input.file_base64.length === 0) {
    return { ok: false, reason: 'file_base64_required' };
  }
  return { ok: true };
}
