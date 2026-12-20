import { Router, type Request } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireOrg } from '../../middleware/requireOrg.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireOfficeAdministration } from '../../middleware/requireOfficeAdministration.js';
import { config } from '../../config.js';
import { forbidden } from '../../shared/errors.js';
import * as documentsService from './documents.service.js';
import { processDocumentUploadJobs } from './document-processing.worker.js';
import { processClientSecureIntakeScanJobs } from '../client-operations/client-secure-document-intake.scan-worker.js';
import { previewOrApplyOfficeStorageUsageBackfill } from './document-storage-ledger.service.js';
import * as documentVersionsService from './document-versions.service.js';
import * as documentUploadService from './document-upload.service.js';
import * as documentLinksService from './document-links.service.js';
import * as documentCardService from './document-card.service.js';
import * as documentsCommands from './documents-commands.service.js';
import { getSmartArchiveAggregate } from './smart-archive.service.js';
import { processSmartArchiveJobs, runSmartArchiveIndexCommand } from './smart-archive-index.service.js';
import { rateLimit } from '../../middleware/rate-limit.js';

const router = Router();

router.get('/:id/documents', authMiddleware, requireOrg, requireOfficeAdministration, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const includeArchived = req.query.includeArchived === 'true';
    const documentType = req.query.documentType as string | undefined;
    const primaryClientId = req.query.primaryClientId as string | undefined;
    const linkedToClientId = req.query.linkedToClientId as string | undefined;
    const list = await documentsService.listDocuments(req.context!, req.params.id, { includeArchived, documentType, primaryClientId, linkedToClientId });
    return res.json(list);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/documents/upload', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const result = await documentUploadService.uploadDocument(req.context!, req.params.id, req.body);
    return res.status(201).json(result);
  } catch (e) {
    next(e);
  }
});

router.post(
  '/:id/documents/commands/begin_document_direct_upload',
  authMiddleware,
  requireOrg,
  requirePermission('documents:write'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      return res.status(201).json(await documentsCommands.executeBeginDocumentDirectUploadCommand(req.context!, req.params.id, req.body ?? {}));
    } catch (e) {
      next(e);
    }
  },
);

router.post(
  '/:id/documents/commands/complete_document_direct_upload',
  authMiddleware,
  requireOrg,
  requirePermission('documents:write'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      return res.json(await documentsCommands.executeCompleteDocumentDirectUploadCommand(req.context!, req.params.id, req.body ?? {}));
    } catch (e) {
      next(e);
    }
  },
);

router.post(
  '/:id/documents/commands/requeue_dead_document_upload',
  authMiddleware,
  requireOrg,
  requirePermission('documents:write'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      return res.json(await documentsCommands.executeRequeueDeadDocumentUploadCommand(req.context!, req.params.id, req.body ?? {}));
    } catch (e) {
      next(e);
    }
  },
);

router.get(
  '/:id/documents/smart-archive',
  authMiddleware,
  requireOrg,
  requirePermission('documents:read', 'clients:read'),
  rateLimit({
    windowMs: 60_000,
    max: 40,
    keyGenerator: (req) => `${req.context?.user.id ?? req.ip}:${req.params.id}`,
    message: 'Too many search requests. Please try again later.',
    code: 'TOO_MANY_REQUESTS',
  }),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) {
        return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      }
      return res.json(await getSmartArchiveAggregate(req.context!, req.params.id, req.query as Record<string, unknown>));
    } catch (e) {
      next(e);
    }
  },
);

router.get('/:id/documents/:documentId', authMiddleware, requireOrg, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const full = req.query.full === 'true';
    if (full) {
      const data = await documentCardService.getDocumentCardData(req.context!, req.params.id, req.params.documentId);
      return res.json(data);
    }
    const doc = await documentsService.getDocumentById(req.context!, req.params.id, req.params.documentId);
    return res.json(doc);
  } catch (e) {
    next(e);
  }
});

router.patch('/:id/documents/:documentId', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const doc = await documentsService.updateDocument(req.context!, req.params.id, req.params.documentId, req.body);
    return res.json(doc);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/documents/:documentId/commands/update_document', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    return res.json(await documentsCommands.executeUpdateDocumentCommand(req.context!, req.params.id, req.params.documentId, req.body ?? {}));
  } catch (e) {
    next(e);
  }
});

