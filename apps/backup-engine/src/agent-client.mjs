import { randomBytes } from 'node:crypto';

export function createAgentClient(env = process.env) {
  const apiBase = String(env.BACKUP_ENGINE_API_BASE ?? '').replace(/\/$/, '');
  if (!apiBase) throw new Error('BACKUP_ENGINE_API_BASE is required.');
  let token = String(env.BACKUP_ENGINE_TOKEN ?? '').trim();

  async function post(path, body, useToken) {
    const nonce = randomBytes(16).toString('hex');
    const timestampUnix = Math.floor(Date.now() / 1000);
    const headers = {
      'Content-Type': 'application/json',
      'X-Nx-Nonce': nonce,
      'X-Nx-Timestamp': String(timestampUnix),
    };
    if (useToken) headers.Authorization = `BackupEngine ${useToken}`;
    const res = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Backup Engine API ${path} failed: ${res.status}`);
    }
    return json;
  }

  return {
    getToken: () => token,
    async pair(pairingCode, hostLabel = 'render-cron-frankfurt') {
      const out = await post('/pair', { pairing_code: String(pairingCode).toLowerCase(), host_label: hostLabel }, null);
      if (!out.token) throw new Error('Pairing did not return a token.');
      token = String(out.token);
      return token;
    },
    async heartbeat() {
      return post('/heartbeat', {}, token);
    },
    async claim() {
      return post('/claim', {}, token);
    },
    async report(body) {
      return post('/report', body, token);
    },
  };
}
