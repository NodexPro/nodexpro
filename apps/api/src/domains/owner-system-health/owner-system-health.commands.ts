/**
 * Platform Owner named commands for system health diagnostics.
 * GET aggregate remains read-only.
 */

import type { RequestContext } from '../../shared/context.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import {
  refreshDatabaseAvailability,
  refreshDiskIoFacts,
  refreshRuntimeFacts,
} from '../../shared/performance-observability.js';
import { buildOwnerSystemHealthAggregate } from './owner-system-health.service.js';

export const REFRESH_PERFORMANCE_DIAGNOSTICS_COMMAND = 'refresh_performance_diagnostics';

export function isOwnerSystemHealthCommand(command: string): boolean {
  return command === REFRESH_PERFORMANCE_DIAGNOSTICS_COMMAND;
}

export async function executeOwnerRefreshPerformanceDiagnostics(
  ctx: RequestContext,
  payload: Record<string, unknown>,
) {
  assertPlatformOwner(ctx);
  await refreshDatabaseAvailability(true);
  await refreshRuntimeFacts(true);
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
