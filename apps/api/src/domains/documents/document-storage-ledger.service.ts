import { supabaseAdmin } from '../../db/client.js';
import { config } from '../../config.js';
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

export async function applyOfficeStorageUsageDeltaOnce(input: {
  sessionId: string;
  orgId: string;
  usedBytes?: number;
  documentCount?: number;
  versionBytes?: number;
  quarantineBytes?: number;
}): Promise<boolean> {
  const delta = officeStorageLedgerDelta({
    usedBytes: input.usedBytes ?? 0,
    documentCount: input.documentCount ?? 0,
    versionBytes: input.versionBytes ?? 0,
    quarantineBytes: input.quarantineBytes ?? 0,
  });
  const { data, error } = await supabaseAdmin.rpc('document_upload_session_apply_ledger', {
    p_id: input.sessionId,
    p_organization_id: input.orgId,
    p_used_bytes: delta.used_bytes,
    p_document_count: delta.document_count,
    p_version_bytes: delta.version_bytes,
    p_quarantine_bytes: delta.quarantine_bytes,
  });
  if (!error) return data === true;
  const marked = await supabaseAdmin
    .from('document_upload_sessions')
    .update({ ledger_applied: true, updated_at: new Date().toISOString() })
    .eq('id', input.sessionId)
    .eq('organization_id', input.orgId)
    .eq('ledger_applied', false)
    .select('id')
    .maybeSingle();
  if (!marked.data) return false;
  await applyOfficeStorageUsageDelta(input.orgId, {
    usedBytes: delta.used_bytes,
    documentCount: delta.document_count,
    versionBytes: delta.version_bytes,
    quarantineBytes: delta.quarantine_bytes,
  });
  return true;
}

export async function releaseOfficeStorageQuarantineOnce(input: {
  sessionId: string;
  orgId: string;
  quarantineBytes: number;
}): Promise<boolean> {
  if (!input.quarantineBytes) return false;
  const { data, error } = await supabaseAdmin.rpc('document_upload_session_release_quarantine', {
    p_id: input.sessionId,
    p_organization_id: input.orgId,
    p_quarantine_bytes: input.quarantineBytes,
  });
  if (!error) return data === true;
  return false;
}

export async function previewOrApplyOfficeStorageUsageBackfill(apply: boolean): Promise<{
  applied: boolean;
  offices: number;
  used_bytes: number;
}> {
  const shouldApply = apply && config.documentStorageBackfillEnabled;
  const { data, error } = await supabaseAdmin.rpc('office_storage_usage_backfill', {
    p_apply: shouldApply,
  });
  if (error) {
    throw new Error(error.message);
  }
  const row = (data ?? {}) as { applied?: boolean; offices?: number; used_bytes?: number };
  return {
    applied: Boolean(row.applied),
    offices: Number(row.offices ?? 0),
    used_bytes: Number(row.used_bytes ?? 0),
  };
}
