import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_ROLE,
  PRODUCTION_REF,
  SESSION_POOLER_PORT,
  assertCloudPgTarget,
  assertProductionPgHost,
  pgEnvFromProcess,
} from '../src/dump.mjs';

const REF = PRODUCTION_REF;
const POOLER = 'aws-0-eu-central-1.pooler.supabase.com';
const POOLER_IPV4 = 'aws-1-eu-central-1.pooler.supabase.com';
const DIRECT = `db.${REF}.supabase.co`;
const USER = `postgres.${REF}`;
const PASS = 'fixture-not-a-secret';
const OTHER = 'aaaaaaaaaaaaaaaaaaaa';
const STAGING = 'kabefnmcyhughnyvoxiw';

function uri({ user = USER, password = PASS, host = POOLER, port = SESSION_POOLER_PORT, db = 'postgres', query = 'sslmode=require' } = {}) {
  const q = query ? `?${query}` : '';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${db}${q}`;
}

test('missing sslmode on a valid pooler URI defaults to require', () => {
  const env = pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ query: '' }) });
  assert.equal(env.PGSSLMODE, 'require');
  assert.equal(env.dump_host_kind, 'supabase_session_pooler');
});

test('session pooler URI on port 5432 with production username is accepted', () => {
  const env = pgEnvFromProcess({ BACKUP_DATABASE_URL: uri() });
  assert.equal(env.PGHOST, POOLER);
  assert.equal(env.PGPORT, '5432');
  assert.equal(env.PGUSER, USER);
  assert.equal(env.PGSSLMODE, 'require');
  assert.equal(env.dump_host_kind, 'supabase_session_pooler');
  assert.equal(env.PGPASSWORD, PASS);
});

test('session pooler aws-1 host and verify-full SSL are accepted', () => {
  const env = pgEnvFromProcess({
    BACKUP_DATABASE_URL: uri({ host: POOLER_IPV4, query: 'sslmode=verify-full' }),
  });
  assert.equal(env.PGHOST, POOLER_IPV4);
  assert.equal(env.PGSSLMODE, 'verify-full');
  assert.equal(env.dump_host_kind, 'supabase_session_pooler');
});

test('direct production hostname is accepted with SSL', () => {
  const env = pgEnvFromProcess({
    BACKUP_DATABASE_URL: uri({ user: 'postgres', host: DIRECT }),
  });
  assert.equal(env.PGHOST, DIRECT);
  assert.equal(env.PGUSER, 'postgres');
  assert.equal(env.PGPORT, '5432');
  assert.equal(env.PGSSLMODE, 'require');
  assert.equal(env.dump_host_kind, 'direct');
});

test('direct host via PG* vars defaults SSL to require', () => {
  const env = pgEnvFromProcess({
    PGHOST: DIRECT,
    PGUSER: 'postgres',
    PGPORT: '5432',
    PGPASSWORD: PASS,
  });
  assert.equal(env.dump_host_kind, 'direct');
  assert.equal(env.PGSSLMODE, 'require');
});

test('pooler host without production username is rejected', () => {
  assert.throws(
    () => assertProductionPgHost({ host: POOLER, user: 'postgres', port: '5432', sslmode: 'require' }),
    /Dump host is not the production project/,
  );
  assert.throws(
    () => assertProductionPgHost(POOLER),
    /Dump host is not the production project/,
  );
});

test('transaction pooler port 6543 is rejected', () => {
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ port: '6543' }) }),
    /port 5432/,
  );
});

test('sslmode disable/prefer and ssl=false are rejected', () => {
  assert.throws(() => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ query: 'sslmode=disable' }) }), /requires SSL/);
  assert.throws(() => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ query: 'sslmode=prefer' }) }), /requires SSL/);
  assert.throws(() => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ query: 'ssl=false' }) }), /requires SSL/);
});

test('other projects, staging refs, and spoofed hostnames are rejected', () => {
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: `postgres.${OTHER}` }) }),
    /Dump host is not the production project/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: `postgres.${STAGING}` }) }),
    /non-production project/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: 'postgres', host: `db.${STAGING}.supabase.co` }) }),
    /non-production project/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ host: `${POOLER}.evil.example` }) }),
    /unexpected dump host/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: 'postgres', host: `${DIRECT}.evil.example` }) }),
    /unexpected dump host/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ user: 'postgres', host: `db.${REF}.supabase.com` }) }),
    /unexpected dump host/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ host: 'localhost' }) }),
    /unexpected dump host/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ host: '127.0.0.1' }) }),
    /unexpected dump host/,
  );
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: `postgresql://${USER}:${PASS}@not-supabase.example:5432/postgres?sslmode=require` }),
    /unexpected dump host/,
  );
});

test('nodexpro_backup pooler identity is accepted for cloud dump', () => {
  const env = pgEnvFromProcess({
    BACKUP_DATABASE_URL: uri({ user: `${BACKUP_ROLE}.${REF}` }),
  });
  assert.equal(env.PGUSER, `${BACKUP_ROLE}.${REF}`);
  assertCloudPgTarget(env);
});

test('dump database must be postgres', () => {
  assert.throws(
    () => pgEnvFromProcess({ BACKUP_DATABASE_URL: uri({ db: 'otherdb' }) }),
    /Dump database must be postgres/,
  );
});
