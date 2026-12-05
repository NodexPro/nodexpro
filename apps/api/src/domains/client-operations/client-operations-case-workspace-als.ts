/**
 * Request-scoped case workspace raw facts.
 * Bound to organizationId + clientId. Isolated with AsyncLocalStorage.run —
 * never enterWith — so a command refresh cannot leak bags into registry,
 * another client, or the rest of the HTTP request.
 * Not a cache of business data or rights.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

type CaseWorkspaceAlsStore<T> = {
  organizationId: string;
  clientId: string;
  facts: T;
};

const caseWorkspaceAls = new AsyncLocalStorage<CaseWorkspaceAlsStore<unknown>>();

function normId(value: string): string {
  return String(value ?? '').trim();
}

export function runCaseWorkspaceFacts<T, R>(
  organizationId: string,
  clientId: string,
  facts: T,
  fn: () => R,
): R {
  const org = normId(organizationId);
  const id = normId(clientId);
  if (!org || !id) return fn();
  return caseWorkspaceAls.run({ organizationId: org, clientId: id, facts }, fn);
}

export function peekCaseWorkspaceFacts<T>(organizationId: string, clientId: string): T | null {
  const store = caseWorkspaceAls.getStore();
  if (!store) return null;
  const org = normId(organizationId);
  const id = normId(clientId);
  if (!org || !id) return null;
  if (store.organizationId !== org || store.clientId !== id) return null;
  return store.facts as T;
}