router.post(
  '/:id/documents/:documentId/commands/restore_document_version',
  authMiddleware,
  requireOrg,
  requirePermission('documents:write'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      return res.json(
        await documentsCommands.executeRestoreDocumentVersionCommand(
          req.context!,
          req.params.id,
          req.params.documentId,
          req.body ?? {},
        ),
      );
    } catch (e) {
      next(e);
    }
  },
);

router.post('/:id/documents/:documentId/archive', authMiddleware, requireOrg, requirePermission('documents:archive'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const doc = await documentsService.archiveDocument(req.context!, req.params.id, req.params.documentId);
    return res.json(doc);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/documents/:documentId/versions', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const version = await documentUploadService.uploadNewVersion(req.context!, req.params.id, req.params.documentId, req.body);
    return res.status(201).json(version);
  } catch (e) {
    next(e);
  }
});

router.get('/:id/documents/:documentId/versions', authMiddleware, requireOrg, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const list = await documentVersionsService.listVersions(req.context!, req.params.id, req.params.documentId);
    return res.json(list);
  } catch (e) {
    next(e);
  }
});

router.get('/:id/documents/:documentId/open', authMiddleware, requireOrg, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const versionId = req.query.versionId as string | undefined;
    const { url } = await documentVersionsService.getDocumentOpenUrl(req.context!, req.params.id, req.params.documentId, versionId);
    return res.json({ url });
  } catch (e) {
    next(e);
  }
});

router.get('/:id/documents/:documentId/links', authMiddleware, requireOrg, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const list = await documentLinksService.listLinks(req.context!, req.params.id, req.params.documentId);
    return res.json(list);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/documents/:documentId/links', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const link = await documentLinksService.addLink(req.context!, req.params.id, req.params.documentId, req.body);
    return res.status(201).json(link);
  } catch (e) {
    next(e);
  }
});

router.delete('/:id/documents/:documentId/links/:linkId', authMiddleware, requireOrg, requirePermission('documents:write'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    await documentLinksService.removeLink(req.context!, req.params.id, req.params.documentId, req.params.linkId);
    return res.status(204).send();
  } catch (e) {
    next(e);
  }
});

router.get('/:id/documents/:documentId/activity', authMiddleware, requireOrg, requirePermission('documents:read'), async (req, res, next) => {
  try {
    if (req.params.id !== req.context!.organizationId) return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
    const list = await documentsService.getDocumentActivity(req.context!, req.params.id, req.params.documentId);
    return res.json(list);
  } catch (e) {
    next(e);
  }
});

export const documentsRoutes = router;

const internal = Router();
function assertInternalCronSecret(req: Request): void {
  const secret = String(req.headers['x-internal-cron-secret'] ?? '').trim();
  if (!config.internalCronSecret || !secret || secret !== config.internalCronSecret) {
    throw forbidden('Invalid internal cron secret');
  }
}

internal.post('/internal/processing/run', async (req, res, next) => {
  try {
    assertInternalCronSecret(req);
    const upload = await processDocumentUploadJobs();
    const archive = await processSmartArchiveJobs();
    const intake_scan = await processClientSecureIntakeScanJobs();
    return res.json({ ok: true, ...upload, smart_archive: archive, intake_scan });
  } catch (e) {
    next(e);
  }
});
internal.post('/internal/storage-backfill', async (req, res, next) => {
  try {
    assertInternalCronSecret(req);
    const apply = (req.body as { apply?: unknown } | undefined)?.apply === true;
    return res.json({ ok: true, ...(await previewOrApplyOfficeStorageUsageBackfill(apply)) });
  } catch (e) {
    next(e);
  }
});
internal.post('/internal/smart-archive-index', async (req, res, next) => {
  try {
    assertInternalCronSecret(req);
    const body = (req.body ?? {}) as { organization_id?: unknown; apply?: unknown; kind?: unknown };
    const kind = body.kind === 'reproject' || body.kind === 'extract' ? body.kind : 'both';
    return res.json({
      ok: true,
      ...(await runSmartArchiveIndexCommand({
        organizationId: String(body.organization_id ?? ''),
        apply: body.apply === true,
        kind,
      })),
    });
  } catch (e) {
    next(e);
  }
});
export const documentProcessingInternalRoutes = internal;
