/**
 * Platform owner — system health aggregate service.
 */

import type { RequestContext } from '../../shared/context.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { buildOwnerPerformanceInfrastructureSlice } from '../../shared/performance-observability.js';
import { resolveApiDeployMarker } from '../income/income-issue-diagnostic.js';
import {
  getCachedPdfEngineCapability,
  hasCachedPdfEngineCapability,
  refreshPdfEngineCapability,
} from '../income/income-document-pdf-browser.service.js';
import {
  buildOwnerSystemHealthAggregate as shapeOwnerSystemHealthAggregate,
  type CustomerHealthFilters,
} from './owner-system-health.pure.js';
import { loadOwnerSystemHealthData } from './owner-system-health.read.js';
import { getAvailabilityOwnerSnapshot } from '../../shared/independent-diagnostics.service.js';
import { PLATFORM_TOPOLOGY } from '../../shared/platform-topology.pure.js';

export async function buildOwnerSystemHealthAggregate(
  ctx: RequestContext,
  customerFilters?: Partial<CustomerHealthFilters> | null,
) {
  assertPlatformOwner(ctx);
  const lastCheckedAt = new Date().toISOString();
  const { platformHealthRows, customerHealthRows, legacyRows, sourceNotes } =
    await loadOwnerSystemHealthData(lastCheckedAt);
  const dbRow = platformHealthRows.find((row) => row.component_key === 'database');
  const db: 'ok' | 'unavailable' = dbRow?.status === 'critical' || !dbRow ? 'unavailable' : 'ok';
  // pdf_engine uses cached path existence only — never launches Chrome here.
  let pdf_engine: 'ok' | 'unavailable' = 'unavailable';
  try {
    const pdfCapability = hasCachedPdfEngineCapability()
      ? getCachedPdfEngineCapability()
      : await refreshPdfEngineCapability();
    pdf_engine = pdfCapability.pdf_engine;
  } catch {
    pdf_engine = 'unavailable';
  }
  return shapeOwnerSystemHealthAggregate({
    legacyRows,
    lastCheckedAt,
    sourceNotes,
    platformHealthRows,
    customerHealthRows,
    customerFilters,
    performanceInfrastructure: buildOwnerPerformanceInfrastructureSlice(new Date(lastCheckedAt)),
    runtimeDiagnostics: {
      deploy_marker: resolveApiDeployMarker(),
      db,
      pdf_engine,
      topology: PLATFORM_TOPOLOGY,
    },
    availabilityCards: getAvailabilityOwnerSnapshot().cards,
  });
}
