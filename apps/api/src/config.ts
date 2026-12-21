const nodeEnv = process.env.NODE_ENV ?? 'development';

export const config = {
  port: parseInt(process.env.PORT ?? '4000', 10),
  supabaseUrl: process.env.SUPABASE_URL!,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY!,
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
  nodeEnv,
  internalCronSecret: process.env.INTERNAL_CRON_SECRET?.trim() || null,
  // Keep this fallback so existing trial hashes stay matchable. Production must set
  // LEGAL_IDENTITY_HASH_SALT; do not rotate it here (would orphan stored hashes).
  legalIdentityHashSalt: process.env.LEGAL_IDENTITY_HASH_SALT ?? 'dev-salt-change-in-production',
  securityAlertWebhookUrl: process.env.SECURITY_ALERT_WEBHOOK_URL?.trim() || null,
  // Phase 5 containment enforcement. Exact "true" only. Absent/invalid defaults to disabled.
  securityContainmentEnabled: String(process.env.SECURITY_CONTAINMENT_ENABLED ?? '').trim().toLowerCase() === 'true',
  cloudflareOriginProtection: String(process.env.CLOUDFLARE_ORIGIN_PROTECTION ?? '').trim().toLowerCase() === 'true',
  cloudflareOriginPullSecret: process.env.CLOUDFLARE_ORIGIN_PULL_SECRET?.trim() || null,
  edgeProtectionVerified: String(process.env.EDGE_PROTECTION_VERIFIED ?? '').trim().toLowerCase() === 'true',
  // Privacy-safe counters for seven legacy PATCH/PUT routes. Set "false" to disable writes.
  legacyHttpObserveEnabled: String(process.env.LEGACY_HTTP_OBSERVE ?? 'true').trim().toLowerCase() !== 'false',
  // Technical performance histograms in API RAM. Default on. Set "false" to disable sampling.
  performanceObservabilityEnabled:
    String(process.env.PERFORMANCE_OBSERVABILITY ?? 'true').trim().toLowerCase() !== 'false',
  performanceTraceSampleRate: Number(process.env.PERFORMANCE_TRACE_SAMPLE_RATE ?? '0.05'),
  documentScanner: {
    clamdHost: process.env.CLAMD_HOST?.trim() || null,
    clamdSocket: process.env.CLAMD_SOCKET?.trim() || null,
    clamdPort: Number.parseInt(process.env.CLAMD_PORT ?? '3310', 10),
    httpUrl: process.env.DOCUMENT_SCAN_URL?.trim() || null,
    timeoutMs: Number.parseInt(process.env.DOCUMENT_SCAN_TIMEOUT_MS ?? '8000', 10),
  },
  scannerWorkerToken: process.env.SCANNER_WORKER_TOKEN?.trim() || null,
  // Exact "true" only. Direct-to-storage stays off until Storage + scanner lifecycle is confirmed.
  documentDirectUploadEnabled: String(process.env.DOCUMENT_DIRECT_UPLOAD_ENABLED ?? '').trim().toLowerCase() === 'true',
  // Exact "true" only. Secure client document intake stays closed until scanner + Storage are confirmed.
  clientSecureDocumentIntakeEnabled:
    String(process.env.CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED ?? '').trim().toLowerCase() === 'true',
  // Explicit org UUID only. Server-side content-review intake without ClamAV. Not a public switch.
  clientSecureIntakeContentReviewOrgId: (() => {
    const value = String(process.env.CLIENT_SECURE_INTAKE_CONTENT_REVIEW_ORG_ID ?? '').trim().toLowerCase();
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
      ? value
      : null;
  })(),
  documentProcessingWorkerMode: (() => {
    const value = String(process.env.DOCUMENT_PROCESSING_WORKER_MODE ?? 'embedded').trim().toLowerCase();
    if (value === 'standalone' || value === 'disabled') return value;
    return 'embedded';
  })() as 'embedded' | 'standalone' | 'disabled',
  documentStorageBackfillEnabled: String(process.env.DOCUMENT_STORAGE_BACKFILL_ENABLED ?? '').trim().toLowerCase() === 'true',
  dbIpLite: {
    cityDbPath: process.env.DBIP_CITY_LITE_DB_PATH?.trim() || null,
    dataDir: process.env.DBIP_LITE_DATA_DIR?.trim() || '/tmp/nodexpro-dbip-lite',
    updateDays: Number.parseInt(process.env.DBIP_LITE_UPDATE_DAYS ?? '32', 10),
    downloadTimeoutMs: Number.parseInt(process.env.DBIP_LITE_DOWNLOAD_TIMEOUT_MS ?? '60000', 10),
  },
  platformOwner: {
    email: process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase() ?? null,
    phone: process.env.PLATFORM_OWNER_PHONE?.trim() ?? null,
    passwordHash: process.env.PLATFORM_OWNER_PASSWORD_HASH?.trim() ?? null,
    accessKeyHash: process.env.PLATFORM_OWNER_ACCESS_KEY_HASH?.trim() ?? null,
  },
} as const;

if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
}
