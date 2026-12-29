import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { authRoutes } from './domains/auth/auth.routes.js';
import { organizationsRoutes } from './domains/organizations/organizations.routes.js';
import { membershipsRoutes } from './domains/memberships/memberships.routes.js';
import { rolesRoutes } from './domains/roles/roles.routes.js';
import { modulesRoutes } from './domains/modules/modules.routes.js';
import { exampleModuleRouter } from './domains/modules/example-module.routes.js';
import { registerExampleModuleHook } from './domains/modules/init-hooks.js';
import { subscriptionsRoutes } from './domains/subscriptions/subscriptions.routes.js';
import { auditRoutes } from './domains/audit/audit.routes.js';
import { trialRoutes } from './domains/trial/trial.routes.js';
import { organizationSettingsRoutes } from './domains/organization-settings/organization-settings.routes.js';
import { clientsRoutes } from './domains/clients/clients.routes.js';
import { documentProcessingInternalRoutes, documentsRoutes } from './domains/documents/documents.routes.js';
import { dashboardRoutes } from './domains/dashboard/dashboard.routes.js';
import { config } from './config.js';
import { AppError } from './shared/errors.js';
import {
  looksLikePostgresErrorMessage,
  publicErrorDetails,
  publicSafeErrorMessage,
} from './shared/supabase-errors.js';
import { refreshPrivilegedMfaGate } from './domains/auth/privileged-mfa.service.js';
import {
  ENCRYPTION_NOT_CONFIGURED_CODE,
  getClientDataEncryptionEnvDiagnostic,
} from './shared/field-encryption.js';
import {
  DEFAULT_LEGAL_IDENTITY_HASH_SALT,
  isUnsafeDefaultSecret,
} from './shared/sensitive-logging.pure.js';
import { clientOperationsModuleRouter } from './domains/client-operations/client-operations.routes.js';
import { officeVaultRoutes } from './domains/office-vault/office-vault.routes.js';
import { ownerCountryPackRoutes } from './routes/owner-country-pack.routes.js';
import { backupEngineAgentRoutes } from './domains/owner-backup-recovery/backup-engine.agent.routes.js';
import { ownerPasswordRecoveryRoutes } from './routes/owner-password-recovery.routes.js';
import { docflowRoutes } from './routes/docflow.routes.js';
import { workEngineRoutes } from './domains/work-engine/work-engine.routes.js';
import { incomeRoutes } from './domains/income/income.routes.js';
import { accountingBaseRoutes } from './domains/accounting-base/accounting-base.routes.js';
import { publicCatalogRoutes } from './domains/public-catalog/public-catalog.routes.js';
import { clientSecureIntakePublicRoutes } from './domains/client-operations/client-secure-document-intake.routes.js';
import { clientSecureScannerRoutes } from './domains/client-operations/client-secure-scanner.routes.js';
import { paymentOfficeRoutes, paymentWebhookRoutes } from './domains/payments/payment.routes.js';
import { billingRoutes } from './domains/billing/billing.routes.js';
import {
  logNodexproApiBoot,
  resolveApiDeployMarker,
} from './domains/income/income-issue-diagnostic.js';
import {
  ensureDefaultPuppeteerCacheDir,
  logPdfEngineStartupProbe,
} from './domains/income/income-document-pdf-browser.service.js';
import { publicLivenessResponse, publicReadinessResponse } from './shared/public-health.pure.js';
import { runBoundedReadinessProbe } from './shared/resilience-circuit.service.js';
import {
  authSessionRequestDeadlineMiddleware,
  mapResilienceError,
  resilienceBulkheadMiddleware,
  retryAfterSecondsFromAppError,
} from './middleware/resilience-http.js';
import { startIndependentDiagnostics } from './shared/independent-diagnostics.service.js';
import { correlationMiddleware, getRequestCorrelationId } from './middleware/correlation.js';
import { requestTimingMiddleware, runWithoutDataPlaneCircuit } from './shared/request-timing.js';
import {
  configurePerformanceObservability,
  setAvailabilityPingLoader,
  setDiskIoFactsLoader,
  setRuntimeFactsLoader,
  startPerformanceObservabilityRuntime,
} from './shared/performance-observability.js';
import { loadDiskIoFacts, loadRuntimeFacts } from './shared/performance-disk-io.read.js';
import { pingDatabase } from './domains/owner-system-health/owner-system-health.shared-read.js';
import { supabaseAdmin } from './db/client.js';
import { ensureDbIpLiteDatabase, writeDbIpLiteProvisioningReadme } from './shared/geoip-dbip.service.js';
import { securityContainmentMiddleware } from './shared/security-containment.service.js';
import { recordSecurityEvent, securitySubjectKey } from './shared/security-event.service.js';
import { securityActionForStatus } from './shared/security-event.pure.js';
import { apiSecurityMiddleware } from './middleware/api-security.js';
import { legacyHttpObserveMiddleware } from './middleware/legacy-http-observe.js';
import { startLegacyHttpObservationRetentionScheduler } from './shared/legacy-http-observe.service.js';
import { startDocumentUploadSessionSweeper } from './domains/documents/document-direct-upload.service.js';
import { startDocumentProcessingWorker } from './domains/documents/document-processing.worker.js';
import { startClientSecureIntakeScanWorker } from './domains/client-operations/client-secure-document-intake.scan-worker.js';
import { UPLOAD_JSON_MAX_BYTES } from './shared/api-security.pure.js';
import { isPrivateOrReservedIp } from './shared/request-source.pure.js';
import { isCloudflareIp, isVercelIp } from './shared/trusted-proxy.pure.js';

