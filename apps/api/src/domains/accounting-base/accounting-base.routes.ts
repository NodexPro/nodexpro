/**
 * Accounting Base HTTP surface — journal aggregate + INV-5A payment allocation.
 * Mounted at /api/v1/accounting-base.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireOrg } from '../../middleware/requireOrg.js';
import { getRequestCorrelationId } from '../../middleware/correlation.js';
import type { RequestContext } from '../../shared/context.js';
import { getRequiredOrgId } from '../../shared/context.js';
import {
  CRITICAL_ACCOUNTING_BASE_COMMANDS,
  resolveCorrelationId,
  withCriticalCommandObs,
} from '../../shared/observability.js';
import { executeAccountingBaseCommand } from './accounting-base-commands.service.js';
import { buildAccountingEntriesWorkspaceAggregate } from './accounting-base-read-models.service.js';
import { ACCOUNTING_JOURNAL_ENTRY_LIMIT } from './accounting-base-aggregates.service.js';
import {
  ACCOUNTING_BASE_COMMAND_RECORD_AND_ALLOCATE_INCOME_PAYMENT,
  ACCOUNTING_BASE_COMMAND_REVERSE_INCOME_PAYMENT_ALLOCATION,
  ACCOUNTING_BASE_VIEW_PERMISSION,
  ACCOUNTING_BASE_PAYMENT_WRITE_PERMISSION,
} from './accounting-base-income-payment.pure.js';
import { forbidden } from '../../shared/errors.js';
import { buildIncomeInvoicePaymentCaseAggregate } from './accounting-base-income-payment-case.read.js';
import { buildAccountsReceivableAggregate } from './accounting-base-accounts-receivable.read-model.service.js';
import { buildAccountsReceivablePortfolioAggregate } from './accounting-base-accounts-receivable-portfolio.read-model.service.js';

const router = Router();

router.get(
  '/aggregates/entries-workspace',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = req.context as RequestContext;
      const orgId = getRequiredOrgId(req);
      const perms = ctx.membership?.permissions ?? [];
      if (!perms.includes(ACCOUNTING_BASE_VIEW_PERMISSION) && !perms.includes(ACCOUNTING_BASE_PAYMENT_WRITE_PERMISSION)) {
        throw forbidden('accounting_base.view required');
      }
      const limitRaw = Number(req.query.limit);
      const offsetRaw = Number(req.query.offset);
      const aggregate = await buildAccountingEntriesWorkspaceAggregate(ctx, orgId, undefined, {
        entryLimit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, ACCOUNTING_JOURNAL_ENTRY_LIMIT) : ACCOUNTING_JOURNAL_ENTRY_LIMIT,
        entryOffset: Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0,
      });
      return res.json(aggregate);
    } catch (e) {
      next(e);
    }
  },
);

router.get(
  '/aggregates/income-invoice-payment-case',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = req.context as RequestContext;
      const orgId = getRequiredOrgId(req);
      const incomeDocumentId = String(req.query.income_document_id ?? '').trim();
      const aggregate = await buildIncomeInvoicePaymentCaseAggregate(ctx, orgId, incomeDocumentId);
      return res.json(aggregate);
    } catch (e) {
      next(e);
    }
  },
);

/** INV-3A — open A/R list for active Income issuer scope (AB financial truth). */
router.get(
  '/aggregates/accounts-receivable',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = req.context as RequestContext;
      getRequiredOrgId(req);
      const aggregate = await buildAccountsReceivableAggregate({
        ctx,
        query: req.query as Record<string, unknown>,
      });
      return res.json(aggregate);
    } catch (e) {
      next(e);
    }
  },
);

/** INV-3D — office portfolio A/R across all represented clients (complete SQL rollups). */
router.get(
  '/aggregates/accounts-receivable-portfolio',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = req.context as RequestContext;
      getRequiredOrgId(req);
      const aggregate = await buildAccountsReceivablePortfolioAggregate({
        ctx,
        query: req.query as Record<string, unknown>,
      });
      return res.json(aggregate);
    } catch (e) {
      next(e);
    }
  },
);

router.post('/commands', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ctx = req.context as RequestContext;
    const orgId = getRequiredOrgId(req);
    const body = (req.body ?? {}) as { type?: string; payload?: Record<string, unknown> };
    const type = String(body.type ?? '').trim();
    const allowedCommands = [
      ACCOUNTING_BASE_COMMAND_RECORD_AND_ALLOCATE_INCOME_PAYMENT,
      ACCOUNTING_BASE_COMMAND_REVERSE_INCOME_PAYMENT_ALLOCATION,
    ] as const;
    if (!(allowedCommands as readonly string[]).includes(type)) {
      return res.status(400).json({
        error: {
          code: 'unsupported_command',
          message: `Supported commands: ${allowedCommands.join(', ')}`,
        },
      });
    }
    // P11.5.1 — canonical critical command lifecycle (allocate/reverse only).
    const correlation_id =
      ctx.correlationId ?? getRequestCorrelationId(req) ?? resolveCorrelationId(null);
    const payload = (body.payload ?? {}) as Record<string, unknown>;
    const incomeDocumentId =
      typeof payload.income_document_id === 'string' ? payload.income_document_id : null;
    const out = await withCriticalCommandObs(
      {
        enabled: CRITICAL_ACCOUNTING_BASE_COMMANDS.has(type),
        correlation_id,
        module: 'accounting-base',
        command: type,
        organization_id: orgId,
        income_document_id: incomeDocumentId,
        entity_type: incomeDocumentId ? 'income_document' : undefined,
        entity_id: incomeDocumentId,
      },
      () => executeAccountingBaseCommand(ctx, orgId, body),
      (result) => ({
        income_document_id:
          result && typeof result === 'object' && 'income_document_id' in result
            ? ((result as { income_document_id?: string | null }).income_document_id ??
              incomeDocumentId)
            : incomeDocumentId,
      }),
    );
    return res.json(out);
  } catch (e) {
    next(e);
  }
});

export const accountingBaseRoutes = Router();
accountingBaseRoutes.use(authMiddleware, requireOrg, router);
