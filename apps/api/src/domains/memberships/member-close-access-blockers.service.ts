/**
 * Stage 5.6 — operational responsibilities that must be reassigned BEFORE a member's access closes.
 *
 * Closing access never deletes history. It must also never silently orphan live work:
 *  - clients where the member is the responsible handler (client_operational_profiles)
 *  - open ToDos assigned to the member (client_operations_todos, completed_at is null)
 *
 * Reassignment stays in the existing Client Operations commands (assign_client_handler, ToDo
 * reassign). The frontend does not clean anything up.
 */

import { supabaseAdmin } from '../../db/client.js';
import { conflict } from '../../shared/errors.js';
import { hasCloseAccessBlockers, type CloseAccessBlockers } from './users-roles.pure.js';

function chunkIds<T>(ids: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

const HANDLER_ID_PAGE = 1000;
const HANDLER_ID_MAX = 10000;

async function countHandlerClients(orgId: string, userId: string): Promise<number> {
  const ids: string[] = [];
  for (let from = 0; from < HANDLER_ID_MAX; from += HANDLER_ID_PAGE) {
    const { data, error } = await supabaseAdmin
      .from('client_operational_profiles')
      .select('client_id')
      .eq('organization_id', orgId)
      .eq('assigned_handler_user_id', userId)
      .order('client_id', { ascending: true })
      .range(from, from + HANDLER_ID_PAGE - 1);
    if (error) throw new Error(error.message ?? 'Failed to load handler responsibilities');
    const page = (data ?? []).map((row) => String((row as { client_id: string }).client_id));
    ids.push(...page);
    if (page.length < HANDLER_ID_PAGE) break;
  }
  if (ids.length === 0) return 0;
  // Archived clients no longer carry live responsibility.
  let live = 0;
  for (const chunk of chunkIds(ids, 200)) {
    const { count, error } = await supabaseAdmin
      .from('clients')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .eq('is_archived', false)
      .in('id', chunk);
    if (error) throw new Error(error.message ?? 'Failed to count handler clients');
    live += count ?? 0;
  }
  return live;
}

async function countOpenTodos(orgId: string, userId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('client_operations_todos')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('assigned_to_user_id', userId)
    .is('completed_at', null);
  if (error) throw new Error(error.message ?? 'Failed to count open ToDos');
  return count ?? 0;
}

export async function loadCloseAccessBlockers(orgId: string, userId: string): Promise<CloseAccessBlockers> {
  const [handler_client_count, open_todo_count] = await Promise.all([
    countHandlerClients(orgId, userId),
    countOpenTodos(orgId, userId),
  ]);
  return { handler_client_count, open_todo_count };
}

/** One org-scoped pair of queries for every member that can close access — no per-row N+1. */
export async function loadCloseAccessBlockersForUsers(
  orgId: string,
  userIds: readonly string[],
): Promise<Map<string, CloseAccessBlockers>> {
  const unique = [...new Set(userIds.filter(Boolean))];
  const out = new Map<string, CloseAccessBlockers>();
  for (const userId of unique) out.set(userId, { handler_client_count: 0, open_todo_count: 0 });
  if (unique.length === 0) return out;

  const [todoCounts, handlerCounts] = await Promise.all([
    countOpenTodosByUsers(orgId, unique),
    countHandlerClientsByUsers(orgId, unique),
  ]);
  for (const userId of unique) {
    out.set(userId, {
      handler_client_count: handlerCounts.get(userId) ?? 0,
      open_todo_count: todoCounts.get(userId) ?? 0,
    });
  }
  return out;
}

const TODO_PAGE = 1000;
const TODO_MAX = 100000;

async function countOpenTodosByUsers(orgId: string, userIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>(userIds.map((id) => [id, 0]));
  for (const chunk of chunkIds(userIds, 200)) {
    for (let from = 0; from < TODO_MAX; from += TODO_PAGE) {
      const { data, error } = await supabaseAdmin
        .from('client_operations_todos')
        .select('assigned_to_user_id')
        .eq('organization_id', orgId)
        .in('assigned_to_user_id', chunk)
        .is('completed_at', null)
        .order('id', { ascending: true })
        .range(from, from + TODO_PAGE - 1);
      if (error) throw new Error(error.message ?? 'Failed to count open ToDos');
      const page = data ?? [];
      for (const row of page) {
        const userId = String((row as { assigned_to_user_id: string }).assigned_to_user_id);
        counts.set(userId, (counts.get(userId) ?? 0) + 1);
      }
      if (page.length < TODO_PAGE) break;
    }
  }
  return counts;
}

async function countHandlerClientsByUsers(orgId: string, userIds: string[]): Promise<Map<string, number>> {
  const clientIdsByUser = new Map<string, string[]>();
  for (const userId of userIds) clientIdsByUser.set(userId, []);
  for (const chunk of chunkIds(userIds, 200)) {
    for (let from = 0; from < HANDLER_ID_MAX * chunk.length; from += HANDLER_ID_PAGE) {
      const { data, error } = await supabaseAdmin
        .from('client_operational_profiles')
        .select('client_id, assigned_handler_user_id')
        .eq('organization_id', orgId)
        .in('assigned_handler_user_id', chunk)
        .order('assigned_handler_user_id', { ascending: true })
        .order('client_id', { ascending: true })
        .range(from, from + HANDLER_ID_PAGE - 1);
      if (error) throw new Error(error.message ?? 'Failed to load handler responsibilities');
      const page = data ?? [];
      for (const row of page) {
        const userId = String((row as { assigned_handler_user_id: string }).assigned_handler_user_id);
        const list = clientIdsByUser.get(userId);
        if (!list || list.length >= HANDLER_ID_MAX) continue;
        list.push(String((row as { client_id: string }).client_id));
      }
      if (page.length < HANDLER_ID_PAGE) break;
    }
  }
  const allClientIds = [...new Set([...clientIdsByUser.values()].flat())];
  const live = new Set<string>();
  for (const chunk of chunkIds(allClientIds, 200)) {
    const { data, error } = await supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', orgId)
      .eq('is_archived', false)
      .in('id', chunk);
    if (error) throw new Error(error.message ?? 'Failed to count handler clients');
    for (const row of data ?? []) live.add(String((row as { id: string }).id));
  }
  const counts = new Map<string, number>();
  for (const [userId, clientIds] of clientIdsByUser) {
    counts.set(userId, clientIds.filter((id) => live.has(id)).length);
  }
  return counts;
}

/** Backend-owned conflict. Details carry only counts — no client names or task text. */
export async function assertNoCloseAccessBlockers(orgId: string, userId: string): Promise<void> {
  const blockers = await loadCloseAccessBlockers(orgId, userId);
  if (!hasCloseAccessBlockers(blockers)) return;
  throw conflict(
    'This employee still has responsibilities. Reassign their clients and open tasks before closing access.',
    'MEMBER_HAS_ACTIVE_RESPONSIBILITIES',
    { ...blockers },
  );
}
