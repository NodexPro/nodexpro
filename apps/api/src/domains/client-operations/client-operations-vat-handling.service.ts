import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { assertCanAccessClientFromContext } from './organization-client-access.js';
import { isOsekPaturBusinessType } from './vat-divuach.js';
import {
  isForbiddenHandlingCadenceChange,
  isForbiddenManualYesNotRelevant,
  isoDateOnlyOrNull,
  mapVatFrequencyUiToStored,
  nextVatHandlingRevisionFrom,
  resolveVatHandlingForPeriod,
  vatDueTabInHandlingWindow,
  vatRegistrationNeedsHandlingRpc,
  vatReportDueOperationalPeriodKey,
  vatStatusPreservesFilingHistory,
  type VatHandling,
  type VatHandlingRevision,
} from './client-operations-vat-handling.pure.js';

export { vatRegistrationNeedsHandlingRpc };

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Organization required');
  return orgId;
}

export const APPLY_CLIENT_TAX_VAT_HANDLING_PATCH_RPC = 'apply_client_tax_vat_handling_patch';

export async function loadVatHandlingRevisionsForClients(
  orgId: string,
  clientIds: string[],
): Promise<Map<string, VatHandlingRevision[]>> {
  const out = new Map<string, VatHandlingRevision[]>();
  const ids = clientIds.map((id) => String(id ?? '').trim()).filter(Boolean);
  if (!ids.length) return out;
  const { data, error } = await supabaseAdmin
    .from('client_vat_handling_revisions')
    .select('client_id, effective_from_period_key, handling')
    .eq('organization_id', orgId)
    .in('client_id', ids);
  if (error) {
    if (isSupabaseMissingTableError(error, 'client_vat_handling_revisions')) return out;
    throw new AppError(500, error.message ?? 'vat handling revisions read failed', 'SUPABASE_ERROR');
  }
  for (const row of data ?? []) {
    const clientId = String((row as { client_id?: string }).client_id ?? '').trim();
    const from = String((row as { effective_from_period_key?: string }).effective_from_period_key ?? '').trim();
    const handling: VatHandling =
      String((row as { handling?: string }).handling ?? '') === 'external' ? 'external' : 'office';
    if (!clientId || !from) continue;
    const list = out.get(clientId) ?? [];
    list.push({ effective_from_period_key: from, handling });
    out.set(clientId, list);
  }
  return out;
}

export function vatHandlingForClientPeriod(
  byClient: Map<string, VatHandlingRevision[]>,
  clientId: string,
  periodKey: string,
): VatHandling {
  return resolveVatHandlingForPeriod({
    periodKey,
    revisions: byClient.get(clientId) ?? [],
  });
}

function mapPatchError(err: { message?: string; code?: string }): never {
  const message = String(err.message ?? 'VAT handling write failed');
  if (/VERSION_CONFLICT/i.test(message) || err.code === 'P0001') {
    throw conflict('גרסה לא עדכנית', 'VERSION_CONFLICT');
  }
  if (/client not found/i.test(message) || err.code === '42501') {
    throw forbidden('Client not found');
  }
  if (/operational_period_key must be YYYY-MM/i.test(message) || /handling must be/i.test(message)) {
    throw badRequest(message);
  }
  throw new AppError(502, message, 'VAT_HANDLING_RPC_FAILED');
}