ensureDefaultPuppeteerCacheDir();
registerExampleModuleHook();

const app = express();
app.set('trust proxy', (ip: string) => isPrivateOrReservedIp(ip) || isCloudflareIp(ip) || isVercelIp(ip));
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    strictTransportSecurity: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: false,
    },
  }),
);
app.use(correlationMiddleware);
// Measurement only: `Server-Timing` response header (API time + Supabase call count/avg/max). No behavior.
app.use(requestTimingMiddleware);
app.use(authSessionRequestDeadlineMiddleware);
// Privacy-safe usage counters for seven legacy PATCH/PUT routes. Does not authorize or mutate.
app.use(legacyHttpObserveMiddleware());
app.use(securityContainmentMiddleware());
app.use(apiSecurityMiddleware());
const corsAllowedOriginsRaw = process.env.CORS_ALLOWED_ORIGINS ?? '';
/** Each configured origin plus its www ↔ apex twin (same scheme/port) to avoid prod footguns. */
function expandCorsOriginsWithWwwVariants(origins: string[]): string[] {
  const set = new Set(origins);
  for (const o of origins) {
    try {
      const url = new URL(o);
      const host = url.hostname.toLowerCase();
      if (host === 'localhost' || host.startsWith('localhost.') || host === '127.0.0.1') continue;
      if (host.startsWith('www.')) {
        const bare = host.slice(4);
        if (bare) {
          const u = new URL(o);
          u.hostname = bare;
          set.add(u.origin);
        }
      } else {
        const u = new URL(o);
        u.hostname = `www.${host}`;
        set.add(u.origin);
      }
    } catch {
      /* ignore malformed entries */
    }
  }
  return [...set];
}
const corsAllowedOrigins = expandCorsOriginsWithWwwVariants(
  corsAllowedOriginsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
const corsAllowCredentials =
  String(process.env.CORS_ALLOW_CREDENTIALS ?? '')
    .trim()
    .toLowerCase() === 'true';

const localDevOriginAllowlist = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
];

const isLocalDevOrigin = (origin: string) =>
  localDevOriginAllowlist.includes(origin) || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:');
const isAllowedOrigin = (origin: string) => (corsAllowedOrigins.length ? corsAllowedOrigins.includes(origin) : isLocalDevOrigin(origin));
configurePerformanceObservability({
  enabled: config.performanceObservabilityEnabled,
  sampleRate: config.performanceTraceSampleRate,
});
setDiskIoFactsLoader(loadDiskIoFacts);
setRuntimeFactsLoader(loadRuntimeFacts);
setAvailabilityPingLoader(pingDatabase);

