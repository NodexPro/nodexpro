/**
 * Client Operations ToDo — Stage 5A aggregates + named commands.
 * Domain owner: Client Operations. Reuses Stage 4 workspace exactly.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import {
  assertUserIsActiveHandlerEligible,
  listActiveHandlerEligibleMembers,
  loadMemberDisplayNamesByUserIds,
} from '../memberships/organization-membership-access.js';
import {
  assertCanAccessClientFromContext,
  clientIdIsAuthorized,
  resolveOrganizationClientAccessScope,
  roleHasOfficeAdministration,
  roleHasOfficeClientAccess,
  type OrganizationClientAccessScope,
} from './organization-client-access.js';
import {
  resolveClientOperationsWorkspaceScopeFromContext,
  workspaceAggregateContract,
  type ClientOperationsWorkspaceRequested,
  type ClientOperationsWorkspaceResolution,
} from './client-operations-workspace.service.js';
import {
  assigneeWouldRetainClientAccessAfterHandlerChange,
  buildTodoClientPresentation,
  buildTodoPagination,
  CLIENT_OPERATIONS_TODO_COMPLETION_REASON_MAX,
  CLIENT_OPERATIONS_TODO_EXTERNAL_CLIENT_NAME_MAX,
  CLIENT_OPERATIONS_TODO_EXTERNAL_CLIENT_TAX_ID_MAX,
  CLIENT_OPERATIONS_TODO_PAGE_SIZE,
  CLIENT_OPERATIONS_TODO_PROGRESS_NOTE_MAX,
  compareTodosForBoardOrder,
  TODO_ARCHIVE_SQL_ORDER,
  TODO_BOARD_SQL_ORDER,
  todoAggregateNeedsFullOwnerScan,
  normalizeTodoClientOptionsLimit,
  normalizeTodoClientSearchTokens,
  normalizeTodoExternalClientName,
  normalizeTodoCompletionReason,
  normalizeTodoExternalClientTaxId,
  normalizeTodoPage,
  normalizeTodoPriority,
  normalizeTodoProgressNote,
  normalizeTodoTaskText,
  presentationPriorityToken,
  resolveTodoClientIdentityInput,
  sliceTodoPage,
  type ClientOperationsTodoPriority,
  type TodoClientPresentation,
} from './client-operations-todo.pure.js';

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Organization context required');
  return orgId;
}

function canEditClientOperations(ctx: RequestContext): boolean {
  return ctx.membership?.permissions?.includes('client_operations.edit') === true;
}

function canViewClientOperations(ctx: RequestContext): boolean {
  return (
    ctx.membership?.permissions?.includes('client_operations.view') === true ||
    canEditClientOperations(ctx)
  );
}

type TodoRow = {
  id: string;
  organization_id: string;
  /** Canonical Core client, or NULL for a one-time/external client (migration 188). */
  client_id: string | null;
  external_client_name: string | null;
  external_client_tax_id: string | null;
  assigned_to_user_id: string;
  task_text: string;
  priority: number | null;
  created_at: string;
  created_by_user_id: string | null;
  updated_at: string;
  updated_by_user_id: string | null;
  completed_at: string | null;
  completed_by_user_id: string | null;
  /** שלב טיפול — optional free text (migration 189). */
  progress_note?: string | null;
  /** סיבת סגירה of the CURRENT completion (migration 189); always NULL while active. */
  completion_reason?: string | null;
};

export type ClientOperationsTodoCard = {
  id: string;
  /** Backend-ready client presentation: canonical (is_one_time=false) or one-time (id=null). */
  client: TodoClientPresentation;
  task_text: string;
  priority: ClientOperationsTodoPriority | null;
  priority_presentation_token: 'p1' | 'p2' | 'p3' | 'p4' | 'none';
  /** שלב טיפול: optional free text, never a status. */
  progress_note: string | null;
  /** סיבת סגירה: archive only (null for active ToDos and for tasks completed without a reason). */
  completion_reason: string | null;
  assigned_to: { user_id: string; display_name: string };
  created_at: string;
  created_by: { user_id: string | null; display_name: string | null };
  completed_at: string | null;
  completed_by: { user_id: string | null; display_name: string | null };
  allowed_actions: string[];
};

export type ClientOperationsTodoBoardAggregate = {
  title_he: string;
  workspace: ReturnType<typeof workspaceAggregateContract>;
  summary: {
    active_total: number;
    page_size: number;
  };
  pagination: ReturnType<typeof buildTodoPagination>;
  ordering: {
    primary: 'priority_asc_nulls_last';
    secondary: 'created_at_asc';
    tertiary: 'id_asc';
  };
  tasks: ClientOperationsTodoCard[];
  /** Backend-owned free-text limits for the progress-note / completion-reason inputs. */
  field_limits: { progress_note_max_length: number; completion_reason_max_length: number };
  available_clients_hint: {
    search_endpoint: 'todo_client_options';
    note_he: string;
    /** Typed text that matches no authorized client may be kept as a one-time client (ToDo-only, never a Core client). */
    one_time_client: {
      allowed: boolean;
      name_max_length: number;
      tax_id_max_length: number;
    };
  };
  allowed_actions: string[];
  query: {
    page: number;
    q: string | null;
    workspace_scope: string | null;
    workspace_subject_user_id: string | null;
  };
};

export type ClientOperationsTodoArchiveAggregate = {
  title_he: string;
  workspace: ReturnType<typeof workspaceAggregateContract>;
  summary: { archive_total: number; page_size: number };
  pagination: ReturnType<typeof buildTodoPagination>;
  tasks: ClientOperationsTodoCard[];
  allowed_actions: string[];
  query: {
    page: number;
    q: string | null;
    filter_priority: string | null;
    workspace_scope: string | null;
    workspace_subject_user_id: string | null;
  };
};

export type ClientOperationsTodoClientOption = {
  client_id: string;
  display_name: string | null;
  tax_id: string | null;
};

function mapPriorityError(e: unknown): never {
  if (e instanceof Error) {
    if (e.message === 'INVALID_TODO_PRIORITY') {
      throw badRequest('priority must be 1..4 or null', 'TODO_PRIORITY_INVALID');
    }
    if (e.message === 'TODO_TEXT_REQUIRED') {
      throw badRequest('task_text required', 'TODO_TEXT_REQUIRED');
    }
    if (e.message === 'TODO_TEXT_TOO_LONG') {
      throw badRequest('task_text exceeds maximum length', 'TODO_TEXT_TOO_LONG');
    }
    if (e.message === 'TODO_CLIENT_REQUIRED') {
      throw badRequest('client_id or external_client_name required', 'TODO_CLIENT_REQUIRED');
    }
    if (e.message === 'TODO_CLIENT_IDENTITY_CONFLICT') {
      throw badRequest('Provide either client_id or a one-time client name, not both', 'TODO_CLIENT_IDENTITY_CONFLICT');
    }
    if (e.message === 'TODO_PROGRESS_NOTE_TOO_LONG') {
      throw badRequest('progress_note exceeds maximum length', 'TODO_PROGRESS_NOTE_TOO_LONG');
    }
    if (e.message === 'TODO_PROGRESS_NOTE_INVALID') {
      throw badRequest('progress_note must be text', 'TODO_PROGRESS_NOTE_INVALID');
    }
    if (e.message === 'TODO_COMPLETION_REASON_TOO_LONG') {
      throw badRequest('completion_reason exceeds maximum length', 'TODO_COMPLETION_REASON_TOO_LONG');
    }
    if (e.message === 'TODO_COMPLETION_REASON_INVALID') {
      throw badRequest('completion_reason must be text', 'TODO_COMPLETION_REASON_INVALID');
    }
    if (e.message === 'TODO_EXTERNAL_CLIENT_NAME_REQUIRED') {
      throw badRequest('external_client_name required', 'TODO_EXTERNAL_CLIENT_NAME_REQUIRED');
    }
    if (e.message === 'TODO_EXTERNAL_CLIENT_NAME_TOO_LONG') {
      throw badRequest('external_client_name exceeds maximum length', 'TODO_EXTERNAL_CLIENT_NAME_TOO_LONG');
    }
    if (e.message === 'TODO_EXTERNAL_CLIENT_TAX_ID_TOO_LONG') {
      throw badRequest('external_client_tax_id exceeds maximum length', 'TODO_EXTERNAL_CLIENT_TAX_ID_TOO_LONG');
    }
  }
  throw e;
}

