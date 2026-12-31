import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyDriveCatalogDelta,
  DRIVE_CACHE_POLICY,
  driveRelativePath,
  isDriveMutationDenied,
  pickDriveDehydrationTargets,
  sanitizeDrivePathSegment,
  type DriveCatalogItem,
} from '../../src/domains/drive/drive-catalog.pure.ts';
import {
  buildStoredZip,
  installerSha256Matches,
  sha256FromSums,
  shouldIncludeDriveInstallerFile,
} from '../../src/domains/drive/drive-installer.pure.ts';
import { DRIVE_INSTALLER_DEFAULT_URL, DRIVE_INSTALLER_SHA256 } from '../../src/domains/drive/drive-installer.manifest.ts';
import { buildDriveInstallerZip, resolveDrivePayloadDir } from '../../src/domains/drive/drive-installer.service.ts';
import { buildDriveChrome, canShowNodexProDrive, isDrivePlatformEnabled } from '../../src/domains/drive/drive-session.pure.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('Drive denies local mutations; open/copy/print remain allowed', () => {
  for (const op of ['delete', 'rename', 'move', 'create', 'mkdir', 'write', 'upload', 'edit']) {
    assert.equal(isDriveMutationDenied(op), true);
  }
  assert.equal(isDriveMutationDenied('open'), false);
  assert.equal(isDriveMutationDenied('print'), false);
});

test('catalog delta adds, updates, and removes without a full library download', () => {
  const first: DriveCatalogItem = {
    document_id: 'a',
    version_id: 'v1',
    relative_path: 'A.pdf',
    file_name: 'A.pdf',
    byte_size: 10,
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  const local = applyDriveCatalogDelta([], {
    cursor: 'c1',
    changed: [first],
    current_ids: ['a'],
  });
  assert.deepEqual(local.added, ['a']);
  const updated = applyDriveCatalogDelta(local.next, {
    cursor: 'c2',
    changed: [{ ...first, version_id: 'v2', updated_at: '2026-01-02T00:00:00.000Z' }],
    current_ids: ['a'],
  });
  assert.deepEqual(updated.updated, ['a']);
  const removed = applyDriveCatalogDelta(updated.next, {
    cursor: 'c3',
    changed: [],
    current_ids: [],
  });
  assert.deepEqual(removed.removed, ['a']);
  assert.equal(removed.next.length, 0);
});

test('path sanitizer blocks traversal and reserved Windows characters', () => {
  assert.equal(sanitizeDrivePathSegment('..'), 'document');
  assert.equal(driveRelativePath({ client_display_name: 'Acme<>', file_name: 'vat?.pdf', document_id: 'x' }).includes('..'), false);
  assert.match(driveRelativePath({ client_display_name: 'Acme', file_name: 'a.pdf', document_id: 'x' }), /Acme\/a\.x\.pdf/);
  const first = driveRelativePath({ client_display_name: 'Acme', file_name: 'a.pdf', document_id: 'aaaaaaaa-1111' });
  const second = driveRelativePath({ client_display_name: 'Acme', file_name: 'a.pdf', document_id: 'bbbbbbbb-2222' });
  assert.notEqual(first, second);
});

test('cache eviction never dehydrates an open file and prefers unused files', () => {
  const now = 1_000_000;
  const victims = pickDriveDehydrationTargets(
    [
      { document_id: 'open', byte_size: 100, last_used_at: 0, open: true },
      { document_id: 'old', byte_size: 100, last_used_at: 0, open: false },
    ],
    { ...DRIVE_CACHE_POLICY, unused_ms: 1, max_files: 1, max_bytes: 50 },
    now,
  );
  assert.deepEqual(victims, ['old']);
  assert.equal(victims.includes('open'), false);
});

test('installer zip is a real archive, not an empty placeholder', () => {
  const zip = buildStoredZip([{ name: 'NodexProDrive/install.ps1', data: new TextEncoder().encode('ok') }]);
  assert.ok(zip.length > 30);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(shouldIncludeDriveInstallerFile('nodexpro_drive/api.py'), false);
  assert.equal(shouldIncludeDriveInstallerFile('install.ps1'), true);
  assert.equal(shouldIncludeDriveInstallerFile('NodexProDrive.exe'), true);
  assert.equal(shouldIncludeDriveInstallerFile('install.cmd'), true);
  assert.equal(shouldIncludeDriveInstallerFile('NodexProDrive.payload'), false);
  assert.equal(shouldIncludeDriveInstallerFile('__pycache__/x.pyc'), false);
  assert.equal(
    installerSha256Matches(
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ),
    true,
  );
  assert.equal(
    installerSha256Matches(
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    ),
    false,
  );
  assert.match(DRIVE_INSTALLER_DEFAULT_URL, /releases\/download\/nodexpro-drive\/NodexProDriveSetup\.zip/);
  assert.match(DRIVE_INSTALLER_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(
    sha256FromSums(
      `${DRIVE_INSTALLER_SHA256}  NodexProDriveSetup.zip\n`,
      'NodexProDriveSetup.zip',
    ),
    DRIVE_INSTALLER_SHA256,
  );
  const packed = buildDriveInstallerZip();
  if (resolveDrivePayloadDir()) {
    assert.ok(packed && packed.bytes.length > 100);
    assert.equal(packed.file_name, 'NodexProDriveSetup.zip');
  } else {
    assert.equal(packed, null);
  }
});

test('Drive chrome is hidden without documents:read; owner and staff can see it', () => {
  assert.equal(
    canShowNodexProDrive({ hasDocumentsRead: true, hasActiveOrganization: true, shellProfile: 'full_platform' }),
    true,
  );
  assert.equal(
    canShowNodexProDrive({ hasDocumentsRead: true, hasActiveOrganization: true, shellProfile: 'worker' }),
    true,
  );
  assert.equal(
    canShowNodexProDrive({ hasDocumentsRead: false, hasActiveOrganization: true, shellProfile: 'full_platform' }),
    false,
  );
  const he = buildDriveChrome({ visible: true, locale: 'he', installerAvailable: true });
  assert.match(he.instruction, /Python/);
  assert.equal(he.visible, true);
  assert.equal(he.enabled, true);
  assert.equal(he.installer_available, true);
  assert.equal(isDrivePlatformEnabled('1'), false);
  assert.equal(isDrivePlatformEnabled(undefined), true);
  const disabledChrome = buildDriveChrome({
    visible: true,
    locale: 'en',
    installerAvailable: true,
    enabled: false,
  });
  assert.equal(disabledChrome.enabled, false);
  assert.equal(disabledChrome.installer_available, false);
  assert.equal(he.close_label, 'סגירה');
  assert.match(he.instruction, /NodexPro/);
  const hiddenInstaller = buildDriveChrome({ visible: true, locale: 'en', installerAvailable: false });
  assert.equal(hiddenInstaller.installer_available, false);
});

test('Drive catalog service does not own VAT, fees, vault, or backup truth', () => {
  const catalog = readFileSync(join(repoRoot, 'apps/api/src/domains/drive/drive-catalog.service.ts'), 'utf8');
  assert.doesNotMatch(catalog, /vat|מע.?מ|accounting-base|backup-engine|office.?vault/i);
});
