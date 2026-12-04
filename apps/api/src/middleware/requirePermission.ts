import { Request, Response, NextFunction } from 'express';
import { forbidden } from '../shared/errors.js';
import { recordRequestStageTimings } from '../shared/request-timing.js';

export function requirePermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const started = performance.now();
    const perms = req.context?.membership?.permissions ?? [];
    const hasAny = permissions.some((p) => perms.includes(p));
    recordRequestStageTimings({ rbac: performance.now() - started });
    if (!hasAny) {
      next(forbidden('Insufficient permission'));
      return;
    }
    next();
  };
}
