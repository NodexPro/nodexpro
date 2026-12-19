/**
 * Availability classification for API diagnostics and GitHub probes.
 * Cold start is not a Supabase outage. Unobserved windows are UNKNOWN, not 100% uptime.
 */

export const AVAILABILITY_CLASSES = [
  'OPERATIONAL',
  'DEGRADED',
  'COLD_START',
  'OUTAGE',
  'RECOVERED',
] as const;

export type AvailabilityClass = (typeof AVAILABILITY_CLASSES)[number];

export const COLD_START_UPTIME_MS = 120_000;
export const TRANSIENT_CONFIRMATIONS = 2;
export const DEGRADED_LATENCY_MS = 2_500;
export const HOURLY_RETENTION = 30 * 24;

export type ProbeKind = 'ok' | 'timeout' | 'http_5xx' | 'unreachable' | 'slow_ok';

export function classifyHttpProbe(input: {
  ok: boolean;
  status: number | null;
  timedOut: boolean;
  latencyMs: number | null;
  slowMs?: number;
}): ProbeKind {
  if (input.timedOut) return 'timeout';
  if (input.status == null || input.status === 0) return 'unreachable';
  if (input.status >= 500) return 'http_5xx';
  if (input.ok) {
    const slowMs = input.slowMs ?? DEGRADED_LATENCY_MS;
    if (input.latencyMs != null && input.latencyMs >= slowMs) return 'slow_ok';
    return 'ok';
  }
  if (input.status >= 400) return 'unreachable';
  return 'timeout';
}

export function classifyAvailability(input: {
  kind: ProbeKind;
  processUptimeMs: number | null;
  confirmedFailures: number;
  previousClass?: AvailabilityClass | null;
}): AvailabilityClass {
  if (input.kind === 'ok') {
    if (input.previousClass === 'OUTAGE' || input.previousClass === 'COLD_START' || input.previousClass === 'DEGRADED') {
      return 'RECOVERED';
    }
    return 'OPERATIONAL';
  }
  if (input.kind === 'slow_ok') return 'DEGRADED';
  const young = input.processUptimeMs != null && input.processUptimeMs < COLD_START_UPTIME_MS;
  if (input.kind === 'timeout' && young) return 'COLD_START';
  if (input.confirmedFailures < TRANSIENT_CONFIRMATIONS) {
    return young ? 'COLD_START' : 'DEGRADED';
  }
  return 'OUTAGE';
}

export function shouldSendImmediateOwnerAlert(input: {
  availability: AvailabilityClass;
  security: boolean;
}): boolean {
  if (input.security) return true;
  return input.availability === 'OUTAGE' || input.availability === 'RECOVERED';
}

export function shouldRecordDigestOnly(availability: AvailabilityClass): boolean {
  return availability === 'COLD_START' || availability === 'DEGRADED';
}

export type AvailabilityWindowSample = {
  at: string;
  availability: AvailabilityClass;
  observed: boolean;
};

export function availabilityRatio(input: {
  samples: AvailabilityWindowSample[];
  fromIso: string;
  toIso: string;
}): { observed_pct: number | null; operational_pct: number | null; unknown: boolean } {
  const from = Date.parse(input.fromIso);
  const to = Date.parse(input.toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    return { observed_pct: null, operational_pct: null, unknown: true };
  }
  const inWindow = input.samples.filter((sample) => {
    const at = Date.parse(sample.at);
    return Number.isFinite(at) && at >= from && at <= to;
  });
  if (inWindow.length === 0) {
    return { observed_pct: null, operational_pct: null, unknown: true };
  }
  const observed = inWindow.filter((sample) => sample.observed);
  if (observed.length === 0) {
    return { observed_pct: 0, operational_pct: null, unknown: true };
  }
  const operational = observed.filter(
    (sample) => sample.availability === 'OPERATIONAL' || sample.availability === 'RECOVERED',
  ).length;
  return {
    observed_pct: Math.round((observed.length / inWindow.length) * 1000) / 10,
    operational_pct: Math.round((operational / observed.length) * 1000) / 10,
    unknown: observed.length < inWindow.length,
  };
}

export type HourlyAvailabilityBucket = {
  hour: string;
  observed: number;
  operational: number;
  degraded: number;
  cold_start: number;
  outage: number;
};

