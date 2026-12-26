/**
 * Isolated PostgreSQL integration for BUG-022 migration 307 (VAT טיפול חיצוני RPC).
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
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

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
const migration307 = readFileSync(
  join(repoRoot, 'supabase/migrations/307_client_operations_vat_handling_revisions.sql'),
  'utf8',
);
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);
const RPC =
  'public.apply_client_tax_vat_handling_patch(uuid,uuid,uuid,text,text,timestamptz,jsonb,uuid[],uuid[],jsonb)';

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase'), false, 'refusing supabase hosts');
  assert.equal(lower.includes('nodexpro_restore_drill'), false, 'refusing restore-drill database');
  assert.match(value, /nodexpro_perf_release_b/);
  assert.match(value, /127\.0\.0\.1|localhost/);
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

test('307 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo(
    '307_client_operations_vat_handling_revisions.sql',
    migration307,
  );
});

test('BUG-022 migration 307 atomic VAT handling RPC on isolated Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  const prefix = `BUG022-307 ${randomUUID().slice(0, 8)}`;
  try {
    assert.equal(await scalar(client, 'select current_database()'), 'nodexpro_perf_release_b');
    await client.query(
      `drop trigger if exists client_vat_handling_revisions_updated_at on public.client_vat_handling_revisions`,
    );
    await client.query(migration307);

    const relforce = await scalar(
      client,
      `select c.relforcerowsecurity
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = 'client_vat_handling_revisions'`,
    );
    assert.equal(relforce, true);

    const authExec = await scalar(
      client,
      `select has_function_privilege('authenticated', '${RPC}', 'EXECUTE')`,
    );
    const anonExec = await scalar(
      client,
      `select has_function_privilege('anon', '${RPC}', 'EXECUTE')`,
    );
    const serviceExec = await scalar(
      client,
      `select has_function_privilege('service_role', '${RPC}', 'EXECUTE')`,
    );
    assert.equal(authExec, false);
    assert.equal(anonExec, false);
    assert.equal(serviceExec, true);

    const orgA = randomUUID();
    const orgB = randomUUID();
    const actorA = randomUUID();
    const actorB = randomUUID();
    const clientA = randomUUID();
    const clientB = randomUUID();

    await client.query(
      `insert into public.organizations (id, name, country_code) values ($1, $2, 'IL'), ($3, $4, 'IL')`,
      [orgA, `${prefix} A`, orgB, `${prefix} B`],
    );
    await client.query(
      `insert into public.users (id, email, full_name, status, auth_user_id)
       values ($1, $2, 'Actor A', 'active', gen_random_uuid()),
              ($3, $4, 'Actor B', 'active', gen_random_uuid())`,
      [actorA, `a-${actorA.slice(0, 8)}@bug022-307.example`, actorB, `b-${actorB.slice(0, 8)}@bug022-307.example`],
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id, role_code, status)
       values ($1, $2, 'owner', 'active'), ($3, $4, 'owner', 'active')`,
      [orgA, actorA, orgB, actorB],
    );
    await client.query(
      `insert into public.clients (id, organization_id, display_name, created_by, status)
       values ($1, $2, 'Client A', $3, 'active'), ($4, $5, 'Client B', $6, 'active')`,
      [clientA, orgA, actorA, clientB, orgB, actorB],
    );
    await client.query(
      `insert into public.client_tax_settings (organization_id, client_id, vat_type, vat_frequency, vat_due_type)
       values ($1, $2, 'yes', 'monthly', 'regular'), ($3, $4, 'yes', 'bi_monthly', 'regular')`,
      [orgA, clientA, orgB, clientB],
    );

    const staleErr = await client.query(
      `select public.apply_client_tax_vat_handling_patch(
         $1::uuid, $2::uuid, $3::uuid, '2026-11', 'external',
         '2000-01-01T00:00:00Z'::timestamptz,
         '{"vat_type":"yes"}'::jsonb, '{}'::uuid[], '{}'::uuid[], '[]'::jsonb
       ) as r`,
      [orgA, actorA, clientA],
    ).then(
      () => null,
      (err: { message?: string }) => String(err.message ?? err),
    );
    assert.match(String(staleErr ?? ''), /VERSION_CONFLICT/);
    assert.equal(
      await scalar(
        client,
        `select count(*)::int from public.client_vat_handling_revisions
          where organization_id = $1 and client_id = $2`,
        [orgA, clientA],
      ),
      0,
    );
    assert.equal(
      await scalar(
        client,
        `select vat_frequency from public.client_tax_settings where organization_id = $1 and client_id = $2`,
        [orgA, clientA],
      ),
      'monthly',
    );

    const obA = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1::uuid, $2::uuid, 'vat_report', '2026-11', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgA, clientA],
    );
    const obB = await scalar(
      client,
      `insert into public.client_obligations (
         organization_id, client_id, obligation_type, period_key, due_date, status, related_module, is_active
       ) values ($1::uuid, $2::uuid, 'vat_report', '2026-11', null, 'ready_to_report', 'vat', true)
       returning id`,
      [orgB, clientB],
    );
    const taskA = await scalar(
      client,
      `insert into public.client_tasks (
         organization_id, client_id, source_type, source_id, task_type, title_he, status
       ) values ($1::uuid, $2::uuid, 'obligation', $3::uuid, 'not_reported', 'לא דווח', 'open')
       returning id`,
      [orgA, clientA, obA],
    );

    const patched = await scalar(
      client,
      `select public.apply_client_tax_vat_handling_patch(
         $1::uuid, $2::uuid, $3::uuid, '2026-11', 'external',
         (select updated_at from public.client_tax_settings where organization_id = $1 and client_id = $3),
         '{"vat_type":"yes","vat_due_type":"regular"}'::jsonb,
         ARRAY[$4::uuid, $5::uuid], '{}'::uuid[], '[]'::jsonb
       )`,
      [orgA, actorA, clientA, obA, obB],
    );
    const body = typeof patched === 'string' ? JSON.parse(patched) : patched;
    assert.equal((body as { ok?: boolean }).ok, true);
    assert.equal((body as { handling?: string }).handling, 'external');

    assert.equal(
      await scalar(
        client,
        `select vat_frequency from public.client_tax_settings where organization_id = $1 and client_id = $2`,
        [orgA, clientA],
      ),
      'monthly',
    );
    assert.equal(
      await scalar(
        client,
        `select handling from public.client_vat_handling_revisions
          where organization_id = $1 and client_id = $2 and effective_from_period_key = '2026-11'`,
        [orgA, clientA],
      ),
      'external',
    );
    assert.equal(
      await scalar(
        client,
        `select is_active from public.client_obligations where id = $1`,
        [obA],
      ),
      false,
    );
    assert.equal(
      await scalar(
        client,
        `select is_active from public.client_obligations where id = $1`,
        [obB],
      ),
      true,
    );
    assert.equal(
      await scalar(
        client,
        `select status from public.client_tasks where id = $1`,
        [taskA],
      ),
      'resolved',
    );
    assert.equal(
      await scalar(
        client,
        `select count(*)::int from public.audit_log
          where organization_id = $1 and entity_id = $2 and action = 'client_tax_settings.vat_handling_revision'`,
        [orgA, clientA],
      ),
      1,
    );

    const crossTenant = await client.query(
      `select public.apply_client_tax_vat_handling_patch(
         $1::uuid, $2::uuid, $3::uuid, '2026-11', 'external', now(),
         '{}'::jsonb, '{}'::uuid[], '{}'::uuid[], '[]'::jsonb
       ) as r`,
      [orgB, actorB, clientA],
    ).then(
      () => null,
      (err: { message?: string }) => String(err.message ?? err),
    );
    assert.match(String(crossTenant ?? ''), /client not found/i);

    const notMember = await client.query(
      `select public.apply_client_tax_vat_handling_patch(
         $1::uuid, $2::uuid, $3::uuid, '2026-11', 'external', now(),
         '{}'::jsonb, '{}'::uuid[], '{}'::uuid[], '[]'::jsonb
       ) as r`,
      [orgA, actorB, clientA],
    ).then(
      () => null,
      (err: { message?: string }) => String(err.message ?? err),
    );
    assert.match(String(notMember ?? ''), /not an active member/i);

    await scalar(
      client,
      `select public.apply_client_tax_vat_handling_patch(
         $1::uuid, $2::uuid, $3::uuid, '2026-11', 'external',
         (select updated_at from public.client_tax_settings where organization_id = $1 and client_id = $3),
         '{"vat_type":"yes"}'::jsonb, '{}'::uuid[], '{}'::uuid[], '[]'::jsonb
       )`,
      [orgA, actorA, clientA],
    );
    assert.equal(
      await scalar(
        client,
        `select count(*)::int from public.client_vat_handling_revisions
          where organization_id = $1 and client_id = $2 and effective_from_period_key = '2026-11'`,
        [orgA, clientA],
      ),
      1,
    );
    assert.equal(
      await scalar(
        client,
        `select vat_frequency from public.client_tax_settings where organization_id = $1 and client_id = $2`,
        [orgA, clientA],
      ),
      'monthly',
    );
  } finally {
    await client.query(
      `delete from public.client_tasks where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.client_vat_handling_office_exclusions where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.client_obligations where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.client_vat_handling_revisions where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.audit_log where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.client_tax_settings where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.clients where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(
      `delete from public.organization_memberships where organization_id in (
         select id from public.organizations where name like $1)`,
      [`${prefix}%`],
    ).catch(() => undefined);
    await client.query(`delete from public.organizations where name like $1`, [`${prefix}%`]).catch(() => undefined);
    await client.query(`delete from public.users where email like '%@bug022-307.example'`).catch(() => undefined);
    await client.end();
  }
});