function safeNormalizePriority(raw: unknown): ClientOperationsTodoPriority | null {
  try {
    return normalizeTodoPriority(raw);
  } catch (e) {
    mapPriorityError(e);
  }
}

function safeNormalizeText(raw: unknown): string {
  try {
    return normalizeTodoTaskText(raw);
  } catch (e) {
    mapPriorityError(e);
  }
}

async function resolveWorkspace(
  ctx: RequestContext,
  requested?: ClientOperationsWorkspaceRequested | null,
): Promise<{
  orgId: string;
  workspace: ClientOperationsWorkspaceResolution;
  materializationAccess: OrganizationClientAccessScope;
}> {
  const orgId = assertOrg(ctx);
  if (!canViewClientOperations(ctx)) {
    throw forbidden('Client Operations view required', 'CLIENT_OPERATIONS_VIEW_FORBIDDEN');
  }
  const { workspace, materializationAccess } = await resolveClientOperationsWorkspaceScopeFromContext(
    ctx,
    requested,
  );
  return { orgId, workspace, materializationAccess };
}

/**
 * ToDo board owner (subject) for the selected workspace. A ToDo board is ALWAYS private to one user:
 *  - STAFF: the selected employee (validated by the workspace resolver; actor stays the viewer)
 *  - MY: the viewer
 *  - OFFICE (Owner/Admin own workspace): the viewer — the office client scope is NOT a shared ToDo board.
 * `assigned_to_user_id` (migration 182) is the canonical stored owner; it is derived here, never client-supplied.
 */
export function todoBoardSubjectUserId(workspace: {
  scope_kind: 'OFFICE' | 'MY' | 'STAFF';
  viewer_user_id: string;
  workspace_subject_user_id: string | null;
}): string {
  if (workspace.scope_kind !== 'OFFICE' && workspace.workspace_subject_user_id) {
    return workspace.workspace_subject_user_id;
  }
  return workspace.viewer_user_id;
}

function taskMatchesWorkspaceProjection(
  task: Pick<TodoRow, 'assigned_to_user_id' | 'client_id'>,
  workspace: ClientOperationsWorkspaceResolution,
  materializationAccess: OrganizationClientAccessScope,
): boolean {
  if (task.assigned_to_user_id !== todoBoardSubjectUserId(workspace)) return false;
  // A one-time client belongs to the workspace subject only (the owner check above is its authorization
  // boundary); the client ACL applies to canonical clients.
  if (task.client_id != null && !clientIdIsAuthorized(materializationAccess, task.client_id)) return false;
  return true;
}

type ClientIdentity = { display_name: string | null; tax_id: string | null; is_archived: boolean };
type ClientIdentityMap = Map<string, ClientIdentity>;

/** `.in()` ids travel in the request URL — long lists are split into bounded parallel reads. */
const CLIENT_IDENTITY_CHUNK_SIZE = 150;

