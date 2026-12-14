import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MFA_TRUSTED_DEVICE_LIST_LIMIT,
  mapTrustedDeviceListRows,
} from '../../src/domains/auth/mfa-trusted-device.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('MFA trusted device list limit is 20 for SQL RPC and TypeScript listTrustedDevices', () => {
  assert.equal(MFA_TRUSTED_DEVICE_LIST_LIMIT, 20);
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/270_core_session_and_mfa_facts.sql'),
    'utf8',
  );
  assert.match(sql, /from public\.mfa_trusted_devices[\s\S]*limit 20/);
  const service = readFileSync(
    join(dir, '../../src/domains/auth/mfa-trusted-device.service.ts'),
    'utf8',
  );
  assert.match(service, /MFA_TRUSTED_DEVICE_LIST_LIMIT/);
});

test('RPC trusted-device mapping matches listTrustedDevices mapping including limit 20', () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    id: `d${i}`,
    expires_at: `2027-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
    revoked_at: i === 3 ? '2026-12-01T00:00:00.000Z' : null,
  }));
  const fromList = mapTrustedDeviceListRows(rows);
  const rpcSrc = readFileSync(
    join(dir, '../../src/domains/auth/core-mfa-account-facts.rpc.ts'),
    'utf8',
  );
  assert.match(rpcSrc, /trustedDeviceViewsFromMfaFacts[\s\S]*mapTrustedDeviceListRows\(facts\.trusted_devices\)/);
  assert.match(rpcSrc, /p_user_id: userId/);
  assert.match(rpcSrc, /const userId = ctx\.user\.id/);
  assert.equal(fromList.length, 20);
  assert.equal(fromList[3]?.revoked, true);
});
