/**
 * Client Operations registry — PRE-SEARCH materialization cache.
 *
 * Optimizes ONLY the expensive aggregate materialization that happens before the free-text
 * search (`q`), sort, KPI filter, and business filters are applied. The cached value is the
 * canonical unfiltered pre-search state (built rows + columns + period + manual-row values);
 * every request still runs the EXISTING matching functions on top of it, so search / filter
 * semantics are unchanged and there is no second source of truth.
 *
 * Safety contract:
 * - Auth / org / RBAC middleware runs on EVERY request before any cache lookup; auth success is
 *   never cached. The cache key is scoped by organization + client access scope + every dimension
 *   that changes the canonical rows (period, default period, legal calendar day, editor capability).
 * - Access scope (OFFICE vs ASSIGNED:<userId>) is resolved from authenticated membership BEFORE
 *   cache lookup — Staff can never select or reuse an OFFICE cache entry.
 * - The key MUST NOT include `q`, `sort_by`, `sort_dir`, or business filters
 *   (post-materialization concerns — same canonical rows, request-scoped matching).
 * - Single-client commands peek this cache, rematerialize only the mutated client, splice, and
 *   write-through. Structural commands invalidate the org scope so a later GET cannot serve
 *   pre-mutation rows. The mutated client is never served from the pre-write entry.
 * - Process-local + short TTL: staleness from writes performed outside this process (other API
 *   instances / other domains touching `clients`) is bounded by the TTL.
 */
import { BoundedTtlCache } from '../../shared/bounded-ttl-cache.js';
import type { ClientOperationsRegistryPreSearchMaterialization } from './client-operations.service.js';

export const CLIENT_OPERATIONS_REGISTRY_MATERIALIZATION_TTL_MS = 60_000;
/** (org × access-scope × period × legal-day × capability) tuples alive at once; oldest evicted first. */
export const CLIENT_OPERATIONS_REGISTRY_MATERIALIZATION_MAX_ENTRIES = 128;

const KEY_SEP = '\u001f';

export type ClientOperationsRegistryMaterializationCacheKeyInput = {
  organizationId: string;
  /** Canonical access scope identity from resolveOrganizationClientAccessScope (never FE-supplied). */
  accessScopeKey: string;
  /** Manual-row sheet identity. Separates OFFICE cells from a member sheet that shares a client scope key. */
  manualWorkspaceKey?: string;
  selectedPeriodKey: string;
  defaultPeriodKey: string;
  /** Asia/Jerusalem calendar day — legal due / overdue presentation must not span midnight. */
  legalAsOfDay: string;
  canEditRegistry: boolean;
};

/** Org-scoped prefix — invalidation granularity. */
export function clientOperationsRegistryMaterializationCacheOrgPrefix(organizationId: string): string {
  return `${organizationId}${KEY_SEP}`;
}

/**
 * Every dimension that changes PRE-SEARCH rows, in a fixed order. Never `q` / sort.
 * Member module grants are enforced by requireModuleActive before this cache is read,
 * so a removed grant cannot reuse an entry on the next request.
 * Derived from `listClientOperationsRegistry` inputs: org scoping, access scope, selected +
 * default period, legal calendar day, and `client_operations.edit`. Business filters / q / sort
 * are applied after materialization. Archived clients are never in the active list.
 */
export function buildClientOperationsRegistryMaterializationCacheKey(
  input: ClientOperationsRegistryMaterializationCacheKeyInput,
): string {
  return [
    input.organizationId,
    'v4',
    input.accessScopeKey,
    input.manualWorkspaceKey ?? '',
    input.selectedPeriodKey,
    input.defaultPeriodKey,
    input.legalAsOfDay,
    input.canEditRegistry ? 'edit' : 'view',
  ].join(KEY_SEP);
}

export const clientOperationsRegistryMaterializationCache =
  new BoundedTtlCache<ClientOperationsRegistryPreSearchMaterialization>({
    ttlMs: CLIENT_OPERATIONS_REGISTRY_MATERIALIZATION_TTL_MS,
    maxEntries: CLIENT_OPERATIONS_REGISTRY_MATERIALIZATION_MAX_ENTRIES,
  });

/** Drop every cached / in-flight materialization for an organization (after any CO write). */
export function invalidateClientOperationsRegistryMaterializationCache(
  organizationId: string | null | undefined,
): number {
  const orgId = String(organizationId ?? '').trim();
  if (!orgId) return 0;
  return clientOperationsRegistryMaterializationCache.invalidateByPrefix(
    clientOperationsRegistryMaterializationCacheOrgPrefix(orgId),
  );
}

/** Tests only. */
export function clearClientOperationsRegistryMaterializationCacheForTests(): void {
  clientOperationsRegistryMaterializationCache.clear();
}