const corsOptions: cors.CorsOptions = {
  credentials: corsAllowCredentials,
  exposedHeaders: ['Server-Timing', 'X-Correlation-Id', 'Retry-After'],
  origin: (origin, cb) => {
    // Non-browser requests have no Origin header.
    if (!origin) return cb(null, true);
    if (isAllowedOrigin(origin)) return cb(null, true);
    return cb(null, false);
  },
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use('/api/v1/payments/webhooks', express.raw({ type: '*/*', limit: '256kb' }), paymentWebhookRoutes);
app.use(express.json({ limit: UPLOAD_JSON_MAX_BYTES }));

app.get('/api/v1/health', (_req, res) => {
  // Liveness: process up. Must not touch PostgreSQL. Render uses this path.
  const { status, body } = publicLivenessResponse();
  res.status(status).json(body);
});

app.get('/api/v1/live', (_req, res) => {
  const { status, body } = publicLivenessResponse();
  res.status(status).json(body);
});

app.get('/api/v1/ready', async (_req, res) => {
  // Readiness: bounded PostgreSQL probe. Scheduler must use this, not liveness.
  // Holds the half-open circuit probe so monitoring cannot record CircuitOpenError as a new DB failure.
  const ready = await runBoundedReadinessProbe(async () => {
    return runWithoutDataPlaneCircuit(async () => {
      const { error } = await supabaseAdmin
        .from('organizations')
        .select('id', { head: true, count: 'exact' })
        .limit(1);
      return !error;
    });
  });
  const { status, body } = publicReadinessResponse(ready);
  res.status(status).json(body);
});

app.use(resilienceBulkheadMiddleware);

app.use('/api/v1/public', publicCatalogRoutes);
app.use('/api/v1/public/client-secure-intake', clientSecureIntakePublicRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/organizations', organizationsRoutes);
app.use('/api/v1/organizations', membershipsRoutes);
app.use('/api/v1/organizations', rolesRoutes);
app.use('/api/v1/organizations', subscriptionsRoutes);
app.use('/api/v1/organizations', auditRoutes);
app.use('/api/v1/organizations', trialRoutes);
app.use('/api/v1/organizations', organizationSettingsRoutes);
app.use('/api/v1/organizations', billingRoutes);
app.use('/api/v1/organizations', paymentOfficeRoutes);
app.use('/api/v1/organizations', clientsRoutes);
app.use('/api/v1/organizations', documentsRoutes);
app.use('/api/v1/documents', documentProcessingInternalRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/modules', modulesRoutes);
app.use('/api/v1/m/example', exampleModuleRouter);
app.use('/api/v1/m/client-operations', clientOperationsModuleRouter);
app.use('/api/v1/m/office-vault', officeVaultRoutes);
app.use('/api/v1/owner/password-recovery', ownerPasswordRecoveryRoutes);
app.use('/api/v1/owner', ownerCountryPackRoutes);
app.use('/api/v1/internal/backup-engine', backupEngineAgentRoutes);
app.use('/api/v1/internal/scanner', clientSecureScannerRoutes);
app.use('/api/v1/docflow', docflowRoutes);
app.use('/api/v1/work-engine', workEngineRoutes);
app.use('/api/v1/income', incomeRoutes);
app.use('/api/v1/accounting-base', accountingBaseRoutes);

app.use(async (err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const correlation_id = getRequestCorrelationId(req);
  const resilienceError = mapResilienceError(err, req);
  if (resilienceError) err = resilienceError;
  if (err instanceof AppError) {
    const securityAction = securityActionForStatus(err.statusCode, err.code);
    if (securityAction) {
      await recordSecurityEvent({
        action: securityAction,
        dedupeKey: securitySubjectKey(`${securityAction}:${req.method}:${req.path}:${req.ip ?? 'unknown'}:${req.context?.user?.id ?? 'anonymous'}`),
        actorUserId: req.context?.user?.id ?? null,
        actorEmail: req.context?.user?.email ?? null,
        organizationId: req.context?.organizationId ?? null,
        correlationId: correlation_id,
        sourceIp: req.trustedClientIp ?? (typeof req.ip === 'string' ? req.ip : null),
        payload: {
          http_status: err.statusCode,
          code: err.code ?? null,
          path_kind: req.path.startsWith('/api/v1/owner') ? 'owner' : req.path.startsWith('/api/v1/') ? 'api' : 'other',
          has_authorization: Boolean(req.headers.authorization),
        },
      });
      if (securityAction === 'security.unauthorized' && req.headers.authorization) {
        await recordSecurityEvent({
          action: 'security.token_abuse',
          dedupeKey: securitySubjectKey(`token-abuse:${req.trustedClientIp ?? req.ip ?? 'unknown'}`),
          actorUserId: req.context?.user?.id ?? null,
          organizationId: req.context?.organizationId ?? null,
          correlationId: correlation_id,
          sourceIp: req.trustedClientIp ?? (typeof req.ip === 'string' ? req.ip : null),
          payload: { http_status: err.statusCode, code: err.code ?? null },
        });
      }
    }
    if (err.code === ENCRYPTION_NOT_CONFIGURED_CODE) {
      console.error(
        '[api] CLIENT_DATA_ENCRYPTION_KEY missing or invalid — set 32-byte key as base64 in apps/api/.env',
        { correlation_id },
      );
    }
    const publicMessage = publicSafeErrorMessage(err.message);
    if (publicMessage !== err.message) {
      console.error('[api][DB_ERROR_SANITIZED]', {
        correlation_id,
        code: err.code ?? null,
        message: err.message,
        details: err.details ?? null,
        path: req.path,
      });
    }
    const retryAfter = retryAfterSecondsFromAppError(err);
    if (retryAfter > 0) res.setHeader('Retry-After', String(retryAfter));
    return res.status(err.statusCode).json({
      code: err.code ?? 'ERROR',
      message: publicMessage,
      correlation_id,
      ...(publicErrorDetails(err.details) ?? {}),
    });
  }
  console.error('[api][INTERNAL_ERROR]', { correlation_id, error: err });
  const raw = err instanceof Error && err.message ? err.message : 'Internal server error';
  if (looksLikePostgresErrorMessage(raw)) {
    console.error('[api][DB_ERROR_SANITIZED]', { correlation_id, message: raw, path: req.path });
    return res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: publicSafeErrorMessage(raw),
      correlation_id,
    });
  }
  // In development, surface Error.message so local debugging is not blind to non-AppError throws.
  const exposeDetails = config.nodeEnv !== 'production';
  const message = exposeDetails ? raw : 'Internal server error';
  return res.status(500).json({ code: 'INTERNAL_ERROR', message, correlation_id });
});

app.listen(config.port, () => {
  console.log(`API listening on port ${config.port}`);
  void refreshPrivilegedMfaGate();
  logNodexproApiBoot();
  const enc = getClientDataEncryptionEnvDiagnostic();
  const len =
    enc.decoded_length_bytes === null ? 'n/a' : String(enc.decoded_length_bytes);
  console.log(
    `[api] CLIENT_DATA_ENCRYPTION_KEY: env_set=${enc.env_set ? 'yes' : 'no'}, decoded_bytes=${len}, aes256_ok=${enc.valid_for_aes256 ? 'yes' : 'no'}`
  );
  if (config.nodeEnv === 'production') {
    if (isUnsafeDefaultSecret(config.legalIdentityHashSalt, DEFAULT_LEGAL_IDENTITY_HASH_SALT)) {
      console.error(
        '[api] LEGAL_IDENTITY_HASH_SALT is unset or still the development default. Set a unique production value. Do not rotate an in-use salt without a planned hash migration.',
      );
    }
    if (!config.internalCronSecret) {
      console.error('[api] INTERNAL_CRON_SECRET is unset — internal schedulers fail closed.');
    }
  }
  void logPdfEngineStartupProbe();
  void writeDbIpLiteProvisioningReadme()
    .then(() => ensureDbIpLiteDatabase(false))
    .catch(() => {
      console.error('[api] DB-IP Lite provisioning failed; security GeoIP enrichment will fall back to Unknown.');
    });
  console.info(
    JSON.stringify({
      event: 'api.boot',
      deploy_marker: resolveApiDeployMarker(),
    }),
  );
  startLegacyHttpObservationRetentionScheduler();
  startPerformanceObservabilityRuntime();
  startIndependentDiagnostics(pingDatabase);
  startDocumentUploadSessionSweeper();
  startDocumentProcessingWorker('embedded');
  startClientSecureIntakeScanWorker();
});
