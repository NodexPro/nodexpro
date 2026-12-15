import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  beginLocalDeviceSignOut,
  clearLocalDeviceSignOut,
  isLocalDeviceSignOutStarted,
} from '../src/lib/session-local-signout.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('local sign-out flag starts and clears without skipping Core revoke', () => {
  clearLocalDeviceSignOut();
  assert.equal(isLocalDeviceSignOutStarted(), false);
  beginLocalDeviceSignOut();
  assert.equal(isLocalDeviceSignOutStarted(), true);
  clearLocalDeviceSignOut();
  assert.equal(isLocalDeviceSignOutStarted(), false);

  const auth = read('../src/contexts/AuthContext.tsx');
  const client = read('../src/api/client.ts');
  const apiLogout = read('../../api/src/domains/auth/auth.routes.ts');
  assert.match(auth, /beginLocalDeviceSignOut\(\)/);
  assert.match(auth, /setState\(\{ status: 'unauthenticated' \}\)/);
  assert.match(auth, /AUTH\.logout/);
  assert.match(auth, /signOut\(deviceSignOutOptions\(\)\)/);
  assert.match(client, /isLocalDeviceSignOutStarted\(\)/);
  assert.match(apiLogout, /signOut\([^)]*'local'/);
  assert.doesNotMatch(auth, /scope:\s*'global'/);
});