function hourKey(isoOrMs: string | number): string | null {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 13);
}

export function rollHourlyAvailability(input: {
  previous: HourlyAvailabilityBucket[];
  atMs: number;
  availability: AvailabilityClass;
  observed: boolean;
}): HourlyAvailabilityBucket[] {
  const hour = hourKey(input.atMs);
  if (!hour) return input.previous.slice(-HOURLY_RETENTION);
  const buckets = [...input.previous];
  let current = buckets[buckets.length - 1];
  if (!current || current.hour !== hour) {
    current = { hour, observed: 0, operational: 0, degraded: 0, cold_start: 0, outage: 0 };
    buckets.push(current);
  }
  if (input.observed) {
    current.observed += 1;
    if (input.availability === 'OPERATIONAL' || input.availability === 'RECOVERED') current.operational += 1;
    else if (input.availability === 'DEGRADED') current.degraded += 1;
    else if (input.availability === 'COLD_START') current.cold_start += 1;
    else if (input.availability === 'OUTAGE') current.outage += 1;
  }
  return buckets.slice(-HOURLY_RETENTION);
}

function ratioFromHourly(
  buckets: HourlyAvailabilityBucket[],
  fromMs: number,
  toMs: number,
): { observed_pct: number | null; operational_pct: number | null; unknown: boolean; label: string } {
  const inWindow = buckets.filter((bucket) => {
    const ms = Date.parse(`${bucket.hour}:00:00.000Z`);
    return Number.isFinite(ms) && ms >= fromMs && ms <= toMs;
  });
  const expectedHours = Math.max(1, Math.round((toMs - fromMs) / 3_600_000));
  if (inWindow.length === 0) {
    return { observed_pct: null, operational_pct: null, unknown: true, label: 'UNKNOWN' };
  }
  const observed = inWindow.reduce((sum, bucket) => sum + bucket.observed, 0);
  const operational = inWindow.reduce((sum, bucket) => sum + bucket.operational, 0);
  const unknown = inWindow.length < expectedHours || observed === 0;
  const observedPct = Math.round((inWindow.length / expectedHours) * 1000) / 10;
  const operationalPct = observed === 0 ? null : Math.round((operational / observed) * 1000) / 10;
  const label =
    operationalPct == null
      ? 'UNKNOWN'
      : unknown
        ? `${operationalPct}% observed (${observedPct}% coverage)`
        : `${operationalPct}%`;
  return {
    observed_pct: observedPct,
    operational_pct: operationalPct,
    unknown,
    label,
  };
}

export function availabilityWindowsFromHourly(
  buckets: HourlyAvailabilityBucket[],
  nowMs: number,
): {
  h24: ReturnType<typeof ratioFromHourly>;
  d7: ReturnType<typeof ratioFromHourly>;
  d30: ReturnType<typeof ratioFromHourly>;
} {
  return {
    h24: ratioFromHourly(buckets, nowMs - 24 * 3_600_000, nowMs),
    d7: ratioFromHourly(buckets, nowMs - 7 * 24 * 3_600_000, nowMs),
    d30: ratioFromHourly(buckets, nowMs - 30 * 24 * 3_600_000, nowMs),
  };
}

export function formatAvailabilityCards(input: {
  availability: AvailabilityClass | null;
  incidentId: string | null;
  windows: ReturnType<typeof availabilityWindowsFromHourly> | null;
}): Array<{ key: string; label: string; value: string }> {
  const windows = input.windows;
  return [
    { key: 'availability_class', label: 'Availability', value: input.availability ?? 'UNKNOWN' },
    { key: 'incident_id', label: 'Incident', value: input.incidentId ?? 'none' },
    { key: 'h24', label: '24h', value: windows?.h24.label ?? 'UNKNOWN' },
    { key: 'd7', label: '7d', value: windows?.d7.label ?? 'UNKNOWN' },
    { key: 'd30', label: '30d', value: windows?.d30.label ?? 'UNKNOWN' },
  ];
}