export async function applyVatHandlingRegistrationCommand(
  ctx: RequestContext,
  clientId: string,
  input: {
    vat_type: string | null;
    vat_frequency: string | null;
    vat_due_type: string | null | undefined;
    operational_period_key: string;
  },
): Promise<void> {
  const orgId = assertOrg(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);
  const selected = String(input.operational_period_key ?? '').trim();
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(selected)) {
    throw badRequest('operational_period_key must be YYYY-MM');
  }
  if (isForbiddenManualYesNotRelevant({ vat_type: input.vat_type, vat_frequency: input.vat_frequency })) {
    throw badRequest('מע״מ = כן אינו מאפשר תדירות לא רלוונטי');
  }

  const [{ data: profile }, { data: tax, error: taxErr }, revisionsByClient, exclusions] =
    await Promise.all([
      supabaseAdmin
        .from('client_operational_profiles')
        .select('business_type, assigned_handler_user_id')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .maybeSingle(),
      supabaseAdmin
        .from('client_tax_settings')
        .select('vat_type, vat_frequency, vat_due_type, updated_at')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .maybeSingle(),
      loadVatHandlingRevisionsForClients(orgId, [clientId]),
      supabaseAdmin
        .from('client_vat_handling_office_exclusions')
        .select('obligation_id')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .then((res): { data: Array<{ obligation_id?: string }>; error: { message?: string } | null } => {
          if (res.error && isSupabaseMissingTableError(res.error, 'client_vat_handling_office_exclusions')) {
            return { data: [], error: null };
          }
          return {
            data: (res.data ?? []) as Array<{ obligation_id?: string }>,
            error: res.error,
          };
        }),
    ]);
  if (taxErr) throw new AppError(500, taxErr.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  if (!tax) throw badRequest('client_tax_settings not found');
  if (exclusions.error) {
    throw new AppError(500, exclusions.error.message ?? 'vat handling exclusions read failed', 'SUPABASE_ERROR');
  }

  const businessType = (profile as { business_type?: string | null } | null)?.business_type ?? null;
  if (isOsekPaturBusinessType(businessType)) {
    throw badRequest('עוסק פטור אינו משתמש בטיפול חיצוני למע״מ');
  }

  const previousFrequency = (tax as { vat_frequency?: string | null }).vat_frequency ?? null;
  if (
    isForbiddenHandlingCadenceChange({
      uiFrequency: input.vat_frequency,
      previousFrequency,
    })
  ) {
    throw badRequest('לא ניתן לשנות תדירות מע״מ בעת הפעלה או כיבוי של טיפול חיצוני');
  }

  const mapped = mapVatFrequencyUiToStored({
    vatType: input.vat_type,
    uiFrequency: input.vat_frequency,
    previousFrequency,
  });
  const revisions = revisionsByClient.get(clientId) ?? [];
  const nextFrom = nextVatHandlingRevisionFrom(revisions, selected);
  const { data: obligations, error: obErr } = await supabaseAdmin
    .from('client_obligations')
    .select('id, period_key, status, is_active, due_date')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('obligation_type', 'vat_report');
  if (obErr) throw new AppError(500, obErr.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');

  const excluded = new Set(
    (exclusions.data ?? []).map((row) => String(row.obligation_id ?? '')).filter(Boolean),
  );
  const deactivateIds: string[] = [];
  const reactivateIds: string[] = [];
  const rows = (obligations ?? []) as Array<{
    id: string;
    period_key: string;
    status: string | null;
    is_active: boolean | null;
    due_date: string | null;
  }>;
  for (const row of rows) {
    const dueTab = vatReportDueOperationalPeriodKey(row.period_key);
    if (!dueTab) continue;
    if (!vatDueTabInHandlingWindow({ dueTab, selected, nextFrom })) continue;
    if (mapped.handling === 'external') {
      if (row.is_active === false) continue;
      if (vatStatusPreservesFilingHistory(row.status)) continue;
      deactivateIds.push(row.id);
    } else if (excluded.has(row.id)) {
      if (vatStatusPreservesFilingHistory(row.status)) continue;
      reactivateIds.push(row.id);
    }
  }

  const settings: Record<string, string | null> = {};
  if (input.vat_type !== undefined) settings.vat_type = input.vat_type;
  if (input.vat_due_type !== undefined && input.vat_due_type !== null) {
    settings.vat_due_type = input.vat_due_type;
  }

  const taskInserts: Array<Record<string, unknown>> = [];
  if (mapped.handling === 'office') {
    for (const row of rows) {
      if (!reactivateIds.includes(row.id)) continue;
      const dueDay = isoDateOnlyOrNull(row.due_date);
      taskInserts.push({
        source_id: row.id,
        task_type: 'not_reported',
        title_he: 'לא דווח',
        description_he: 'פתח התחייבויות',
        priority_score: 40,
        priority_level: 'medium',
        due_at: dueDay ? `${dueDay}T00:00:00.000Z` : null,
        assignee_user_id:
          ((profile as { assigned_handler_user_id?: string | null } | null)?.assigned_handler_user_id ?? null),
      });
    }
  }

  const { error } = await supabaseAdmin.rpc(APPLY_CLIENT_TAX_VAT_HANDLING_PATCH_RPC, {
    p_organization_id: orgId,
    p_actor_user_id: ctx.user.id,
    p_client_id: clientId,
    p_effective_from_period_key: selected,
    p_handling: mapped.handling,
    p_expected_updated_at: (tax as { updated_at?: string }).updated_at ?? null,
    p_settings: settings,
    p_deactivate_ids: deactivateIds,
    p_reactivate_ids: reactivateIds,
    p_task_inserts: taskInserts,
  });
  if (error) mapPatchError(error);
}
