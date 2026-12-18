/**
 * Local accident/recovery against a test HTTP endpoint. No production URLs. No email.
 */
import { createServer } from 'node:http';
import { decideOwnerAlertTransition } from '../apps/api/src/shared/owner-resilience-alert.pure.js';

const server = createServer((req, res) => {
  const n = (server._n = (server._n || 0) + 1);
  const code = n === 1 ? 500 : 200;
  res.writeHead(code, { 'content-type': 'text/plain' });
  res.end('test-endpoint');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

async function probe() {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  return { code: res.status, down: res.status < 200 || res.status >= 400 };
}

const first = await probe();
const k1 = decideOwnerAlertTransition({
  down: first.down,
  previousDown: null,
  lastKind: null,
  lastAt: null,
  now: 1,
  minIntervalMs: 15 * 60_000,
});
const second = await probe();
const k2 = decideOwnerAlertTransition({
  down: second.down,
  previousDown: first.down,
  lastKind: k1,
  lastAt: 1,
  now: 2,
  minIntervalMs: 15 * 60_000,
});
const third = await probe();
const k3 = decideOwnerAlertTransition({
  down: third.down,
  previousDown: second.down,
  lastKind: k2,
  lastAt: 2,
  now: 3,
  minIntervalMs: 15 * 60_000,
});
server.close();

const pass = k1 === 'accident' && k2 === 'recovery' && k3 === 'none' && !third.down;
const report = {
  test_endpoint: `127.0.0.1:${port}`,
  production_probed: false,
  first: { ...first, kind: k1 },
  second: { ...second, kind: k2 },
  third: { ...third, kind: k3 },
  pass,
};
console.log(JSON.stringify(report, null, 2));
process.exit(pass ? 0 : 2);
