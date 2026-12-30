import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStoredZip, shouldIncludeDriveInstallerFile, type DriveZipEntry } from './drive-installer.pure.js';
import { isDrivePlatformEnabled } from './drive-session.pure.js';

function payloadRoots(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    process.env.NODEXPRO_DRIVE_PAYLOAD_DIR?.trim() || '',
    join(process.cwd(), 'apps', 'drive'),
    join(process.cwd(), '..', 'drive'),
    join(here, '../../../../drive'),
    join(here, '../../../../../apps/drive'),
  ].filter(Boolean);
}

export function resolveDrivePayloadDir(): string | null {
  for (const root of payloadRoots()) {
    try {
      if (statSync(join(root, 'install.ps1')).isFile() && statSync(join(root, 'NodexProDrive.exe')).isFile()) {
        return root;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

function collectFiles(root: string, dir: string, acc: DriveZipEntry[]): void {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    const rel = relative(root, full).replaceAll('\\', '/');
    if (!shouldIncludeDriveInstallerFile(rel)) continue;
    if (ent.isDirectory()) collectFiles(root, full, acc);
    else acc.push({ name: `NodexProDrive/${rel}`, data: new Uint8Array(readFileSync(full)) });
  }
}

export function buildDriveInstallerZip(): { bytes: Uint8Array; file_name: string } | null {
  const root = resolveDrivePayloadDir();
  if (!root) return null;
  const entries: DriveZipEntry[] = [];
  collectFiles(root, root, entries);
  if (!entries.length) return null;
  return { bytes: buildStoredZip(entries), file_name: 'NodexProDriveSetup.zip' };
}

export function driveInstallerAvailable(): boolean {
  if (!isDrivePlatformEnabled(process.env.NODEXPRO_DRIVE_DISABLED)) return false;
  return resolveDrivePayloadDir() != null;
}
