import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../apps/api/package.json'));
const { Client } = require('pg');
const admin = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55434/postgres' });
await admin.connect();
const { rows } = await admin.query("select datname from pg_database where datname = 'nodexpro_resilience_00c'");
if (!rows.length) {
  await admin.query('CREATE DATABASE nodexpro_resilience_00c');
  console.log('created nodexpro_resilience_00c');
} else {
  console.log('exists nodexpro_resilience_00c');
}
await admin.end();
