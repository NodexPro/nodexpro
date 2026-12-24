import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { sanitizeDumpStderr } from './log.mjs';

export function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      cwd: options.cwd,
      stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    if (child.stdout) child.stdout.on('data', (chunk) => stdout.push(chunk));
    if (child.stderr) child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
  });
}

export async function fileSize(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

export function fileSha256Hex(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

export function dumpClientEnv(pgEnv) {
  const extra = '-c statement_timeout=0 -c lock_timeout=0 -c TimeZone=UTC -c DateStyle=ISO';
  const current = String(pgEnv?.PGOPTIONS ?? '').trim();
  return {
    ...process.env,
    ...pgEnv,
    PAGER: '',
    PSQL_PAGER: '',
    PGOPTIONS: current ? `${current} ${extra}` : extra,
  };
}

const PSQL_UNALIGNED = ['-X', '--no-password', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'];

export function psqlUnalignedArgs(sql) {
  return [...PSQL_UNALIGNED, '-c', sql];
}

export function isRetryableDumpError(error) {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return !/permission denied|must be owner|insufficient_privilege/i.test(msg);
}

export function summarizeDumpError(schema, result) {
  const err = sanitizeDumpStderr(result.stderr || result.stdout || '');
  return `pg_dump ${schema} exit ${result.code}${err ? `: ${err}` : ''}`;
}

export async function psqlCount(pgEnv, sql) {
  const out = await runCommand('psql', psqlUnalignedArgs(sql), {
    env: dumpClientEnv(pgEnv),
  });
  if (out.code !== 0) return 'error';
  const first = out.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return first || 'error';
}

/** Full stdout JSON/text. Do not take the first line only — catalog json_agg is not a count. */
export async function psqlJsonQuery(pgEnv, sql) {
  const out = await runCommand('psql', psqlUnalignedArgs(sql), {
    env: dumpClientEnv(pgEnv),
  });
  if (out.code !== 0) {
    const err = sanitizeDumpStderr(out.stderr || out.stdout || '');
    throw new Error(err || 'psql json query failed');
  }
  return String(out.stdout || '').trim();
}
