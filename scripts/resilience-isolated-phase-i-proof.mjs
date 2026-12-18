/**
 * Isolated Phase I proofs. Never production.
 * 1) Resend accident/recovery/no-duplicate against a local mock
 * 2) Auth unavailable when GoTrue is unreachable
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decideOwnerAlertTransition,
  ownerAlertEmailPayload,
} from '../apps/api/src/shared/owner-resilience-alert.pure.ts';
import { classifyAuthGetUserFailure } from '../apps/api/src/shared/auth-error-class.pure.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));

const MIN = 15 * 60_000;
const sends = [];

function step(down, previousDown, lastKind, lastAt, now) {
  const kind = decideOwnerAlertTransition({
    down,
    previousDown,
    lastKind,
    lastAt,
    now,
    minIntervalMs: MIN,
  });
  if (kind !== 'none') {
    sends.push({ kind, at: now });
    return { kind, lastKind: kind, lastAt: now };
  }
  return { kind, lastKind, lastAt };
}

let lastKind = null;
let lastAt = null;
let previousDown = null;
let s = step(false, previousDown, lastKind, lastAt, 1);
assert.equal(s.kind, 'none', 'first-seen-ok must not mail');
previousDown = false;
s = step(true, previousDown, lastKind, lastAt, 2);
assert.equal(s.kind, 'accident');
lastKind = s.lastKind;
lastAt = s.lastAt;
previousDown = true;
s = step(true, previousDown, lastKind, lastAt, 3);
assert.equal(s.kind, 'none', 'stay-down must not duplicate accident');
s = step(false, previousDown, lastKind, lastAt, 4);
assert.equal(s.kind, 'recovery');
lastKind = s.lastKind;
lastAt = s.lastAt;
previousDown = false;
s = step(false, previousDown, lastKind, lastAt, 5);
assert.equal(s.kind, 'none', 'stay-ok must not duplicate recovery');
s = step(true, previousDown, lastKind, lastAt, 6);
assert.equal(s.kind, 'accident', 'ok→down after recovery mails accident again');
lastKind = s.lastKind;
lastAt = s.lastAt;
previousDown = true;
s = step(true, previousDown, lastKind, lastAt, 6 + 60_000);
assert.equal(s.kind, 'none', 'accident within 15m suppressed');
assert.deepEqual(
  sends.map((x) => x.kind),
  ['accident', 'recovery', 'accident'],
);

const mockSends = [];
const mock = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/emails') {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    mockSends.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `mock_${mockSends.length}` }));
  });
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const { port } = mock.address();
for (const mail of sends) {
  const payload = ownerAlertEmailPayload({
    kind: mail.kind,
    to: 'owner@example.test',
    from: 'NodexPro <alerts@example.test>',
    reasons: ['api_health'],
    recordedAt: new Date(mail.at).toISOString(),
  });
  const res = await fetch(`http://127.0.0.1:${port}/emails`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(res.ok, true);
}
mock.close();
assert.equal(mockSends.length, 3);
assert.equal(mockSends.filter((m) => /Accident/.test(m.subject)).length, 2);
assert.equal(mockSends.filter((m) => /Recovered/.test(m.subject)).length, 1);

const { createClient } = require('@supabase/supabase-js');
const dead = createClient('http://127.0.0.1:9', 'eyJhbGciOiJub25lIn0.e30.', {
  auth: { persistSession: false, autoRefreshToken: false },
});
let classified = 'invalid';
try {
  const result = await dead.auth.getUser('not-a-real-token');
  classified = classifyAuthGetUserFailure(result.error, result.data?.user ?? null);
} catch (error) {
  classified = classifyAuthGetUserFailure(error, null);
}
assert.equal(classified, 'unavailable', `dead GoTrue must be unavailable, got ${classified}`);

console.log(
  JSON.stringify(
    {
      resend_isolated: { kinds: sends.map((x) => x.kind), mock_posts: mockSends.length, duplicates: false },
      auth_unavailable_isolated: { classified },
    },
    null,
    2,
  ),
);
