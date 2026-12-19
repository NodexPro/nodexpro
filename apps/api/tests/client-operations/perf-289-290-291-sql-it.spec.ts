/**
 * Isolated PostgreSQL IT for PERF-03/05/06 migrations 289, 290, 291.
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

async function vatAuditCount(
  client: InstanceType<typeof Client>,
  orgId: unknown,
  obligationId: unknown,
): Promise<number> {
  return Number(
    await scalar(
      client,
      `select count(*)::int from public.audit_log
        where organization_id = $1::uuid
          and entity_id = $2::text
          and action = 'client_operations.period_vat_obligation.filed'`,
      [orgId, String(obligationId)],
    ),
  );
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

test('PERF-03/05/06 migrations 289/290/291 live SQL on isolated local Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const db = await scalar(client, 'select current_database()');
    assert.equal(db, 'nodexpro_perf_release_b');
    await client.query(readMigration('288_client_operations_registry_live_rows.sql'));
    await client.query(readMigration('289_client_operations_registry_live_load_single_pass.sql'));
    await client.query(readMigration('290_apply_self_employed_ni_month_atomic.sql'));
    await client.query(readMigration('291_file_vat_obligation_with_filed_audit.sql'));

    const orgId = randomUUID();
    const actorId = randomUUID();
    const clientId = randomUUID();
    const otherOrg = randomUUID();
    const period = '2026-11';
    const workspace = 'office';

    await client.query(
      `insert into public.organizations (id, name, country_code) values ($1, 'PERF-289 Office', 'IL') on conflict (id) do nothing`,
      [orgId],
    );
    await client.query(
      `insert into public.organizations (id, name, country_code) values ($1, 'PERF-289 Other', 'IL') on conflict (id) do nothing`,
      [otherOrg],
    );
    await client.query(
      `insert into public.users (id, email, full_name, status, auth_user_id)
       values ($1, $2, 'Actor', 'active', gen_random_uuid()) on conflict (id) do nothing`,
      [actorId, `actor-${actorId.slice(0, 8)}@perf-289.example`],
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id, role_code, status)
       values ($1, $2, 'owner', 'active') on conflict do nothing`,
      [orgId, actorId],
    );
    await client.query(
      `insert into public.clients (id, organization_id, display_name, created_by, status)
       values ($1, $2, 'Client 289', $3, 'active') on conflict (id) do nothing`,
      [clientId, orgId, actorId],
    );

    await client.query(
      `delete from public.client_operations_registry_live_rows
        where organization_id = $1 and operational_period_key = $2 and workspace_key = $3`,
      [orgId, period, workspace],
    );
    const older = randomUUID();
    const newer = randomUUID();
    await client.query(
      `insert into public.client_operations_registry_live_rows
        (organization_id, operational_period_key, workspace_key, client_id, row_json, setup_gap, updated_at)
       values
        ($1::uuid, $2, $3, $4::uuid, jsonb_build_object('client_id', $4::text, 'name', 'older'), jsonb_build_object('client_id', $4::text), '2026-01-01T00:00:00Z'),
        ($1::uuid, $2, $3, $5::uuid, jsonb_build_object('client_id', $5::text, 'name', 'newer'), null, '2026-02-01T00:00:00Z')`,
      [orgId, period, workspace, older, newer],
    );
    await client.query(
      `insert into public.client_operations_registry_live_meta
        (organization_id, operational_period_key, workspace_key, previous_periods, outstanding_payment_periods)
       values ($1, $2, $3, '{"2026-10": true}'::jsonb, '["2026-09"]'::jsonb)
       on conflict (organization_id, operational_period_key, workspace_key) do update
         set previous_periods = excluded.previous_periods,
             outstanding_payment_periods = excluded.outstanding_payment_periods`,
      [orgId, period, workspace],
    );

    const loaded = await scalar(
      client,
      `select public.client_operations_registry_live_load($1, $2, $3)`,
      [orgId, period, workspace],
    );
    const payload = typeof loaded === 'string' ? JSON.parse(loaded) : loaded;
    assert.ok(payload && typeof payload === 'object');
    const body = payload as {
      rows: Array<{ client_id: string; name: string }>;
      setup: Array<{ client_id: string }>;
      previous_periods: Record<string, unknown>;
      outstanding_payment_periods: unknown[];
    };
    assert.equal(body.rows.length, 2);
    assert.equal(body.rows[0]?.name, 'newer');
    assert.equal(body.rows[1]?.name, 'older');
    assert.equal(body.setup.length, 1);
    assert.equal(body.previous_periods['2026-10'], true);
    assert.equal(body.outstanding_payment_periods.length, 1);
    const empty = await scalar(
      client,
      `select public.client_operations_registry_live_load($1, $2, $3)`,
      [otherOrg, period, workspace],
    );
    const emptyBody = typeof empty === 'string' ? JSON.parse(empty) : empty;
    assert.equal((emptyBody as { rows: unknown[] }).rows.length, 0);

    const plan = await client.query(
      `explain (analyze, format json) select public.client_operations_registry_live_load($1, $2, $3)`,
      [orgId, period, workspace],
    );
    assert.ok(plan.rows.length >= 1);

    await client.query(
      `insert into public.client_tax_settings (organization_id, client_id, national_insurance_type)
       values ($1::uuid, $2::uuid, 'yes')
       on conflict (organization_id, client_id) do update set national_insurance_type = 'yes'`,
      [orgId, clientId],
    );

    await client.query('begin');
    await client.query(
      `select public.apply_self_employed_ni_month_atomic($1::uuid, $2::uuid, $3::uuid, $4, 'manual_monthly', true)`,
      [orgId, actorId, clientId, period],
    );
    const mid = await scalar(
      client,
      `select count(*)::int from public.client_operations_self_employed_ni_month_settings
        where organization_id = $1::uuid and client_id = $2::uuid and period_key = $3`,
      [orgId, clientId, period],
    );
    assert.equal(Number(mid) >= 1, true);
    await client.query('rollback');
    const leftover = await scalar(
      client,
      `select count(*)::int from public.client_operations_self_employed_ni_month_settings
        where organization_id = $1 and client_id = $2 and period_key = $3`,
      [orgId, clientId, period],
    );
    assert.equal(Number(leftover), 0);

    const prodWrapper = String(
      await scalar(
        client,
        `select pg_get_functiondef(p.oid)
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname = 'file_client_operations_period_vat_obligation_with_filed_event'`,
      ),
    );
    assert.equal(prodWrapper.includes("insert into public.audit_log"), false);
    assert.match(prodWrapper, /persist_pending_work_event_from_envelope/);

    const prodOb = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1::uuid, $2::uuid, 'vat_report', '2026-02', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgId, clientId],
    );
    const prodFiled = await client.query(
      `select public.file_client_operations_period_vat_obligation_with_filed_event(
         $1::uuid, $2::uuid, $3::uuid, '2026-02', '2026-02', null, $4::uuid, '2026-03-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgId, clientId, actorId, prodOb, filedEnvelope(String(clientId), '2026-02', 'vat_report::2026-02')],
    );
    const prodRow = prodFiled.rows[0]?.r as { filed?: boolean; work_event_inserted?: boolean; audited?: boolean };
    assert.equal(prodRow.filed, true);
    assert.equal(prodRow.work_event_inserted, true);
    assert.equal(prodRow.audited, undefined);
    assert.equal(await vatAuditCount(client, orgId, prodOb), 0);
    await client.query(
      `insert into public.audit_log (
         organization_id, actor_user_id, module_code, entity_type, entity_id, action, payload_json
       ) values (
         $1::uuid, $2::uuid, 'client-operations', 'client_obligations', $3::text,
         'client_operations.period_vat_obligation.filed', jsonb_build_object('client_id', $4::uuid)
       )`,
      [orgId, actorId, String(prodOb), clientId],
    );
    assert.equal(await vatAuditCount(client, orgId, prodOb), 1);

    const atomicOb = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1::uuid, $2::uuid, 'vat_report', '2026-04', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgId, clientId],
    );
    await client.query('begin');
    await client.query(
      `select public.file_client_operations_period_vat_obligation_filed_audit(
         $1::uuid, $2::uuid, $3::uuid, '2026-04', '2026-04', null, $4::uuid, '2026-05-15', now(),
         false, null, null, $5::jsonb
       )`,
      [orgId, clientId, actorId, atomicOb, filedEnvelope(String(clientId), '2026-04', 'vat_report::2026-04')],
    );
    const midStatus = await scalar(client, `select status from public.client_obligations where id = $1::uuid`, [atomicOb]);
    assert.equal(midStatus, 'reported');
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 1);
    await client.query('rollback');
    const rolledStatus = await scalar(client, `select status from public.client_obligations where id = $1::uuid`, [atomicOb]);
    assert.equal(rolledStatus, 'ready_to_report');
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 0);
    const rolledEvents = Number(
      await scalar(
        client,
        `select count(*)::int from public.work_events
          where org_id = $1::uuid and source_entity_id = $2`,
        [orgId, `${clientId}::vat_report::2026-04::filed`],
      ),
    );
    assert.equal(rolledEvents, 0);

    const committed = await client.query(
      `select public.file_client_operations_period_vat_obligation_filed_audit(
         $1::uuid, $2::uuid, $3::uuid, '2026-04', '2026-04', null, $4::uuid, '2026-05-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgId, clientId, actorId, atomicOb, filedEnvelope(String(clientId), '2026-04', 'vat_report::2026-04')],
    );
    const committedRow = committed.rows[0]?.r as {
      filed?: boolean;
      work_event_inserted?: boolean;
      audited?: boolean;
      obligation_id?: string;
    };
    assert.equal(committedRow.filed, true);
    assert.equal(committedRow.work_event_inserted, true);
    assert.equal(committedRow.audited, true);
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 1);

    const retry = await client.query(
      `select public.file_client_operations_period_vat_obligation_filed_audit(
         $1::uuid, $2::uuid, $3::uuid, '2026-04', '2026-04', null, $4::uuid, '2026-05-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgId, clientId, actorId, atomicOb, filedEnvelope(String(clientId), '2026-04', 'vat_report::2026-04')],
    );
    const retryRow = retry.rows[0]?.r as { filed?: boolean; audited?: boolean };
    assert.equal(retryRow.filed, false);
    assert.equal(retryRow.audited, false);
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 1);

    await client.query(
      `update public.client_obligations
          set status = 'not_reported', updated_at = now()
        where id = $1::uuid and organization_id = $2::uuid and client_id = $3::uuid`,
      [atomicOb, orgId, clientId],
    );
    const refiled = await client.query(
      `select public.file_client_operations_period_vat_obligation_filed_audit(
         $1::uuid, $2::uuid, $3::uuid, '2026-04', '2026-04', null, $4::uuid, '2026-05-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgId, clientId, actorId, atomicOb, filedEnvelope(String(clientId), '2026-04', 'vat_report::2026-04')],
    );
    const refiledRow = refiled.rows[0]?.r as { filed?: boolean; audited?: boolean };
    assert.equal(refiledRow.filed, true);
    assert.equal(refiledRow.audited, true);
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 2);

    const retryAfterRefile = await client.query(
      `select public.file_client_operations_period_vat_obligation_filed_audit(
         $1::uuid, $2::uuid, $3::uuid, '2026-04', '2026-04', null, $4::uuid, '2026-05-15', now(),
         false, null, null, $5::jsonb
       ) as r`,
      [orgId, clientId, actorId, atomicOb, filedEnvelope(String(clientId), '2026-04', 'vat_report::2026-04')],
    );
    const retryAfterRefileRow = retryAfterRefile.rows[0]?.r as { filed?: boolean; audited?: boolean };
    assert.equal(retryAfterRefileRow.filed, false);
    assert.equal(retryAfterRefileRow.audited, false);
    assert.equal(await vatAuditCount(client, orgId, atomicOb), 2);
    assert.equal(await vatAuditCount(client, orgId, prodOb), 1);
  } finally {
    await client.end();
  }
});
