import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration251 = readFileSync(
  join(repoRoot, 'supabase/migrations/251_dashboard_office_reporting_facts.sql'),
  'utf8',
);
const rpcSrc = readFileSync(
  join(dir, '../../src/domains/dashboard/dashboard-office-reporting-facts.rpc.ts'),
  'utf8',
);
const listsSrc = readFileSync(
  join(dir, '../../src/domains/dashboard/dashboard-office-lists.service.ts'),
  'utf8',
);
const reportingSrc = readFileSync(
  join(dir, '../../src/domains/dashboard/dashboard-office-reporting.pure.ts'),
  'utf8',
);

test('251 is dashboard reporting facts only and does not rewrite 244-250', () => {
  assert.match(migration251, /dashboard_office_reporting_facts/);
  assert.match(migration251, /p_client_ids uuid\[\]/);
  assert.match(migration251, /grant execute on function public.dashboard_office_reporting_facts\(uuid, uuid\[\]\) to service_role/);
  assert.match(migration251, /revoke all on function public.dashboard_office_reporting_facts\(uuid, uuid\[\]\) from anon, authenticated/);
  assert.doesNotMatch(migration251, /244_|245_|246_|247_|248_|249_|250_/);
  assert.match(migration251, /Due\/overdue meaning stays in TypeScript/);
  assert.match(rpcSrc, /isSupabaseMissingRpcError/);
  assert.match(rpcSrc, /loadDashboardReportingFactsFallback/);
  assert.match(listsSrc, /loadDashboardOfficeReportingFacts/);
  assert.match(reportingSrc, /resolveAnnualOperationalDateForPeriod/);
  assert.match(reportingSrc, /resolveIncomeTaxDeductionsApplicability/);
});

test('251 file is also expected in the canonical Zentax migrations folder', () => {
  const zentax = join(
    process.env.USERPROFILE ?? '',
    'OneDrive',
    'שולחן העבודה',
    'Zentax',
    'supabase',
    'migrations',
    '251_dashboard_office_reporting_facts.sql',
  );
  assert.equal(existsSync(zentax), true, `missing canonical copy at ${zentax}`);
  assert.equal(readFileSync(zentax, 'utf8'), migration251);
});
