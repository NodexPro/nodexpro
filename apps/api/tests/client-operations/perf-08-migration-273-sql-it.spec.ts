/**
 * Isolated PostgreSQL integration for PERF-08 migrations 273 and 274.
 * Connects only to nodexpro_perf_release_b on 127.0.0.1. Never production.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

async function scalar(
  client: InstanceType<typeof Client>,
  sql: string,
  params: unknown[] = [],
): Promise<unknown> {
  const res = await client.query(sql, params);
  const row = res.rows[0] ?? {};
  return Object.values(row)[0];
}

function filedEnvelope(clientId: string, periodKey: string, canonicalId: string): Record<string, unknown> {
  const sourceEntityId = `${clientId}::${canonicalId}::filed`;
  return {
    event_id: randomUUID(),
    event_type: 'client_operations.obligation_filed',
    period_key: periodKey,
    source_entity_id: sourceEntityId,
    source_entity_type: 'client_obligation',
    source_module: 'client_obligations',
    schema_version: 1,
    emitted_by_type: 'system',
    payload: { obligation_type: canonicalId.split('::')[0], canonical_id: canonicalId },
    idempotency_key: `${sourceEntityId}|client_operations.obligation_filed|${periodKey}`,
  };
}

test('PERF-08 migration 273/274 live SQL on isolated local Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  const second = new Client({ connectionString: url });
  await second.connect();
  try {
    const db = await scalar(client, 'select current_database()');
    assert.equal(db, 'nodexpro_perf_release_b');
    const restoreStill = await scalar(
      client,
      `select pg_database_size('nodexpro_restore_drill') from pg_database where datname = 'nodexpro_restore_drill'`,
    );
    assert.ok(Number(restoreStill) > 0, 'restore-drill database must remain');

    await client.query(
      `delete from public.work_events
        where org_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.client_annual_submission_rows
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.client_annual_report_year_instances
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.client_obligations
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.document_versions
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.documents
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.file_assets
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.clients
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(
      `delete from public.organization_memberships
        where organization_id in (select id from public.organizations where name like 'PERF-08 %')`,
    );
    await client.query(`delete from public.users where email like '%@perf-08.example'`);
    await client.query(`delete from public.organizations where name like 'PERF-08 %'`);

    await client.query(readMigration('273_apply_annual_report_filed_atomic.sql'));
    await client.query(readMigration('274_apply_client_obligation_filed_event_atomic.sql'));

    const orgA = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('PERF-08 Office A', 'IL') returning id`,
    );
    const orgB = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('PERF-08 Office B', 'IL') returning id`,
    );
    const userA = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('active-a@perf-08.example', 'Active A', 'active', gen_random_uuid()) returning id`,
    );
    const userB = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('active-b@perf-08.example', 'Active B', 'active', gen_random_uuid()) returning id`,
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id, role_code, status)
       values ($1, $2, 'owner', 'active'), ($3, $4, 'owner', 'active')`,
      [orgA, userA, orgB, userB],
    );
    const clientA = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client A', $2, 'active') returning id`,
      [orgA, userA],
    );
    const clientB = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client B', $2, 'active') returning id`,
      [orgB, userB],
    );
    const clientA2 = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client A2', $2, 'active') returning id`,
      [orgA, userA],
    );

    const historyFile = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'hist-2024.pdf', 'pending') returning id`,
      [orgA, `org/${orgA}/hist-2024.pdf`],
    );
    const liveFile = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'live-2025.pdf', 'pending') returning id`,
      [orgA, `${orgA}/annual-report/${clientA}/live-2025.pdf`],
    );
    const siblingFile = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'sibling.pdf', 'pending') returning id`,
      [orgA, `${orgA}/annual-report/${clientA2}/sibling.pdf`],
    );
    const unlinkedOrgFile = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'unlinked.pdf', 'pending') returning id`,
      [orgA, `org/${orgA}/unlinked.pdf`],
    );
    const otherOrgFile = await scalar(
      client,
      `insert into public.file_assets (organization_id, storage_key, file_name, scan_status)
       values ($1::uuid, $2::text, 'b.pdf', 'pending') returning id`,
      [orgB, `org/${orgB}/b.pdf`],
    );
    const histDoc = await scalar(
      client,
      `insert into public.documents (organization_id, created_by) values ($1, $2) returning id`,
      [orgA, userA],
    );
    await client.query(
      `insert into public.document_versions
         (organization_id, document_id, version_number, file_asset_id, original_file_name, created_by)
       values ($1, $2, 1, $3, 'hist-2024.pdf', $4)`,
      [orgA, histDoc, historyFile, userA],
    );
    const histSubmission = await scalar(
      client,
      `insert into public.client_annual_submission_rows
         (organization_id, client_id, tab_scope, tax_year, submitted_on, status, sort_order, file_asset_id,
          filed_in_operational_period_key)
       values ($1, $2, 'annual_report', 2024, '2025-03-10', 'submitted', 0, $3, '2025-03')
       returning id`,
      [orgA, clientA, historyFile],
    );
    await client.query(
      `insert into public.client_annual_report_year_instances
         (organization_id, client_id, tax_year, status, created_by)
       values ($1, $2, 2024, 'completed', $3), ($1, $2, 2025, 'open', $3)`,
      [orgA, clientA, userA],
    );

    await client.query(`
      create or replace function public.nx_perf08_fail_stage() returns trigger
      language plpgsql as $fn$
      begin
        if current_setting('nx_perf08.fail_stage', true) = TG_ARGV[0] then
          raise exception 'NX_PERF08_FAIL_%', TG_ARGV[0];
        end if;
        return coalesce(new, old);
      end;
      $fn$;
      create or replace function public.nx_perf08_assert_obligation_before_event() returns trigger
      language plpgsql as $fn$
      begin
        if new.event_type = 'client_operations.obligation_filed'
           and nullif(new.payload->>'obligation_id', '') is not null
           and not exists (
             select 1
             from public.client_obligations o
             where o.id = (new.payload->>'obligation_id')::uuid
               and o.organization_id = new.org_id
               and coalesce(o.status, '') in (
                 'reported', 'reported_late', 'reported_and_paid', 'paid_on_time', 'paid_late'
               )
           )
        then
          raise exception 'PERSIST_FIRST_RACE';
        end if;
        return new;
      end;
      $fn$;
      drop trigger if exists nx_perf08_fail_submission_insert on public.client_annual_submission_rows;
      create trigger nx_perf08_fail_submission_insert
        before insert on public.client_annual_submission_rows
        for each row execute function public.nx_perf08_fail_stage('submission_insert');
      drop trigger if exists nx_perf08_fail_submission_update on public.client_annual_submission_rows;
      create trigger nx_perf08_fail_submission_update
        before update on public.client_annual_submission_rows
        for each row execute function public.nx_perf08_fail_stage('submission_update');
      drop trigger if exists nx_perf08_fail_year_instance on public.client_annual_report_year_instances;
      create trigger nx_perf08_fail_year_instance
        before update on public.client_annual_report_year_instances
        for each row execute function public.nx_perf08_fail_stage('year_instance');
      drop trigger if exists nx_perf08_fail_year_instance_insert on public.client_annual_report_year_instances;
      create trigger nx_perf08_fail_year_instance_insert
        before insert on public.client_annual_report_year_instances
        for each row execute function public.nx_perf08_fail_stage('year_instance_insert');
      drop trigger if exists nx_perf08_fail_work_event on public.work_events;
      create trigger nx_perf08_fail_work_event
        before insert on public.work_events
        for each row execute function public.nx_perf08_fail_stage('work_event');
      drop trigger if exists nx_perf08_assert_obligation_before_event on public.work_events;
      create trigger nx_perf08_assert_obligation_before_event
        before insert on public.work_events
        for each row execute function public.nx_perf08_assert_obligation_before_event();
    `);

    const call273 = async (
      c: InstanceType<typeof Client>,
      args: {
        org: unknown;
        user: unknown;
        client: unknown;
        year: number;
        submittedOn: string;
        period: string;
        file: unknown;
      },
    ) =>
      c.query(
        `select public.apply_annual_report_filed_atomic($1::uuid, $2::uuid, $3::uuid, $4::int, $5::date, $6::text, $7::uuid) as r`,
        [args.org, args.user, args.client, args.year, args.submittedOn, args.period, args.file],
      );

    const count2025 = async () =>
      Number(
        await scalar(
          client,
          `select count(*) from public.client_annual_submission_rows
            where organization_id = $1 and client_id = $2 and tax_year = 2025 and tab_scope = 'annual_report'`,
          [orgA, clientA],
        ),
      );
    const yearStatus = async (year: number) =>
      String(
        await scalar(
          client,
          `select status from public.client_annual_report_year_instances
            where organization_id = $1 and client_id = $2 and tax_year = $3`,
          [orgA, clientA, year],
        ),
      );

    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'submission_insert', true)`);
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2025,
          submittedOn: '2026-03-15',
          period: '2026-03',
          file: liveFile,
        }),
      /NX_PERF08_FAIL_submission_insert/,
    );
    await client.query('rollback');
    assert.equal(await count2025(), 0);
    assert.equal(await yearStatus(2025), 'open');

    const seed2025 = await scalar(
      client,
      `insert into public.client_annual_submission_rows
         (organization_id, client_id, tab_scope, tax_year, submitted_on, status, sort_order, file_asset_id,
          filed_in_operational_period_key)
       values ($1, $2, 'annual_report', 2025, '2026-01-02', 'draft', 0, $3, '2026-01')
       returning id`,
      [orgA, clientA, historyFile],
    );
    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'submission_update', true)`);
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2025,
          submittedOn: '2026-03-15',
          period: '2026-03',
          file: liveFile,
        }),
      /NX_PERF08_FAIL_submission_update/,
    );
    await client.query('rollback');
    const afterFailedUpdate = await client.query(
      `select submitted_on::text as submitted_on, status, file_asset_id::text as file_asset_id,
              filed_in_operational_period_key
         from public.client_annual_submission_rows where id = $1`,
      [seed2025],
    );
    assert.equal(afterFailedUpdate.rows[0]?.status, 'draft');
    assert.equal(afterFailedUpdate.rows[0]?.submitted_on, '2026-01-02');
    assert.equal(afterFailedUpdate.rows[0]?.file_asset_id, historyFile);
    assert.equal(afterFailedUpdate.rows[0]?.filed_in_operational_period_key, '2026-01');
    assert.equal(await yearStatus(2025), 'open');

    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'year_instance', true)`);
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2025,
          submittedOn: '2026-03-15',
          period: '2026-03',
          file: liveFile,
        }),
      /NX_PERF08_FAIL_year_instance/,
    );
    await client.query('rollback');
    const afterFailedYear = await client.query(
      `select submitted_on::text as submitted_on, status from public.client_annual_submission_rows where id = $1`,
      [seed2025],
    );
    assert.equal(afterFailedYear.rows[0]?.status, 'draft');
    assert.equal(afterFailedYear.rows[0]?.submitted_on, '2026-01-02');
    assert.equal(await yearStatus(2025), 'open');

    const first = await call273(client, {
      org: orgA,
      user: userA,
      client: clientA,
      year: 2025,
      submittedOn: '2026-03-15',
      period: '2026-03',
      file: liveFile,
    });
    const firstRow = first.rows[0]?.r as { created?: boolean; submission_id?: string };
    assert.equal(firstRow.created, false);
    const retry = await call273(client, {
      org: orgA,
      user: userA,
      client: clientA,
      year: 2025,
      submittedOn: '2026-04-01',
      period: '2026-04',
      file: null,
    });
    const retryRow = retry.rows[0]?.r as { created?: boolean; submission_id?: string };
    assert.equal(retryRow.created, false);
    assert.equal(retryRow.submission_id, firstRow.submission_id);
    assert.equal(await count2025(), 1);
    const afterRetry = await client.query(
      `select submitted_on::text as submitted_on, status, file_asset_id::text as file_asset_id,
              filed_in_operational_period_key
         from public.client_annual_submission_rows where id = $1`,
      [seed2025],
    );
    assert.equal(afterRetry.rows[0]?.status, 'submitted');
    assert.equal(afterRetry.rows[0]?.submitted_on, '2026-04-01');
    assert.equal(afterRetry.rows[0]?.file_asset_id, liveFile, 'retry without file must keep existing file_asset_id');
    assert.equal(afterRetry.rows[0]?.filed_in_operational_period_key, '2026-04');
    assert.equal(await yearStatus(2025), 'completed');
    assert.equal(await yearStatus(2024), 'completed');

    const histKept = await client.query(
      `select id::text as id, file_asset_id::text as file_asset_id, submitted_on::text as submitted_on, status
         from public.client_annual_submission_rows where id = $1`,
      [histSubmission],
    );
    assert.equal(histKept.rows[0]?.file_asset_id, historyFile);
    assert.equal(histKept.rows[0]?.submitted_on, '2025-03-10');
    const fileKept = await scalar(client, `select count(*) from public.file_assets where id = $1`, [historyFile]);
    const docKept = await scalar(client, `select count(*) from public.documents where id = $1`, [histDoc]);
    assert.equal(Number(fileKept), 1);
    assert.equal(Number(docKept), 1);

    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userB,
          client: clientA,
          year: 2025,
          submittedOn: '2026-05-01',
          period: '2026-05',
          file: liveFile,
        }),
      /not an active member/,
    );
    await assert.rejects(
      () =>
        call273(client, {
          org: orgB,
          user: userB,
          client: clientA,
          year: 2025,
          submittedOn: '2026-05-01',
          period: '2026-05',
          file: liveFile,
        }),
      /ANNUAL_FILING_TENANT_MISMATCH/,
    );
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2026,
          submittedOn: '2026-05-01',
          period: '2026-05',
          file: otherOrgFile,
        }),
      /file_asset not for client/,
    );
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2026,
          submittedOn: '2026-05-01',
          period: '2026-05',
          file: siblingFile,
        }),
      /file_asset not for client/,
    );
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2026,
          submittedOn: '2026-05-01',
          period: '2026-05',
          file: unlinkedOrgFile,
        }),
      /file_asset not for client/,
    );

    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'year_instance_insert', true)`);
    await assert.rejects(
      () =>
        call273(client, {
          org: orgA,
          user: userA,
          client: clientA,
          year: 2027,
          submittedOn: '2027-03-15',
          period: '2027-03',
          file: liveFile,
        }),
      /NX_PERF08_FAIL_year_instance_insert/,
    );
    await client.query('rollback');
    const missingYearCount = Number(
      await scalar(
        client,
        `select count(*) from public.client_annual_report_year_instances
          where organization_id = $1 and client_id = $2 and tax_year = 2027`,
        [orgA, clientA],
      ),
    );
    const missingYearSubmissions = Number(
      await scalar(
        client,
        `select count(*) from public.client_annual_submission_rows
          where organization_id = $1 and client_id = $2 and tax_year = 2027 and tab_scope = 'annual_report'`,
        [orgA, clientA],
      ),
    );
    assert.equal(missingYearCount, 0);
    assert.equal(missingYearSubmissions, 0);

    const createdYear = await call273(client, {
      org: orgA,
      user: userA,
      client: clientA,
      year: 2027,
      submittedOn: '2027-03-15',
      period: '2027-03',
      file: liveFile,
    });
    assert.equal((createdYear.rows[0]?.r as { created?: boolean }).created, true);
    assert.equal(await yearStatus(2027), 'completed');
    const linkedHistory = await call273(client, {
      org: orgA,
      user: userA,
      client: clientA,
      year: 2028,
      submittedOn: '2028-03-15',
      period: '2028-03',
      file: historyFile,
    });
    assert.equal((linkedHistory.rows[0]?.r as { created?: boolean }).created, true);
    assert.equal(await yearStatus(2028), 'completed');

    await client.query(
      `insert into public.client_annual_report_year_instances
         (organization_id, client_id, tax_year, status, created_by)
       values ($1, $2, 2026, 'open', $3)`,
      [orgA, clientA, userA],
    );
    const concurrent = await Promise.all([
      call273(client, {
        org: orgA,
        user: userA,
        client: clientA,
        year: 2026,
        submittedOn: '2026-06-01',
        period: '2026-06',
        file: liveFile,
      }),
      call273(second, {
        org: orgA,
        user: userA,
        client: clientA,
        year: 2026,
        submittedOn: '2026-06-02',
        period: '2026-06',
        file: liveFile,
      }),
    ]);
    const createdFlags = concurrent.map((res) => (res.rows[0]?.r as { created?: boolean }).created);
    assert.equal(createdFlags.filter(Boolean).length, 1);
    const count2026 = Number(
      await scalar(
        client,
        `select count(*) from public.client_annual_submission_rows
          where organization_id = $1 and client_id = $2 and tax_year = 2026 and tab_scope = 'annual_report'`,
        [orgA, clientA],
      ),
    );
    assert.equal(count2026, 1);

    const grants273 = await client.query(`
      select has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'apply_annual_report_filed_atomic'
    `);
    assert.equal(grants273.rows[0]?.anon_exec, false);
    assert.equal(grants273.rows[0]?.auth_exec, false);
    assert.equal(grants273.rows[0]?.service_exec, true);

    const obA = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1, $2, 'vat_report', '2026-02', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgA, clientA],
    );

    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'work_event', true)`);
    await assert.rejects(
      () =>
        client.query(
          `select public.file_client_operations_period_vat_obligation_with_filed_event(
             $1::uuid, $2::uuid, $3::uuid, '2026-02', '2026-02', null, $4::uuid, '2026-03-15', now(),
             false, null, null, $5::jsonb
           ) as r`,
          [orgA, clientA, userA, obA, filedEnvelope(String(clientA), '2026-02', 'vat_report::2026-02')],
        ),
      /NX_PERF08_FAIL_work_event/,
    );
    await client.query('rollback');
    const obAfterFail = await scalar(client, `select status from public.client_obligations where id = $1`, [obA]);
    assert.equal(obAfterFail, 'ready_to_report');
    const eventCountAfterFail = Number(
      await scalar(
        client,
        `select count(*) from public.work_events where org_id = $1 and source_entity_id like $2`,
        [orgA, `${clientA}::vat_report::2026-02::filed%`],
      ),
    );
    assert.equal(eventCountAfterFail, 0);

    const filedOnce = await client.query(
      `select public.file_client_operations_period_vat_obligation_with_filed_event(
         $1::uuid, $2::uuid, $3::uuid, '2026-02', '2026-02', null, $4::uuid, '2026-03-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgA, clientA, userA, obA, filedEnvelope(String(clientA), '2026-02', 'vat_report::2026-02')],
    );
    const filedRow = filedOnce.rows[0]?.r as {
      filed?: boolean;
      work_event_inserted?: boolean;
      obligation_id?: string;
    };
    assert.equal(filedRow.filed, true);
    assert.equal(filedRow.work_event_inserted, true);
    const obAfterFile = await scalar(client, `select status from public.client_obligations where id = $1`, [obA]);
    assert.equal(obAfterFile, 'reported');

    const filedRetry = await client.query(
      `select public.file_client_operations_period_vat_obligation_with_filed_event(
         $1::uuid, $2::uuid, $3::uuid, '2026-02', '2026-02', null, $4::uuid, '2026-03-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgA, clientA, userA, obA, filedEnvelope(String(clientA), '2026-02', 'vat_report::2026-02')],
    );
    const retryFiled = filedRetry.rows[0]?.r as { filed?: boolean; work_event_inserted?: boolean };
    assert.equal(retryFiled.filed, false);
    assert.equal(retryFiled.work_event_inserted, false);
    const eventCount = Number(
      await scalar(
        client,
        `select count(*) from public.work_events
          where org_id = $1 and source_module = 'client_obligations'
            and event_type = 'client_operations.obligation_filed'
            and source_entity_id = $2`,
        [orgA, `${clientA}::vat_report::2026-02::filed`],
      ),
    );
    assert.equal(eventCount, 1);

    const obB = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1, $2, 'vat_report', '2026-02', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgB, clientB],
    );
    await assert.rejects(
      () =>
        client.query(
          `select public.mark_client_obligation_reported_with_filed_event(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ready_to_report', 'reported', now(), $5::jsonb
           )`,
          [orgA, userA, clientB, obB, filedEnvelope(String(clientB), '2026-02', 'vat_report::2026-02')],
        ),
      /OBLIGATION_FILING_TENANT_MISMATCH|not an active member/,
    );
    const obBStatus = await scalar(client, `select status from public.client_obligations where id = $1`, [obB]);
    assert.equal(obBStatus, 'ready_to_report');

    const markOb = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1, $2, 'payroll_data', '2026-03', null, 'ready_to_report', 'payroll', true)
       returning id`,
      [orgA, clientA],
    );
    const concurrentMark = await Promise.allSettled([
      client.query(
        `select public.mark_client_obligation_reported_with_filed_event(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ready_to_report', 'reported', now(), $5::jsonb
         ) as r`,
        [orgA, userA, clientA, markOb, filedEnvelope(String(clientA), '2026-03', 'payroll_data::2026-03')],
      ),
      second.query(
        `select public.mark_client_obligation_reported_with_filed_event(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ready_to_report', 'reported', now(), $5::jsonb
         ) as r`,
        [orgA, userA, clientA, markOb, filedEnvelope(String(clientA), '2026-03', 'payroll_data::2026-03')],
      ),
    ]);
    const markWins = concurrentMark.filter((item) => item.status === 'fulfilled').length;
    assert.equal(markWins, 1);
    const markStatus = await scalar(client, `select status from public.client_obligations where id = $1`, [markOb]);
    assert.equal(markStatus, 'reported');
    const markEventCount = Number(
      await scalar(
        client,
        `select count(*) from public.work_events
          where org_id = $1 and source_entity_id = $2`,
        [orgA, `${clientA}::payroll_data::2026-03::filed`],
      ),
    );
    assert.equal(markEventCount, 1);

    await client.query('begin');
    await client.query(`select set_config('nx_perf08.fail_stage', 'work_event', true)`);
    await assert.rejects(
      () =>
        client.query(
          `select public.file_client_operations_period_exempt_declaration_with_filed_event(
             $1::uuid, $2::uuid, $3::uuid, '2026', '2026-03', null, array['2026']::text[],
             '2026-03-15', now(), $4::jsonb
           ) as r`,
          [orgA, clientA, userA, filedEnvelope(String(clientA), '2026', 'exempt_declaration::2026')],
        ),
      /NX_PERF08_FAIL_work_event/,
    );
    await client.query('rollback');
    const exemptAfterFail = Number(
      await scalar(
        client,
        `select count(*) from public.client_obligations
          where organization_id = $1 and client_id = $2
            and obligation_type = 'exempt_declaration' and period_key = '2026'`,
        [orgA, clientA],
      ),
    );
    const exemptEventAfterFail = Number(
      await scalar(
        client,
        `select count(*) from public.work_events where org_id = $1 and source_entity_id like $2`,
        [orgA, `${clientA}::exempt_declaration::2026::filed%`],
      ),
    );
    assert.equal(exemptAfterFail, 0);
    assert.equal(exemptEventAfterFail, 0);

    const exemptFiled = await client.query(
      `select public.file_client_operations_period_exempt_declaration_with_filed_event(
         $1::uuid, $2::uuid, $3::uuid, '2026', '2026-03', null, array['2026']::text[],
         '2026-03-15', now(), $4::jsonb
       ) as r`,
      [orgA, clientA, userA, filedEnvelope(String(clientA), '2026', 'exempt_declaration::2026')],
    );
    const exemptRow = exemptFiled.rows[0]?.r as {
      filed?: boolean;
      created?: boolean;
      work_event_inserted?: boolean;
      previous_status?: string | null;
    };
    assert.equal(exemptRow.filed, true);
    assert.equal(exemptRow.created, true);
    assert.equal(exemptRow.work_event_inserted, true);
    assert.equal(exemptRow.previous_status, null);
    const exemptStatus = await scalar(
      client,
      `select status from public.client_obligations
        where organization_id = $1 and client_id = $2
          and obligation_type = 'exempt_declaration' and period_key = '2026'`,
      [orgA, clientA],
    );
    assert.equal(exemptStatus, 'reported');
    const exemptRetry = await client.query(
      `select public.file_client_operations_period_exempt_declaration_with_filed_event(
         $1::uuid, $2::uuid, $3::uuid, '2026', '2026-03', null, array['2026']::text[],
         '2026-03-15', now(), $4::jsonb
       ) as r`,
      [orgA, clientA, userA, filedEnvelope(String(clientA), '2026', 'exempt_declaration::2026')],
    );
    const exemptRetryRow = exemptRetry.rows[0]?.r as { filed?: boolean; work_event_inserted?: boolean };
    assert.equal(exemptRetryRow.filed, false);
    assert.equal(exemptRetryRow.work_event_inserted, false);
    const exemptEventCount = Number(
      await scalar(
        client,
        `select count(*) from public.work_events
          where org_id = $1 and source_entity_id = $2`,
        [orgA, `${clientA}::exempt_declaration::2026::filed`],
      ),
    );
    assert.equal(exemptEventCount, 1);

    const grants274 = await client.query(`
      select p.proname,
             has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in (
        'persist_pending_work_event_from_envelope',
        'file_client_operations_period_vat_obligation_with_filed_event',
        'file_client_operations_period_income_tax_advance_obligation_with_filed_event',
        'mark_client_obligation_reported_with_filed_event',
        'file_client_operations_period_exempt_declaration_with_filed_event'
      )
    `);
    for (const row of grants274.rows) {
      assert.equal(row.anon_exec, false, String(row.proname));
      assert.equal(row.auth_exec, false, String(row.proname));
      const expectService = row.proname !== 'persist_pending_work_event_from_envelope';
      assert.equal(row.service_exec, expectService, String(row.proname));
    }

    const vat214Still = await scalar(
      client,
      `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'file_client_operations_period_vat_obligation'`,
    );
    assert.ok(Number(vat214Still) >= 1);
  } finally {
    try {
      await client.query(`
        drop trigger if exists nx_perf08_fail_submission_insert on public.client_annual_submission_rows;
        drop trigger if exists nx_perf08_fail_submission_update on public.client_annual_submission_rows;
        drop trigger if exists nx_perf08_fail_year_instance on public.client_annual_report_year_instances;
        drop trigger if exists nx_perf08_fail_year_instance_insert on public.client_annual_report_year_instances;
        drop trigger if exists nx_perf08_fail_work_event on public.work_events;
        drop trigger if exists nx_perf08_assert_obligation_before_event on public.work_events;
        drop function if exists public.nx_perf08_fail_stage();
        drop function if exists public.nx_perf08_assert_obligation_before_event();
      `);
    } catch {
      // keep isolated DB usable even if cleanup of test triggers fails
    }
    await second.end();
    await client.end();
  }
});
