import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicHealthResponse, publicLivenessResponse } from '../../src/shared/public-health.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const indexSource = readFileSync(join(dir, '../../src/index.ts'), 'utf8');
const ownerServiceSource = readFileSync(
  join(dir, '../../src/domains/owner-system-health/owner-system-health.service.ts'),
  'utf8',
);
const ownerPureSource = readFileSync(
  join(dir, '../../src/domains/owner-system-health/owner-system-health.pure.ts'),
  'utf8',
);
const schedulerSource = readFileSync(
  join(dir, '../../../../.github/workflows/work-engine-scheduler.yml'),
  'utf8',
);

const healthSlice = indexSource.slice(
  indexSource.indexOf("app.get('/api/v1/health'"),
  indexSource.indexOf("app.use('/api/v1/public'"),
);

test('public health body is only ok and maps DB probe to 200/503', () => {
  assert.deepEqual(publicLivenessResponse(), { status: 200, body: { ok: true } });
  assert.deepEqual(publicHealthResponse(true), { status: 200, body: { ok: true } });
  assert.deepEqual(publicHealthResponse(false), { status: 503, body: { ok: false } });
  assert.deepEqual(Object.keys(publicHealthResponse(true).body), ['ok']);
});

test('public health handler does not expose SHA, db labels, pdf engine, or hosts', () => {
  assert.match(healthSlice, /publicLivenessResponse/);
  assert.doesNotMatch(healthSlice, /deploy_marker/);
  assert.doesNotMatch(healthSlice, /pdf_engine/);
  assert.doesNotMatch(healthSlice, /pdfCapability/);
  assert.doesNotMatch(healthSlice, /supabase\.co/);
  assert.doesNotMatch(healthSlice, /browser_path/);
});

test('deploy SHA and pdf engine stay on owner system-health, not public health', () => {
  assert.match(ownerServiceSource, /runtimeDiagnostics/);
  assert.match(ownerServiceSource, /resolveApiDeployMarker/);
  assert.match(ownerServiceSource, /pdf_engine:/);
  assert.match(ownerPureSource, /runtime_diagnostics/);
  assert.match(ownerServiceSource, /never launches Chrome/);
});

test('work-engine scheduler probes readiness with health fallback', () => {
  assert.match(schedulerSource, /READY_URL/);
  assert.match(schedulerSource, /\/api\/v1\/ready/);
  assert.match(schedulerSource, /falling back to GET \/api\/v1\/health/);
  assert.match(schedulerSource, /CURL_HTTP_CODE" = "200"/);
});
