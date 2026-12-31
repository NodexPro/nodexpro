/** ZIP stored (no compression) so the Drive installer download is a real archive, not a placeholder link. */

export type DriveZipEntry = { name: string; data: Uint8Array };

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

export function buildStoredZip(entries: DriveZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name.replaceAll('\\', '/'));
    const crc = crc32(entry.data);
    const local = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(entry.data.length),
      u32(entry.data.length),
      u16(name.length),
      u16(0),
      name,
      entry.data,
    ]);
    locals.push(local);
    centrals.push(
      concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(entry.data.length),
        u32(entry.data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    offset += local.length;
  }
  const central = concat(centrals);
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...locals, central, end]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

export const DRIVE_INSTALLER_SKIP_DIR = new Set(['__pycache__', '.pytest_cache', 'node_modules']);
export const DRIVE_INSTALLER_SKIP_FILE = new Set(['.ds_store']);

const DRIVE_INSTALLER_FILES = new Set([
  'install.ps1',
  'install.cmd',
  'uninstall.ps1',
  'readme.md',
  'nodexprodrive.exe',
]);

export const DRIVE_INSTALLER_SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const DRIVE_INSTALLER_MAX_BYTES = 40 * 1024 * 1024;

export function normalizeInstallerSha256(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^sha-?256:/, '');
}

export function installerSha256Matches(actualHex: string, expectedHex: string): boolean {
  const actual = normalizeInstallerSha256(actualHex);
  const expected = normalizeInstallerSha256(expectedHex);
  if (!DRIVE_INSTALLER_SHA256_PATTERN.test(actual) || !DRIVE_INSTALLER_SHA256_PATTERN.test(expected)) {
    return false;
  }
  return actual === expected;
}

export function sha256FromSums(text: string, fileName: string): string {
  const wanted = fileName.replace(/^\.\//, '').toLowerCase();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(\S+)$/);
    if (!match) continue;
    const listed = match[2]!.replace(/^\.\//, '').toLowerCase();
    if (listed === wanted || listed.endsWith(`/${wanted}`)) {
      return match[1]!.toLowerCase();
    }
  }
  return '';
}

export function shouldIncludeDriveInstallerFile(relativePath: string): boolean {
  const parts = relativePath.replaceAll('\\', '/').split('/');
  if (parts.some((part) => DRIVE_INSTALLER_SKIP_DIR.has(part))) return false;
  if (parts.some((part) => part === 'tests' || part === 'nodexpro_drive')) return false;
  const base = (parts[parts.length - 1] ?? '').toLowerCase();
  if (DRIVE_INSTALLER_SKIP_FILE.has(base)) return false;
  if (base.endsWith('.pyc') || base.endsWith('.py')) return false;
  return DRIVE_INSTALLER_FILES.has(base);
}
