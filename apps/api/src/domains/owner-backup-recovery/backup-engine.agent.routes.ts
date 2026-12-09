import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { rateLimit } from '../../middleware/rate-limit.js';
import { badRequest } from '../../shared/errors.js';
import {
  authenticateBackupAgent,
  claimBackupJob,
  heartbeatBackupAgent,
  pairBackupEngine,
  reportBackupJob,
} from './owner-backup-recovery.service.js';

const router = Router();

function readAgentAuth(req: Request): { token: string; nonce: string; timestampUnix: number } {
  const header = String(req.headers.authorization ?? '');
  const token = header.startsWith('BackupEngine ') ? header.slice('BackupEngine '.length).trim() : '';
  const nonce = String(req.headers['x-nx-nonce'] ?? '').trim();
  const timestampUnix = Number(req.headers['x-nx-timestamp'] ?? 0);
  return { token, nonce, timestampUnix };
}

router.post('/pair', rateLimit({ windowMs: 60_000, max: 10, keyGenerator: (req) => `pair:${req.ip ?? 'unknown'}` }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pairingCode = typeof req.body?.pairing_code === 'string' ? req.body.pairing_code : '';
    const hostLabel = typeof req.body?.host_label === 'string' ? req.body.host_label : null;
    const out = await pairBackupEngine(pairingCode, hostLabel);
    return res.json({ ok: true, token: out.token });
  } catch (e) {
    next(e);
  }
});

router.post('/heartbeat', rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => `hb:${req.ip ?? 'unknown'}` }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const agent = await authenticateBackupAgent(readAgentAuth(req));
    return res.json(await heartbeatBackupAgent(agent));
  } catch (e) {
    next(e);
  }
});

router.post('/claim', rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => `claim:${req.ip ?? 'unknown'}` }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const agent = await authenticateBackupAgent(readAgentAuth(req));
    return res.json(await claimBackupJob(agent));
  } catch (e) {
    next(e);
  }
});

router.post('/report', rateLimit({ windowMs: 60_000, max: 30, keyGenerator: (req) => `report:${req.ip ?? 'unknown'}` }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const agent = await authenticateBackupAgent(readAgentAuth(req));
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('payload must be an object');
    return res.json(await reportBackupJob(agent, body as Record<string, unknown>));
  } catch (e) {
    next(e);
  }
});

export const backupEngineAgentRoutes = router;
