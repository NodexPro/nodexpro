/**
 * Slim Client Operations client-search aggregate.
 * Tenant + RBAC + workspace ACL. Does not replace the registry sheet.
 *
 * Two parallel queries (name + tax ID), each limited to 25, then name-first
 * merge to 25. Matches pre-PERF-16 behavior: a name flood cannot starve tax-only hits.
 */
import { supabaseAdmin } from '../../db/client.js';
import { forbidden } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { registryTaxIdSearchNeedles } from './client-operations-registry-presentation.pure.js';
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

/** PostgREST .or() values must be double-quoted when they contain filter metacharacters. */
function quotePostgrestFilterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** One tax_id filter: original needle plus leading-zero-insensitive digit variants. */
function taxIdIlikeOrFilter(q: string): string {
  return registryTaxIdSearchNeedles(q)
    .map((needle) => `tax_id.ilike.${quotePostgrestFilterValue(`%${needle}%`)}`)
    .join(',');
}

function mapHit(row: { id?: string; display_name?: string | null; tax_id?: string | null }): ClientOperationsRegistryClientSearchMatch | null {
  const clientId = String(row.id ?? '').trim();
  if (!clientId) return null;
  return {
    client_id: clientId,
    client_name: String(row.display_name ?? '').trim() || clientId,
    tax_id: row.tax_id ?? null,
  };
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
  const taxOr = taxIdIlikeOrFilter(q);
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
    .or(taxOr)
    .order('display_name', { ascending: true })
    .limit(25);
  if (assignedOnlyIds) {
    byName = byName.in('id', assignedOnlyIds);
    byTax = byTax.in('id', assignedOnlyIds);
  }

  const [nameRes, taxRes] = await Promise.all([byName, byTax]);
  if (nameRes.error) throw new Error(nameRes.error.message || 'Failed to search clients by name');
  if (taxRes.error) throw new Error(taxRes.error.message || 'Failed to search clients by tax ID');

  const seen = new Set<string>();
  const matches: ClientOperationsRegistryClientSearchMatch[] = [];
  for (const row of [...(nameRes.data ?? []), ...(taxRes.data ?? [])]) {
    const hit = mapHit(row as { id?: string; display_name?: string | null; tax_id?: string | null });
    if (!hit || seen.has(hit.client_id)) continue;
    seen.add(hit.client_id);
    matches.push(hit);
    if (matches.length >= 25) break;
  }
  return { q, matches };
}
