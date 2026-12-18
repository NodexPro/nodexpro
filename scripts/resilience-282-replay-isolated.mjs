/**
 * Isolated localhost proofs for 282 replay after full credit and after reversal.
 * Never production. Never copies files.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const dbName = 'nodexpro_resilience_282_replay';

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated 282 replay requires localhost Postgres');
  }
}

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  console.log(JSON.stringify({ skipped: true, reason: 'NODEXPRO_SQL_IT=1 and localhost URL required' }));
  process.exit(0);
}
refuseProduction(adminUrl);

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+(\?.*)?$/, `/${name}$1`);
}

async function scalar(db, sql, params = []) {
  const result = await db.query(sql, params);
  return result.rows[0] ? Object.values(result.rows[0])[0] : null;
}

const sql282 = readFileSync(
  join(root, 'supabase', 'migrations', '282_accounting_invoice_payment_financial_version.sql'),
  'utf8',
);

const admin = new Client({ connectionString: adminUrl });
await admin.connect();
try {
  const hasTemplate = await admin.query(
    `select 1 from pg_database where datname = 'nodexpro_resilience_00c_full'`,
  );
  if (!hasTemplate.rowCount) throw new Error('nodexpro_resilience_00c_full missing');
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [dbName],
  );
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.query(`CREATE DATABASE ${dbName} TEMPLATE nodexpro_resilience_00c_full`);
} finally {
  await admin.end();
}

const url = dbUrl(dbName);
refuseProduction(url);
const db = new Client({ connectionString: url });
await db.connect();
const out = { ok: false };
try {
  await db.query(sql282);
  const orgA = await scalar(
    db,
    `insert into public.organizations (name, country_code) values ('282-replay-A', 'IL') returning id`,
  );
  const userId = await scalar(
    db,
    `insert into public.users (email, full_name, status) values ('282-replay@example.test', '282 Replay', 'active') returning id`,
  );
  const issuerId = await scalar(
    db,
    `insert into public.income_issuer_profiles (organization_id, display_name, country_code, default_currency, default_language)
     values ($1, '282 Replay Issuer', 'IL', 'ILS', 'he') returning id`,
    [orgA],
  );
  async function insertInvoice(number) {
    return scalar(
      db,
      `insert into public.income_documents (
         organization_id, issuer_business_id, actor_user_id, acting_mode,
         document_type, document_status, document_number, issue_date, currency,
         language, totals_snapshot_json
       ) values (
         $1,$2,$3,'self','tax_invoice','issued',$4, current_date, 'ILS', 'he',
         jsonb_build_object('grand_total_reference', 1000)
       ) returning id`,
      [orgA, issuerId, userId, number],
    );
  }
  const creditDocId = await insertInvoice('282-CREDIT-REPLAY');
  const reverseDocId = await insertInvoice('282-REV-REPLAY');
  const paySql = `select public.accounting_base_record_and_allocate_income_payment(
    $1::uuid,$2::uuid,$3::uuid,null, current_date, 'bank_transfer', $4::numeric, 'ILS',
    null, null, $5::text, $6::uuid, 1000::numeric, $7::int, $8::boolean
  ) as r`;

  const creditFirst = await db.query(paySql, [orgA, creditDocId, issuerId, 100, 'k-credit-replay', userId, 1, false]);
  const creditDraftId = await scalar(
    db,
    `insert into public.income_document_drafts (
       organization_id, issuer_business_id, actor_user_id, acting_mode, document_type, status
     ) values ($1,$2,$3,'self','credit_tax_invoice','draft') returning id`,
    [orgA, issuerId, userId],
  );
  const creditLinkId = await scalar(
    db,
    `insert into public.income_document_credit_links (
       organization_id, issuer_business_id, source_invoice_id, credit_draft_id,
       credit_mode, reason_key, status, credited_amount_reference, idempotency_key
     ) values ($1,$2,$3,$4,'full','billing_error','draft', null, $5) returning id`,
    [orgA, issuerId, creditDocId, creditDraftId, `credit-link-${creditDocId}`],
  );
  await db.query(
    `update public.income_document_credit_links
        set status = 'issued', credited_amount_reference = 1000
      where organization_id = $1 and id = $2`,
    [orgA, creditLinkId],
  );
  const creditReplay = await db.query(paySql, [orgA, creditDocId, issuerId, 100, 'k-credit-replay', userId, 1, false]);
  let newKeyErr = null;
  try {
    await db.query(paySql, [orgA, creditDocId, issuerId, 10, 'k-credit-new', userId, 1, true]);
  } catch (error) {
    newKeyErr = error instanceof Error ? error.message : String(error);
  }
  const creditRows = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payments where organization_id = $1 and idempotency_key = 'k-credit-replay'`,
      [orgA],
    ),
  );
  out.replay_after_full_credit = {
    replay: creditReplay.rows[0].r.replay === true,
    same_payment:
      String(creditReplay.rows[0].r.payment_id) === String(creditFirst.rows[0].r.payment_id),
    payment_rows: creditRows,
    new_key: newKeyErr,
  };

  const reverseFirst = await db.query(paySql, [orgA, reverseDocId, issuerId, 100, 'k-rev-replay', userId, 1, false]);
  await db.query(
    `select public.accounting_base_reverse_income_payment_allocation($1::uuid,$2::uuid,$3::uuid,'test reverse replay',$4::int) as r`,
    [orgA, reverseFirst.rows[0].r.allocation_id, userId, reverseFirst.rows[0].r.financial_version],
  );
  let reverseErr = null;
  let reverseReplay = null;
  try {
    const row = await db.query(paySql, [orgA, reverseDocId, issuerId, 100, 'k-rev-replay', userId, 1, false]);
    reverseReplay = row.rows[0].r;
  } catch (error) {
    reverseErr = error instanceof Error ? error.message : String(error);
  }
  const reverseRows = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payments where organization_id = $1 and idempotency_key = 'k-rev-replay'`,
      [orgA],
    ),
  );
  const posted = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payment_allocations a
        join accounting_payments p on p.id = a.payment_id and p.organization_id = a.organization_id
       where a.organization_id = $1 and p.idempotency_key = 'k-rev-replay'
         and a.source_entity_id = $2 and a.status = 'posted' and a.reversal_of_allocation_id is null`,
      [orgA, reverseDocId],
    ),
  );
  out.replay_after_reversal = {
    returned: reverseReplay,
    error: reverseErr,
    payment_rows: reverseRows,
    posted_original_allocations: posted,
  };

  if (!out.replay_after_full_credit.replay || !out.replay_after_full_credit.same_payment) {
    throw new Error('same-key replay after full credit must return the original posted payment');
  }
  if (out.replay_after_full_credit.payment_rows !== 1) {
    throw new Error('same-key replay after full credit must not insert a second payment');
  }
  if (!String(out.replay_after_full_credit.new_key || '').includes('original_amount must be a positive number')) {
    throw new Error('new payment after full credit must still be blocked by collectible amount');
  }
  if (out.replay_after_reversal.returned) {
    throw new Error('allocate replay after reversal must not return a posted payment');
  }
  if (!String(out.replay_after_reversal.error || '').includes('PAYMENT_ALLOCATION_REVERSED')) {
    throw new Error('allocate replay after reversal must raise PAYMENT_ALLOCATION_REVERSED');
  }
  if (out.replay_after_reversal.payment_rows !== 1) {
    throw new Error('allocate replay after reversal must not create a new payment');
  }
  if (out.replay_after_reversal.posted_original_allocations !== 0) {
    throw new Error('reversed allocation must not remain posted');
  }
  out.ok = true;
  console.log(JSON.stringify(out, null, 2));
} catch (error) {
  out.ok = false;
  out.error = error instanceof Error ? error.message : String(error);
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = 1;
} finally {
  await db.end();
}
