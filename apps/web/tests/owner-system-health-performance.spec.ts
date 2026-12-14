import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

test('owner performance panel shows unavailable instead of invented zeros', () => {
  const page = readFileSync(join(dir, '../src/pages/OwnerSystemHealthSection.tsx'), 'utf8');
  assert.match(page, /function measured\(/);
  assert.match(page, /return 'unavailable'/);
  assert.match(page, /!diskFacts/);
  assert.match(page, /Disk IO table and slow-query rows: unavailable/);
  assert.match(page, /last_success_at/);
  assert.match(page, /last_attempt_at/);
  assert.match(page, /last_error/);
  assert.match(page, /n_tup_ins/);
  assert.match(page, /n_tup_upd/);
  assert.match(page, /workEngineTables/);
  assert.doesNotMatch(page, /wal_bytes \?\? 0/);
  assert.doesNotMatch(page, /p95_ms \?\? 0/);
  assert.match(page, /function measuredPercentile/);
  assert.match(page, /insufficient_samples/);
  assert.match(page, /latest_breakdown/);
  assert.match(page, /db_auth_calls/);
  assert.match(page, /db_critical_path_ms/);
  assert.match(page, /p50_display/);
  assert.match(page, /db_calls_p50_display/);
  assert.match(page, /P50 time/);
  assert.match(page, /Observed times/);
  assert.match(page, /temp_growth_mb_per_min_display/);
  assert.match(page, /temp_bytes_display/);
  assert.match(page, /queryid_display/);
  assert.match(page, /postgresSessions/);
  assert.match(page, /cpu_pct_display/);
  assert.match(page, /growth_unavailable_reason/);
  assert.match(page, /diagnostic_freshness_display/);
  assert.match(page, /runtime_freshness_display/);
  assert.match(page, /refreshDiagnostics/);
  assert.match(page, /OWNER.command/);
  assert.doesNotMatch(page, /row\.query\b/);
  assert.doesNotMatch(page, /temp_bytes \?\? 0/);
});

test('owner health aggregate does not sample disk IO inside the user request', () => {
  const service = readFileSync(
    join(dir, '../../api/src/domains/owner-system-health/owner-system-health.service.ts'),
    'utf8',
  );
  const command = readFileSync(
    join(dir, '../../api/src/domains/owner-system-health/owner-system-health.commands.ts'),
    'utf8',
  );
  assert.doesNotMatch(service, /refreshDiskIoFacts/);
  assert.doesNotMatch(service, /refreshRuntimeFacts/);
  assert.match(command, /refreshDiskIoFacts\(true\)/);
  assert.doesNotMatch(command, /refreshRuntimeFacts/);
  assert.doesNotMatch(command, /refreshDatabaseAvailability/);
  assert.match(command, /DIAGNOSTICS_RATE_LIMIT/);
  assert.match(command, /DIAGNOSTICS_IN_FLIGHT/);
  assert.match(command, /assertPlatformOwner/);
});
