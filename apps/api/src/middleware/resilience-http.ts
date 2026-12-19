import type { NextFunction, Request, Response } from 'express';
import { AppError, serviceUnavailable, tooManyRequests } from '../shared/errors.js';
import { CircuitOpenError, DeadlineExceededError } from '../shared/fetch-deadline.js';
import {
  classifyCommandTimeout,
  publicCommandTimeoutPayload,
} from '../shared/command-outcome.pure.js';
import { AUTH_SESSION_REQUEST_DEADLINE_MS, isFinancialCommandPath } from '../shared/resilience-deadlines.pure.js';
import { abortRequestWallClock, armRequestWallClock } from '../shared/request-timing.js';
import {
  acquireRequestSlot,
  isCircuitOpen,
  runWithCircuitProbeStore,
} from '../shared/resilience-circuit.service.js';
import { requestWriteStarted } from '../shared/request-timing.js';

function isProbePath(path: string): boolean {
  return path === '/api/v1/health' || path === '/api/v1/ready' || path === '/api/v1/live';
}

export function resilienceBulkheadMiddleware(req: Request, res: Response, next: NextFunction): void {
  const path = String(req.path ?? '');
  if (isProbePath(path)) {
    next();
    return;
  }
  const background = path.includes('/internal/');
  const tenantId = typeof req.headers['x-organization-id'] === 'string' ? req.headers['x-organization-id'] : null;
  void runWithCircuitProbeStore(() =>
    (async () => {
      try {
        const release = await acquireRequestSlot({ tenantId, background });
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            release();
            resolve();
          };
          res.on('finish', done);
          res.on('close', done);
          next();
        });
      } catch (error) {
        if (error instanceof CircuitOpenError) {
          next(serviceUnavailable('Data plane is recovering. Retry with backoff.', 'CIRCUIT_OPEN'));
          return;
        }
        next(tooManyRequests('Too many concurrent requests. Retry with backoff.'));
      }
    })(),
  );
}

export function mapResilienceError(error: unknown, req: Request): AppError | null {
  if (error instanceof CircuitOpenError) {
    return serviceUnavailable('Data plane is recovering. Retry with backoff.', 'CIRCUIT_OPEN');
  }
  if (error instanceof DeadlineExceededError || (error instanceof Error && error.name === 'TimeoutError')) {
    const method = String(req.method ?? 'GET');
    const path = String(req.originalUrl ?? req.path ?? '');
    const financial = isFinancialCommandPath(method, path);
    const outcome = classifyCommandTimeout({
      method,
      writeStarted: requestWriteStarted(),
      financial,
    });
    const payload = publicCommandTimeoutPayload(outcome);
    return new AppError(payload.status, payload.message, payload.code, { retry_safe: payload.retry_safe });
  }
  return null;
}

export function skipBackgroundWhenCircuitOpen(): boolean {
  return isCircuitOpen();
}

/** Fail-closed wall clock for session assembly. Does not skip MFA checks. */
export function authSessionRequestDeadlineMiddleware(req: Request, res: Response, next: NextFunction): void {
  const method = String(req.method ?? 'GET').toUpperCase();
  const path = String(req.originalUrl ?? req.path ?? '').split('?')[0] ?? '';
  const sessionGet =
    method === 'GET' &&
    (path.includes('/auth/session') || path.endsWith('/auth/me') || path.includes('/auth/me'));
  if (!sessionGet) {
    next();
    return;
  }
  armRequestWallClock(AUTH_SESSION_REQUEST_DEADLINE_MS);
  const timer = setTimeout(() => {
    abortRequestWallClock();
    if (res.headersSent) return;
    res.status(503).json({
      code: 'AUTH_UNAVAILABLE',
      message: 'Authentication service did not respond in time',
    });
  }, AUTH_SESSION_REQUEST_DEADLINE_MS);
  const clear = () => clearTimeout(timer);
  res.on('finish', clear);
  res.on('close', clear);
  next();
}
