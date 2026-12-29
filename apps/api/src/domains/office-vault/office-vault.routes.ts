import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireOrg } from '../../middleware/requireOrg.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import type { RequestContext } from '../../shared/context.js';
import { executeOfficeVaultCommand } from './office-vault-commands.service.js';
import {
  buildOfficeVaultCatalogAggregate,
  buildOfficeVaultWorkspaceAggregate,
  requireOfficeVaultDeviceSession,
} from './office-vault.service.js';

function deviceAccessToken(req: { header: (name: string) => string | undefined }): string {
  return String(req.header('x-office-vault-access-token') ?? '').trim();
}

export const officeVaultRoutes = Router();

officeVaultRoutes.use(authMiddleware, requireOrg);

const vaultRateLimit = rateLimit({
  windowMs: 60_000,
  max: 20,
  keyGenerator: (req) => `${req.context?.organizationId ?? 'none'}:${req.context?.user.id ?? req.ip}`,
  message: 'Too many Office Vault requests. Please try again later.',
  code: 'TOO_MANY_REQUESTS',
});

officeVaultRoutes.get('/aggregate', vaultRateLimit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    res.json(await buildOfficeVaultWorkspaceAggregate(ctx));
  } catch (err) {
    next(err);
  }
});

officeVaultRoutes.get('/catalog', vaultRateLimit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    await requireOfficeVaultDeviceSession(ctx, deviceAccessToken(req));
    res.json(
      await buildOfficeVaultCatalogAggregate(ctx, {
        history_window: req.query.history_window,
        page_size: req.query.page_size,
        after_client_id: typeof req.query.after_client_id === 'string' ? req.query.after_client_id : null,
        after_source_key: typeof req.query.after_source_key === 'string' ? req.query.after_source_key : null,
        after_record_id: typeof req.query.after_record_id === 'string' ? req.query.after_record_id : null,
      }),
    );
  } catch (err) {
    next(err);
  }
});

officeVaultRoutes.post('/commands', vaultRateLimit, async (req, res, next) => {
  try {
    const ctx = req.context as RequestContext;
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(await executeOfficeVaultCommand(ctx, body, deviceAccessToken(req)));
  } catch (err) {
    next(err);
  }
});
