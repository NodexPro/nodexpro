/**
 * Dev/ops helper — log JSON payload size breakdown for aggregate responses.
 * P11.5-D — emit [slow-aggregate] when duration exceeds threshold (never fails request).
 */

import { emitSlowAggregateWarning, jsonByteLength } from './observability.js';

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)}KB`;
}

/** Log sampled payload size. Never stringify every top-level field of a large aggregate. */
export function logAggregatePayloadBreakdown(
  label: string,
  aggregate: Record<string, unknown>,
  options?: {
    correlation_id?: string | null;
    organization_id?: string | null;
    duration_ms?: number | null;
    stage_timings?: Record<string, number> | null;
  },
): void {
  const totalBytes = jsonByteLength(aggregate);
  if (totalBytes > 0) {
    console.info(`[aggregate-payload] ${label} total=${formatKb(totalBytes)} keys=${Object.keys(aggregate).length}`);
  }

  if (options?.duration_ms != null) {
    emitSlowAggregateWarning({
      aggregate_key: label,
      correlation_id: options.correlation_id,
      organization_id: options.organization_id,
      duration_ms: options.duration_ms,
      payload_bytes: totalBytes > 0 ? totalBytes : null,
      stage_timings: options.stage_timings ?? null,
    });
  }
}
