import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../apps/api/package.json'));
const { Client } = require('pg');
const client = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55434/nodexpro_resilience_00c' });
await client.connect();
const { rows } = await client.query(
  "select name, default_version, installed_version from pg_available_extensions where name in ('uuid-ossp','pgcrypto','pg_stat_statements') order by name",
);
console.log(JSON.stringify(rows, null, 2));
const ver = await client.query('select version()');
console.log(ver.rows[0]);
await client.end();
