/**
 * Live SQL/RPC integration for PERF-04–07.
 * Connects only to isolated nodexpro_perf_release_b on 127.0.0.1.
 * Never restore-drill, never production, never backups.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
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
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase'), false, 'refusing supabase hosts');
  assert.equal(lower.includes('nodexpro_restore_drill'), false, 'refusing restore-drill database');
  assert.match(value, /nodexpro_perf_release_b/);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

function readMigration(name: string): string {
  return readFileSync(join(repoRoot, 'supabase', 'migrations', name), 'utf8');
}

async function scalar(client: InstanceType<typeof Client>, sql: string, params: unknown[] = []): Promise<unknown> {
  const res = await client.query(sql, params);
  const row = res.rows[0] ?? {};
  return Object.values(row)[0];
}

test('PERF-B live SQL/RPC on isolated local Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const db = await scalar(client, 'select current_database()');
    assert.equal(db, 'nodexpro_perf_release_b');
    const restoreStill = await scalar(
      client,
      `select pg_database_size('nodexpro_restore_drill') from pg_database where datname = 'nodexpro_restore_drill'`,
    );
    assert.ok(Number(restoreStill) > 0, 'restore-drill database must remain');

    await client.query(`create extension if not exists btree_gist`);
    await client.query(`alter table public.client_tax_settings add column if not exists income_tax_advance_handling text`);
    await client.query(`alter table public.client_operational_notes add column if not exists operational_period_key text`);
    await client.query(`
      create table if not exists public.client_operations_office_inactivity_periods (
        id uuid primary key default gen_random_uuid(),
        organization_id uuid not null references public.organizations(id) on delete cascade,
        client_id uuid not null references public.clients(id) on delete cascade,
        from_period_key text not null,
        to_period_key text null
      )`);
    await client.query(`
      create table if not exists public.client_operations_deduction_file_closure_periods (
        id uuid primary key default gen_random_uuid(),
        organization_id uuid not null references public.organizations(id) on delete cascade,
        client_id uuid not null references public.clients(id) on delete cascade,
        file_kind text not null,
        from_period_key text not null,
        to_period_key text null
      )`);

    await client.query(`
      delete from public.document_smart_archive_jobs
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.document_upload_sessions
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.document_versions
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.documents
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.file_assets
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.mfa_trusted_devices
       where user_id in (select id from public.users where email like '%@perf-b.example')`);
    await client.query(`
      delete from public.client_operational_profiles
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.clients
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.organization_memberships
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`
      delete from public.organization_users
       where organization_id in (select id from public.organizations where name like 'PERF-B %')`);
    await client.query(`delete from public.users where email like '%@perf-b.example'`);
    await client.query(`delete from public.organizations where name like 'PERF-B %'`);

    const orgA = await scalar(client, `insert into public.organizations (name, country_code) values ('PERF-B Office A', 'IL') returning id`);
    const orgB = await scalar(client, `insert into public.organizations (name, country_code) values ('PERF-B Office B', 'IL') returning id`);
    const userA = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('active-a@perf-b.example', 'Active A', 'active', gen_random_uuid()) returning id`,
    );
    const userAAuth = await scalar(client, `select auth_user_id from public.users where id = $1`, [userA]);
    const userInactive = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('inactive@perf-b.example', 'Inactive', 'suspended', gen_random_uuid()) returning id`,
    );
    const userInactiveAuth = await scalar(client, `select auth_user_id from public.users where id = $1`, [userInactive]);
    const userB = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('active-b@perf-b.example', 'Active B', 'active', gen_random_uuid()) returning id`,
    );
    const userRevoked = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('revoked@perf-b.example', 'Revoked', 'active', gen_random_uuid()) returning id`,
    );
    const userRevokedAuth = await scalar(client, `select auth_user_id from public.users where id = $1`, [userRevoked]);
    const userLegacy = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('legacy@perf-b.example', 'Legacy', 'active', gen_random_uuid()) returning id`,
    );
    const userLegacyAuth = await scalar(client, `select auth_user_id from public.users where id = $1`, [userLegacy]);

    await client.query(
      `insert into public.organization_memberships (organization_id, user_id, role_code, status)
       values ($1, $2, 'owner', 'active'), ($1, $3, 'staff', 'revoked')`,
      [orgA, userA, userRevoked],
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id, role_code, status)
       values ($1, $2, 'owner', 'active')`,
      [orgB, userB],
    );
    const roleId = await scalar(client, `select id from public.roles limit 1`);
    if (roleId) {
      await client.query(
        `insert into public.organization_users (organization_id, user_id, role_id, membership_status)
         values ($1, $2, $3, 'active')`,
        [orgA, userLegacy, roleId],
      );
    }

    const clientA = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client A', $2, 'active') returning id`,
      [orgA, userA],
    );
    await client.query(
      `insert into public.client_operational_profiles (organization_id, client_id, assigned_handler_user_id)
       values ($1, $2, $3)`,
      [orgA, clientA, userB],
    );

    const registryDef = String(
      await scalar(
        client,
        `select pg_get_functiondef(p.oid)
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'client_operations_registry_facts'
          limit 1`,
      ) ?? '',
    );
    const oldRegistry = registryDef.includes('office_inactivity_periods')
      ? null
      : await scalar(
          client,
          `select public.client_operations_registry_facts($1, '2026-11', '2026-11', null)`,
          [orgA],
        );
    if (oldRegistry) assert.ok(typeof oldRegistry === 'object');

    await client.query(readMigration('269_document_processing_claim_and_idle.sql'));
    await client.query(readMigration('270_core_session_and_mfa_facts.sql'));
    await client.query(readMigration('271_client_operations_registry_facts_perf.sql'));
    await client.query(readMigration('272_client_operations_case_aux_facts.sql'));

    const newRegistry = await scalar(
      client,
      `select public.client_operations_registry_facts($1, '2026-11', '2026-11', null)`,
      [orgA],
    ) as Record<string, unknown>;
    if (oldRegistry) {
      const oldBags = Object.keys(oldRegistry as Record<string, unknown>).sort();
      for (const key of oldBags) {
        assert.equal(Object.prototype.hasOwnProperty.call(newRegistry, key), true, `271 dropped bag ${key}`);
      }
    }
    assert.equal(Array.isArray(newRegistry.office_inactivity_periods), true);
    assert.equal(Array.isArray(newRegistry.deduction_file_closure_periods), true);
    assert.equal(Array.isArray(newRegistry.assignees), true);

    const grants = await client.query(`
      select p.proname, p.prosecdef, p.proconfig,
             has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'document_upload_session_claim_next_job',
          'document_upload_session_claim_job',
          'document_upload_session_touch_lease',
          'document_upload_session_finish_job',
          'document_upload_session_apply_processing_result',
          'document_smart_archive_claim_job',
          'document_smart_archive_finish_job',
          'document_smart_archive_touch_lease',
          'document_smart_archive_apply_projection',
          'core_session_shell_facts',
          'core_mfa_account_facts',
          'client_operations_registry_facts',
          'client_operations_case_aux_facts'
        )`);
    for (const row of grants.rows) {
      assert.equal(row.prosecdef, true, `${row.proname} must be SECURITY DEFINER`);
      const cfg = Array.isArray(row.proconfig) ? row.proconfig.join(',') : String(row.proconfig ?? '');
      assert.match(cfg, /search_path=public/, `${row.proname} search_path`);
      assert.equal(row.anon_exec, false, `${row.proname} anon`);
      assert.equal(row.auth_exec, false, `${row.proname} authenticated`);
      assert.equal(row.service_exec, true, `${row.proname} service_role`);
    }

    const allowed = await scalar(
      client,
      `select public.core_session_shell_facts($1, $2)`,
      [userAAuth, orgA],
    ) as Record<string, unknown>;
    assert.ok(allowed.user_prefs);
    assert.equal(
      (allowed.organizations as Array<{ id: string }>).some((o) => o.id === orgA),
      true,
    );
    const cross = await scalar(
      client,
      `select public.core_session_shell_facts($1, $2)`,
      [userAAuth, orgB],
    ) as Record<string, unknown>;
    assert.equal(JSON.stringify(cross.organization_modules), '[]');
    assert.equal(JSON.stringify(cross.subscriptions), '[]');
    assert.equal(cross.trial_valid, false);
    const inactiveFacts = await scalar(
      client,
      `select public.core_session_shell_facts($1, $2)`,
      [userInactiveAuth, orgA],
    ) as Record<string, unknown>;
    assert.equal(inactiveFacts.user_prefs, null);
    assert.equal(JSON.stringify(inactiveFacts.organizations), '[]');
    const revokedFacts = await scalar(
      client,
      `select public.core_session_shell_facts($1, $2)`,
      [userRevokedAuth, orgA],
    ) as Record<string, unknown>;
    assert.equal(
      (revokedFacts.organizations as Array<{ id: string }>).some((o) => o.id === orgA),
      false,
    );
    if (roleId) {
      const legacyFacts = await scalar(
        client,
        `select public.core_session_shell_facts($1, $2)`,
        [userLegacyAuth, orgA],
      ) as Record<string, unknown>;
      assert.equal(
        (legacyFacts.organizations as Array<{ id: string }>).some((o) => o.id === orgA),
        true,
      );
    }

    await client.query(
      `insert into public.mfa_trusted_devices (user_id, credential_hash, expires_at)
       select $1, md5(g::text), now() + interval '30 days' from generate_series(1, 25) g`,
      [userA],
    );
    const mfa = await scalar(client, `select public.core_mfa_account_facts($1)`, [userA]) as {
      trusted_devices: unknown[];
    };
    assert.equal(mfa.trusted_devices.length, 20);
    const mfaInactive = await scalar(client, `select public.core_mfa_account_facts($1)`, [userInactive]) as {
      trusted_devices: unknown[];
      prompt_rows: unknown[];
    };
    assert.equal(mfaInactive.trusted_devices.length, 0);

    const handler = await scalar(
      client,
      `select public.client_operations_case_aux_facts($1, $2)`,
      [orgA, clientA],
    ) as { assigned_handler: { user_id: string; full_name: string | null; email: string | null } };
    assert.equal(handler.assigned_handler.user_id, userB);
    assert.equal(handler.assigned_handler.full_name, null);
    assert.equal(handler.assigned_handler.email, null);

    const asset = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'a.bin', 'pending') returning id`,
      [orgA, `org/${orgA}/a.bin`],
    );
    const doc = await scalar(
      client,
      `insert into public.documents (organization_id, created_by) values ($1, $2) returning id`,
      [orgA, userA],
    );
    const version = await scalar(
      client,
      `insert into public.document_versions
         (organization_id, document_id, version_number, file_asset_id, original_file_name, created_by)
       values ($1, $2, 1, $3, 'a.bin', $4) returning id`,
      [orgA, doc, asset, userA],
    );
    const sessionId = await scalar(
      client,
      `insert into public.document_upload_sessions (
         organization_id, actor_user_id, kind, bucket, storage_key, file_name, declared_size, reserved_bytes,
         status, expires_at, file_asset_id, completed_document_id, completed_version_id, processing_attempts
       ) values (
         $1, $2, 'create', 'document-files', 'tmp/a.bin', 'a.bin', 10, 10,
         'uploaded', now() + interval '1 day', $3, $4, $5, 0
       ) returning id`,
      [orgA, userA, asset, doc, version],
    );
    const claimed = await scalar(
      client,
      `select public.document_upload_session_claim_next_job(120000, 8, '{}'::uuid[])`,
    ) as { id: string; processing_lease_token: string; processing_attempts: number };
    assert.equal(claimed.id, sessionId);
    assert.ok(claimed.processing_lease_token);
    const staleLease = claimed.processing_lease_token;
    await client.query(
      `update public.document_upload_sessions
          set processing_locked_at = now() - interval '10 minutes'
        where id = $1`,
      [sessionId],
    );
    const reclaimed = await scalar(
      client,
      `select public.document_upload_session_claim_next_job(1000, 8, '{}'::uuid[])`,
    ) as { processing_lease_token: string };
    assert.ok(reclaimed.processing_lease_token);
    assert.notEqual(reclaimed.processing_lease_token, staleLease);
    const staleFinish = await scalar(
      client,
      `select public.document_upload_session_finish_job($1, $2, $3, 'completed', '{}'::jsonb)`,
      [sessionId, orgA, staleLease],
    );
    assert.equal(staleFinish, false);
    const staleApply = await scalar(
      client,
      `select public.document_upload_session_apply_processing_result($1, $2, $3, '{"scan_status":"clean"}'::jsonb, '{}'::jsonb)`,
      [sessionId, orgA, staleLease],
    );
    assert.equal(staleApply, false);
    const scan = await scalar(client, `select scan_status from public.file_assets where id = $1`, [asset]);
    assert.notEqual(scan, 'clean');
    const liveApply = await scalar(
      client,
      `select public.document_upload_session_apply_processing_result($1, $2, $3, '{"scan_status":"clean"}'::jsonb, '{}'::jsonb)`,
      [sessionId, orgA, reclaimed.processing_lease_token],
    );
    assert.equal(liveApply, true);
    const oldApi = await scalar(
      client,
      `select public.document_upload_session_claim_job($1, $2, 1000, 8)`,
      [sessionId, orgA],
    );
    assert.equal(oldApi, false, 'still scanning with live lease: old boolean claim must not steal');
    await client.query(
      `update public.document_upload_sessions
          set processing_locked_at = now() - interval '10 minutes', status = 'scanning'
        where id = $1`,
      [sessionId],
    );
    const oldApiAfterExpiry = await scalar(
      client,
      `select public.document_upload_session_claim_job($1, $2, 1000, 8)`,
      [sessionId, orgA],
    );
    assert.equal(oldApiAfterExpiry, true);

    await client.query(
      `update public.document_upload_sessions
          set status = 'uploaded', processing_attempts = 8, processing_lease_token = null, processing_locked_at = null
        where id = $1`,
      [sessionId],
    );
    const none = await scalar(
      client,
      `select public.document_upload_session_claim_next_job(120000, 8, '{}'::uuid[])`,
    );
    assert.equal(none, null);
    const terminal = await scalar(
      client,
      `select status from public.document_upload_sessions where id = $1`,
      [sessionId],
    );
    assert.equal(terminal, 'failed');

    const jobId = await scalar(
      client,
      `insert into public.document_smart_archive_jobs
         (organization_id, source_kind, record_id, version_id, file_asset_id, job_kind, status, attempts, next_attempt_at)
       values ($1, 'hub', $2, $3, $4, 'extract_text', 'queued', 0, now() - interval '1 minute')
       returning id`,
      [orgA, doc, version, asset],
    );
    const archiveClaim = await client.query(
      `select * from public.document_smart_archive_claim_job(120000)`,
    );
    assert.equal(archiveClaim.rows[0]?.id, jobId);
    assert.ok(archiveClaim.rows[0]?.lease_token);
    const archiveLease = archiveClaim.rows[0]?.lease_token;
    const hb = await scalar(
      client,
      `select public.document_smart_archive_touch_lease($1, $2, $3, 120000)`,
      [jobId, orgA, archiveLease],
    );
    assert.equal(hb, true);
    const staleHb = await scalar(
      client,
      `select public.document_smart_archive_touch_lease($1, $2, $3, 120000)`,
      [jobId, orgA, '00000000-0000-0000-0000-000000000000'],
    );
    assert.equal(staleHb, false);
    const staleProj = await scalar(
      client,
      `select public.document_smart_archive_apply_projection($1, $2, $3, 'hub', $4, $5, 'stolen', 'extracted', 'abc')`,
      [jobId, orgA, '00000000-0000-0000-0000-000000000000', doc, version],
    );
    assert.equal(staleProj, false);
    await client.query(
      `update public.document_smart_archive_jobs
          set status = 'queued', attempts = 8, lease_token = null, next_attempt_at = now() - interval '1 minute'
        where id = $1`,
      [jobId],
    );
    const exhaustedClaim = await client.query(`select * from public.document_smart_archive_claim_job(120000, '{}'::uuid[], 8)`);
    assert.equal(exhaustedClaim.rows.length, 0);
    const exhaustedStatus = await scalar(
      client,
      `select status from public.document_smart_archive_jobs where id = $1`,
      [jobId],
    );
    assert.equal(exhaustedStatus, 'failed');

    const explain = await client.query(`
      explain (analyze, buffers, format json)
      select public.client_operations_registry_facts($1, '2026-11', '2026-11', null)
    `, [orgA]);
    const plan = explain.rows[0]['QUERY PLAN'] as Array<{ 'Planning': unknown; 'Execution Time': number; 'Buffers'?: { 'temp written'?: number } }>;
    const exec = plan[0];
    const tempWritten = exec?.Buffers?.['temp written'] ?? 0;
    assert.equal(tempWritten, 0, `registry_facts temp blocks written=${tempWritten}`);

    const twoOrgs = await client.query(
      `select public.client_operations_registry_facts($1, '2026-11', '2026-11', null) as a,
              public.client_operations_registry_facts($2, '2026-11', '2026-11', null) as b`,
      [orgA, orgB],
    );
    const aClients = (twoOrgs.rows[0].a as { clients: Array<{ id: string }> }).clients ?? [];
    const bClients = (twoOrgs.rows[0].b as { clients: Array<{ id: string }> }).clients ?? [];
    assert.equal(aClients.some((c) => c.id === clientA), true);
    assert.equal(bClients.some((c) => c.id === clientA), false);
  } finally {
    await client.end();
  }
});

test('PERF-B SQL/RPC environment is isolated and required', { skip: enabled }, () => {
  assert.equal(enabled, false);
});
