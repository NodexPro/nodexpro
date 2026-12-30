import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireOrg } from '../../middleware/requireOrg.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { serviceUnavailable } from '../../shared/errors.js';
import { getDriveCatalogAggregate } from './drive-catalog.service.js';
import { getDriveDocumentBytes } from './drive-content.service.js';
import { driveInstallerAvailable, loadDriveInstallerZip } from './drive-installer.service.js';
import { buildDriveChrome, driveChromeLocale, isDrivePlatformEnabled } from './drive-session.pure.js';

function assertDriveEnabled(): void {
  if (!isDrivePlatformEnabled(process.env.NODEXPRO_DRIVE_DISABLED)) {
    throw serviceUnavailable('NodexPro Drive is temporarily unavailable', 'DRIVE_DISABLED');
  }
}

const router = Router();

router.get(
  '/:id/aggregates/drive',
  authMiddleware,
  requireOrg,
  requirePermission('documents:read'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) {
        return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      }
      assertDriveEnabled();
      const since = typeof req.query.since === 'string' ? req.query.since : null;
      const catalog = await getDriveCatalogAggregate(req.context!, req.params.id, since);
      const chrome = buildDriveChrome({
        visible: true,
        locale: driveChromeLocale(req.context!.user.uiLanguage),
        installerAvailable: driveInstallerAvailable(),
        enabled: true,
      });
      return res.json({
        drive: chrome,
        ...catalog,
      });
    } catch (e) {
      next(e);
    }
  },
);

router.get(
  '/:id/drive/installer',
  authMiddleware,
  requireOrg,
  requirePermission('documents:read'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) {
        return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      }
      assertDriveEnabled();
      const zip = await loadDriveInstallerZip();
      if (!zip) return res.status(404).json({ code: 'NOT_FOUND', message: 'Drive installer is not available' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${zip.file_name}"`);
      res.setHeader('Content-Length', String(zip.bytes.length));
      return res.status(200).end(Buffer.from(zip.bytes));
    } catch (e) {
      next(e);
    }
  },
);

router.get(
  '/:id/drive/documents/:documentId/content',
  authMiddleware,
  requireOrg,
  requirePermission('documents:read'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.context!.organizationId) {
        return res.status(403).json({ code: 'FORBIDDEN', message: 'Organization context required' });
      }
      assertDriveEnabled();
      const file = await getDriveDocumentBytes(req.context!, req.params.id, req.params.documentId);
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader('Content-Disposition', `attachment; filename="${file.file_name.replaceAll('"', '')}"`);
      res.setHeader('Content-Length', String(file.byte_size));
      return res.status(200).end(file.bytes);
    } catch (e) {
      next(e);
    }
  },
);

export { router as driveRoutes };
