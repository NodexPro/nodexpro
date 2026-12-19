/**
 * Holds one REPEATABLE READ READ ONLY transaction and exports pg_export_snapshot().
 * Does not ACCESS EXCLUSIVE lock business tables. Caller must close the session.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dumpClientEnv } from '../../core/process.mjs';

export function createSnapshotSession(pgEnv) {
  const env = dumpClientEnv(pgEnv);
  const child = spawn('psql', ['-X', '--no-password', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], {
    env: { ...env, PAGER: '', PSQL_PAGER: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let buf = '';
  let stderr = '';
  const waiters = [];
  let closed = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    drain();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  child.on('error', (error) => {
    closed = true;
    while (waiters.length) {
      waiters.shift().reject(error);
    }
  });
  child.on('close', () => {
    closed = true;
    while (waiters.length) {
      waiters.shift().reject(new Error(stderr.trim() || 'snapshot session closed'));
    }
  });

  function drain() {
    while (waiters.length) {
      const waiter = waiters[0];
      const idx = buf.indexOf(waiter.token);
      if (idx === -1) return;
      const text = buf.slice(0, idx).trim();
      buf = buf.slice(idx + waiter.token.length);
      waiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(text);
    }
  }

  function exec(sql, timeoutMs = 60000) {
    if (closed) return Promise.reject(new Error('snapshot session closed'));
    const token = `NXSNAP_${randomBytes(6).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('snapshot query timeout')), timeoutMs);
      waiters.push({ token, resolve, reject, timer });
      const body = String(sql || '').trim().replace(/;+\s*$/, '');
      child.stdin.write(`${body};\nSELECT '${token}';\n`);
    });
  }

  return {
    child,
    async start() {
      await exec('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const snapshotId = (await exec('SELECT pg_export_snapshot()')).trim();
      if (!snapshotId) throw new Error('pg_export_snapshot returned empty');
      return snapshotId;
    },
    async query(sql) {
      return exec(sql);
    },
    async close() {
      if (closed) return;
      try {
        child.stdin.write('ROLLBACK;\n');
      } catch {
        /* ignore */
      }
      try {
        child.stdin.end();
      } catch {
        /* ignore */
      }
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

export function parseJsonQuery(raw, fallback) {
  try {
    return JSON.parse(String(raw || '').trim() || '');
  } catch {
    return fallback;
  }
}
