import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dumpClientEnv, psqlUnalignedArgs } from '../src/core/process.mjs';
import { storageCatalogSelectSql } from '../src/core/consistency.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

test('dumpClientEnv disables pager and pins UTC ISO timestamps', () => {
  const env = dumpClientEnv({ PGUSER: 'nx' });
  assert.equal(env.PAGER, '');
  assert.equal(env.PSQL_PAGER, '');
  assert.match(env.PGOPTIONS, /TimeZone=UTC/);
  assert.match(env.PGOPTIONS, /DateStyle=ISO/);
  assert.match(env.PGOPTIONS, /statement_timeout=0/);
});

test('psql unaligned args skip .psqlrc and stay quiet tuples-only', () => {
  const args = psqlUnalignedArgs('select 1');
  assert.ok(args.includes('-X'));
  assert.ok(args.includes('-q'));
  assert.ok(args.includes('-A'));
  assert.ok(args.includes('-t'));
  assert.ok(args.includes('--no-password'));
});

test('storageCatalogSelectSql fails closed instead of hashing an empty catalog', () => {
  assert.throws(() => storageCatalogSelectSql('error'), /catalog columns unavailable/);
  assert.throws(() => storageCatalogSelectSql(''), /catalog columns unavailable/);
  assert.match(storageCatalogSelectSql('id,bucket_id,name'), /json_agg/);
});

test('live catalog read uses full stdout JSON and does not weaken COMPLETE', () => {
  const processSrc = readFileSync(join(dir, '../src/core/process.mjs'), 'utf8');
  assert.match(processSrc, /export async function psqlJsonQuery/);
  assert.match(processSrc, /return String\(out\.stdout \|\| ''\)\.trim\(\)/);
  assert.doesNotMatch(
    processSrc.slice(processSrc.indexOf('export async function psqlJsonQuery')),
    /split\(\/\\r\?\\n\/\)/,
  );

  const supabaseSrc = readFileSync(join(dir, '../src/adapters/database/supabase.mjs'), 'utf8');
  assert.match(supabaseSrc, /psqlJsonQuery\(pgEnv, storageCatalogSelectSql\(columnsCsv\)\)/);
  assert.match(supabaseSrc, /column discovery failed/);
  assert.match(supabaseSrc, /storage catalog JSON parse failed/);

  const dumpSrc = readFileSync(join(dir, '../src/dump.mjs'), 'utf8');
  assert.match(dumpSrc, /liveCatalog = await readStorageCatalog\(pgEnv\)/);
  assert.match(dumpSrc, /live storage catalog read failed/);
  const catchBlock = dumpSrc.slice(dumpSrc.indexOf('liveCatalog = await readStorageCatalog'));
  assert.match(catchBlock, /liveCatalog = \[\]/);
});
