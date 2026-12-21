import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { rateLimit } from '../../middleware/rate-limit.js';
import { badRequest } from '../../shared/errors.js';
import { parseScannerAuthorization } from './client-secure-scanner-auth.pure.js';
import {
  assertScannerWorker,
  claimScannerJob,
  finalizeScannerJob,
  recordScannerHeartbeat,
  rejectScannerJob,
  touchScannerLease,
} from './client-secure-scanner-gateway.service.js';

export const clientSecureScannerRoutes = Router();

function scannerToken(req: Request): string | null {
  return parseScannerAuthorization(String(req.headers.authorization ?? ''));
}

clientSecureScannerRoutes.post(
  '/heartbeat',
  rateLimit({ windowMs: 60_000, max: 30, keyGenerator: (req) => `scan-hb:${req.ip ?? 'unknown'}` }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      assertScannerWorker(scannerToken(req));
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const snapshot = await recordScannerHeartbeat({
        workerAvailable: body.worker_available === true,
        clamdReady: body.clamd_ready === true,
        signaturesOk: body.signatures_ok === true,
        signaturesVersion: typeof body.signatures_version === 'string' ? body.signatures_version : null,
        signaturesBuiltAt: typeof body.signatures_built_at === 'string' ? body.signatures_built_at : null,
        lastSuccessScanAt: typeof body.last_success_scan_at === 'string' ? body.last_success_scan_at : null,
        lastErrorCode: typeof body.last_error_code === 'string' ? body.last_error_code : null,
        fencingToken: typeof body.fencing_token === 'string' ? body.fencing_token : null,
      });
      return res.json({ ok: true, snapshot });
    } catch (e) {
      next(e);
    }
  },
);

clientSecureScannerRoutes.post(
  '/claim',
  rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => `scan-claim:${req.ip ?? 'unknown'}` }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      assertScannerWorker(scannerToken(req));
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const exclude = Array.isArray(body.exclude_orgs)
        ? body.exclude_orgs.filter((item): item is string => typeof item === 'string')
        : [];
      const job = await claimScannerJob(exclude);
      return res.json({ ok: true, job });
    } catch (e) {
      next(e);
    }
  },
);

clientSecureScannerRoutes.post(
  '/touch',
  rateLimit({ windowMs: 60_000, max: 120, keyGenerator: (req) => `scan-touch:${req.ip ?? 'unknown'}` }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      assertScannerWorker(scannerToken(req));
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (typeof body.organization_id !== 'string' || typeof body.upload_id !== 'string' || typeof body.lease !== 'string') {
        throw badRequest('payload must include organization_id, upload_id, lease');
      }
      const held = await touchScannerLease({
        organizationId: body.organization_id,
        uploadId: body.upload_id,
        lease: body.lease,
      });
      return res.json({ ok: held });
    } catch (e) {
      next(e);
    }
  },
);

clientSecureScannerRoutes.post(
  '/finalize',
  rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => `scan-fin:${req.ip ?? 'unknown'}` }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      assertScannerWorker(scannerToken(req));
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (body.verdict !== 'clean') throw badRequest('finalize requires a clean verdict', 'SCAN_NOT_CLEAN');
      if (
        typeof body.organization_id !== 'string' ||
        typeof body.upload_id !== 'string' ||
        typeof body.lease !== 'string' ||
        typeof body.sha256 !== 'string' ||
        typeof body.byte_size !== 'number' ||
        typeof body.file_name !== 'string' ||
        typeof body.mime !== 'string'
      ) {
        throw badRequest('finalize payload is incomplete');
      }
      const result = await finalizeScannerJob({
        organizationId: body.organization_id,
        uploadId: body.upload_id,
        lease: body.lease,
        sha256: body.sha256,
        byteSize: body.byte_size,
        fileName: body.file_name,
        mime: body.mime,
        antivirusPerformed: true,
      });
      return res.json({ ok: true, result });
    } catch (e) {
      next(e);
    }
  },
);

clientSecureScannerRoutes.post(
  '/reject',
  rateLimit({ windowMs: 60_000, max: 60, keyGenerator: (req) => `scan-rej:${req.ip ?? 'unknown'}` }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      assertScannerWorker(scannerToken(req));
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (typeof body.organization_id !== 'string' || typeof body.upload_id !== 'string' || typeof body.lease !== 'string') {
        throw badRequest('payload must include organization_id, upload_id, lease');
      }
      await rejectScannerJob({
        organizationId: body.organization_id,
        uploadId: body.upload_id,
        lease: body.lease,
      });
      return res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  },
);
