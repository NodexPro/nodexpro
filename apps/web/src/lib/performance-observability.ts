/**
 * Browser performance instrumentation. RAM only. Piggybacks on the next API request.
 */

import {
  CORRELATION_HEADER,
  FE_PERF_HEADER,
  classifyFrontendOperation,
  encodeFePerfHeader,
  isInstrumentableOperation,
  newCorrelationId,
  parseServerTimingTotal,
  type FePerfPayload,
} from './performance-observability.pure';

type InflightKey = string;

let lastInputAt = 0;
let pending: FePerfPayload | null = null;
let longTasks = 0;
let observerStarted = false;
const inflight = new Map<InflightKey, number>();

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function noteUserInput(): void {
  lastInputAt = nowMs();
}

export function startFrontendPerformanceObservability(): void {
  if (observerStarted || typeof window === 'undefined') return;
  observerStarted = true;
  window.addEventListener('pointerdown', noteUserInput, { capture: true, passive: true });
  window.addEventListener('keydown', noteUserInput, { capture: true, passive: true });
  if (typeof PerformanceObserver === 'undefined') return;
  try {
    const observer = new PerformanceObserver((list) => {
      longTasks += list.getEntries().length;
    });
    observer.observe({ type: 'longtask', buffered: true } as PerformanceObserverInit);
  } catch {
    // longtask is not available in every browser
  }
}

export function nextCorrelationId(): string {
  return newCorrelationId();
}

export function consumePendingFePerfHeader(): string | null {
  if (!pending) return null;
  const encoded = encodeFePerfHeader(pending);
  pending = null;
  return encoded.length <= 1024 ? encoded : null;
}

export function beginFrontendApiRequest(input: {
  method: string;
  path: string;
}): {
  correlationId: string;
  operationKey: ReturnType<typeof classifyFrontendOperation>;
  inflightKey: string;
  duplicate: boolean;
  startedAt: number;
  actionToSendMs: number | null;
} {
  startFrontendPerformanceObservability();
  const method = (input.method || 'GET').toUpperCase();
  const operationKey = classifyFrontendOperation(method, input.path);
  const inflightKey = `${method}:${input.path.split('?')[0]}`;
  const duplicate = (inflight.get(inflightKey) ?? 0) > 0;
  inflight.set(inflightKey, (inflight.get(inflightKey) ?? 0) + 1);
  const startedAt = nowMs();
  const actionToSendMs =
    lastInputAt > 0 && startedAt - lastInputAt >= 0 && startedAt - lastInputAt <= 5000
      ? Math.round((startedAt - lastInputAt) * 100) / 100
      : null;
  return {
    correlationId: nextCorrelationId(),
    operationKey,
    inflightKey,
    duplicate,
    startedAt,
    actionToSendMs,
  };
}

export function finishFrontendApiRequest(input: {
  inflightKey: string;
  operationKey: ReturnType<typeof classifyFrontendOperation>;
  correlationId: string;
  startedAt: number;
  actionToSendMs: number | null;
  duplicate: boolean;
  cancelled: boolean;
  applyMs: number | null;
  serverTiming: string | null;
}): void {
  inflight.set(input.inflightKey, Math.max(0, (inflight.get(input.inflightKey) ?? 1) - 1));
  if (!isInstrumentableOperation(input.operationKey)) return;
  const apiWait = Math.max(0, nowMs() - input.startedAt);
  const ready = (input.actionToSendMs ?? 0) + apiWait + (input.applyMs ?? 0);
  pending = {
    operation_key: input.operationKey,
    fe_action_to_send_ms: input.actionToSendMs,
    fe_api_wait_ms: Math.round(apiWait * 100) / 100,
    fe_apply_ms: input.applyMs,
    fe_render_ms: null,
    fe_ready_ms: Math.round(ready * 100) / 100,
    fe_requests: 1,
    fe_cancelled: input.cancelled ? 1 : 0,
    fe_duplicate: input.duplicate ? 1 : 0,
    fe_long_tasks: longTasks,
    correlation_id: input.correlationId,
  };
  longTasks = 0;
  void input.serverTiming;
  void parseServerTimingTotal;
}

export const frontendPerfHeaders = {
  FE_PERF_HEADER,
  CORRELATION_HEADER,
};
