/**
 * Platform Owner named commands for system health diagnostics.
 * GET aggregate remains read-only.
 */

import type { RequestContext } from '../../shared/context.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { tooManyRequests } from '../../shared/errors.js';
import {
  isDiskIoDiagnosticsInFlight,
  refreshDiskIoFacts,
} from '../../shared/performance-observability.js';
import { buildOwnerSystemHealthAggregate } from './owner-system-health.service.js';

export const REFRESH_PERFORMANCE_DIAGNOSTICS_COMMAND = 'refresh_performance_diagnostics';
export const OWNER_DIAGNOSTICS_MIN_INTERVAL_MS = 120_000;

let lastOwnerDiagnosticsStartedAt = 0;

export function resetOwnerDiagnosticsRateLimitForTests(): void {
  lastOwnerDiagnosticsStartedAt = 0;
}

export function isOwnerSystemHealthCommand(command: string): boolean {
  return command === REFRESH_PERFORMANCE_DIAGNOSTICS_COMMAND;
}

export async function executeOwnerRefreshPerformanceDiagnostics(
  ctx: RequestContext,
  payload: Record<string, unknown>,
) {
  assertPlatformOwner(ctx);
  if (isDiskIoDiagnosticsInFlight()) {
    throw tooManyRequests('Performance diagnostics are already running.', 'DIAGNOSTICS_IN_FLIGHT');
  }
  const now = Date.now();
  if (lastOwnerDiagnosticsStartedAt > 0 && now - lastOwnerDiagnosticsStartedAt < OWNER_DIAGNOSTICS_MIN_INTERVAL_MS) {
    throw tooManyRequests(
      'Performance diagnostics can run at most once every 2 minutes.',
      'DIAGNOSTICS_RATE_LIMIT',
    );
  }
  lastOwnerDiagnosticsStartedAt = now;
  await refreshDiskIoFacts(true);
  const customerFilters = {
    severity: typeof payload.customer_severity === 'string' ? payload.customer_severity : null,
    module: typeof payload.customer_module === 'string' ? payload.customer_module : null,
    status: typeof payload.customer_status === 'string' ? payload.customer_status : null,
    problem_type: typeof payload.customer_problem_type === 'string' ? payload.customer_problem_type : null,
  };
  const aggregate = await buildOwnerSystemHealthAggregate(ctx, customerFilters);
  return {
    ok: true as const,
    command: REFRESH_PERFORMANCE_DIAGNOSTICS_COMMAND,
    refreshed: {
      aggregate_key: 'owner_system_health_aggregate',
      aggregate,
    },
  };
}
