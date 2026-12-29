/**
 * Isolated PostgreSQL / API integration for Office Vault V2-02 schema.
 * Never production. Never apply 304–306. Skip unless an authorized isolated URL is set.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_office_vault_v2
 *
 * Blocker when skipped: no authorized isolated Postgres is listening in this session.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg') as {
  Client: new (cfg: { connectionString: string }) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
  };
};

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const sql308 = readFileSync(join(repoRoot, 'supabase/migrations/308_office_vault_v2_schema.sql'), 'utf8');
const sql309 = readFileSync(join(repoRoot, 'supabase/migrations/309_office_vault_v2_module_seed.sql'), 'utf8');
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase.co'), false, 'refusing supabase hosts');
  assert.equal(lower.includes('nodexpro_restore_drill'), false, 'refusing restore-drill database');
  assert.match(value, /127\.0\.0\.1|localhost/);
}

test('308/309 SQL is trigger-free, FORCE RLS, reserved numbers unused, SHA-256 digest', () => {
  const executable = sql308
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.doesNotMatch(executable, /create\s+trigger/i);
  assert.doesNotMatch(executable, /SKIP\s+LOCKED/i);
  assert.doesNotMatch(executable, /\bxmin\b/);
  assert.match(sql308, /force row level security/i);
  assert.match(sql308, /sha256\(/);
  assert.doesNotMatch(sql308, /hashtextextended/);
  assert.match(sql308, /office_vault_quota_reserve/);
  assert.match(sql309, /'office-vault'/);
  assert.match(sql309, /false/);
});

test('Office Vault SQL/API isolated environment is required', { skip: enabled }, () => {
  assert.equal(
    enabled,
    false,
    'Isolated Office Vault SQL IT is not configured. Blocker: NODEXPRO_SQL_IT=1 and an authorized localhost Postgres URL are absent. 127.0.0.1:55434 is not listening. Do not use production.',
  );
});

const BOOTSTRAP_SQL = `
create table if not exists public.organizations (id uuid primary key);
create table if not exists public.users (id uuid primary key);
create table if not exists public.modules (
  id uuid primary key,
  code text unique not null,
  name text,
  description text,
  scope_type text,
  is_active boolean,
  is_sellable boolean,
  default_visibility text,
  version text,
  category text,
  schema_version integer,
  migration_version integer,
  nav_label text,
  nav_path text,
  nav_order integer,
  is_system boolean
);
create table if not exists public.module_plans (
  id uuid primary key default gen_random_uuid(),
  module_id uuid not null,
  code text not null,
  name text,
  billing_period text,
  currency text,
  price_amount numeric,
  sort_order integer,
  is_active boolean
);
create table if not exists public.module_plan_limits (
  id uuid primary key default gen_random_uuid(),
  module_plan_id uuid not null,
  limit_code text not null,
  limit_value numeric,
  is_unlimited boolean default false
);
create table if not exists public.clients (
  id uuid primary key,
  organization_id uuid not null,
  display_name text,
  status text,
  is_archived boolean default false,
  lifecycle_state text
);
create table if not exists public.file_assets (
  id uuid primary key,
  organization_id uuid not null,
  file_name text,
  file_size bigint,
  mime_type text,
  scan_status text,
  storage_key text,
  archived_at timestamptz
);
create table if not exists public.client_documents (
  id uuid primary key,
  organization_id uuid not null,
  client_id uuid not null,
  file_asset_id uuid,
  folder_id uuid,
  display_label_he text,
  reporting_period_key text,
  operational_period_key text,
  deleted_at timestamptz
);
create table if not exists public.client_document_folders (
  id uuid primary key,
  organization_id uuid not null,
  client_id uuid not null,
  name_he text,
  system_key text,
  sort_order integer default 0,
  archived_at timestamptz
);
create table if not exists public.client_annual_document_rows (
  id uuid primary key,
  organization_id uuid not null,
  client_id uuid not null,
  file_asset_id uuid,
  document_name_he text,
  tax_year integer,
  tab_scope text
);
create table if not exists public.client_annual_submission_rows (
  id uuid primary key,
  organization_id uuid not null,
  tax_year integer,
  tab_scope text,
  capital_declaration_instance_id uuid
);
create table if not exists public.client_annual_submission_files (
  id uuid primary key,
  organization_id uuid not null,
  client_id uuid not null,
  file_asset_id uuid,
  submission_id uuid
);
`;

test('308/309 apply, RLS deny, cross-tenant catalog, concurrent quota, installer unique on isolated Postgres', {
  skip: !enabled,
}, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  const orgA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const orgB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const userA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const clientA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const clientB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const assetA = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const assetB = '99999999-9999-4999-8999-999999999999';
  const docA = '88888888-8888-4888-8888-888888888888';
  const docB = '77777777-7777-4777-8777-777777777777';
  try {
    await client.query(BOOTSTRAP_SQL);
    await client.query(sql308);
    await client.query(sql309);

    const rls = await client.query(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname like 'office_vault_%'`,
    );
    assert.ok(rls.rows.length >= 8);
    for (const row of rls.rows) {
      assert.equal(row.relrowsecurity, true, String(row.relname));
      assert.equal(row.relforcerowsecurity, true, String(row.relname));
    }

    const policies = await client.query(
      `select count(*)::int as n from pg_policies where tablename like 'office_vault_%'`,
    );
    assert.equal(policies.rows[0].n, 0, 'deny-all: FORCE RLS with no policies');

    const moduleRow = await client.query(`select is_active, is_sellable from public.modules where code = 'office-vault'`);
    assert.equal(moduleRow.rows[0]?.is_active, false);
    assert.equal(moduleRow.rows[0]?.is_sellable, true);

    await client.query(`insert into public.organizations (id) values ($1), ($2) on conflict do nothing`, [orgA, orgB]);
    await client.query(`insert into public.users (id) values ($1) on conflict do nothing`, [userA]);
    await client.query(
      `insert into public.clients (id, organization_id, display_name, status, is_archived, lifecycle_state)
       values ($1, $2, 'A', 'active', false, 'active'), ($3, $4, 'B', 'active', false, 'active')
       on conflict do nothing`,
      [clientA, orgA, clientB, orgB],
    );
    await client.query(
      `insert into public.file_assets (id, organization_id, file_name, file_size, mime_type, scan_status, storage_key)
       values ($1, $2, 'a.pdf', 10, 'application/pdf', 'clean', 'a'), ($3, $4, 'b.pdf', 10, 'application/pdf', 'clean', 'b')
       on conflict do nothing`,
      [assetA, orgA, assetB, orgB],
    );
    await client.query(
      `insert into public.client_documents (id, organization_id, client_id, file_asset_id)
       values ($1, $2, $3, $4), ($5, $6, $7, $8)
       on conflict do nothing`,
      [docA, orgA, clientA, assetA, docB, orgB, clientB, assetB],
    );

    const digest = await client.query(
      `select public.office_vault_catalog_digest($1::uuid, null, array[]::text[], 'all', null, null) as d`,
      [orgA],
    );
    const emptyHash = (digest.rows[0].d as { hash?: string }).hash;
    assert.equal(emptyHash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');

    const pageA = await client.query(
      `select public.office_vault_catalog_page($1::uuid, null, array['client_operations.documents']::text[], 'all', null, null, null, null, null, 200) as p`,
      [orgA],
    );
    const payloadA = pageA.rows[0].p as {
      documents?: Array<{ client_id?: string }>;
      pagination?: { page_size?: number; has_more?: boolean };
    };
    assert.equal(payloadA.pagination?.page_size, 200);
    assert.equal(payloadA.pagination?.has_more, false);
    assert.equal((payloadA.documents ?? []).every((row) => row.client_id === clientA), true);
    assert.equal((payloadA.documents ?? []).some((row) => row.client_id === clientB), false);

    const cross = await client.query(
      `select public.office_vault_catalog_page($1::uuid, array[$2::uuid], array['client_operations.documents']::text[], 'all', null, null, null, null, null, 200) as p`,
      [orgA, clientB],
    );
    const crossPayload = cross.rows[0].p as { documents?: unknown[]; clients?: unknown[] };
    assert.equal((crossPayload.documents ?? []).length, 0);
    assert.equal((crossPayload.clients ?? []).length, 0);

    await client.query(
      `insert into public.office_vault_devices
         (organization_id, user_id, device_id, attestation_hash, refresh_salt, refresh_hash, status)
       values ($1, $2, 'dev-a', 'att', 'salt', 'hash', 'active')
       on conflict (organization_id, device_id) do nothing`,
      [orgA, userA],
    );
    await client.query(`drop role if exists office_vault_it_reader`);
    await client.query(`create role office_vault_it_reader nologin`);
    await client.query(`grant usage on schema public to office_vault_it_reader`);
    await client.query(`grant select on public.office_vault_devices to office_vault_it_reader`);
    await client.query('begin');
    await client.query('set local role office_vault_it_reader');
    const denied = await client.query(`select count(*)::int as n from public.office_vault_devices`);
    await client.query('rollback');
    assert.equal(denied.rows[0]?.n, 0, 'FORCE RLS with no policy hides rows from non-bypass roles');

    await client.query(
      `insert into public.office_vault_quota_accounts (organization_id, period_ym, allowance_bytes, used_bytes, reserved_bytes)
       values ($1, '2026-12', 1000, 0, 0)
       on conflict (organization_id) do update set allowance_bytes = 1000, used_bytes = 0, reserved_bytes = 0, period_ym = '2026-12'`,
      [orgA],
    );
    const grant1 = '11111111-1111-4111-8111-111111111111';
    const grant2 = '22222222-2222-4222-8222-222222222222';
    const left = new Client({ connectionString: url });
    const right = new Client({ connectionString: url });
    await left.connect();
    await right.connect();
    try {
      const [first, second] = await Promise.all([
        left.query(
          `select public.office_vault_quota_reserve($1::uuid, $2::uuid, 800, '2026-12', 1000, now() + interval '2 minutes') as r`,
          [orgA, grant1],
        ),
        right.query(
          `select public.office_vault_quota_reserve($1::uuid, $2::uuid, 800, '2026-12', 1000, now() + interval '2 minutes') as r`,
          [orgA, grant2],
        ),
      ]);
      const results = [first.rows[0].r, second.rows[0].r] as Array<{ ok?: boolean; code?: string; idempotent?: boolean }>;
      const okCount = results.filter((row) => row.ok && !row.idempotent).length;
      const exhaustedCount = results.filter((row) => row.code === 'quota_exhausted').length;
      assert.equal(okCount, 1, 'exactly one concurrent reservation may succeed');
      assert.equal(exhaustedCount, 1, 'the other concurrent reservation must be quota_exhausted');
    } finally {
      await left.end();
      await right.end();
    }
    const replay = await client.query(
      `select public.office_vault_quota_reserve($1::uuid, $2::uuid, 800, '2026-12', 1000, now() + interval '2 minutes') as r`,
      [orgA, grant1],
    );
    const replayRow = replay.rows[0].r as { ok?: boolean; idempotent?: boolean };
    assert.equal(replayRow.ok, true);
    assert.equal(replayRow.idempotent, true);

    const issueId = '55555555-5555-4555-8555-555555555555';
    await client.query(
      `insert into public.office_vault_installer_issues (organization_id, user_id, issue_id, kind, counted)
       values ($1, $2, $3, 'installer', true)
       on conflict (organization_id, issue_id) do nothing`,
      [orgA, userA, issueId],
    );
    await assert.rejects(
      () =>
        client.query(
          `insert into public.office_vault_installer_issues (organization_id, user_id, issue_id, kind, counted)
           values ($1, $2, $3, 'installer', false)`,
          [orgA, userA, issueId],
        ),
      /unique|duplicate/i,
    );

    await client.query(
      `insert into public.office_vault_usage_ledger
         (organization_id, period_ym, meter_family, meter_code, quantity, cost_basis)
       values ($1, '2026-12', 'commercial', 'download_bytes', 10, 'measured')`,
      [orgA],
    );
    const usage = await client.query(
      `select sum(quantity)::int as q from public.office_vault_usage_ledger
       where organization_id = $1 and period_ym = '2026-12'`,
      [orgA],
    );
    assert.ok(Number(usage.rows[0].q) >= 10);

    await client.query(
      `insert into public.office_vault_org_state (organization_id, license_purpose)
       values ($1, 'vault_standalone')
       on conflict (organization_id) do update set license_purpose = 'vault_standalone'`,
      [orgA],
    );
    await assert.rejects(
      () =>
        client.query(
          `insert into public.office_vault_org_state (organization_id, license_purpose)
           values ($1, 'accounting_bypass')`,
          [orgB],
        ),
      /license_purpose|check/i,
    );
  } finally {
    await client.end();
  }
});

const apiItUrl = process.env.NODEXPRO_API_IT_URL ?? '';
const apiItEnabled = process.env.NODEXPRO_API_IT === '1' && Boolean(apiItUrl);

test('HTTP API isolated environment is required', { skip: apiItEnabled }, () => {
  assert.equal(
    apiItEnabled,
    false,
    'Isolated Office Vault API IT is not configured. Blocker: no authorized local API with 308/309 applied. Production API deploy is forbidden.',
  );
});

test('Office Vault HTTP commands against isolated local API', { skip: !apiItEnabled }, async () => {
  assertIsolatedUrl(apiItUrl);
  const health = await fetch(new URL('/health', apiItUrl));
  assert.equal(health.ok, true, 'isolated API must be healthy');
  const grant = await fetch(new URL('/api/v1/m/office-vault/commands', apiItUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'office_vault.issue_file_grant' }),
  });
  const body = await grant.json() as { code?: string };
  assert.notEqual(grant.status, 200);
  assert.ok(
    grant.status === 401 || grant.status === 403 || body.code === 'OFFICE_VAULT_FILE_GRANT_BLOCKED_D5',
    'file-grant must not succeed on an isolated API without D5 authorization',
  );
});
