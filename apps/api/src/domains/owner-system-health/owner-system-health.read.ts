/**
 * Platform owner — system center aggregate loader (read only).
 */

import type { SystemHealthSourceNote } from './owner-system-health.pure.js';
import { loadCustomerHealthRows } from './owner-system-health.customer-health.read.js';
import {
  buildSchedulerSourceNote,
  loadPlatformHealthRows,
} from './owner-system-health.platform-health.read.js';
import { refreshDatabaseAvailability } from '../../shared/performance-observability.js';
import { loadSharedFailureFacts, pingDatabase } from './owner-system-health.shared-read.js';
import { getLastIndependentDiagnosticSample } from '../../shared/independent-diagnostics.service.js';

export async function loadOwnerSystemHealthData(lastCheckedAt: string) {
  const sourceNotes: SystemHealthSourceNote[] = [
    {
      source_key: 'database_ping',
      status: 'included',
      reason: 'Database ping included in platform health.',
    },
    buildSchedulerSourceNote(true),
    {
      source_key: 'customer_health',
      status: 'partial',
      reason: `Customer health scan is bounded to organization issue candidates.`,
    },
    {
      source_key: 'billing_email',
      status: 'included',
      reason: 'Billing email uses organization owner email when separate billing email is unavailable.',
    },
    {
      source_key: 'delivery_attempts',
      status: 'included',
      reason: 'Failed delivery_attempts grouped platform-wide and per organization.',
    },
    {
      source_key: 'income_pdf',
      status: 'included',
      reason: 'income_documents with pdf_render_status=failed.',
    },
    {
      source_key: 'work_events',
      status: 'included',
      reason: 'work_events with processing_status=failed.',
    },
    {
      source_key: 'unsupported_event_versions',
      status: 'included',
      reason: 'Derived from persisted work_events.processing_error when unsupported schema version is recorded.',
    },
    {
      source_key: 'owner_email_provider_configs',
      status: 'included',
      reason: 'SMTP disconnected detected from owner_email_provider_configs.is_configured.',
    },
    {
      source_key: 'document_scanner',
      status: 'included',
      reason: 'nx_document_scanner heartbeat plus scanning queue depth from intake uploads. Heartbeat is not a clean verdict.',
    },
  ];

  const pingP = (async () => {
    const cachedPing = await refreshDatabaseAvailability(false);
    return cachedPing ? { ok: cachedPing.ok } : pingDatabase();
  })();
  const sharedP = loadSharedFailureFacts();
  const [{ rows: platformHealthRows, legacyRows }, customerHealthRows] = await Promise.all([
    loadPlatformHealthRows(lastCheckedAt, pingP, sharedP, getLastIndependentDiagnosticSample()),
    loadCustomerHealthRows(sharedP),
  ]);

  return {
    platformHealthRows,
    customerHealthRows,
    legacyRows,
    sourceNotes,
  };
}