async function loadClientIdentityMap(
  orgId: string,
  clientIds: Array<string | null>,
): Promise<ClientIdentityMap> {
  const map: ClientIdentityMap = new Map();
  const unique = [...new Set(clientIds.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return map;
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += CLIENT_IDENTITY_CHUNK_SIZE) {
    chunks.push(unique.slice(i, i + CLIENT_IDENTITY_CHUNK_SIZE));
  }
  const results = await Promise.all(
    chunks.map((ids) =>
      supabaseAdmin
        .from('clients')
        .select('id, display_name, tax_id, is_archived')
        .eq('organization_id', orgId)
        .in('id', ids),
    ),
  );
  for (const { data, error } of results) {
    if (error) throw new Error(error.message ?? 'Failed to load clients');
    for (const row of (data ?? []) as Array<{
      id: string;
      display_name: string | null;
      tax_id: string | null;
      is_archived?: boolean | null;
    }>) {
      map.set(row.id, {
        display_name: row.display_name,
        tax_id: row.tax_id,
        is_archived: row.is_archived === true,
      });
    }
  }
  return map;
}
function taskAllowedActions(params: {
  ctx: RequestContext;
  task: TodoRow;
  workspace: ClientOperationsWorkspaceResolution;
  materializationAccess: OrganizationClientAccessScope;
}): string[] {
  const { ctx, task, workspace, materializationAccess } = params;
  if (!canEditClientOperations(ctx)) return [];
  if (!taskMatchesWorkspaceProjection(task, workspace, materializationAccess)) return [];

  const role = ctx.membership?.roleCode ?? null;
  const isOfficeManager = roleHasOfficeAdministration(role);
  const isAssignee = task.assigned_to_user_id === ctx.user.id;
  if (!isOfficeManager && !isAssignee) return [];

  const actions: string[] = [];
  if (task.completed_at == null) {
    actions.push(
      'update_client_operations_todo',
      'update_client_operations_todo_progress_note',
      'complete_client_operations_todo',
    );
  } else {
    actions.push('reopen_client_operations_todo');
  }
  return actions;
}

async function hydrateTodoCards(params: {
  ctx: RequestContext;
  orgId: string;
  rows: TodoRow[];
  workspace: ClientOperationsWorkspaceResolution;
  materializationAccess: OrganizationClientAccessScope;
  /** Identities already loaded for a superset of 
ows (avoids a second read of the same clients). */
  clientMap?: ClientIdentityMap | null;
}): Promise<ClientOperationsTodoCard[]> {
  const { ctx, orgId, rows, workspace, materializationAccess } = params;
  // Client identities and member names are independent reads — run them together.
  const userIds = rows.flatMap((r) => [
    r.assigned_to_user_id,
    r.created_by_user_id,
    r.completed_by_user_id,
  ]);
  const [clientMap, names] = await Promise.all([
    params.clientMap ?? loadClientIdentityMap(orgId, rows.map((r) => r.client_id)),
    loadMemberDisplayNamesByUserIds(userIds.filter(Boolean) as string[]),
  ]);

  return rows.map((r) => {
    const client = r.client_id ? clientMap.get(r.client_id) : undefined;
    const priority =
      r.priority === 1 || r.priority === 2 || r.priority === 3 || r.priority === 4
        ? (r.priority as ClientOperationsTodoPriority)
        : null;
    return {
      id: r.id,
      client: buildTodoClientPresentation(r, client),
      task_text: r.task_text,
      priority,
      priority_presentation_token: presentationPriorityToken(priority),
      progress_note: r.progress_note ?? null,
      // The reason belongs to the current completion only — never surfaced for an active ToDo.
      completion_reason: r.completed_at != null ? (r.completion_reason ?? null) : null,
      assigned_to: {
        user_id: r.assigned_to_user_id,
        display_name: names.get(r.assigned_to_user_id) ?? r.assigned_to_user_id,
      },
      created_at: r.created_at,
      created_by: {
        user_id: r.created_by_user_id,
        display_name: r.created_by_user_id
          ? names.get(r.created_by_user_id) ?? null
          : null,
      },
      completed_at: r.completed_at,
      completed_by: {
        user_id: r.completed_by_user_id,
        display_name: r.completed_by_user_id
          ? names.get(r.completed_by_user_id) ?? null
          : null,
      },
      allowed_actions: taskAllowedActions({ ctx, task: r, workspace, materializationAccess }),
    };
  });
}

const TODO_ROW_COLUMNS =
  'id, organization_id, client_id, external_client_name, external_client_tax_id, assigned_to_user_id, task_text, priority, progress_note, completion_reason, created_at, created_by_user_id, updated_at, updated_by_user_id, completed_at, completed_by_user_id';

function todoOwnerBaseQuery(params: {
  orgId: string;
  active: boolean;
  ownerUserId: string;
  withCount: boolean;
}) {
  let q = supabaseAdmin
    .from('client_operations_todos')
    .select(TODO_ROW_COLUMNS, params.withCount ? { count: 'exact' } : undefined)
    .eq('organization_id', params.orgId)
    .eq('assigned_to_user_id', params.ownerUserId);
  if (params.active) q = q.is('completed_at', null);
  else q = q.not('completed_at', 'is', null);
  return q;
}

/**
 * Canonical-client ToDos are limited by the workspace client ACL. One-time ToDos (`client_id IS NULL`)
 * have no client to authorize: the owner filter is their authorization boundary, so they stay in the
 * same query via `OR client_id IS NULL` and are never dropped by `.in('client_id', …)`.
 */
function applyTodoClientAcl(q: any, authorizedClientIds: string[] | null): any {
  if (authorizedClientIds === null) return q;
  if (authorizedClientIds.length === 0) return q.is('client_id', null);
  return q.or(`client_id.is.null,client_id.in.(${authorizedClientIds.join(',')})`);
}

function applyTodoSqlOrder(
  q: any,
  spec: ReadonlyArray<{ column: string; ascending: boolean; nullsFirst?: boolean }>,
): any {
  let next = q;
  for (const step of spec) {
    next = next.order(step.column, {
      ascending: step.ascending,
      ...(step.nullsFirst === undefined ? {} : { nullsFirst: step.nullsFirst }),
    });
  }
  return next;
}

/**
 * Org ToDos for one board owner (`ownerUserId` = workspace subject, see `todoBoardSubjectUserId`).
 * Full-set read — used when search or MEMBER_ALL archived-client exclusion needs every owner row.
 */
async function loadOrgTodos(params: {
  orgId: string;
  active: boolean;
  authorizedClientIds: string[] | null;
  ownerUserId: string;
}): Promise<TodoRow[]> {
  const { data, error } = await applyTodoClientAcl(
    todoOwnerBaseQuery({ ...params, withCount: false }),
    params.authorizedClientIds,
  );
  if (error) throw new Error(error.message ?? 'Failed to load todos');
  return (data ?? []) as TodoRow[];
}

async function loadOrgTodosPage(params: {
  orgId: string;
  active: boolean;
  authorizedClientIds: string[] | null;
  ownerUserId: string;
  page: number;
  pageSize: number;
  order: 'board' | 'archive';
  filterPriority?: number | null | 'none';
}): Promise<{ rows: TodoRow[]; total: number }> {
  let q = applyTodoClientAcl(
    todoOwnerBaseQuery({ ...params, withCount: true }),
    params.authorizedClientIds,
  );
  if (params.filterPriority === 'none') q = q.is('priority', null);
  else if (typeof params.filterPriority === 'number') q = q.eq('priority', params.filterPriority);
  q = applyTodoSqlOrder(q, params.order === 'board' ? TODO_BOARD_SQL_ORDER : TODO_ARCHIVE_SQL_ORDER);
  const page = Math.max(1, params.page);
  const from = (page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  const { data, error, count } = await q.range(from, to);
  if (error) throw new Error(error.message ?? 'Failed to load todos');
  const rows = (data ?? []) as TodoRow[];
  return { rows, total: count ?? rows.length };
}

/**
 * Non-OFFICE workspaces with an unlimited ACL must not list ToDos of archived/missing Core clients.
 * One-time ToDos have no Core client — they are never filtered here. (Other access kinds are already limited
 * by the ACL read in `loadOrgTodos`.)
 */
function archivedClientFilterApplies(access: OrganizationClientAccessScope, rows: TodoRow[]): boolean {
  return access.kind !== 'OFFICE' && access.authorized_client_ids === null && rows.length > 0;
}

function excludeArchivedClientTodos(rows: TodoRow[], clientMap: ClientIdentityMap): TodoRow[] {
  return rows.filter((r) => {
    if (r.client_id == null) return true;
    const c = clientMap.get(r.client_id);
    return c != null && !c.is_archived;
  });
}

function filterTodosForWorkspace(
  rows: TodoRow[],
  workspace: ClientOperationsWorkspaceResolution,
  materializationAccess: OrganizationClientAccessScope,
): TodoRow[] {
  return rows.filter((r) => taskMatchesWorkspaceProjection(r, workspace, materializationAccess));
}

function boardAllowedActions(ctx: RequestContext): string[] {
  if (!canEditClientOperations(ctx)) return ['view_todo_board', 'view_todo_archive'];
  return [
    'view_todo_board',
    'view_todo_archive',
    'create_client_operations_todo',
    'update_client_operations_todo',
    'update_client_operations_todo_progress_note',
    'complete_client_operations_todo',
    'reopen_client_operations_todo',
  ];
}

type ResolvedTodoWorkspace = Awaited<ReturnType<typeof resolveWorkspace>>;

function workspaceScopeToken(workspace: ClientOperationsWorkspaceResolution): 'office' | 'my' | 'staff' {
  return workspace.scope_kind === 'OFFICE' ? 'office' : workspace.scope_kind === 'MY' ? 'my' : 'staff';
}

/**
 * Scoped ToDo rows (owner + ACL + archived-client rules) and the client identities that were already loaded
 * while scoping/searching. Client identities are read ONCE per aggregate: only when the archived-client rule
 * or a text search needs the whole scoped set; otherwise only for the visible page (see `hydrateTodoCards`).
 */
async function loadScopedTodos(params: {
  resolved: ResolvedTodoWorkspace;
  active: boolean;
  q: string;
}): Promise<{ rows: TodoRow[]; clientMap: ClientIdentityMap | null }> {
  const { orgId, workspace, materializationAccess } = params.resolved;
  let rows = await loadOrgTodos({
    orgId,
    active: params.active,
    authorizedClientIds: materializationAccess.authorized_client_ids,
    ownerUserId: todoBoardSubjectUserId(workspace),
  });
  let clientMap: ClientIdentityMap | null = null;
  const needsArchiveRule = archivedClientFilterApplies(materializationAccess, rows);
  if (needsArchiveRule || (params.q && rows.length > 0)) {
    clientMap = await loadClientIdentityMap(
      orgId,
      rows.map((r) => r.client_id),
    );
  }
  if (needsArchiveRule && clientMap) rows = excludeArchivedClientTodos(rows, clientMap);
  rows = filterTodosForWorkspace(rows, workspace, materializationAccess);
  if (params.q) {
    const map = clientMap;
    rows = rows.filter((r) => {
      const p = buildTodoClientPresentation(r, r.client_id ? map?.get(r.client_id) : undefined);
      const hay = [r.task_text, p.display_name ?? '', p.tax_id ?? ''].join(' ').toLowerCase();
      return hay.includes(params.q);
    });
  }
  return { rows, clientMap };
}

async function loadSqlPagedTodos(params: {
  resolved: ResolvedTodoWorkspace;
  active: boolean;
  page: number;
  order: 'board' | 'archive';
  filterPriority?: number | null | 'none';
}): Promise<{ rows: TodoRow[]; total: number; page: number }> {
  const { orgId, workspace, materializationAccess } = params.resolved;
  const shared = {
    orgId,
    active: params.active,
    authorizedClientIds: materializationAccess.authorized_client_ids,
    ownerUserId: todoBoardSubjectUserId(workspace),
    pageSize: CLIENT_OPERATIONS_TODO_PAGE_SIZE,
    order: params.order,
    filterPriority: params.filterPriority,
  };
  let loaded = await loadOrgTodosPage({ ...shared, page: params.page });
  const pagination = buildTodoPagination({ total: loaded.total, page: params.page });
  if (pagination.page !== params.page && loaded.total > 0) {
    loaded = await loadOrgTodosPage({ ...shared, page: pagination.page });
  }
  const rows = filterTodosForWorkspace(loaded.rows, workspace, materializationAccess);
  return { rows, total: loaded.total, page: pagination.page };
}

async function buildTodoBoardAggregate(
  ctx: RequestContext,
  resolved: ResolvedTodoWorkspace,
  query: { page?: unknown; q?: string | null },
): Promise<ClientOperationsTodoBoardAggregate> {
  const { orgId, workspace, materializationAccess } = resolved;
  const pageReq = normalizeTodoPage(query.page);
  const q = String(query.q ?? '').trim().toLowerCase();
  const needsFullScan = todoAggregateNeedsFullOwnerScan({
    searchQ: q,
    accessKind: materializationAccess.kind,
    authorizedClientIds: materializationAccess.authorized_client_ids,
  });
  let pageRows: TodoRow[];
  let pagination: ReturnType<typeof buildTodoPagination>;
  let clientMap: ClientIdentityMap | null = null;
  if (needsFullScan) {
    const loaded = await loadScopedTodos({ resolved, active: true, q });
    const scoped = loaded.rows.sort(compareTodosForBoardOrder);
    pagination = buildTodoPagination({ total: scoped.length, page: pageReq });
    pageRows = sliceTodoPage(scoped, pagination.page);
    clientMap = loaded.clientMap;
  } else {
    const paged = await loadSqlPagedTodos({
      resolved,
      active: true,
      page: pageReq,
      order: 'board',
    });
    pageRows = [...paged.rows].sort(compareTodosForBoardOrder);
    pagination = buildTodoPagination({ total: paged.total, page: paged.page });
  }
  const tasks = await hydrateTodoCards({
    ctx,
    orgId,
    rows: pageRows,
    workspace,
    materializationAccess,
    clientMap,
  });

  return {
    title_he: 'ToDo List',
    workspace: workspaceAggregateContract(workspace),
    summary: {
      active_total: pagination.total,
      page_size: CLIENT_OPERATIONS_TODO_PAGE_SIZE,
    },
    pagination,
    ordering: {
      primary: 'priority_asc_nulls_last',
      secondary: 'created_at_asc',
      tertiary: 'id_asc',
    },
    tasks,
    field_limits: {
      progress_note_max_length: CLIENT_OPERATIONS_TODO_PROGRESS_NOTE_MAX,
      completion_reason_max_length: CLIENT_OPERATIONS_TODO_COMPLETION_REASON_MAX,
    },
    available_clients_hint: {
      search_endpoint: 'todo_client_options',
      note_he: 'חיפוש לקוחות מורשה לפי מרחב העבודה',
      one_time_client: {
        allowed: canEditClientOperations(ctx),
        name_max_length: CLIENT_OPERATIONS_TODO_EXTERNAL_CLIENT_NAME_MAX,
        tax_id_max_length: CLIENT_OPERATIONS_TODO_EXTERNAL_CLIENT_TAX_ID_MAX,
      },
    },
    allowed_actions: boardAllowedActions(ctx),
    query: {
      page: pagination.page,
      q: q || null,
      workspace_scope: workspaceScopeToken(workspace),
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  };
}

export async function getClientOperationsTodoBoard(
  ctx: RequestContext,
  query: ClientOperationsWorkspaceRequested & { page?: unknown; q?: string | null } = {},
): Promise<ClientOperationsTodoBoardAggregate> {
  return buildTodoBoardAggregate(ctx, await resolveWorkspace(ctx, query), query);
}

type ArchiveQuery = {
  page?: unknown;
  q?: string | null;
  filter_priority?: string | null;
};

async function buildTodoArchiveAggregate(
  ctx: RequestContext,
  resolved: ResolvedTodoWorkspace,
  query: ArchiveQuery,
): Promise<ClientOperationsTodoArchiveAggregate> {
  const { orgId, workspace, materializationAccess } = resolved;
  const pageReq = normalizeTodoPage(query.page);
  const q = String(query.q ?? '').trim().toLowerCase();
  const filterPriorityRaw = String(query.filter_priority ?? '').trim();
  let filterPriority: number | null | 'none' | undefined;
  if (!filterPriorityRaw || filterPriorityRaw === 'all') filterPriority = undefined;
  else if (filterPriorityRaw === 'none') filterPriority = 'none';
  else filterPriority = safeNormalizePriority(filterPriorityRaw);

  // The whole archive is never hydrated just to render one page: client identities are loaded for the full
  // set only when a text search / MEMBER_ALL archive rule needs them; otherwise SQL pages 25 rows.
  const needsFullScan = todoAggregateNeedsFullOwnerScan({
    searchQ: q,
    accessKind: materializationAccess.kind,
    authorizedClientIds: materializationAccess.authorized_client_ids,
  });
  let pageRows: TodoRow[];
  let pagination: ReturnType<typeof buildTodoPagination>;
  let clientMap: ClientIdentityMap | null = null;
  if (needsFullScan) {
    const loaded = await loadScopedTodos({ resolved, active: false, q });
    let scoped = loaded.rows;
    if (filterPriority === 'none') {
      scoped = scoped.filter((r) => r.priority == null);
    } else if (typeof filterPriority === 'number') {
      scoped = scoped.filter((r) => r.priority === filterPriority);
    }
    scoped = scoped.sort((a, b) => {
      const ca = String(a.completed_at ?? '');
      const cb = String(b.completed_at ?? '');
      if (ca !== cb) return ca > cb ? -1 : 1;
      return String(a.id) < String(b.id) ? -1 : 1;
    });
    pagination = buildTodoPagination({ total: scoped.length, page: pageReq });
    pageRows = sliceTodoPage(scoped, pagination.page);
    clientMap = loaded.clientMap;
  } else {
    const paged = await loadSqlPagedTodos({
      resolved,
      active: false,
      page: pageReq,
      order: 'archive',
      filterPriority,
    });
    pageRows = [...paged.rows].sort((a, b) => {
      const ca = String(a.completed_at ?? '');
      const cb = String(b.completed_at ?? '');
      if (ca !== cb) return ca > cb ? -1 : 1;
      return String(a.id) < String(b.id) ? -1 : 1;
    });
    pagination = buildTodoPagination({ total: paged.total, page: paged.page });
  }
  const tasks = await hydrateTodoCards({
    ctx,
    orgId,
    rows: pageRows,
    workspace,
    materializationAccess,
    clientMap,
  });

  return {
    title_he: 'ארכיון ToDo',
    workspace: workspaceAggregateContract(workspace),
    summary: {
      archive_total: pagination.total,
      page_size: CLIENT_OPERATIONS_TODO_PAGE_SIZE,
    },
    pagination,
    tasks,
    allowed_actions: boardAllowedActions(ctx).filter(
      (a) => a === 'view_todo_archive' || a === 'reopen_client_operations_todo',
    ),
    query: {
      page: pagination.page,
      q: q || null,
      filter_priority: filterPriorityRaw || null,
      workspace_scope: workspaceScopeToken(workspace),
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  };
}

export async function getClientOperationsTodoArchive(
  ctx: RequestContext,
  query: ClientOperationsWorkspaceRequested & ArchiveQuery = {},
): Promise<ClientOperationsTodoArchiveAggregate> {
  return buildTodoArchiveAggregate(ctx, await resolveWorkspace(ctx, query), query);
}

export async function searchClientOperationsTodoClientOptions(
  ctx: RequestContext,
  query: ClientOperationsWorkspaceRequested & { q?: string | null; limit?: unknown } = {},
): Promise<{ options: ClientOperationsTodoClientOption[]; has_more: boolean }> {
  // Authorization first: the workspace (OFFICE / MY / STAFF) + client ACL decide the candidate set.
  const { orgId, materializationAccess } = await resolveWorkspace(ctx, query);
  const tokens = normalizeTodoClientSearchTokens(query.q);
  const limit = normalizeTodoClientOptionsLimit(query.limit);

  let clientQuery = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false);

  if (materializationAccess.authorized_client_ids !== null) {
    if (materializationAccess.authorized_client_ids.length === 0) {
      return { options: [], has_more: false };
    }
    clientQuery = clientQuery.in('id', materializationAccess.authorized_client_ids);
  }

  // The typed text is matched IN THE DATABASE inside the authorized set (case-insensitive substring on
  // display name / tax id, every token must match). The previous version read only the first 200 clients
  // alphabetically and filtered in memory, so clients beyond that were unreachable by typing.
  for (const token of tokens) {
    clientQuery = clientQuery.or(`display_name.ilike.%${token}%,tax_id.ilike.%${token}%`);
  }

  // limit + 1 → `has_more` without a count query. Only the visible page is ever returned/rendered.
  const { data, error } = await clientQuery
    .order('display_name', { ascending: true })
    .limit(limit + 1);
  if (error) throw new Error(error.message ?? 'Failed to search clients');

  const rows = (data ?? []) as Array<{ id: string; display_name: string | null; tax_id: string | null }>;
  return {
    options: rows.slice(0, limit).map((r) => ({
      client_id: r.id,
      display_name: r.display_name,
      tax_id: r.tax_id,
    })),
    has_more: rows.length > limit,
  };
}

/** Await every promise, then rethrow the FIRST failure in declaration order (deterministic error precedence). */
async function allInOrder<T extends readonly unknown[]>(
  promises: readonly [...{ [K in keyof T]: PromiseLike<T[K]> }],
): Promise<T> {
  const settled = await Promise.allSettled(promises);
  for (const s of settled) if (s.status === 'rejected') throw s.reason;
  return settled.map((s) => (s as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

/** The ToDo owner (stored in assigned_to_user_id) must be able to see the client of the ToDo. */
async function assertAssigneeCanAccessClient(params: {
  organizationId: string;
  assigneeUserId: string;
  clientId: string;
}): Promise<void> {
  // ONE read of the eligible members answers both questions (eligibility + role). It used to be issued twice
  // (once inside `assertUserIsActiveHandlerEligible`, once here) — the same org-wide listing, two round trips'
  // worth of work. The denial is identical to what `assertUserIsActiveHandlerEligible` throws.
  const members = await listActiveHandlerEligibleMembers(params.organizationId);
  const member = members.find((m) => m.user_id === params.assigneeUserId);
  if (!member) {
    throw forbidden('Assigned handler must be an active organization member with client-handling access');
  }
  if (roleHasOfficeClientAccess(member.role_code)) return;
  const [scope, clientRow] = await allInOrder([
    resolveOrganizationClientAccessScope({
      organizationId: params.organizationId,
      viewerUserId: params.assigneeUserId,
      roleCode: member.role_code,
    }),
    supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', params.organizationId)
      .eq('id', params.clientId)
      .eq('is_archived', false)
      .maybeSingle(),
  ] as const);
  if (!clientIdIsAuthorized(scope, params.clientId)) {
    throw forbidden('Assignee cannot access client', 'TODO_ASSIGNEE_CLIENT_ACCESS_FORBIDDEN');
  }
  if (!clientRow.data) throw forbidden('Assignee cannot access client', 'TODO_ASSIGNEE_CLIENT_ACCESS_FORBIDDEN');
}

async function loadTodoOrForbidden(orgId: string, todoId: string): Promise<TodoRow> {
  const id = String(todoId ?? '').trim();
  if (!id) throw forbidden('ToDo not found');
  const { data, error } = await supabaseAdmin
    .from('client_operations_todos')
    .select(TODO_ROW_COLUMNS)
    .eq('organization_id', orgId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message ?? 'Failed to load todo');
  if (!data) throw forbidden('ToDo not found');
  return data as TodoRow;
}

function assertCanMutateTodo(params: {
  ctx: RequestContext;
  task: TodoRow;
  workspace: ClientOperationsWorkspaceResolution;
  materializationAccess: OrganizationClientAccessScope;
}): void {
  const { ctx, task, workspace, materializationAccess } = params;
  if (!canEditClientOperations(ctx)) {
    throw forbidden('Client Operations edit required', 'CLIENT_OPERATIONS_EDIT_FORBIDDEN');
  }
  if (!taskMatchesWorkspaceProjection(task, workspace, materializationAccess)) {
    throw forbidden('ToDo not found');
  }
  const isOfficeManager = roleHasOfficeAdministration(ctx.membership?.roleCode);
  const isAssignee = task.assigned_to_user_id === ctx.user.id;
  if (!isOfficeManager && !isAssignee) {
    throw forbidden('ToDo not found');
  }
}

type TodoCommandBase = {
  workspace_scope?: unknown;
  workspace_subject_user_id?: unknown;
  page?: unknown;
  q?: unknown;
};

function requestedWorkspaceOf(body: TodoCommandBase): ClientOperationsWorkspaceRequested {
  return {
    workspace_scope: typeof body.workspace_scope === 'string' ? body.workspace_scope : null,
    workspace_subject_user_id:
      typeof body.workspace_subject_user_id === 'string' ? body.workspace_subject_user_id : null,
  };
}

function boardQueryOf(body: TodoCommandBase): { page: unknown; q: string | null } {
  return { page: body.page, q: typeof body.q === 'string' ? body.q : null };
}

/**
 * Workspace authorization + the target ToDo for a mutation. The ToDo read starts together with the workspace
 * resolution (independent reads) but is only used after the workspace was authorized, and the workspace
 * error still takes precedence. The resolved workspace is reused for the refreshed aggregate, so a command
 * resolves membership/ACL scope once instead of twice.
 */
async function resolveWorkspaceAndTodo(
  ctx: RequestContext,
  body: TodoCommandBase & { todo_id?: unknown },
): Promise<{ resolved: ResolvedTodoWorkspace; task: TodoRow; todoId: string; requested: ClientOperationsWorkspaceRequested }> {
  const requested = requestedWorkspaceOf(body);
  const todoId = String(body.todo_id ?? '').trim();
  const taskPromise = loadTodoOrForbidden(assertOrg(ctx), todoId);
  taskPromise.catch(() => undefined); // surfaced below, after the workspace result
  const resolved = await resolveWorkspace(ctx, requested);
  const task = await taskPromise;
  assertCanMutateTodo({ ctx, task, workspace: resolved.workspace, materializationAccess: resolved.materializationAccess });
  return { resolved, task, todoId, requested };
}

/** Audit + full refreshed board aggregate for the same workspace (independent → concurrent). */
async function auditAndRefreshBoard(
  ctx: RequestContext,
  resolved: ResolvedTodoWorkspace,
  body: TodoCommandBase,
  audit: Parameters<typeof writeAudit>[0] | null,
): Promise<ClientOperationsTodoBoardAggregate> {
  const [, board] = await Promise.all([
    audit ? writeAudit(audit) : Promise.resolve(),
    buildTodoBoardAggregate(ctx, resolved, boardQueryOf(body)),
  ]);
  return board;
}

export async function createClientOperationsTodo(
  ctx: RequestContext,
  body: TodoCommandBase & {
    client_id?: unknown;
    external_client_name?: unknown;
    external_client_tax_id?: unknown;
    task_text?: unknown;
    priority?: unknown;
    progress_note?: unknown;
  },
): Promise<ClientOperationsTodoBoardAggregate> {
  if (!canEditClientOperations(ctx)) {
    throw forbidden('Client Operations edit required', 'CLIENT_OPERATIONS_EDIT_FORBIDDEN');
  }
  const requested = requestedWorkspaceOf(body);
  const resolved = await resolveWorkspace(ctx, requested);
  const { orgId, workspace, materializationAccess } = resolved;

  // Exactly one client identity mode, validated here (never by the frontend):
  //  - canonical: Core client the workspace may access (existing ACL rules, unchanged)
  //  - one-time: name (+ optional tax id) that lives on the ToDo only — no Core client, profile, ACL or id.
  let identity: ReturnType<typeof resolveTodoClientIdentityInput>;
  try {
    identity = resolveTodoClientIdentityInput(body);
  } catch (e) {
    mapPriorityError(e);
  }
  // Ownership is derived from the authorized workspace — a client-supplied assignee is never read.
  const assigneeId = todoBoardSubjectUserId(workspace);

  // The actor's client access and the assignee's eligibility/access are independent LIVE reads: they are started
  // together (one network round trip instead of two in a row) and EVALUATED in the original order below, so every
  // denial and its precedence is unchanged: client access → input validation → assignee.
  const assigneeCheck: Promise<void> =
    identity.mode === 'canonical'
      ? assertAssigneeCanAccessClient({
          organizationId: orgId,
          assigneeUserId: assigneeId,
          clientId: identity.client_id,
        })
      : // No client to authorize — the owner (workspace subject) must still be an eligible active member.
        assertUserIsActiveHandlerEligible(orgId, assigneeId);
  assigneeCheck.catch(() => undefined); // observed (and rethrown) below, after the earlier checks

  if (identity.mode === 'canonical') {
    await assertCanAccessClientFromContext(ctx, identity.client_id, materializationAccess);
    if (!clientIdIsAuthorized(materializationAccess, identity.client_id)) {
      throw forbidden('Client not found');
    }
  }

  const taskText = safeNormalizeText(body.task_text);
  const priority =
    body.priority === undefined ? null : safeNormalizePriority(body.priority === '' ? null : body.priority);
  let progressNote: string | null;
  try {
    progressNote = normalizeTodoProgressNote(body.progress_note);
  } catch (e) {
    mapPriorityError(e);
  }

  await assigneeCheck;
  const clientId = identity.mode === 'canonical' ? identity.client_id : null;

  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('client_operations_todos')
    .insert({
      organization_id: orgId,
      client_id: clientId,
      external_client_name: identity.mode === 'one_time' ? identity.external_client_name : null,
      external_client_tax_id: identity.mode === 'one_time' ? identity.external_client_tax_id : null,
      assigned_to_user_id: assigneeId,
      task_text: taskText,
      priority,
      progress_note: progressNote,
      created_at: now,
      created_by_user_id: ctx.user.id,
      updated_at: now,
      updated_by_user_id: ctx.user.id,
      completed_at: null,
      completed_by_user_id: null,
    })
    .select('id')
    .single();
  if (error) throw new AppError(500, error.message || 'Failed to create todo', 'SUPABASE_ERROR');

  return auditAndRefreshBoard(ctx, resolved, body, {
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_todo',
    entityId: String((data as { id: string }).id),
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_TODO_CREATED,
    payload: {
      todo_id: (data as { id: string }).id,
      client_id: clientId,
      is_one_time: identity.mode === 'one_time',
      external_client_name: identity.mode === 'one_time' ? identity.external_client_name : null,
      has_external_client_tax_id: identity.mode === 'one_time' && identity.external_client_tax_id != null,
      assigned_to_user_id: assigneeId,
      priority,
      progress_note: progressNote,
      workspace_scope_kind: workspace.scope_kind,
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  });
}

export async function updateClientOperationsTodo(
  ctx: RequestContext,
  body: TodoCommandBase & {
    todo_id?: unknown;
    task_text?: unknown;
    priority?: unknown;
    external_client_name?: unknown;
    external_client_tax_id?: unknown;
  },
): Promise<ClientOperationsTodoBoardAggregate> {
  const { resolved, task, todoId } = await resolveWorkspaceAndTodo(ctx, body);
  const { orgId, workspace } = resolved;
  if (task.completed_at != null) {
    throw badRequest('Cannot update completed ToDo; reopen first', 'TODO_ALREADY_COMPLETED');
  }
  const isOneTime = task.client_id == null;
  const externalFieldsSent =
    body.external_client_name !== undefined || body.external_client_tax_id !== undefined;
  if (externalFieldsSent && !isOneTime) {
    // A canonical-client ToDo is never turned into / mixed with a one-time client, and never reassigned.
    throw badRequest(
      'external client fields apply to one-time client ToDos only',
      'TODO_CLIENT_NOT_ONE_TIME',
    );
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    updated_by_user_id: ctx.user.id,
  };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};

  if (body.task_text !== undefined) {
    const text = safeNormalizeText(body.task_text);
    if (text !== task.task_text) {
      before.task_text = task.task_text;
      after.task_text = text;
      patch.task_text = text;
    }
  }
  if (body.priority !== undefined) {
    const priority = safeNormalizePriority(body.priority === '' ? null : body.priority);
    if (priority !== task.priority) {
      before.priority = task.priority;
      after.priority = priority;
      patch.priority = priority;
    }
  }
  // One-time client fields belong to the ToDo itself (never Core): editable through this named command.
  if (isOneTime && body.external_client_name !== undefined) {
    let name: string;
    try {
      name = normalizeTodoExternalClientName(body.external_client_name);
    } catch (e) {
      mapPriorityError(e);
    }
    if (name !== task.external_client_name) {
      before.external_client_name = task.external_client_name;
      after.external_client_name = name;
      patch.external_client_name = name;
    }
  }
  if (isOneTime && body.external_client_tax_id !== undefined) {
    let taxId: string | null;
    try {
      taxId = normalizeTodoExternalClientTaxId(body.external_client_tax_id);
    } catch (e) {
      mapPriorityError(e);
    }
    if (taxId !== (task.external_client_tax_id ?? null)) {
      // Value itself is not copied into the audit payload; only that it changed / is now set.
      before.has_external_client_tax_id = task.external_client_tax_id != null;
      after.has_external_client_tax_id = taxId != null;
      patch.external_client_tax_id = taxId;
    }
  }
  // Ownership never changes through ToDo commands: the board owner is the workspace subject (no reassignment).

  if (Object.keys(after).length === 0) {
    return buildTodoBoardAggregate(ctx, resolved, boardQueryOf(body));
  }

  const { error } = await supabaseAdmin
    .from('client_operations_todos')
    .update(patch)
    .eq('organization_id', orgId)
    .eq('id', todoId);
  if (error) throw new AppError(500, error.message || 'Failed to update todo', 'SUPABASE_ERROR');

  return auditAndRefreshBoard(ctx, resolved, body, {
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_todo',
    entityId: todoId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_TODO_UPDATED,
    payload: {
      todo_id: todoId,
      client_id: task.client_id,
      is_one_time: task.client_id == null,
      before,
      after,
      workspace_scope_kind: workspace.scope_kind,
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  });
}

/**
 * Named command `update_client_operations_todo_progress_note` — שלב טיפול.
 * One user action (edit / clear the note) = one command. Free text only: it never changes completion state,
 * priority or any workflow. Returns the full refreshed board aggregate.
 */
export async function updateClientOperationsTodoProgressNote(
  ctx: RequestContext,
  body: TodoCommandBase & { todo_id?: unknown; progress_note?: unknown },
): Promise<ClientOperationsTodoBoardAggregate> {
  const { resolved, task, todoId } = await resolveWorkspaceAndTodo(ctx, body);
  const { orgId, workspace } = resolved;
  if (task.completed_at != null) {
    throw badRequest('Cannot update completed ToDo; reopen first', 'TODO_ALREADY_COMPLETED');
  }
  let note: string | null;
  try {
    note = normalizeTodoProgressNote(body.progress_note);
  } catch (e) {
    mapPriorityError(e);
  }
  const previous = task.progress_note ?? null;
  if (note === previous) {
    return buildTodoBoardAggregate(ctx, resolved, boardQueryOf(body));
  }

  const { error } = await supabaseAdmin
    .from('client_operations_todos')
    .update({
      progress_note: note,
      updated_at: new Date().toISOString(),
      updated_by_user_id: ctx.user.id,
    })
    .eq('organization_id', orgId)
    .eq('id', todoId)
    .is('completed_at', null);
  if (error) throw new AppError(500, error.message || 'Failed to update todo progress note', 'SUPABASE_ERROR');

  return auditAndRefreshBoard(ctx, resolved, body, {
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_todo',
    entityId: todoId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_TODO_PROGRESS_NOTE_UPDATED,
    payload: {
      todo_id: todoId,
      client_id: task.client_id,
      is_one_time: task.client_id == null,
      before: { progress_note: previous },
      after: { progress_note: note },
      workspace_scope_kind: workspace.scope_kind,
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  });
}

export async function completeClientOperationsTodo(
  ctx: RequestContext,
  body: TodoCommandBase & { todo_id?: unknown; completion_reason?: unknown },
): Promise<ClientOperationsTodoBoardAggregate> {
  const { resolved, task, todoId } = await resolveWorkspaceAndTodo(ctx, body);
  const { orgId, workspace } = resolved;
  if (task.completed_at != null) {
    // Already completed (e.g. double submit): no second completion, the existing reason is never overwritten.
    return buildTodoBoardAggregate(ctx, resolved, boardQueryOf(body));
  }
  let completionReason: string | null;
  try {
    completionReason = normalizeTodoCompletionReason(body.completion_reason);
  } catch (e) {
    mapPriorityError(e);
  }

  // ONE atomic UPDATE: completion fields + reason together. Guarded by `completed_at IS NULL` so concurrent
  // submits cannot complete twice or overwrite the first completion's reason / audit.
  const now = new Date().toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from('client_operations_todos')
    .update({
      completed_at: now,
      completed_by_user_id: ctx.user.id,
      completion_reason: completionReason,
      updated_at: now,
      updated_by_user_id: ctx.user.id,
    })
    .eq('organization_id', orgId)
    .eq('id', todoId)
    .is('completed_at', null)
    .select('id');
  if (error) throw new AppError(500, error.message || 'Failed to complete todo', 'SUPABASE_ERROR');
  if (!Array.isArray(updated) || updated.length === 0) {
    return buildTodoBoardAggregate(ctx, resolved, boardQueryOf(body));
  }

  return auditAndRefreshBoard(ctx, resolved, body, {
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_todo',
    entityId: todoId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_TODO_COMPLETED,
    payload: {
      todo_id: todoId,
      client_id: task.client_id,
      is_one_time: task.client_id == null,
      assigned_to_user_id: task.assigned_to_user_id,
      completed_at: now,
      completion_reason: completionReason,
      workspace_scope_kind: workspace.scope_kind,
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  });
}

/** Refreshed truth after reopen — both surfaces when archive context is requested. */
export type ClientOperationsTodoReopenResult = {
  board: ClientOperationsTodoBoardAggregate;
  archive: ClientOperationsTodoArchiveAggregate;
};

export async function reopenClientOperationsTodo(
  ctx: RequestContext,
  body: TodoCommandBase & {
    todo_id?: unknown;
    return_archive?: unknown;
    query?: unknown;
    board_page?: unknown;
    board_q?: unknown;
  },
): Promise<ClientOperationsTodoBoardAggregate | ClientOperationsTodoReopenResult> {
  const { resolved, task, todoId } = await resolveWorkspaceAndTodo(ctx, body);
  const { orgId, workspace } = resolved;

  const qObj =
    body.query && typeof body.query === 'object' && !Array.isArray(body.query)
      ? (body.query as Record<string, unknown>)
      : {};
  const boardPage = body.board_page ?? qObj.board_page ?? body.page;
  const boardQ =
    typeof body.board_q === 'string'
      ? body.board_q
      : typeof qObj.board_q === 'string'
        ? qObj.board_q
        : typeof body.q === 'string'
          ? body.q
          : null;

  const refreshed = async (
    audit: Parameters<typeof writeAudit>[0] | null,
  ): Promise<ClientOperationsTodoBoardAggregate | ClientOperationsTodoReopenResult> => {
    if (body.return_archive === true) {
      const [, board, archive] = await Promise.all([
        audit ? writeAudit(audit) : Promise.resolve(),
        buildTodoBoardAggregate(ctx, resolved, { page: boardPage, q: boardQ }),
        buildTodoArchiveAggregate(ctx, resolved, {
          page: body.page,
          q: typeof body.q === 'string' ? body.q : typeof qObj.q === 'string' ? qObj.q : null,
          filter_priority: typeof qObj.filter_priority === 'string' ? qObj.filter_priority : null,
        }),
      ]);
      return { board, archive };
    }
    const [, board] = await Promise.all([
      audit ? writeAudit(audit) : Promise.resolve(),
      buildTodoBoardAggregate(ctx, resolved, { page: boardPage, q: boardQ }),
    ]);
    return board;
  };

  if (task.completed_at == null) return refreshed(null);

  // Reopen clears the closure reason in the SAME update: a reason always belongs to one completion only.
  const now = new Date().toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from('client_operations_todos')
    .update({
      completed_at: null,
      completed_by_user_id: null,
      completion_reason: null,
      updated_at: now,
      updated_by_user_id: ctx.user.id,
    })
    .eq('organization_id', orgId)
    .eq('id', todoId)
    .not('completed_at', 'is', null)
    .select('id');
  if (error) throw new AppError(500, error.message || 'Failed to reopen todo', 'SUPABASE_ERROR');
  if (!Array.isArray(updated) || updated.length === 0) return refreshed(null);

  return refreshed({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_todo',
    entityId: todoId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_TODO_REOPENED,
    payload: {
      todo_id: todoId,
      client_id: task.client_id,
      is_one_time: task.client_id == null,
      assigned_to_user_id: task.assigned_to_user_id,
      previous_completed_at: task.completed_at,
      previous_completed_by_user_id: task.completed_by_user_id,
      previous_completion_reason: task.completion_reason ?? null,
      workspace_scope_kind: workspace.scope_kind,
      workspace_subject_user_id: workspace.workspace_subject_user_id,
    },
  });
}

export type ClientOperationsTodoCommandBody = {
  command?: unknown;
  todo_id?: unknown;
  client_id?: unknown;
  external_client_name?: unknown;
  external_client_tax_id?: unknown;
  task_text?: unknown;
  priority?: unknown;
  progress_note?: unknown;
  completion_reason?: unknown;
  workspace_scope?: unknown;
  workspace_subject_user_id?: unknown;
  page?: unknown;
  q?: unknown;
  return_archive?: unknown;
  query?: unknown;
};

function workspaceFromCommandBody(body: ClientOperationsTodoCommandBody): {
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
  page?: unknown;
  q?: string | null;
} {
  const qObj =
    body.query && typeof body.query === 'object' && !Array.isArray(body.query)
      ? (body.query as Record<string, unknown>)
      : {};
  return {
    workspace_scope:
      typeof body.workspace_scope === 'string'
        ? body.workspace_scope
        : typeof qObj.workspace_scope === 'string'
          ? qObj.workspace_scope
          : null,
    workspace_subject_user_id:
      typeof body.workspace_subject_user_id === 'string'
        ? body.workspace_subject_user_id
        : typeof qObj.workspace_subject_user_id === 'string'
          ? qObj.workspace_subject_user_id
          : null,
    page: body.page ?? qObj.page,
    q:
      typeof body.q === 'string'
        ? body.q
        : typeof qObj.q === 'string'
          ? qObj.q
          : null,
  };
}

export async function executeClientOperationsTodoCommand(
  ctx: RequestContext,
  body: ClientOperationsTodoCommandBody,
) {
  const command = String(body.command ?? '').trim();
  const ws = workspaceFromCommandBody(body);
  if (command === 'create_client_operations_todo') {
    return createClientOperationsTodo(ctx, { ...body, ...ws });
  }
  if (command === 'update_client_operations_todo') {
    return updateClientOperationsTodo(ctx, { ...body, ...ws });
  }
  if (command === 'update_client_operations_todo_progress_note') {
    return updateClientOperationsTodoProgressNote(ctx, { ...body, ...ws });
  }
  if (command === 'complete_client_operations_todo') {
    return completeClientOperationsTodo(ctx, { ...body, ...ws });
  }
  if (command === 'reopen_client_operations_todo') {
    return reopenClientOperationsTodo(ctx, { ...body, ...ws });
  }
  throw badRequest(`Unknown ToDo command: ${command || '(empty)'}`);
}
/**
 * Block client handler reassignment when active ToDos would become inaccessible
 * to their assignees under Stage 3 after the change.
 */
export async function assertNoIncompatibleActiveTodosForHandlerChange(params: {
  organizationId: string;
  clientId: string;
  afterHandlerUserId: string | null;
}): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_todos')
    .select('id, assigned_to_user_id, task_text')
    .eq('organization_id', params.organizationId)
    .eq('client_id', params.clientId)
    .is('completed_at', null);
  if (error) throw new Error(error.message ?? 'Failed to load active todos for handler check');

  const rows = (data ?? []) as Array<{
    id: string;
    assigned_to_user_id: string;
    task_text: string;
  }>;
  if (!rows.length) return;

  const assigneeIds = [...new Set(rows.map((r) => r.assigned_to_user_id))];
  const { data: memberships, error: memErr } = await supabaseAdmin
    .from('organization_memberships')
    .select('user_id, role_code, status')
    .eq('organization_id', params.organizationId)
    .in('user_id', assigneeIds);
  if (memErr) throw new Error(memErr.message ?? 'Failed to load assignee memberships');

  const roleByUser = new Map<string, string>();
  for (const m of (memberships ?? []) as Array<{
    user_id: string;
    role_code: string;
    status: string;
  }>) {
    if (m.status === 'active') roleByUser.set(m.user_id, m.role_code);
  }

  const conflicting: typeof rows = [];
  for (const r of rows) {
    const role = roleByUser.get(r.assigned_to_user_id) ?? 'staff';
    const scope = await resolveOrganizationClientAccessScope({
      organizationId: params.organizationId,
      viewerUserId: r.assigned_to_user_id,
      roleCode: role,
    });
    const retains = assigneeWouldRetainClientAccessAfterHandlerChange({
      assigneeUserId: r.assigned_to_user_id,
      assigneeHasOfficeAccess: roleHasOfficeClientAccess(role),
      assigneeHasClientVisibility: clientIdIsAuthorized(scope, params.clientId),
      afterHandlerUserId: params.afterHandlerUserId,
    });
    if (!retains) conflicting.push(r);
  }

  if (!conflicting.length) return;

  throwHandlerTodoConflict(params.clientId, conflicting);
}

type HandlerTodoConflictRow = {
  id: string;
  assigned_to_user_id: string;
  task_text: string;
};

function throwHandlerTodoConflict(clientId: string, conflicting: HandlerTodoConflictRow[]): never {
  throw conflict(
    'Active ToDo tasks block client handler reassignment',
    'CLIENT_HANDLER_TODO_CONFLICT',
    {
      client_id: clientId,
      conflicting_todo_count: conflicting.length,
      conflicting_todos: conflicting.slice(0, 50).map((t) => ({
        todo_id: t.id,
        assigned_to_user_id: t.assigned_to_user_id,
        task_text_preview: t.task_text.slice(0, 120),
      })),
    },
  );
}

/**
 * Same ToDo ACL gate as the single-client assert, with one org-scoped todos read
 * and one memberships read for the whole id set. Throws before any handler write.
 */
export async function assertNoIncompatibleActiveTodosForHandlerChangeBulk(params: {
  organizationId: string;
  clientIds: string[];
  afterHandlerUserId: string | null;
}): Promise<void> {
  const clientIds = [...new Set(params.clientIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (!clientIds.length) return;

  const { data, error } = await supabaseAdmin
    .from('client_operations_todos')
    .select('id, client_id, assigned_to_user_id, task_text')
    .eq('organization_id', params.organizationId)
    .in('client_id', clientIds)
    .is('completed_at', null);
  if (error) throw new Error(error.message ?? 'Failed to load active todos for handler check');

  const rows = (data ?? []) as Array<{
    id: string;
    client_id: string;
    assigned_to_user_id: string;
    task_text: string;
  }>;
  if (!rows.length) return;

  const assigneeIds = [...new Set(rows.map((r) => r.assigned_to_user_id).filter(Boolean))];
  const { data: memberships, error: memErr } = await supabaseAdmin
    .from('organization_memberships')
    .select('user_id, role_code, status')
    .eq('organization_id', params.organizationId)
    .in('user_id', assigneeIds);
  if (memErr) throw new Error(memErr.message ?? 'Failed to load assignee memberships');

  const roleByUser = new Map<string, string>();
  for (const m of (memberships ?? []) as Array<{
    user_id: string;
    role_code: string;
    status: string;
  }>) {
    if (m.status === 'active') roleByUser.set(m.user_id, m.role_code);
  }

  const { mapPool } = await import('./client-operations-bounded-pool.js');
  const uniqueAssignees = [...assigneeIds];
  const scopes = await mapPool(uniqueAssignees, 3, async (userId) => {
    const role = roleByUser.get(userId) ?? 'staff';
    const scope = await resolveOrganizationClientAccessScope({
      organizationId: params.organizationId,
      viewerUserId: userId,
      roleCode: role,
    });
    return { userId, role, scope };
  });
  const scopeByUser = new Map(scopes.map((row) => [row.userId, row]));

  const rowsByClient = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = rowsByClient.get(row.client_id) ?? [];
    list.push(row);
    rowsByClient.set(row.client_id, list);
  }

  for (const clientId of clientIds) {
    const clientRows = rowsByClient.get(clientId) ?? [];
    if (!clientRows.length) continue;
    const conflicting: HandlerTodoConflictRow[] = [];
    for (const r of clientRows) {
      const resolved = scopeByUser.get(r.assigned_to_user_id);
      const role = resolved?.role ?? 'staff';
      const scope = resolved?.scope;
      if (!scope) continue;
      const retains = assigneeWouldRetainClientAccessAfterHandlerChange({
        assigneeUserId: r.assigned_to_user_id,
        assigneeHasOfficeAccess: roleHasOfficeClientAccess(role),
        assigneeHasClientVisibility: clientIdIsAuthorized(scope, clientId),
        afterHandlerUserId: params.afterHandlerUserId,
      });
      if (!retains) conflicting.push(r);
    }
    if (conflicting.length) throwHandlerTodoConflict(clientId, conflicting);
  }
}