export function ghaHealthClassification(input: {
  attempts: Array<{ ok: boolean; timedOut: boolean }>;
}): AvailabilityClass {
  if (input.attempts.length === 0) return 'OUTAGE';
  const last = input.attempts[input.attempts.length - 1]!;
  const anyOk = input.attempts.some((attempt) => attempt.ok);
  const firstFailed = !input.attempts[0]!.ok;
  if (anyOk && firstFailed) return 'COLD_START';
  if (last.ok) return 'OPERATIONAL';
  if (input.attempts.every((attempt) => attempt.timedOut || !attempt.ok)) {
    return input.attempts.length >= TRANSIENT_CONFIRMATIONS ? 'OUTAGE' : 'DEGRADED';
  }
  return 'OUTAGE';
}

export type IncidentStateV1 = {
  version: 1;
  incident_id: string | null;
  availability: AvailabilityClass;
  components: string[];
  down: boolean;
  last_kind: 'accident' | 'recovery' | 'digest' | 'none' | null;
  last_at: number | null;
  last_digest_jerusalem_date: string | null;
  digest_events_since: number;
  hourly: HourlyAvailabilityBucket[];
  updated_at: string;
};

export function emptyIncidentState(nowIso: string): IncidentStateV1 {
  return {
    version: 1,
    incident_id: null,
    availability: 'OPERATIONAL',
    components: [],
    down: false,
    last_kind: null,
    last_at: null,
    last_digest_jerusalem_date: null,
    digest_events_since: 0,
    hourly: [],
    updated_at: nowIso,
  };
}

export function parseIncidentState(raw: unknown): IncidentStateV1 | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.version !== 1) return null;
  const availability = AVAILABILITY_CLASSES.includes(row.availability as AvailabilityClass)
    ? (row.availability as AvailabilityClass)
    : 'OPERATIONAL';
  const hourly = Array.isArray(row.hourly)
    ? row.hourly.filter((bucket): bucket is HourlyAvailabilityBucket => {
        if (!bucket || typeof bucket !== 'object') return false;
        const item = bucket as HourlyAvailabilityBucket;
        return typeof item.hour === 'string';
      })
    : [];
  return {
    version: 1,
    incident_id: typeof row.incident_id === 'string' ? row.incident_id : null,
    availability,
    components: Array.isArray(row.components) ? row.components.map((item) => String(item)) : [],
    down: row.down === true,
    last_kind:
      row.last_kind === 'accident' || row.last_kind === 'recovery' || row.last_kind === 'digest' || row.last_kind === 'none'
        ? row.last_kind
        : null,
    last_at: typeof row.last_at === 'number' ? row.last_at : null,
    last_digest_jerusalem_date:
      typeof row.last_digest_jerusalem_date === 'string' ? row.last_digest_jerusalem_date : null,
    digest_events_since: typeof row.digest_events_since === 'number' ? row.digest_events_since : 0,
    hourly,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
  };
}

export function nextIncidentState(input: {
  previous: IncidentStateV1 | null;
  availability: AvailabilityClass;
  components: string[];
  nowIso: string;
  nowMs: number;
}): IncidentStateV1 {
  const previous = input.previous ?? emptyIncidentState(input.nowIso);
  const down = input.availability === 'OUTAGE';
  const recovered = input.availability === 'RECOVERED';
  let incidentId = previous.incident_id;
  if (down && !incidentId) incidentId = `inc_${input.nowMs.toString(16)}`;
  if (recovered) incidentId = previous.incident_id ?? incidentId;
  if (input.availability === 'OPERATIONAL') incidentId = null;
  const digestEvents = shouldRecordDigestOnly(input.availability)
    ? previous.digest_events_since + 1
    : previous.digest_events_since;
  return {
    version: 1,
    incident_id: incidentId,
    availability: input.availability,
    components: input.components,
    down,
    last_kind: previous.last_kind,
    last_at: previous.last_at,
    last_digest_jerusalem_date: previous.last_digest_jerusalem_date,
    digest_events_since: digestEvents,
    hourly: rollHourlyAvailability({
      previous: previous.hourly,
      atMs: input.nowMs,
      availability: input.availability,
      observed: true,
    }),
    updated_at: input.nowIso,
  };
}

export function jerusalemDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

export function shouldSendDailyDigest(input: {
  nowJerusalemDate: string;
  lastDigestJerusalemDate: string | null;
  digestEventsSince: number;
}): boolean {
  if (input.digestEventsSince <= 0) return false;
  if (!input.lastDigestJerusalemDate) return true;
  return input.lastDigestJerusalemDate < input.nowJerusalemDate;
}
