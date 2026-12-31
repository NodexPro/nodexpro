import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DRIVE_INSTALLER_DEFAULT_URL,
  DRIVE_INSTALLER_FILE_NAME,
  DRIVE_INSTALLER_SHA256,
} from './drive-installer.manifest.js';
import {
  DRIVE_INSTALLER_MAX_BYTES,
  DRIVE_INSTALLER_SHA256_PATTERN,
  buildStoredZip,
  installerSha256Matches,
  normalizeInstallerSha256,
  sha256FromSums,
  shouldIncludeDriveInstallerFile,
  type DriveZipEntry,
} from './drive-installer.pure.js';
import { isDrivePlatformEnabled } from './drive-session.pure.js';

type PackedInstaller = { bytes: Uint8Array; file_name: string; sha256: string };

let memoryCache: PackedInstaller | null = null;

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

function cacheDir(): string {
  return join(process.cwd(), '.cache', 'drive-installer');
}

function cacheZipPath(): string {
  return join(cacheDir(), DRIVE_INSTALLER_FILE_NAME);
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

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function expectedInstallerSha256(): string {
  const value = normalizeInstallerSha256(process.env.NODEXPRO_DRIVE_INSTALLER_SHA256 || DRIVE_INSTALLER_SHA256);
  return DRIVE_INSTALLER_SHA256_PATTERN.test(value) ? value : '';
}

export function installerDownloadUrl(): string {
  return (process.env.NODEXPRO_DRIVE_INSTALLER_URL || DRIVE_INSTALLER_DEFAULT_URL).trim();
}

export function installerSumsUrl(zipUrl = installerDownloadUrl()): string {
  return zipUrl.replace(/NodexProDriveSetup\.zip$/i, 'SHA256SUMS.txt');
}

function packFromPayloadDir(): PackedInstaller | null {
  const root = resolveDrivePayloadDir();
  if (!root) return null;
  const entries: DriveZipEntry[] = [];
  collectFiles(root, root, entries);
  if (!entries.length) return null;
  const bytes = buildStoredZip(entries);
  return { bytes, file_name: DRIVE_INSTALLER_FILE_NAME, sha256: sha256Hex(bytes) };
}

function readCachedOfficialZip(expected?: string): PackedInstaller | null {
  const pin = expected || expectedInstallerSha256();
  if (memoryCache && (!pin || installerSha256Matches(memoryCache.sha256, pin))) return memoryCache;
  try {
    const bytes = new Uint8Array(readFileSync(cacheZipPath()));
    const sha256 = sha256Hex(bytes);
    if (pin && !installerSha256Matches(sha256, pin)) return null;
    memoryCache = { bytes, file_name: DRIVE_INSTALLER_FILE_NAME, sha256 };
    return memoryCache;
  } catch {
    return null;
  }
}

function persistOfficialZip(bytes: Uint8Array, sha256: string): PackedInstaller {
  mkdirSync(cacheDir(), { recursive: true });
  writeFileSync(cacheZipPath(), bytes);
  memoryCache = { bytes, file_name: DRIVE_INSTALLER_FILE_NAME, sha256 };
  return memoryCache;
}

async function fetchText(url: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(url, {
    signal,
    headers: { 'User-Agent': 'NodexPro-Drive-Installer/1.0', Accept: 'text/plain' },
    redirect: 'follow',
  });
  if (!res.ok) return null;
  return res.text();
}

export async function resolvePublishedInstallerSha256(signal?: AbortSignal): Promise<string> {
  const pinned = expectedInstallerSha256();
  const sumsUrl = installerSumsUrl();
  if (!sumsUrl || sumsUrl === installerDownloadUrl()) return pinned;
  try {
    const text = await fetchText(sumsUrl, signal ?? AbortSignal.timeout(15_000));
    const fromSums = sha256FromSums(text || '', DRIVE_INSTALLER_FILE_NAME);
    if (fromSums) return fromSums;
  } catch {
    /* fall through to committed pin */
  }
  return pinned;
}

export async function fetchOfficialInstallerZip(): Promise<PackedInstaller | null> {
  const url = installerDownloadUrl();
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const expected = await resolvePublishedInstallerSha256(controller.signal);
    if (!expected) return null;
    const cached = readCachedOfficialZip(expected);
    if (cached) return cached;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NodexPro-Drive-Installer/1.0', Accept: 'application/zip,application/octet-stream' },
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const length = Number(res.headers.get('content-length') || 0);
    if (length > DRIVE_INSTALLER_MAX_BYTES) return null;
    const buffer = new Uint8Array(await res.arrayBuffer());
    if (buffer.length === 0 || buffer.length > DRIVE_INSTALLER_MAX_BYTES) return null;
    const sha256 = sha256Hex(buffer);
    if (!installerSha256Matches(sha256, expected)) return null;
    return persistOfficialZip(buffer, sha256);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildDriveInstallerZip(): { bytes: Uint8Array; file_name: string } | null {
  const local = packFromPayloadDir();
  if (local) return { bytes: local.bytes, file_name: local.file_name };
  const cached = readCachedOfficialZip();
  if (cached) return { bytes: cached.bytes, file_name: cached.file_name };
  return null;
}

export async function loadDriveInstallerZip(): Promise<{ bytes: Uint8Array; file_name: string } | null> {
  const ready = buildDriveInstallerZip();
  if (ready) return ready;
  const remote = await fetchOfficialInstallerZip();
  if (!remote) return null;
  return { bytes: remote.bytes, file_name: remote.file_name };
}

export function driveInstallerAvailable(): boolean {
  if (!isDrivePlatformEnabled(process.env.NODEXPRO_DRIVE_DISABLED)) return false;
  if (resolveDrivePayloadDir()) return true;
  if (readCachedOfficialZip()) return true;
  return Boolean(installerDownloadUrl());
}
