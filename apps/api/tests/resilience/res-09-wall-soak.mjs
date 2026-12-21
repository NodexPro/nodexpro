/**
 * Wall-clock soak for the in-process circuit. Not a substitute for real PostgreSQL.
 * Default 30 minutes. Override with NODEXPRO_SOAK_MS.
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { memoryUsage } from 'node:process';

const soakMs = Number.parseInt(String(process.env.NODEXPRO_SOAK_MS ?? String(30 * 60_000)), 10);
const outPath = process.env.NODEXPRO_SOAK_OUT ?? new URL('./res-09-wall-soak.result.json', import.meta.url);

const { CIRCUIT_FAILURE_THRESHOLD, CIRCUIT_OPEN_MS } = await import(
  '../../src/shared/resilience-deadlines.pure.ts'
);
const { CircuitOpenError } = await import('../../src/shared/fetch-deadline.ts');
const {
  admissionCountersForTests,
  forceCircuitSnapshotForTests,
  getCircuitSnapshot,
  recordDependencyFailure,
  resetResilienceCircuitForTests,
  runBoundedReadinessProbe,
} = await import('../../src/shared/resilience-circuit.service.ts');

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const durations = [];
const rss = [];
let cycles = 0;
let errors = 0;
const started = performance.now();
const deadline = started + soakMs;

resetResilienceCircuitForTests();

while (performance.now() < deadline) {
  const t0 = performance.now();
  try {
    resetResilienceCircuitForTests();
    for (let n = 0; n < CIRCUIT_FAILURE_THRESHOLD; n++) recordDependencyFailure();
    const openedAt = getCircuitSnapshot().openedAt;
    recordDependencyFailure(new CircuitOpenError());
    if (getCircuitSnapshot().openedAt !== openedAt) throw new Error('openedAt_extended');
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
      generation: getCircuitSnapshot().generation,
    });
    const recovered = await runBoundedReadinessProbe(async () => true);
    if (recovered !== true) throw new Error('probe_miss');
    if (getCircuitSnapshot().state !== 'closed') throw new Error('not_closed');
    const slots = admissionCountersForTests();
    if (slots.global !== 0 || slots.queued !== 0) throw new Error('slot_leak');
    cycles += 1;
  } catch {
    errors += 1;
  }
  durations.push(performance.now() - t0);
  rss.push(memoryUsage().rss);
  await new Promise((resolve) => setTimeout(resolve, 25));
}

const result = {
  soak_ms: soakMs,
  elapsed_ms: Math.round(performance.now() - started),
  cycles,
  errors,
  p95_cycle_ms: percentile(durations, 95),
  p99_cycle_ms: percentile(durations, 99),
  rss_start: rss[0] ?? null,
  rss_end: rss.at(-1) ?? null,
  rss_max: rss.length ? Math.max(...rss) : null,
  postgres: 'unavailable',
  note: 'In-process circuit soak. Real PostgreSQL/PostgREST was not present on this host.',
};

writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result));
if (errors > 0) process.exit(1);
