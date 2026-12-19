import test from 'node:test';
import assert from 'node:assert/strict';
import {
  availabilityRatio,
  availabilityWindowsFromHourly,
  classifyAvailability,
  classifyHttpProbe,
  COLD_START_UPTIME_MS,
  ghaHealthClassification,
  nextIncidentState,
  shouldRecordDigestOnly,
  shouldSendDailyDigest,
  shouldSendImmediateOwnerAlert,
} from '../../src/shared/availability-state.pure.js';

test('Render cold-start timeout is not a Supabase outage', () => {
  const kind = classifyHttpProbe({ ok: false, status: 0, timedOut: true, latencyMs: 8000 });
  assert.equal(kind, 'timeout');
  assert.equal(
    classifyAvailability({ kind, processUptimeMs: 8_000, confirmedFailures: 1 }),
    'COLD_START',
  );
  assert.equal(shouldSendImmediateOwnerAlert({ availability: 'COLD_START', security: false }), false);
  assert.equal(shouldRecordDigestOnly('COLD_START'), true);
});

test('confirmed 5xx after budget is OUTAGE and emails immediately', () => {
  const kind = classifyHttpProbe({ ok: false, status: 503, timedOut: false, latencyMs: 120 });
  assert.equal(kind, 'http_5xx');
  assert.equal(
    classifyAvailability({ kind, processUptimeMs: COLD_START_UPTIME_MS + 1, confirmedFailures: 2 }),
    'OUTAGE',
  );
  assert.equal(shouldSendImmediateOwnerAlert({ availability: 'OUTAGE', security: false }), true);
});

test('GHA first fail then success is COLD_START not accident', () => {
  assert.equal(
    ghaHealthClassification({
      attempts: [
        { ok: false, timedOut: true },
        { ok: false, timedOut: true },
        { ok: true, timedOut: false },
      ],
    }),
    'COLD_START',
  );
  assert.equal(
    ghaHealthClassification({
      attempts: [
        { ok: false, timedOut: true },
        { ok: false, timedOut: true },
        { ok: false, timedOut: true },
      ],
    }),
    'OUTAGE',
  );
});

test('unobserved windows are UNKNOWN not 100% uptime', () => {
  const empty = availabilityRatio({
    samples: [],
    fromIso: '2026-12-01T00:00:00.000Z',
    toIso: '2026-12-02T00:00:00.000Z',
  });
  assert.equal(empty.unknown, true);
  assert.equal(empty.operational_pct, null);
  const mixed = availabilityRatio({
    samples: [
      { at: '2026-12-01T01:00:00.000Z', availability: 'OPERATIONAL', observed: true },
      { at: '2026-12-01T02:00:00.000Z', availability: 'OPERATIONAL', observed: false },
    ],
    fromIso: '2026-12-01T00:00:00.000Z',
    toIso: '2026-12-02T00:00:00.000Z',
  });
  assert.equal(mixed.unknown, true);
  assert.equal(mixed.operational_pct, 100);
});

test('recovery mail uses last down components and never invents postgres+auth', () => {
  const recovered = nextIncidentState({
    previous: {
      version: 1,
      incident_id: 'inc_1',
      availability: 'OUTAGE',
      components: ['auth'],
      down: true,
      last_kind: 'accident',
      last_at: 1,
      last_digest_jerusalem_date: null,
      digest_events_since: 0,
      hourly: [],
      updated_at: '2026-12-19T15:40:00.000Z',
    },
    availability: 'RECOVERED',
    components: ['auth'],
    nowIso: '2026-12-19T15:41:00.000Z',
    nowMs: 2,
  });
  assert.deepEqual(recovered.components, ['auth']);
});

test('hourly windows without samples are UNKNOWN not 100%', () => {
  const windows = availabilityWindowsFromHourly([], Date.parse('2026-12-19T12:00:00.000Z'));
  assert.equal(windows.h24.unknown, true);
  assert.equal(windows.h24.operational_pct, null);
  assert.equal(windows.h24.label, 'UNKNOWN');
});

test('daily digest is due once per Jerusalem date when non-critical events exist', () => {
  assert.equal(
    shouldSendDailyDigest({
      nowJerusalemDate: '2026-12-19',
      lastDigestJerusalemDate: null,
      digestEventsSince: 2,
    }),
    true,
  );
  assert.equal(
    shouldSendDailyDigest({
      nowJerusalemDate: '2026-12-19',
      lastDigestJerusalemDate: '2026-12-19',
      digestEventsSince: 2,
    }),
    false,
  );
});

test('incident identity survives a recovered transition', () => {
  const down = nextIncidentState({
    previous: null,
    availability: 'OUTAGE',
    components: ['auth'],
    nowIso: '2026-12-19T15:40:00.000Z',
    nowMs: 1,
  });
  assert.ok(down.incident_id);
  const recovered = nextIncidentState({
    previous: down,
    availability: 'RECOVERED',
    components: ['auth'],
    nowIso: '2026-12-19T15:41:00.000Z',
    nowMs: 2,
  });
  assert.equal(recovered.incident_id, down.incident_id);
  assert.deepEqual(recovered.components, ['auth']);
});
