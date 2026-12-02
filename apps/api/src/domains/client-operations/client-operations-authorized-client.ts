/**
 * Request-scoped client ACL mark.
 *
 * `router.param('clientId')` runs `assertCanAccessClientFromContext` once. Tab readers
 * also call `ensureClientInOrg` (same `clients` row). Repeating that on every tab of
 * `getClientOperationsCase` is N extra PostgREST round-trips on the case wall clock.
 *
 * After a successful ACL check we `enterWith` the authorized pair. Nested
 * `ensureClientInOrg` / a second `assertCanAccessClientFromContext` in the same
 * request skip the duplicate query. Membership / grants are not cached across requests.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

type AuthorizedClientMark = { organizationId: string; clientId: string };

const authorizedClientAls = new AsyncLocalStorage<AuthorizedClientMark>();

export function enterAuthorizedClient(organizationId: string, clientId: string): void {
  const org = String(organizationId ?? '').trim();
  const id = String(clientId ?? '').trim();
  if (!org || !id) return;
  authorizedClientAls.enterWith({ organizationId: org, clientId: id });
}

export function isCurrentAuthorizedClient(organizationId: string, clientId: string): boolean {
  const mark = authorizedClientAls.getStore();
  if (!mark) return false;
  return mark.organizationId === organizationId && mark.clientId === clientId;
}
