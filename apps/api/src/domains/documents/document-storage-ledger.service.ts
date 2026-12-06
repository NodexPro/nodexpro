import { supabaseAdmin } from '../../db/client.js';
import { officeStorageLedgerDelta } from './document-direct-upload.pure.js';

export async function applyOfficeStorageUsageDelta(
  orgId: string,
  input: { usedBytes?: number; documentCount?: number; versionBytes?: number; quarantineBytes?: number },
): Promise<void> {
  const delta = officeStorageLedgerDelta({
    usedBytes: input.usedBytes ?? 0,
    documentCount: input.documentCount ?? 0,
    versionBytes: input.versionBytes ?? 0,
    quarantineBytes: input.quarantineBytes ?? 0,
  });
  if (
    delta.used_bytes === 0 &&
    delta.document_count === 0 &&
    delta.version_bytes === 0 &&
    delta.quarantine_bytes === 0
  ) {
    return;
  }
  const { error } = await supabaseAdmin.rpc('office_storage_usage_apply', {
    p_organization_id: orgId,
    p_used_bytes: delta.used_bytes,
    p_document_count: delta.document_count,
    p_version_bytes: delta.version_bytes,
    p_quarantine_bytes: delta.quarantine_bytes,
  });
  if (error) {
    const { data } = await supabaseAdmin
      .from('office_storage_usage')
      .select('used_bytes, document_count, version_bytes, quarantine_bytes')
      .eq('organization_id', orgId)
      .maybeSingle();
    const current = (data ?? {
      used_bytes: 0,
      document_count: 0,
      version_bytes: 0,
      quarantine_bytes: 0,
    }) as {
      used_bytes: number;
      document_count: number;
      version_bytes: number;
      quarantine_bytes: number;
    };
    await supabaseAdmin.from('office_storage_usage').upsert(
      {
        organization_id: orgId,
        used_bytes: Math.max(0, Number(current.used_bytes) + delta.used_bytes),
        document_count: Math.max(0, Number(current.document_count) + delta.document_count),
        version_bytes: Math.max(0, Number(current.version_bytes) + delta.version_bytes),
        quarantine_bytes: Math.max(0, Number(current.quarantine_bytes) + delta.quarantine_bytes),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'organization_id' },
    );
  }
}
