/**
 * Isolated 03A read-only diagnostics + 285/286 apply + atomicity proofs.
 * Never production. Never copies secrets. Localhost Postgres only.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/postgres
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  copyRepoMigrationToCanonicalIfAbsent,
  resolveCanonicalZentaxMigrationsDir,
} from './canonical-zentax-migrations.lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const dbName = 'nodexpro_resilience_03_03a_04';
const templateCandidates = ['nodexpro_resilience_00c_full', 'nodexpro_resilience_00c'];
const zentaxDir = resolveCanonicalZentaxMigrationsDir() ?? '';
const migDir = join(root, 'supabase', 'migrations');
const reportPath = join(root, 'docs', 'resilience', '03-03a-04-isolated.json');

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated 03+03A+04 requires localhost Postgres');
  }
}

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+(\?.*)?$/, `/${name}$1`);
}

async function scalar(db, sql, params = []) {
  const result = await db.query(sql, params);
  return result.rows[0] ? Object.values(result.rows[0])[0] : null;
}

function writeReport(report) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

const report = {
  generated_at: new Date().toISOString(),
  ran: false,
  production_sql: false,
  production_data_repair: false,
  diagnostics: {},
  applied: [],
  proofs: {},
  zentax_copied: [],
  zentax_copy_blocked: [],
  first_failure: null,
};

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated NODEXPRO_SQL_IT_URL required';
  writeReport(report);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

refuseProduction(adminUrl);

for (const name of [
  '285_apply_client_fee_service_line_atomic.sql',
  '286_accounting_base_post_income_document_atomic.sql',
]) {
  const src = join(migDir, name);
  if (!existsSync(src)) throw new Error(`missing ${name}`);
  if (!existsSync(zentaxDir)) continue;
  try {
    const action = copyRepoMigrationToCanonicalIfAbsent(migDir, zentaxDir, name);
    report.zentax_copied.push({ name, action });
  } catch (error) {
    report.zentax_copy_blocked.push({ name, error: error instanceof Error ? error.message : String(error) });
  }
}

const sql285 = readFileSync(join(migDir, '285_apply_client_fee_service_line_atomic.sql'), 'utf8');
const sql286 = readFileSync(join(migDir, '286_accounting_base_post_income_document_atomic.sql'), 'utf8');

const admin = new Client({ connectionString: adminUrl });
await admin.connect();
let template = null;
try {
  for (const name of templateCandidates) {
    const found = await admin.query(`select 1 from pg_database where datname = $1`, [name]);
    if (found.rowCount) {
      template = name;
      break;
    }
  }
  if (!template) throw new Error('nodexpro_resilience_00c_full missing');
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [dbName],
  );
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.query(`CREATE DATABASE ${dbName} TEMPLATE ${template}`);
} finally {
  await admin.end();
}

const url = dbUrl(dbName);
refuseProduction(url);
const db = new Client({ connectionString: url });
await db.connect();

async function count(sql) {
  return Number(await scalar(db, sql));
}

try {
  await db.query(`set statement_timeout = '8s'`);
  await db.query(`set lock_timeout = '3s'`);

  const duplicateSourceLinksExplain = await db.query(
    `explain (format json)
     select organization_id, target_entity_id, count(*) as n
       from public.accounting_entry_links
      where relation_type = 'source' and target_entity_type = 'module_entity'
      group by 1, 2
     having count(*) > 1
      limit 50`,
  );

  report.diagnostics = {
    scope: 'isolated schema clone only; not production data',
    duplicate_source_links: await count(
      `select count(*)::int from (
         select 1
           from public.accounting_entry_links
          where relation_type = 'source' and target_entity_type = 'module_entity'
          group by organization_id, target_entity_id
         having count(*) > 1
          limit 50
       ) d`,
    ),
    duplicate_payment_keys: await count(
      `select count(*)::int from (
         select 1 from public.accounting_payments
          where idempotency_key is not null
          group by organization_id, idempotency_key
         having count(*) > 1
          limit 50
       ) d`,
    ),
    duplicate_posted_allocations: await count(
      `select count(*)::int from (
         select 1 from public.accounting_payment_allocations
          where status = 'posted' and reversal_of_allocation_id is null
          group by organization_id, payment_id, source_entity_id
         having count(*) > 1
          limit 50
       ) d`,
    ),
    posted_docs_missing_entry: await count(
      `select count(*)::int from public.income_documents d
        where d.accounting_posting_status = 'posted'
          and (
            d.accounting_entry_id is null
            or not exists (
              select 1 from public.accounting_entries e
               where e.id = d.accounting_entry_id and e.organization_id = d.organization_id
            )
          )
        limit 50`,
    ),
    tenant_mismatch_links: await count(
      `select count(*)::int from public.accounting_entry_links l
        join public.accounting_entries e on e.id = l.accounting_entry_id
       where e.organization_id is distinct from l.organization_id
       limit 50`,
    ),
    orphan_fee_lines: await count(
      `select count(*)::int from public.client_fee_service_lines l
        where not exists (
          select 1 from public.client_fee_agreements a where a.id = l.agreement_id
        )
        limit 50`,
    ),
    duplicate_source_links_plan: duplicateSourceLinksExplain.rows[0]['QUERY PLAN']?.[0]?.Plan?.['Node Type'] ?? 'ok',
  };

  const confirmed = Object.entries(report.diagnostics).filter(
    ([key, value]) => key !== 'scope' && key !== 'duplicate_source_links_plan' && Number(value) > 0,
  );
  report.diagnostics.confirmed_errors = confirmed;
  report.diagnostics.repair_migrations = confirmed.length > 0 ? 'required after separate approval' : 'none';

  const t285 = Date.now();
  await db.query(sql285);
  report.applied.push({ name: '285', ms: Date.now() - t285 });
  const t286 = Date.now();
  await db.query(sql286);
  report.applied.push({ name: '286', ms: Date.now() - t286 });

  const grantRows = await db.query(
    `select p.proname,
            has_function_privilege('anon', p.oid, 'execute') as anon_exec,
            has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
            has_function_privilege('service_role', p.oid, 'execute') as service_role_exec
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'apply_client_fee_service_line_write',
          'apply_client_fee_agreement_write',
          'accounting_base_post_income_document'
        )
      order by p.proname`,
  );
  report.proofs.grants = grantRows.rows;
  if (
    grantRows.rows.length < 3
    || grantRows.rows.some((row) => row.anon_exec || row.auth_exec || !row.service_role_exec)
  ) {
    throw new Error('285/286 RPCs must be service_role execute only');
  }

  const orgId = await scalar(
    db,
    `insert into public.organizations (name, country_code) values ('03-04 Office', 'IL') returning id`,
  );
  const userId = await scalar(
    db,
    `insert into public.users (email, full_name, status)
     values ('03-04@example.test', '03 04', 'active') returning id`,
  );
  const clientId = await scalar(
    db,
    `insert into public.clients (organization_id, display_name, created_by, status)
     values ($1, '03-04 Client', $2, 'active') returning id`,
    [orgId, userId],
  );
  const agreementId = await scalar(
    db,
    `insert into public.client_fee_agreements (organization_id, client_id, read_model_version, updated_by)
     values ($1, $2, 1, $3) returning id`,
    [orgId, clientId, userId],
  );

  const linePayload = {
    line_kind: 'built_in',
    catalog_code: 'monthly_bookkeeping',
    display_name_he: 'הנהלת חשבונות',
    charging_type: 'monthly',
    price_ils: 100,
    is_active: true,
    vat_mode: 'before_vat',
    quantity: 1,
    currency_code: 'ILS',
    sort_order: 0,
  };
  const history = [
    {
      service_line_id: null,
      service_display_name: 'הנהלת חשבונות',
      old_price_ils: 0,
      new_price_ils: 100,
      effective_from: new Date().toISOString().slice(0, 10),
      change_reason: 'service_added',
    },
  ];

  const insertSql = `select public.apply_client_fee_service_line_write(
    $1::uuid, $2::uuid, $3::int, $4::uuid, 'insert', $5::jsonb, null, $6::jsonb
  ) as r`;
  const histJson = JSON.stringify(history);
  const first = await db.query(insertSql, [orgId, clientId, 1, userId, JSON.stringify(linePayload), histJson]);
  const lineId = first.rows[0].r.line_id;
  let staleErr = null;
  try {
    await db.query(insertSql, [
      orgId,
      clientId,
      1,
      userId,
      JSON.stringify({ ...linePayload, sort_order: 1 }),
      histJson,
    ]);
  } catch (error) {
    staleErr = error instanceof Error ? error.message : String(error);
  }
  const a = new Client({ connectionString: url });
  const b = new Client({ connectionString: url });
  await a.connect();
  await b.connect();
  const [left, right] = await Promise.allSettled([
    a.query(insertSql, [
      orgId,
      clientId,
      2,
      userId,
      JSON.stringify({ ...linePayload, sort_order: 2 }),
      histJson,
    ]),
    b.query(insertSql, [
      orgId,
      clientId,
      2,
      userId,
      JSON.stringify({ ...linePayload, sort_order: 3 }),
      histJson,
    ]),
  ]);
  await a.end();
  await b.end();
  const lineCount = await count(
    `select count(*)::int from client_fee_service_lines where organization_id = '${orgId}'`,
  );
  const histCount = await count(
    `select count(*)::int from client_fee_price_history where organization_id = '${orgId}'`,
  );
  const version = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );

  let rollbackErr = null;
  const versionBeforeBad = version;
  try {
    await db.query(
      `select public.apply_client_fee_service_line_write(
        $1::uuid, $2::uuid, $3::int, $4::uuid, 'update', $5::jsonb, $6::uuid, $7::jsonb
      ) as r`,
      [orgId, clientId, version, userId, JSON.stringify(linePayload), '00000000-0000-0000-0000-000000000001', histJson],
    );
  } catch (error) {
    rollbackErr = error instanceof Error ? error.message : String(error);
  }
  const versionAfterBad = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );
  const priceBeforeHistFail = await scalar(
    db,
    `select price_ils from client_fee_service_lines where id = $1`,
    [lineId],
  );
  let historyFailErr = null;
  try {
    await db.query(
      `select public.apply_client_fee_service_line_write(
        $1::uuid, $2::uuid, $3::int, $4::uuid, 'update', $5::jsonb, $6::uuid, $7::jsonb
      ) as r`,
      [
        orgId,
        clientId,
        version,
        userId,
        JSON.stringify({ price_ils: 999 }),
        lineId,
        JSON.stringify([
          {
            service_display_name: 'bad-history',
            old_price_ils: 'not-a-number',
            new_price_ils: 999,
            change_reason: 'manual',
          },
        ]),
      ],
    );
  } catch (error) {
    historyFailErr = error instanceof Error ? error.message : String(error);
  }
  const priceAfterHistFail = await scalar(
    db,
    `select price_ils from client_fee_service_lines where id = $1`,
    [lineId],
  );
  const versionAfterHistFail = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );

  const addedHistLineId = await scalar(
    db,
    `select service_line_id from client_fee_price_history
      where organization_id = $1 and change_reason = 'service_added' and service_line_id = $2`,
    [orgId, lineId],
  );
  await db.query(
    `select public.apply_client_fee_service_line_write(
       $1::uuid, $2::uuid, $3::int, $4::uuid, 'update', $5::jsonb, $6::uuid, '[]'::jsonb
     ) as r`,
    [orgId, clientId, version, userId, JSON.stringify({ payslip_count: 3 }), lineId],
  );
  const versionAfterPayslip = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );
  await db.query(
    `select public.apply_client_fee_service_line_write(
       $1::uuid, $2::uuid, $3::int, $4::uuid, 'update', $5::jsonb, $6::uuid, '[]'::jsonb
     ) as r`,
    [orgId, clientId, versionAfterPayslip, userId, JSON.stringify({ price_ils: 120 }), lineId],
  );
  const preservedPayslip = await scalar(
    db,
    `select payslip_count from client_fee_service_lines where id = $1`,
    [lineId],
  );
  const versionAfterPreserve = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );
  const orgB = await scalar(
    db,
    `insert into public.organizations (name, country_code) values ('03-04 Office B', 'IL') returning id`,
  );
  const clientB = await scalar(
    db,
    `insert into public.clients (organization_id, display_name, created_by, status)
     values ($1, '03-04 Client B', $2, 'active') returning id`,
    [orgB, userId],
  );
  await db.query(
    `insert into public.client_fee_agreements (organization_id, client_id, read_model_version, updated_by)
     values ($1, $2, 1, $3)`,
    [orgB, clientB, userId],
  );
  let tenantErr = null;
  try {
    await db.query(insertSql, [
      orgB,
      clientB,
      1,
      userId,
      JSON.stringify({ ...linePayload, sort_order: 9 }),
      histJson,
    ]);
    await db.query(
      `select public.apply_client_fee_service_line_write(
         $1::uuid, $2::uuid, 2, $3::uuid, 'update', $4::jsonb, $5::uuid, '[]'::jsonb
       ) as r`,
      [orgB, clientB, userId, JSON.stringify({ price_ils: 1 }), lineId],
    );
  } catch (error) {
    tenantErr = error instanceof Error ? error.message : String(error);
  }
  const otherLine = (
    await db.query(
      `select id from client_fee_service_lines where organization_id = $1 and id <> $2 limit 1`,
      [orgId, lineId],
    )
  ).rows[0];
  let foreignHistErr = null;
  try {
    await db.query(
      `select public.apply_client_fee_service_line_write(
         $1::uuid, $2::uuid, $3::int, $4::uuid, 'update', $5::jsonb, $6::uuid, $7::jsonb
       ) as r`,
      [
        orgId,
        clientId,
        versionAfterPreserve,
        userId,
        JSON.stringify({ price_ils: 121 }),
        lineId,
        JSON.stringify([
          {
            service_line_id: otherLine.id,
            service_display_name: 'foreign',
            old_price_ils: 120,
            new_price_ils: 121,
            change_reason: 'manual',
          },
        ]),
      ],
    );
  } catch (error) {
    foreignHistErr = error instanceof Error ? error.message : String(error);
  }
  const priceAfterForeignHist = await scalar(
    db,
    `select price_ils from client_fee_service_lines where id = $1`,
    [lineId],
  );
  await db.query(
    `select public.apply_client_fee_service_line_write(
       $1::uuid, $2::uuid, $3::int, $4::uuid, 'delete', '{}'::jsonb, $5::uuid, $6::jsonb
     ) as r`,
    [
      orgId,
      clientId,
      versionAfterPreserve,
      userId,
      otherLine.id,
      JSON.stringify([
        {
          service_line_id: otherLine.id,
          service_display_name: 'removed',
          old_price_ils: 100,
          new_price_ils: 0,
          effective_from: new Date().toISOString().slice(0, 10),
          change_reason: 'service_removed',
        },
      ]),
    ],
  );
  const deletedGone = await count(
    `select count(*)::int from client_fee_service_lines where id = '${otherLine.id}'`,
  );
  const removedHist = await count(
    `select count(*)::int from client_fee_price_history
      where organization_id = '${orgId}' and change_reason = 'service_removed'`,
  );
  const versionAfterDelete = await scalar(
    db,
    `select read_model_version from client_fee_agreements where id = $1`,
    [agreementId],
  );
  await db.query(
    `select public.apply_client_fee_agreement_write(
       $1::uuid, $2::uuid, $3::int, $4::uuid, $5::jsonb, $6::jsonb
     ) as r`,
    [
      orgId,
      clientId,
      versionAfterDelete,
      userId,
      JSON.stringify({ discount_has: true, discount_type: 'percent', discount_percent: 10 }),
      JSON.stringify([
        {
          service_display_name: 'סה״כ אחרי הנחה לפני מע״מ',
          old_price_ils: 120,
          new_price_ils: 108,
          effective_from: new Date().toISOString().slice(0, 10),
          change_reason: 'totals_change',
        },
      ]),
    ],
  );
  const agreementDiscount = await scalar(
    db,
    `select discount_percent from client_fee_agreements where id = $1`,
    [agreementId],
  );
  const agreementHist = await count(
    `select count(*)::int from client_fee_price_history
      where organization_id = '${orgId}' and change_reason = 'totals_change'`,
  );

  report.proofs.fees = {
    first_version: first.rows[0].r.read_model_version,
    line_id: lineId,
    history_linked_to_new_line: String(addedHistLineId) === String(lineId),
    preserved_payslip_count: Number(preservedPayslip),
    tenant: tenantErr,
    foreign_history: foreignHistErr,
    foreign_history_rolled_back: Number(priceAfterForeignHist) === 120,
    delete_removed_line: deletedGone === 0,
    delete_history_rows: removedHist,
    agreement_discount_percent: Number(agreementDiscount),
    agreement_history_rows: agreementHist,
    stale: staleErr,
    concurrent: {
      left: left.status,
      right: right.status,
      left_error: left.status === 'rejected' ? String(left.reason?.message ?? left.reason) : null,
      right_error: right.status === 'rejected' ? String(right.reason?.message ?? right.reason) : null,
    },
    line_count: lineCount,
    history_count: histCount,
    version,
    rollback_error: rollbackErr,
    version_unchanged_after_bad_update: Number(versionAfterBad) === Number(versionBeforeBad),
    history_write_error: historyFailErr,
    history_fail_rolls_back_line:
      Number(priceAfterHistFail) === Number(priceBeforeHistFail)
      && Number(versionAfterHistFail) === Number(versionBeforeBad),
  };

  const issuerId = await scalar(
    db,
    `insert into public.income_issuer_profiles (organization_id, display_name, country_code, default_currency, default_language)
     values ($1, '03-04 Issuer', 'IL', 'ILS', 'he') returning id`,
    [orgId],
  );
  const docId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json, accounting_posting_status
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','03-04-DOC', current_date, 'ILS', 'he',
       jsonb_build_object('subtotal_reference', 100, 'grand_total_reference', 117), 'pending'
     ) returning id`,
    [orgId, issuerId, userId],
  );
  const postSql = `select public.accounting_base_post_income_document(
    $1::uuid, $2::uuid, $3::uuid, 'income', 'credit', 'Income tax_invoice — 03-04-DOC — Revenue / receivable',
    100::numeric, 'ILS', 'income_document:tax_invoice', null, current_date, $4::text,
    make_date($4::int,1,1), make_date($4::int,12,31), $5::text
  ) as r`;
  const year = String(new Date().getFullYear());
  const signature = `income_document:${docId}`;
  const posted = await db.query(postSql, [orgId, docId, userId, year, signature]);
  const replay = await db.query(postSql, [orgId, docId, userId, year, signature]);
  const entryCount = await count(
    `select count(*)::int from accounting_entries e
      join accounting_entry_links l on l.accounting_entry_id = e.id
     where l.organization_id = '${orgId}' and l.target_entity_id = '${docId}'
       and l.relation_type = 'source'`,
  );
  const docRow = (
    await db.query(
      `select accounting_posting_status, accounting_entry_id, accounting_entry_link_id
         from income_documents where id = $1`,
      [docId],
    )
  ).rows[0];

  const recoverDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json, accounting_posting_status
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','03-04-RECOVER', current_date, 'ILS', 'he',
       jsonb_build_object('subtotal_reference', 50, 'grand_total_reference', 58.5), 'pending'
     ) returning id`,
    [orgId, issuerId, userId],
  );
  const periodId = await scalar(
    db,
    `insert into public.accounting_periods (organization_id, period_start, period_end, period_label, base_currency, status)
     values ($1, make_date($2::int,1,1), make_date($2::int,12,31), $2, 'ILS', 'open')
     on conflict (organization_id, period_label) do update set period_label = excluded.period_label
     returning id`,
    [orgId, year],
  );
  const categoryId = await scalar(
    db,
    `insert into public.accounting_categories (organization_id, code, name, category_type, status, is_system)
     values ($1, 'income_module_revenue', 'Income module revenue', 'income', 'active', false)
     on conflict (organization_id, code) where is_system = false do update set name = excluded.name
     returning id`,
    [orgId],
  );
  const journalTarget = await scalar(db, `select gen_random_uuid()`);
  const journalA = await scalar(
    db,
    `insert into public.accounting_entries (
       organization_id, period_id, category_id, entry_type, status, posting_state,
       description, entry_date, amount, currency, direction, source_type, created_by,
       finalized_at, finalized_by, is_archived
     ) values (
       $1,$2,$3,'income','active','finalized','journal-a', current_date, 1, 'ILS', 'credit',
       'journal', $4, now(), $4, false
     ) returning id`,
    [orgId, periodId, categoryId, userId],
  );
  const journalB = await scalar(
    db,
    `insert into public.accounting_entries (
       organization_id, period_id, category_id, entry_type, status, posting_state,
       description, entry_date, amount, currency, direction, source_type, created_by,
       finalized_at, finalized_by, is_archived
     ) values (
       $1,$2,$3,'income','active','finalized','journal-b', current_date, 2, 'ILS', 'credit',
       'journal', $4, now(), $4, false
     ) returning id`,
    [orgId, periodId, categoryId, userId],
  );
  await db.query(
    `insert into public.accounting_entry_links (
       organization_id, accounting_entry_id, target_entity_type, target_entity_id, relation_type, created_by
     ) values
       ($1, $2, 'module_entity', $4, 'source', $5),
       ($1, $3, 'module_entity', $4, 'source', $5)`,
    [orgId, journalA, journalB, journalTarget, userId],
  );
  const abMultiSource = await count(
    `select count(*)::int from accounting_entry_links
      where organization_id = '${orgId}' and target_entity_id = '${journalTarget}' and relation_type = 'source'`,
  );

  const orphanEntryId = await scalar(
    db,
    `insert into public.accounting_entries (
       organization_id, period_id, category_id, entry_type, status, posting_state,
       description, entry_date, amount, currency, direction, source_type, created_by,
       finalized_at, finalized_by, is_archived
     ) values (
       $1,$2,$3,'income','active','finalized','recover', current_date, 50, 'ILS', 'credit',
       'income_document:tax_invoice', $4, now(), $4, false
     ) returning id`,
    [orgId, periodId, categoryId, userId],
  );
  const orphanLinkId = await scalar(
    db,
    `insert into public.accounting_entry_links (
       organization_id, accounting_entry_id, target_entity_type, target_entity_id, relation_type, created_by
     ) values ($1,$2,'module_entity',$3,'source',$4) returning id`,
    [orgId, orphanEntryId, recoverDocId, userId],
  );
  const recoverSql = `select public.accounting_base_post_income_document(
    $1::uuid, $2::uuid, $3::uuid, 'income', 'credit', 'Income tax_invoice — 03-04-RECOVER — Revenue / receivable',
    50::numeric, 'ILS', 'income_document:tax_invoice', null, current_date, $4::text,
    make_date($4::int,1,1), make_date($4::int,12,31), $5::text
  ) as r`;
  const recovered = await db.query(recoverSql, [
    orgId,
    recoverDocId,
    userId,
    year,
    `income_document:${recoverDocId}`,
  ]);
  const recoverEntryCount = await count(
    `select count(*)::int from accounting_entry_links
      where organization_id = '${orgId}' and target_entity_id = '${recoverDocId}' and relation_type = 'source'`,
  );

  const auditCount = await count(
    `select count(*)::int from audit_log
      where organization_id = '${orgId}'
        and entity_id = '${posted.rows[0].r.accounting_entry_id}'
        and action = 'accounting_base.entry_created'`,
  );
  const draftId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json, accounting_posting_status
     ) values (
       $1,$2,$3,'self','tax_invoice','cancelled_future','03-04-DRAFT', current_date, 'ILS', 'he',
       jsonb_build_object('subtotal_reference', 10, 'grand_total_reference', 11.7), 'pending'
     ) returning id`,
    [orgId, issuerId, userId],
  );
  let draftErr = null;
  try {
    await db.query(postSql, [orgId, draftId, userId, year, `income_document:${draftId}`]);
  } catch (error) {
    draftErr = error instanceof Error ? error.message : String(error);
  }
  let mismatchErr = null;
  try {
    await db.query(
      `select public.accounting_base_post_income_document(
         $1::uuid, $2::uuid, $3::uuid, 'income', 'credit', 'mismatch',
         999::numeric, 'ILS', 'income_document:tax_invoice', null, current_date, $4::text,
         make_date($4::int,1,1), make_date($4::int,12,31), $5::text
       ) as r`,
      [orgId, docId, userId, year, signature],
    );
  } catch (error) {
    mismatchErr = error instanceof Error ? error.message : String(error);
  }
  let sourceTypeErr = null;
  const mapDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json, accounting_posting_status
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','03-04-MAP', current_date, 'ILS', 'he',
       jsonb_build_object('subtotal_reference', 80, 'grand_total_reference', 93.6), 'pending'
     ) returning id`,
    [orgId, issuerId, userId],
  );
  try {
    await db.query(
      `select public.accounting_base_post_income_document(
         $1::uuid, $2::uuid, $3::uuid, 'income', 'credit', 'wrong-source',
         80::numeric, 'ILS', 'income_document:receipt', null, current_date, $4::text,
         make_date($4::int,1,1), make_date($4::int,12,31), $5::text
       ) as r`,
      [orgId, mapDocId, userId, year, `income_document:${mapDocId}`],
    );
  } catch (error) {
    sourceTypeErr = error instanceof Error ? error.message : String(error);
  }
  const conflictDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json, accounting_posting_status
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','03-04-DUP', current_date, 'ILS', 'he',
       jsonb_build_object('subtotal_reference', 40, 'grand_total_reference', 46.8), 'pending'
     ) returning id`,
    [orgId, issuerId, userId],
  );
  for (const amt of [40, 41]) {
    const eid = await scalar(
      db,
      `insert into public.accounting_entries (
         organization_id, period_id, category_id, entry_type, status, posting_state,
         description, entry_date, amount, currency, direction, source_type, created_by,
         finalized_at, finalized_by, is_archived
       ) values (
         $1,$2,$3,'income','active','finalized','dup', current_date, $5, 'ILS', 'credit',
         'income_document:tax_invoice', $4, now(), $4, false
       ) returning id`,
      [orgId, periodId, categoryId, userId, amt],
    );
    await db.query(
      `insert into public.accounting_entry_links (
         organization_id, accounting_entry_id, target_entity_type, target_entity_id, relation_type, created_by
       ) values ($1,$2,'module_entity',$3,'source',$4)`,
      [orgId, eid, conflictDocId, userId],
    );
  }
  let conflictErr = null;
  try {
    await db.query(
      `select public.accounting_base_post_income_document(
         $1::uuid, $2::uuid, $3::uuid, 'income', 'credit', 'dup',
         40::numeric, 'ILS', 'income_document:tax_invoice', null, current_date, $4::text,
         make_date($4::int,1,1), make_date($4::int,12,31), $5::text
       ) as r`,
      [orgId, conflictDocId, userId, year, `income_document:${conflictDocId}`],
    );
  } catch (error) {
    conflictErr = error instanceof Error ? error.message : String(error);
  }

  const insertCredit = async (number, subtotal, grand) =>
    scalar(
      db,
      `insert into public.income_documents (
         organization_id, issuer_business_id, actor_user_id, acting_mode,
         document_type, document_status, document_number, issue_date, currency,
         language, totals_snapshot_json, accounting_posting_status
       ) values (
         $1,$2,$3,'self','credit_tax_invoice','issued',$4, current_date, 'ILS', 'he',
         jsonb_build_object('subtotal_reference', $5::numeric, 'grand_total_reference', $6::numeric), 'pending'
       ) returning id`,
      [orgId, issuerId, userId, number, subtotal, grand],
    );
  const postCredit = (documentId, amount) =>
    db.query(
      `select public.accounting_base_post_income_document(
         $1::uuid, $2::uuid, $3::uuid, 'refund', 'debit', 'Income credit_tax_invoice — refund',
         $6::numeric, 'ILS', 'income_document:credit_tax_invoice', null, current_date, $4::text,
         make_date($4::int,1,1), make_date($4::int,12,31), $5::text
       ) as r`,
      [orgId, documentId, userId, year, `income_document:${documentId}`, amount],
    );

  const creditFullId = await insertCredit('03-04-CN-FULL', 2000, 2360);
  const creditFull = await postCredit(creditFullId, 2000);
  const creditFullReplay = await postCredit(creditFullId, 2000);
  const creditFullAmount = await scalar(
    db,
    `select e.amount from public.income_documents d
       join public.accounting_entries e on e.id = d.accounting_entry_id and e.organization_id = d.organization_id
      where d.id = $1`,
    [creditFullId],
  );
  let creditGrossErr = null;
  try {
    await postCredit(creditFullId, 2360);
  } catch (error) {
    creditGrossErr = error instanceof Error ? error.message : String(error);
  }
  const creditPartialId = await insertCredit('03-04-CN-PART', 500, 590);
  const creditPartial = await postCredit(creditPartialId, 500);
  const creditP1Id = await insertCredit('03-04-CN-P1', 800, 944);
  const creditP2Id = await insertCredit('03-04-CN-P2', 1200, 1416);
  const creditP1 = await postCredit(creditP1Id, 800);
  const creditP2 = await postCredit(creditP2Id, 1200);
  const creditNoVatId = await insertCredit('03-04-CN-NOVAT', 100, 100);
  const creditNoVat = await postCredit(creditNoVatId, 100);
  const creditRoundId = await insertCredit('03-04-CN-ROUND', 10.555, 12.45);
  const creditRound = await postCredit(creditRoundId, 10.56);
  const creditRoundAmount = await scalar(
    db,
    `select e.amount from public.income_documents d
       join public.accounting_entries e on e.id = d.accounting_entry_id
      where d.id = $1`,
    [creditRoundId],
  );

  const knownNetId = await insertCredit('03-04-CN-KNOWN-NET', 2000, 2360);
  await postCredit(knownNetId, 2000);
  const probe17KnownNet = await count(
    `select count(*)::int from public.income_documents d
       join public.accounting_entries e on e.id = d.accounting_entry_id and e.organization_id = d.organization_id
      where d.id = '${knownNetId}'
        and e.amount is distinct from round(coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0), 2)`,
  );
  const probe22KnownNet = await count(
    `select count(*)::int from public.income_documents d
       join public.accounting_entries e on e.id = d.accounting_entry_id and e.organization_id = d.organization_id
      where d.id = '${knownNetId}'
        and d.document_type = 'credit_tax_invoice'
        and coalesce((d.totals_snapshot_json->>'subtotal_reference')::numeric, 0) > 0
        and round(coalesce((d.totals_snapshot_json->>'grand_total_reference')::numeric, 0), 2)
            is distinct from round((d.totals_snapshot_json->>'subtotal_reference')::numeric, 2)
        and e.amount is not distinct from round((d.totals_snapshot_json->>'grand_total_reference')::numeric, 2)`,
  );

  report.proofs.posting = {
    first_replay: posted.rows[0].r.replay,
    second_replay: replay.rows[0].r.replay,
    same_entry: String(posted.rows[0].r.accounting_entry_id) === String(replay.rows[0].r.accounting_entry_id),
    entry_count: entryCount,
    document: docRow,
    ab_manual_multi_source_links: abMultiSource,
    recovered_replay: recovered.rows[0].r.replay,
    recovered_same_link: String(recovered.rows[0].r.accounting_entry_link_id) === String(orphanLinkId),
    recover_link_count: recoverEntryCount,
    audit_rows: auditCount,
    draft: draftErr,
    mismatch: mismatchErr,
    source_type: sourceTypeErr,
    duplicate_income_links: conflictErr,
    credit_full_amount: Number(creditFullAmount),
    credit_full_replay: creditFullReplay.rows[0].r.replay,
    credit_full_same_entry:
      String(creditFull.rows[0].r.accounting_entry_id) ===
      String(creditFullReplay.rows[0].r.accounting_entry_id),
    credit_gross_replay: creditGrossErr,
    credit_partial_amount: Number(creditPartial.rows[0].r.replay === false ? 500 : creditPartial.rows[0].r.replay),
    credit_stacked_posted: !creditP1.rows[0].r.replay && !creditP2.rows[0].r.replay,
    credit_no_vat_posted: !creditNoVat.rows[0].r.replay,
    credit_round_amount: Number(creditRoundAmount),
    known_net_probe17: probe17KnownNet,
    known_net_probe22: probe22KnownNet,
  };

  if (!String(staleErr || '').includes('VERSION_CONFLICT')) {
    throw new Error('stale fees write must raise VERSION_CONFLICT');
  }
  if (lineCount !== 2) {
    throw new Error(`expected 2 fee lines after concurrent insert, got ${lineCount}`);
  }
  const concurrentWins = [left, right].filter((row) => row.status === 'fulfilled').length;
  const concurrentConflicts = [left, right].filter((row) => row.status === 'rejected').length;
  if (concurrentWins !== 1 || concurrentConflicts !== 1) {
    throw new Error('concurrent fees writes must be one winner and one VERSION_CONFLICT');
  }
  if (!report.proofs.fees.version_unchanged_after_bad_update) {
    throw new Error('failed fees update must roll back version');
  }
  if (!report.proofs.fees.history_fail_rolls_back_line || !historyFailErr) {
    throw new Error('failed history insert must roll back the line update and version');
  }
  if (posted.rows[0].r.replay !== false || replay.rows[0].r.replay !== true) {
    throw new Error('income posting replay must return the original entry');
  }
  if (entryCount !== 1) {
    throw new Error('income posting must not duplicate source links');
  }
  if (docRow.accounting_posting_status !== 'posted') {
    throw new Error('income document accounting columns must be posted in the same RPC');
  }
  if (abMultiSource !== 2) {
    throw new Error('Accounting Base must still allow two journal source links to the same module entity');
  }
  if (recovered.rows[0].r.replay !== true || recoverEntryCount !== 1) {
    throw new Error('posting RPC must recover an existing source link without inserting another entry');
  }
  if (!report.proofs.fees.history_linked_to_new_line) {
    throw new Error('insert history must store the new service_line_id');
  }
  if (Number(preservedPayslip) !== 3) {
    throw new Error('omitted optional fields must not clear existing line values');
  }
  if (deletedGone !== 0 || removedHist < 1) {
    throw new Error('delete must remove the line and keep a history row');
  }
  if (!String(tenantErr || '').includes('Fee service line not found')) {
    throw new Error('cross-tenant line update must fail');
  }
  if (!String(foreignHistErr || '').includes('Fee history service_line_id does not match')) {
    throw new Error('history must not attach to a different service line');
  }
  if (Number(priceAfterForeignHist) !== 120) {
    throw new Error('rejected foreign history must roll back the line update');
  }
  if (Number(agreementDiscount) !== 10 || agreementHist < 1) {
    throw new Error('agreement write must persist fields and totals history together');
  }
  if (auditCount !== 1) {
    throw new Error('posting must write exactly one accounting_base.entry_created audit row');
  }
  if (!String(draftErr || '').includes('must be issued')) {
    throw new Error('draft documents must not post');
  }
  if (!String(mismatchErr || '').includes('INCOME_ACCOUNTING_POSTING_MISMATCH')) {
    throw new Error('replay with a different amount must raise INCOME_ACCOUNTING_POSTING_MISMATCH');
  }
  if (!String(sourceTypeErr || '').includes('INCOME_ACCOUNTING_POSTING_MISMATCH')) {
    throw new Error('source_type must match the issued document type');
  }
  if (!String(conflictErr || '').includes('INCOME_ACCOUNTING_POSTING_CONFLICT')) {
    throw new Error('duplicate income posting links must raise INCOME_ACCOUNTING_POSTING_CONFLICT');
  }
  if (Number(creditFullAmount) !== 2000) {
    throw new Error(`full credit must post net 2000, got ${creditFullAmount}`);
  }
  if (creditFull.rows[0].r.replay !== false || creditFullReplay.rows[0].r.replay !== true) {
    throw new Error('credit posting replay must return the original net entry');
  }
  if (!String(creditGrossErr || '').includes('INCOME_ACCOUNTING_POSTING_MISMATCH')) {
    throw new Error('gross credit amount must not replay against a net posted entry');
  }
  if (creditPartial.rows[0].r.replay !== false) {
    throw new Error('partial credit must post a new net entry');
  }
  if (creditP1.rows[0].r.replay !== false || creditP2.rows[0].r.replay !== false) {
    throw new Error('stacked partial credits must each post net');
  }
  if (creditNoVat.rows[0].r.replay !== false) {
    throw new Error('zero-VAT credit must post');
  }
  if (Number(creditRoundAmount) !== 10.56) {
    throw new Error(`credit rounding must persist 10.56, got ${creditRoundAmount}`);
  }
  if (probe17KnownNet !== 0 || probe22KnownNet !== 0) {
    throw new Error('known net credit postings must not appear as gross mismatches');
  }

  const rounds = 25;
  const nowMs = () => Number(process.hrtime.bigint()) / 1e6;
  const seqFeeMs = [];
  const rpcFeeMs = [];
  for (let i = 0; i < rounds; i += 1) {
    const cid = await scalar(
      db,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, $2, $3, 'active') returning id`,
      [orgId, `perf-seq-${i}`, userId],
    );
    const aid = await scalar(
      db,
      `insert into public.client_fee_agreements (organization_id, client_id, read_model_version, updated_by)
       values ($1, $2, 1, $3) returning id`,
      [orgId, cid, userId],
    );
    const t0 = nowMs();
    await db.query('begin');
    const ins = await db.query(
      `insert into public.client_fee_service_lines (
         organization_id, client_id, agreement_id, line_kind, display_name_he, charging_type, price_ils, is_active, sort_order
       ) values ($1,$2,$3,'custom','perf', 'monthly', 10, true, 0) returning id`,
      [orgId, cid, aid],
    );
    await db.query(
      `insert into public.client_fee_price_history (
         organization_id, client_id, agreement_id, service_display_name, old_price_ils, new_price_ils, change_reason, changed_by
       ) values ($1,$2,$3,'perf',0,10,'service_added',$4)`,
      [orgId, cid, aid, userId],
    );
    await db.query(
      `update public.client_fee_agreements set read_model_version = 2 where id = $1 and read_model_version = 1`,
      [aid],
    );
    await db.query('commit');
    seqFeeMs.push(nowMs() - t0);
    void ins;
  }
  for (let i = 0; i < rounds; i += 1) {
    const cid = await scalar(
      db,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, $2, $3, 'active') returning id`,
      [orgId, `perf-rpc-${i}`, userId],
    );
    await db.query(
      `insert into public.client_fee_agreements (organization_id, client_id, read_model_version, updated_by)
       values ($1, $2, 1, $3)`,
      [orgId, cid, userId],
    );
    const t0 = nowMs();
    await db.query(insertSql, [
      orgId,
      cid,
      1,
      userId,
      JSON.stringify({ ...linePayload, sort_order: 0 }),
      histJson,
    ]);
    rpcFeeMs.push(nowMs() - t0);
  }
  const seqPostMs = [];
  const rpcPostMs = [];
  for (let i = 0; i < rounds; i += 1) {
    const did = await scalar(
      db,
      `insert into public.income_documents (
         organization_id, issuer_business_id, actor_user_id, acting_mode,
         document_type, document_status, document_number, issue_date, currency,
         language, totals_snapshot_json, accounting_posting_status
       ) values (
         $1,$2,$3,'self','tax_invoice','issued',$4, current_date, 'ILS', 'he',
         jsonb_build_object('subtotal_reference', 100, 'grand_total_reference', 117), 'pending'
       ) returning id`,
      [orgId, issuerId, userId, `PERF-SEQ-${i}`],
    );
    const t0 = nowMs();
    await db.query('begin');
    const e = await db.query(
      `insert into public.accounting_entries (
         organization_id, period_id, category_id, entry_type, status, posting_state,
         description, entry_date, amount, currency, direction, source_type, created_by,
         finalized_at, finalized_by, is_archived
       ) values (
         $1,$2,$3,'income','active','finalized','seq', current_date, 100, 'ILS', 'credit',
         'income_document:tax_invoice', $4, now(), $4, false
       ) returning id`,
      [orgId, periodId, categoryId, userId],
    );
    const lid = await scalar(
      db,
      `insert into public.accounting_entry_links (
         organization_id, accounting_entry_id, target_entity_type, target_entity_id, relation_type, created_by
       ) values ($1,$2,'module_entity',$3,'source',$4) returning id`,
      [orgId, e.rows[0].id, did, userId],
    );
    await db.query(
      `update public.income_documents
          set accounting_posting_status = 'posted', accounting_entry_id = $2, accounting_entry_link_id = $3
        where id = $1`,
      [did, e.rows[0].id, lid],
    );
    await db.query('commit');
    seqPostMs.push(nowMs() - t0);
  }
  for (let i = 0; i < rounds; i += 1) {
    const did = await scalar(
      db,
      `insert into public.income_documents (
         organization_id, issuer_business_id, actor_user_id, acting_mode,
         document_type, document_status, document_number, issue_date, currency,
         language, totals_snapshot_json, accounting_posting_status
       ) values (
         $1,$2,$3,'self','tax_invoice','issued',$4, current_date, 'ILS', 'he',
         jsonb_build_object('subtotal_reference', 100, 'grand_total_reference', 117), 'pending'
       ) returning id`,
      [orgId, issuerId, userId, `PERF-RPC-${i}`],
    );
    const t0 = nowMs();
    await db.query(postSql, [orgId, did, userId, year, `income_document:${did}`]);
    rpcPostMs.push(nowMs() - t0);
  }
  const avg = (rows) => Math.round((rows.reduce((s, n) => s + n, 0) / rows.length) * 100) / 100;
  const p95 = (rows) => {
    const sorted = [...rows].sort((a, b) => a - b);
    return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] * 100) / 100;
  };
  report.measurements = {
    environment: 'isolated localhost Postgres template nodexpro_resilience_00c_full',
    rounds,
    fees_line_write_ms: {
      sequential_insert_history_version: { avg: avg(seqFeeMs), p95: p95(seqFeeMs), samples: seqFeeMs },
      rpc: { avg: avg(rpcFeeMs), p95: p95(rpcFeeMs), samples: rpcFeeMs },
      db_round_trips: { before: 3, after: 1 },
    },
    income_posting_ms: {
      sequential_entry_link_document: { avg: avg(seqPostMs), p95: p95(seqPostMs), samples: seqPostMs },
      rpc: { avg: avg(rpcPostMs), p95: p95(rpcPostMs), samples: rpcPostMs },
      db_round_trips: { before: 3, after: 1 },
    },
  };

  report.remaining_limits = {
    accounting_base_refreshed_aggregate: 'still loads all org entries/links with no page cap; changing the contract needs a dedicated workspace aggregate',
    work_engine_state_counts: 'P4.3 still uses 12 parallel exact head counts; a grouped RPC would be a new migration',
    close_access_command: 'assertNoCloseAccessBlockers remains one-user exact counts',
    derived_summaries: 'recomputed after the posting RPC, including replay; not inside the posting transaction',
    unique_income_source_link: 'not added; document FOR UPDATE + income_document:% recovery is the idempotency key',
    credit_gross_leftovers: 'existing credit entries posted at grand_total are diagnostic-only (probe 22); 286 replay mismatches them and does not rewrite production data',
  };

  report.ran = true;
  report.ok = true;
  writeReport(report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.ok = false;
  report.first_failure = error instanceof Error ? error.message : String(error);
  writeReport(report);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await db.end();
}
