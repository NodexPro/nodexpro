/**
 * ClamAV INSTREAM/PING/VERSION client. No Supabase, no config module, no file persistence.
 * Unix socket or localhost TCP only — callers must not pass a public host.
 */
import { Socket } from 'node:net';
import { parseClamAvIntakeVerdict, type ClamAvIntakeVerdict } from './document-malware-scan.pure.js';

export type ClamdEndpoint =
  | { kind: 'socket'; path: string }
  | { kind: 'tcp'; host: string; port: number };

export function clamdEndpointFromEnv(input: {
  socket: string | null | undefined;
  host: string | null | undefined;
  port: number;
}): ClamdEndpoint | null {
  const socket = String(input.socket ?? '').trim();
  if (socket.startsWith('/')) return { kind: 'socket', path: socket };
  const host = String(input.host ?? '').trim();
  if (!host) return null;
  return { kind: 'tcp', host, port: Number.isFinite(input.port) ? input.port : 3310 };
}

export function clamdEndpointIsLocal(endpoint: ClamdEndpoint): boolean {
  if (endpoint.kind === 'socket') return endpoint.path.startsWith('/');
  const host = endpoint.host.trim().toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function connect(endpoint: ClamdEndpoint, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    const fail = (err: Error) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => fail(new Error('clamd_timeout')));
    socket.once('error', (err) => fail(err instanceof Error ? err : new Error('clamd_error')));
    if (endpoint.kind === 'socket') {
      socket.connect(endpoint.path, () => resolve(socket));
      return;
    }
    socket.connect(endpoint.port, endpoint.host, () => resolve(socket));
  });
}

async function command(endpoint: ClamdEndpoint, payload: Buffer, timeoutMs: number): Promise<string> {
  const socket = await connect(endpoint, timeoutMs);
  return await new Promise((resolve, reject) => {
    let raw = '';
    const finish = (err: Error | null, text: string) => {
      socket.destroy();
      if (err) reject(err);
      else resolve(text);
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(new Error('clamd_timeout'), ''));
    socket.once('error', (err) => finish(err instanceof Error ? err : new Error('clamd_error'), ''));
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    socket.once('end', () => finish(null, raw));
    socket.write(payload);
  });
}

export async function clamdPing(endpoint: ClamdEndpoint, timeoutMs = 5_000): Promise<boolean> {
  try {
    const raw = await command(endpoint, Buffer.from('zPING\0'), timeoutMs);
    return /pong/i.test(raw);
  } catch {
    return false;
  }
}

export async function clamdVersion(endpoint: ClamdEndpoint, timeoutMs = 5_000): Promise<string | null> {
  try {
    const raw = await command(endpoint, Buffer.from('zVERSION\0'), timeoutMs);
    return raw.trim() || null;
  } catch {
    return null;
  }
}

export async function clamdInstream(
  endpoint: ClamdEndpoint,
  buf: Buffer,
  timeoutMs: number,
): Promise<{ verdict: ClamAvIntakeVerdict; raw: string }> {
  const socket = await connect(endpoint, timeoutMs);
  return await new Promise((resolve, reject) => {
    let raw = '';
    const finish = (err: Error | null) => {
      socket.destroy();
      if (err) reject(err);
      else resolve({ verdict: parseClamAvIntakeVerdict(raw), raw });
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(new Error('clamd_timeout')));
    socket.once('error', (err) => finish(err instanceof Error ? err : new Error('clamd_error')));
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    socket.once('end', () => finish(null));
    socket.write('zINSTREAM\0');
    const chunkSize = 8 * 1024;
    for (let offset = 0; offset < buf.length; offset += chunkSize) {
      const slice = buf.subarray(offset, Math.min(buf.length, offset + chunkSize));
      const header = Buffer.alloc(4);
      header.writeUInt32BE(slice.length);
      socket.write(header);
      socket.write(slice);
    }
    socket.write(Buffer.alloc(4));
  });
}
