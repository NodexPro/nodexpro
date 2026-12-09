import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { protectNxBuffer, unprotectNxBuffer, verifyNxHmac, NXB1_MAGIC } from '../src/nxb1.mjs';

test('NXB1 roundtrip matches magic + HMAC envelope', () => {
  const key = randomBytes(32);
  const plain = Buffer.from('nodexpro-backup-payload');
  const sealed = protectNxBuffer(plain, key);
  assert.equal(sealed.subarray(0, 4).toString('ascii'), 'NXB1');
  assert.ok(sealed.equals(Buffer.concat([NXB1_MAGIC, sealed.subarray(4)])));
  assert.equal(unprotectNxBuffer(sealed, key).toString(), 'nodexpro-backup-payload');
  assert.equal(verifyNxHmac(sealed, key), true);
});

test('NXB1 rejects wrong key and truncated files', () => {
  const key = randomBytes(32);
  const sealed = protectNxBuffer(Buffer.from('abc'), key);
  assert.equal(verifyNxHmac(sealed, randomBytes(32)), false);
  assert.throws(() => unprotectNxBuffer(sealed.subarray(0, 20), key));
  sealed[10] ^= 1;
  assert.throws(() => unprotectNxBuffer(sealed, key), /HMAC/);
});

test('Windows Unprotect-NxFileAes can decrypt Node NXB1 when PowerShell Kit is present', async (t) => {
  const kit = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'NodexPro', 'scripts', 'NxBackup.common.ps1') : '';
  const { existsSync } = await import('node:fs');
  if (!kit || !existsSync(kit)) {
    t.skip('Windows Kit not installed on this machine');
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'nxb1-ps-'));
  try {
    const key = randomBytes(32);
    const keyFile = join(dir, 'backup.key');
    const nxb1 = join(dir, 'sample.tar.nxb1');
    const out = join(dir, 'out.tar');
    await writeFile(keyFile, key);
    await writeFile(nxb1, protectNxBuffer(Buffer.from('windows-restore-compat'), key));
    const script = [
      `$ErrorActionPreference = 'Stop'`,
      `. '${kit.replaceAll("'", "''")}'`,
      `Unprotect-NxFileAes -InFile '${nxb1.replaceAll("'", "''")}' -OutFile '${out.replaceAll("'", "''")}' -KeyFile '${keyFile.replaceAll("'", "''")}'`,
    ].join('; ');
    const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    assert.equal(ps.status, 0, ps.stderr || ps.stdout);
    const restored = await readFile(out);
    assert.equal(restored.toString(), 'windows-restore-compat');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
