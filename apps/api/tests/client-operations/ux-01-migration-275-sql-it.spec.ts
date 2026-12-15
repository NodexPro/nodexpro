/**
 * Isolated PostgreSQL integration for Release A migration 275.
 * Connects only to nodexpro_perf_release_b on 127.0.0.1. Never production.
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

async function scalar(
  client: InstanceType<typeof Client>,
  sql: string,
  params: unknown[] = [],
): Promise<unknown> {
  const res = await client.query(sql, params);
  const row = res.rows[0] ?? {};
  return Object.values(row)[0];
}

test('Release A migration 275 protected table + tenant + concurrent 8-cap + notes/identity fences on isolated Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  const second = new Client({ connectionString: url });
  await second.connect();
  try {
    const db = await scalar(client, 'select current_database()');
    assert.equal(db, 'nodexpro_perf_release_b');

    await client.query(`
      do $roles$
      begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then
          create role anon nologin;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then
          create role authenticated nologin;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then
          create role service_role nologin bypassrls;
        end if;
      end
      $roles$;
    `);

    const sql275 = readFileSync(
      join(repoRoot, 'supabase', 'migrations', '275_client_accounting_income_custom_fields.sql'),
      'utf8',
    );
    await client.query(sql275);

    const rls = await client.query(`
      select c.relrowsecurity, c.relforcerowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname = 'client_accounting_income_custom_fields'
    `);
    assert.equal(rls.rows[0]?.relrowsecurity, true);
    assert.equal(rls.rows[0]?.relforcerowsecurity, true);

    const policyCount = await scalar(
      client,
      `select count(*)::int from pg_policies
        where schemaname = 'public' and tablename = 'client_accounting_income_custom_fields'`,
    );
    assert.equal(Number(policyCount), 0, 'no RLS policies — service_role BYPASSRLS only');

    const authSelect = await scalar(
      client,
      `select has_table_privilege('authenticated', 'public.client_accounting_income_custom_fields', 'SELECT')`,
    );
    const authInsert = await scalar(
      client,
      `select has_table_privilege('authenticated', 'public.client_accounting_income_custom_fields', 'INSERT')`,
    );
    const anonSelect = await scalar(
      client,
      `select has_table_privilege('anon', 'public.client_accounting_income_custom_fields', 'SELECT')`,
    );
    const serviceAll = await scalar(
      client,
      `select has_table_privilege('service_role', 'public.client_accounting_income_custom_fields', 'INSERT')`,
    );
    assert.equal(authSelect, false);
    assert.equal(authInsert, false);
    assert.equal(anonSelect, false);
    assert.equal(serviceAll, true);

    await client.query(`
      delete from public.client_accounting_income_custom_fields
       where organization_id in (select id from public.organizations where name like 'REL-A-275 %')`);
    await client.query(`
      delete from public.client_accounting_settings
       where organization_id in (select id from public.organizations where name like 'REL-A-275 %')`);
    await client.query(`
      delete from public.clients
       where organization_id in (select id from public.organizations where name like 'REL-A-275 %')`);
    await client.query(`delete from public.organizations where name like 'REL-A-275 %'`);
    await client.query(`delete from public.users where email like 'rel-a-275-%@example.test'`);

    const orgA = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-275 Office A', 'IL') returning id`,
    );
    const orgB = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-275 Office B', 'IL') returning id`,
    );
    const userA = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('rel-a-275-a@example.test', 'RelA 275 A', 'active', gen_random_uuid()) returning id`,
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
      [orgB, userA],
    );

    await client.query(
      `insert into public.client_accounting_settings (organization_id, client_id, has_vehicles)
       values ($1, $2, false), ($3, $4, false)`,
      [orgA, clientA, orgB, clientB],
    );

    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, sort_order)
       values ($1, $2, 'inc_cf_ok', 'שדה', 'text', 0)`,
      [orgA, clientA],
    );

    await assert.rejects(
      () =>
        client.query(
          `insert into public.client_accounting_income_custom_fields
             (organization_id, client_id, field_key, label_he, field_type, sort_order)
           values ($1, $2, 'inc_cf_cross', 'שדה', 'text', 1)`,
          [orgB, clientA],
        ),
      /organization_id must match clients\.organization_id/,
    );

    await assert.rejects(
      () =>
        client.query(
          `insert into public.client_accounting_income_custom_fields
             (organization_id, client_id, field_key, label_he, field_type, sort_order)
           values ($1, $2, 'em_cf_wrong', 'שדה', 'text', 1)`,
          [orgA, clientA],
        ),
      /inc_cf_/,
    );

    await assert.rejects(async () => {
      await client.query('begin');
      try {
        await client.query('set local role authenticated');
        await client.query(
          `insert into public.client_accounting_income_custom_fields
             (organization_id, client_id, field_key, label_he, field_type, sort_order)
           values ($1, $2, 'inc_cf_auth', 'שדה', 'text', 1)`,
          [orgA, clientA],
        );
      } finally {
        await client.query('rollback');
      }
    });

    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, sort_order)
       select $1, $2, 'inc_cf_' || gs::text, 'שדה ' || gs::text, 'text', gs
         from generate_series(1, 6) gs`,
      [orgA, clientA],
    );
    const seeded = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(seeded), 7);

    const results = await Promise.allSettled([
      client.query(
        `insert into public.client_accounting_income_custom_fields
           (organization_id, client_id, field_key, label_he, field_type, sort_order)
         values ($1, $2, 'inc_cf_race_a', 'שדה 8a', 'text', 7)`,
        [orgA, clientA],
      ),
      second.query(
        `insert into public.client_accounting_income_custom_fields
           (organization_id, client_id, field_key, label_he, field_type, sort_order)
         values ($1, $2, 'inc_cf_race_b', 'שדה 8b', 'text', 7)`,
        [orgA, clientA],
      ),
    ]);
    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const failCount = results.filter((r) => r.status === 'rejected').length;
    assert.equal(okCount, 1, 'exactly one concurrent 8th insert succeeds');
    assert.equal(failCount, 1, 'the other concurrent insert is rejected');
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.match(String(rejected.reason), /at most 8 fields per client/);

    const total = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(total), 8);

    await assert.rejects(
      () =>
        client.query(
          `insert into public.client_accounting_income_custom_fields
             (organization_id, client_id, field_key, label_he, field_type, sort_order)
           values ($1, $2, 'inc_cf_ninth', 'שדה 9', 'text', 8)`,
          [orgA, clientA],
        ),
      /at most 8 fields per client/,
    );

    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, sort_order)
       values ($1, $2, 'inc_cf_b1', 'שדה B', 'text', 0)`,
      [orgB, clientB],
    );

    await assert.rejects(
      () =>
        client.query(
          `update public.client_accounting_income_custom_fields
              set client_id = $3, organization_id = $4
            where organization_id = $1 and client_id = $2 and field_key = 'inc_cf_ok'`,
          [orgA, clientA, clientB, orgB],
        ),
      /organization_id and client_id are immutable/,
    );
    const stillOnA = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    const stillOnB = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgB, clientB],
    );
    assert.equal(Number(stillOnA), 8, 'UPDATE reassignment must not drain fields off client A');
    assert.equal(Number(stillOnB), 1, 'UPDATE reassignment must not add a 9th-via-move onto client B');

    const notesGuard = await scalar(
      client,
      `select count(*)::int from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'client_accounting_settings'
          and t.tgname = 'client_accounting_settings_income_notes_guard'`,
    );
    assert.equal(Number(notesGuard), 1);

    const notesEvent = await scalar(
      client,
      `select pg_get_triggerdef(t.oid)
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'client_accounting_settings'
          and t.tgname = 'client_accounting_settings_income_notes_guard'`,
    );
    assert.match(String(notesEvent), /INSERT OR UPDATE/i);

    const clientC = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client C', $2, 'active') returning id`,
      [orgA, userA],
    );

    for (const role of ['authenticated', 'anon'] as const) {
      await assert.rejects(async () => {
        await client.query('begin');
        try {
          await client.query(
            'alter table public.client_accounting_settings disable row level security',
          );
          await client.query(
            `grant select, insert, update on public.client_accounting_settings to ${role}`,
          );
          await client.query(`set local role ${role}`);
          await client.query(
            `insert into public.client_accounting_settings
               (organization_id, client_id, has_vehicles, income_management_notes)
             values ($1, $2, false, 'direct notes insert')`,
            [orgA, clientC],
          );
        } finally {
          await client.query('rollback');
        }
      }, /income_management_notes writes only via named backend commands/);

      await assert.rejects(async () => {
        await client.query('begin');
        try {
          await client.query(
            'alter table public.client_accounting_settings disable row level security',
          );
          await client.query(
            `grant select, insert, update on public.client_accounting_settings to ${role}`,
          );
          await client.query(`set local role ${role}`);
          await client.query(
            `update public.client_accounting_settings
                set income_management_notes = 'direct notes update'
              where organization_id = $1 and client_id = $2`,
            [orgA, clientA],
          );
        } finally {
          await client.query('rollback');
        }
      }, /income_management_notes writes only via named backend commands/);
    }

    const notesStillNull = await scalar(
      client,
      `select income_management_notes from public.client_accounting_settings
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(notesStillNull, null);
  } finally {
    await second.end().catch(() => undefined);
    await client.end().catch(() => undefined);
  }
});
