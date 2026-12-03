/**
 * Slim Client Operations client-search aggregate.
 * Tenant + RBAC + workspace ACL. Does not replace the registry sheet.
 */
import { supabaseAdmin } from '../../db/client.js';
import { forbidden } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { resolveClientOperationsWorkspaceScopeFromContext } from './client-operations-workspace.service.js';

export type ClientOperationsRegistryClientSearchMatch = {
  client_id: string;
  client_name: string;
  tax_id: string | null;
};

export type ClientOperationsRegistryClientSearchAggregate = {
  q: string;
  matches: ClientOperationsRegistryClientSearchMatch[];
};

function searchNeedle(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s.\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export async function searchClientOperationsRegistryClients(
  ctx: RequestContext,
  input: {
    q?: string | null;
    workspace_scope?: string | null;
    workspace_subject_user_id?: string | null;
  },
): Promise<ClientOperationsRegistryClientSearchAggregate> {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  const q = searchNeedle(String(input.q ?? ''));
  if (!q) return { q: '', matches: [] };

  const { materializationAccess } = await resolveClientOperationsWorkspaceScopeFromContext(ctx, {
    workspace_scope: input.workspace_scope,
    workspace_subject_user_id: input.workspace_subject_user_id,
  });
  const assignedOnlyIds = materializationAccess.authorized_client_ids;
  if (assignedOnlyIds && assignedOnlyIds.length === 0) return { q, matches: [] };

  const pattern = `%${q}%`;
  let byName = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .ilike('display_name', pattern)
    .order('display_name', { ascending: true })
    .limit(25);
  let byTax = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .ilike('tax_id', pattern)
    .order('display_name', { ascending: true })
    .limit(25);
  if (assignedOnlyIds) {
    byName = byName.in('id', assignedOnlyIds);
    byTax = byTax.in('id', assignedOnlyIds);
  }
  const [nameResult, taxResult] = await Promise.all([byName, byTax]);
  if (nameResult.error) throw new Error(nameResult.error.message || 'Failed to search clients');
  if (taxResult.error) throw new Error(taxResult.error.message || 'Failed to search clients');

  const seen = new Set<string>();
  const matches: ClientOperationsRegistryClientSearchMatch[] = [];
  for (const row of [...(nameResult.data ?? []), ...(taxResult.data ?? [])]) {
    const clientId = String((row as { id?: string }).id ?? '').trim();
    if (!clientId || seen.has(clientId)) continue;
    seen.add(clientId);
    matches.push({
      client_id: clientId,
      client_name: String((row as { display_name?: string | null }).display_name ?? '').trim() || clientId,
      tax_id: (row as { tax_id?: string | null }).tax_id ?? null,
    });
    if (matches.length >= 25) break;
  }
  return { q, matches };
}
