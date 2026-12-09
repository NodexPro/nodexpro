import { open, stat, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';

const STALE_MS = 4 * 60 * 60 * 1000;

export async function tryAcquireBackupLock(lockPath) {
  const acquired = await tryExclusive(lockPath);
  if (acquired.held) return acquired;
  try {
    const info = await stat(lockPath);
    if (Date.now() - info.mtimeMs > STALE_MS) {
      await unlink(lockPath);
      return tryExclusive(lockPath);
    }
  } catch {
    return tryExclusive(lockPath);
  }
  return { held: false, handle: null };
}

async function tryExclusive(lockPath) {
  let handle;
  try {
    handle = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
  } catch (error) {
    if (error && error.code === 'EEXIST') return { held: false, handle: null };
    throw error;
  }
  await handle.write(String(process.pid));
  return {
    held: true,
    handle,
    async release() {
      await handle.close().catch(() => {});
      await unlink(lockPath).catch(() => {});
    },
  };
}
