/** Frontend technical performance helpers. No business logic. */

export const FE_PERF_HEADER = 'x-nx-fe-perf';
export const CORRELATION_HEADER = 'x-correlation-id';

export const FE_OPERATION_KEYS = [
  'co.registry.read',
  'co.registry.command',
  'co.registry.search',
  'co.case.read',
  'co.case.command',
  'co.quick_profile.read',
  'co.accounting.modal.read',
  'co.accounting.command',
  'co.tax.command',
  'co.fees.command',
  'co.payroll.command',
  'co.documents.command',
  'co.notes.read',
  'co.notes.command',
  'co.todo.read',
  'co.todo.command',
  'co.annual.command',
  'co.history.command',
  'co.obligations.command',
  'co.secret.reveal',
  'owner.system_health.read',
  'api.other',
] as const;

export type FeOperationKey = (typeof FE_OPERATION_KEYS)[number];

const OPERATION_SET = new Set<string>(FE_OPERATION_KEYS);

export type FePerfPayload = {
  operation_key: FeOperationKey;
  fe_action_to_send_ms: number | null;
  fe_api_wait_ms: number | null;
  fe_apply_ms: number | null;
  fe_render_ms: number | null;
  fe_ready_ms: number | null;
  fe_requests: number;
  fe_cancelled: number;
  fe_duplicate: number;
  fe_long_tasks: number;
  correlation_id: string | null;
};

export function toRouteTemplate(path: string): string {
  const raw = String(path ?? '').split('?')[0] ?? '';
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

export function classifyFrontendOperation(method: string, path: string): FeOperationKey {
  const verb = String(method ?? 'GET').toUpperCase();
  const route = toRouteTemplate(path);
  if (route.includes('/owner/system-health')) return 'owner.system_health.read';
  if (!route.includes('/client-operations')) return 'api.other';
  if (route.includes('/registry/client-search')) return 'co.registry.search';
  if (route.includes('/registry/commands')) return 'co.registry.command';
  if (route.endsWith('/registry')) return verb === 'GET' ? 'co.registry.read' : 'api.other';
  if (route.includes('/quick-profile')) return 'co.quick_profile.read';
  if (route.includes('/todo')) return verb === 'GET' ? 'co.todo.read' : 'co.todo.command';
  if (route.includes('/operational-notes')) return verb === 'GET' ? 'co.notes.read' : 'co.notes.command';
  if (route.includes('/reveal-software-secret') || route.includes('/reveal-payment-secret')) return 'co.secret.reveal';
  if (route.includes('/accounting-settings') && verb === 'GET') return 'co.accounting.modal.read';
  if (route.includes('/accounting')) return verb === 'GET' ? 'co.accounting.modal.read' : 'co.accounting.command';
  if (route.includes('/tax')) return 'co.tax.command';
  if (route.includes('/fees')) return 'co.fees.command';
  if (route.includes('/payroll')) return 'co.payroll.command';
  if (route.includes('/documents')) return 'co.documents.command';
  if (route.includes('/annual')) return 'co.annual.command';
  if (route.includes('/history')) return 'co.history.command';
  if (route.includes('/obligations') || route.includes('/tasks')) return 'co.obligations.command';
  if (/\/clients\/:id$/.test(route)) return verb === 'GET' ? 'co.case.read' : 'co.case.command';
  if (route.includes('/clients/') && verb !== 'GET') return 'co.case.command';
  return 'api.other';
}

export function encodeFePerfHeader(payload: FePerfPayload): string {
  return JSON.stringify({
    operation_key: payload.operation_key,
    fe_action_to_send_ms: payload.fe_action_to_send_ms,
    fe_api_wait_ms: payload.fe_api_wait_ms,
    fe_apply_ms: payload.fe_apply_ms,
    fe_render_ms: payload.fe_render_ms,
    fe_ready_ms: payload.fe_ready_ms,
    fe_requests: payload.fe_requests,
    fe_cancelled: payload.fe_cancelled,
    fe_duplicate: payload.fe_duplicate,
    fe_long_tasks: payload.fe_long_tasks,
    correlation_id: payload.correlation_id,
  });
}

export function isInstrumentableOperation(key: FeOperationKey): boolean {
  return OPERATION_SET.has(key) && key !== 'api.other';
}

export function parseServerTimingTotal(header: string | null): number | null {
  if (!header) return null;
  const match = /(?:^|,\s*)total;dur=([0-9.]+)/i.exec(header);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

export function newCorrelationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000000';
}
