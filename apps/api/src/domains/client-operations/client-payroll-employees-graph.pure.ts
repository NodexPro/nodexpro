/**
 * Payroll employee-headcount history in existing `employees_graph_json`.
 * Month identity = Client Operations `operational_period_key` (YYYY-MM).
 * Missing months stay absent. 0 is a stored value. Legacy jsonb is kept opaque.
 */

import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';

export type EmployeesGraphV1 = {
  v: 1;
  points: Record<string, number>;
  legacy?: unknown;
};

export type EmployeesChartPoint = {
  period_key: string;
  label_he: string;
  count: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrapGraphObject(raw: unknown): Record<string, unknown> | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string') {
    try {
      return asRecord(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return asRecord(raw);
}

function sanitizePoints(raw: unknown): Record<string, number> {
  const src = asRecord(raw);
  if (!src) return {};
  const points: Record<string, number> = {};
  for (const [key, value] of Object.entries(src)) {
    if (!isOperationalPeriodKey(key)) continue;
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    points[key] = n;
  }
  return points;
}

/** Parse stored jsonb. Non-v1 values become opaque `legacy` — digits are not invented as months. */
export function parseEmployeesGraphJson(raw: unknown): EmployeesGraphV1 {
  const obj = unwrapGraphObject(raw);
  if (obj && obj.v === 1) {
    const graph: EmployeesGraphV1 = { v: 1, points: sanitizePoints(obj.points) };
    if (Object.prototype.hasOwnProperty.call(obj, 'legacy') && obj.legacy !== undefined) {
      graph.legacy = obj.legacy;
    }
    return graph;
  }
  if (raw == null || raw === '') return { v: 1, points: {} };
  return { v: 1, points: {}, legacy: raw };
}

export function mergeEmployeesGraphPoint(
  raw: unknown,
  periodKey: string,
  count: number,
): EmployeesGraphV1 {
  const graph = parseEmployeesGraphJson(raw);
  return {
    ...graph,
    v: 1,
    points: { ...graph.points, [periodKey]: count },
  };
}

export function formatEmployeesChartPeriodLabel(periodKey: string): string {
  if (!isOperationalPeriodKey(periodKey)) return periodKey;
  return `${periodKey.slice(5, 7)}.${periodKey.slice(0, 4)}`;
}

/** Ready-to-render series: stored months only, sorted. 0 is included; absent months are not. */
export function projectEmployeesChartPoints(raw: unknown): EmployeesChartPoint[] {
  const graph = parseEmployeesGraphJson(raw);
  return Object.keys(graph.points)
    .sort()
    .map((period_key) => ({
      period_key,
      label_he: formatEmployeesChartPeriodLabel(period_key),
      count: graph.points[period_key]!,
    }));
}
