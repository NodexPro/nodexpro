/**
 * Platform owner — platform health component rows.
 */

import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS } from '../../shared/audit-events.js';
import {
  isDailyReconciliationDue,
  jerusalemCalendarParts,
  parseSchedulerCursor,
  SCHEDULER_DAILY_HOUR_JERUSALEM,
} from '../work-engine/work-engine.scheduler.pure.js';
import { PENDING_MAPPING_PROCESSING_OUTCOMES } from '../work-engine/work-engine.event-mapping.service.js';
import {
  buildSystemHealthRowId,
  emailFailureUsesTimeoutLabel,
  finiteSchedulerMetric,
  isCompletedSchedulerSuccess,
  parseSchedulerAuditPayload,
  pickSchedulerMetricPayload,
  platformHealthFromQueueFacts,
  platformHealthFromSchedulerFacts,
  resolveSystemHealthIssue,
  type PlatformHealthRow,
  type QueueHealthFacts,
  type SchedulerHealthFacts,
  type SystemHealthRow,
  type SystemHealthSourceNote,
} from './owner-system-health.pure.js';
import {
  loadSharedFailureFacts,
  pingDatabase,
  type SharedFailureFacts,
} from './owner-system-health.shared-read.js';
import {
  platformHealthFromIndependentProbe,
  type IndependentDiagnosticSample,
} from '../../shared/independent-diagnostics.pure.js';
import { loadScannerPlatformFacts } from '../client-operations/client-secure-scanner-heartbeat.read.js';
import { platformHealthFromScannerFacts } from '../client-operations/client-secure-document-intake.pure.js';

function componentRow(params: {
  component_key: string;
  component_label: string;
  status: PlatformHealthRow['status'];
  problem: string | null;
  recommendation: string | null;
  last_check_at: string;
  severity: PlatformHealthRow['severity'];
}): PlatformHealthRow {
  return {
    id: buildSystemHealthRowId(['platform_health', params.component_key]),
    component_key: params.component_key,
    component_label: params.component_label,
    status: params.status,
    problem: params.problem,
    recommendation: params.recommendation,
    last_check_at: params.last_check_at,
    severity: params.severity,
  };
}

export function buildSchedulerSourceNote(observed = false): SystemHealthSourceNote {
  return {
    source_key: 'scheduler',
    status: observed ? 'included' : 'not_included',
    reason: observed
      ? 'Work Engine scheduler audit_log and platform_job_leases.'
      : 'No persisted Work Engine scheduler run in audit_log yet.',
  };
}

async function countExact(
  table: string,
  apply: (query: any) => any,
): Promise<number | null> {
  const { count, error } = await apply(supabaseAdmin.from(table).select('id', { count: 'exact', head: true }));
  if (error || count == null) return null;
  return count;
}

export async function loadSchedulerHealthFacts(lastCheckedAt: string): Promise<SchedulerHealthFacts> {
  const empty: SchedulerHealthFacts = {
    observed: false,
    last_success_at: null,
    last_failure_at: null,
    next_expected_at: null,
    duration_ms: null,
    claimed: null,
    processed: null,
    succeeded: null,
    failed: null,
    no_op: null,
    missed_runs: null,
    pending: null,
    oldest_due_age_ms: null,
    last_check_at: lastCheckedAt,
  };
  const [{ data: runs, error: runErr }, { data: lease, error: leaseErr }] = await Promise.all([
    supabaseAdmin
      .from('audit_log')
      .select('created_at, payload_json')
      .eq('action', AUDIT_ACTIONS.WORK_ENGINE_SCHEDULER_RUN)
      .order('created_at', { ascending: false })
      .limit(20),
    supabaseAdmin
      .from('platform_job_leases')
      .select('last_cursor, updated_at')
      .eq('job_key', 'scheduler:work_engine')
      .maybeSingle(),
  ]);
  if (runErr || !Array.isArray(runs) || runs.length === 0) return empty;
  const latest = runs[0] as { created_at?: string; payload_json?: unknown };
  const payload = pickSchedulerMetricPayload(runs);
  const success = runs.find((row) =>
    isCompletedSchedulerSuccess(parseSchedulerAuditPayload((row as { payload_json?: unknown }).payload_json)),
  ) as { created_at?: string; payload_json?: unknown } | undefined;
  const failure = runs.find(
    (row) => parseSchedulerAuditPayload((row as { payload_json?: unknown }).payload_json).ok === false,
  ) as { created_at?: string } | undefined;
  const cursor = parseSchedulerCursor(
    leaseErr ? null : ((lease as { last_cursor?: string | null } | null)?.last_cursor ?? null),
  );
  const successPayload = success ? parseSchedulerAuditPayload(success.payload_json) : {};
  const lastDailyFromSuccess =
    successPayload.daily_reconciliation === true && success?.created_at
      ? jerusalemCalendarParts(new Date(success.created_at)).date
      : null;
  const lastDailyJerusalemDate = [cursor.last_daily_jerusalem_date, lastDailyFromSuccess]
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;
  const now = new Date();
  const missed = isDailyReconciliationDue({
    now,
    lastDailyJerusalemDate,
  });
  const { date, hour } = jerusalemCalendarParts(now);
  const nextExpected = missed
    ? `due now (daily ${String(SCHEDULER_DAILY_HOUR_JERUSALEM).padStart(2, '0')}:00 Asia/Jerusalem catch-up)`
    : hour < SCHEDULER_DAILY_HOUR_JERUSALEM
      ? `${date} ${String(SCHEDULER_DAILY_HOUR_JERUSALEM).padStart(2, '0')}:00 Asia/Jerusalem`
      : `next daily ${String(SCHEDULER_DAILY_HOUR_JERUSALEM).padStart(2, '0')}:00 Asia/Jerusalem`;
  return {
    observed: true,
    last_success_at: success?.created_at ?? null,
    last_failure_at: failure?.created_at ?? null,
    next_expected_at: nextExpected,
    duration_ms: finiteSchedulerMetric(payload.duration_ms),
    claimed: finiteSchedulerMetric(payload.claimed),
    processed: finiteSchedulerMetric(payload.processed),
    succeeded: finiteSchedulerMetric(payload.succeeded),
    failed: finiteSchedulerMetric(payload.failed),
    no_op: finiteSchedulerMetric(payload.no_op),
    missed_runs: missed,
    pending: finiteSchedulerMetric(payload.pending),
    oldest_due_age_ms: finiteSchedulerMetric(payload.oldest_due_age_ms),
    last_check_at: String(latest.created_at ?? lastCheckedAt),
  };
}

export async function loadQueueHealthFacts(lastCheckedAt: string): Promise<QueueHealthFacts> {
  const empty: QueueHealthFacts = {
    observed: false,
    depth: null,
    oldest_pending_at: null,
    failed_tasks: null,
    retry_backlog: null,
    saturation: null,
    last_check_at: lastCheckedAt,
  };
  const pendingOutcomes = [...PENDING_MAPPING_PROCESSING_OUTCOMES];
  const [retryBacklog, failedEvents, inFlight, oldest] = await Promise.all([
    countExact('work_events', (q) =>
      q.is('work_item_id', null).in('processing_outcome', pendingOutcomes),
    ),
    countExact('work_events', (q) => q.eq('processing_status', 'failed')),
    countExact('work_items', (q) => q.in('work_state', ['assigned', 'review_pending'])),
    supabaseAdmin
      .from('work_events')
      .select('received_at')
      .is('work_item_id', null)
      .in('processing_outcome', pendingOutcomes)
      .order('received_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  if (retryBacklog == null) return empty;
  const oldestAt = oldest.error
    ? null
    : String((oldest.data as { received_at?: string | null } | null)?.received_at ?? '').trim() || null;
  const saturation =
    inFlight == null ? `${retryBacklog} mapping retries` : `${inFlight} assigned / ${retryBacklog} mapping retries`;
  return {
    observed: true,
    depth: retryBacklog,
    oldest_pending_at: oldestAt,
    failed_tasks: failedEvents,
    retry_backlog: retryBacklog,
    saturation,
    last_check_at: lastCheckedAt,
  };
}

function overlayIndependentProbe(
  rows: PlatformHealthRow[],
  componentKey: string,
  componentLabel: string,
  probe: IndependentDiagnosticSample['scheduler'] | IndependentDiagnosticSample['storage'] | IndependentDiagnosticSample['api'] | undefined,
  lastCheckedAt: string,
): void {
  const mapped = platformHealthFromIndependentProbe(probe);
  if (mapped.status === 'not_monitored') return;
  const next = componentRow({
    component_key: componentKey,
    component_label: componentLabel,
    status: mapped.status,
    problem: mapped.problem,
    recommendation: mapped.status === 'healthy' ? null : 'Review independent diagnostics sample for this instance.',
    last_check_at: lastCheckedAt,
    severity: mapped.severity,
  });
  const idx = rows.findIndex((row) => row.component_key === componentKey);
  if (idx >= 0) rows[idx] = next;
  else rows.push(next);
}

export async function loadPlatformHealthRows(
  lastCheckedAt: string,
  pingP?: Promise<{ ok: boolean }>,
  sharedP?: Promise<SharedFailureFacts>,
  independentSample?: IndependentDiagnosticSample | null,
): Promise<{
  rows: PlatformHealthRow[];
  legacyRows: SystemHealthRow[];
}> {
  const dbPing = await (pingP ?? pingDatabase());
  const rows: PlatformHealthRow[] = [];
  const legacyRows: SystemHealthRow[] = [];

  rows.push(
    componentRow({
      component_key: 'api',
      component_label: 'API',
      status: 'healthy',
      problem: null,
      recommendation: null,
      last_check_at: lastCheckedAt,
      severity: 'none',
    }),
  );

  if (!dbPing.ok) {
    const issue = resolveSystemHealthIssue('db_unreachable');
    rows.push(
      componentRow({
        component_key: 'database',
        component_label: 'Database',
        status: 'critical',
        problem: issue.issue_label,
        recommendation: issue.recommended_action,
        last_check_at: lastCheckedAt,
        severity: issue.severity,
      }),
    );
    legacyRows.push({
      id: buildSystemHealthRowId(['platform', 'database', 'db_unreachable']),
      module_key: 'platform',
      area: 'database',
      issue_key: issue.issue_key,
      issue_label: issue.issue_label,
      severity: issue.severity,
      status: 'open',
      count: 1,
      last_seen_at: lastCheckedAt,
      possible_reason: issue.possible_reason,
      recommended_action: issue.recommended_action,
      source_key: 'database_ping',
      source_ref: null,
    });
    return { rows, legacyRows };
  }

  rows.push(
    componentRow({
      component_key: 'database',
      component_label: 'Database',
      status: 'healthy',
      problem: null,
      recommendation: null,
      last_check_at: lastCheckedAt,
      severity: 'none',
    }),
  );

  const [{ deliveryGroups, pdfByOrg, workEventGroups }, schedulerFacts, queueFacts, scannerFacts] = await Promise.all([
    sharedP ?? loadSharedFailureFacts(),
    loadSchedulerHealthFacts(lastCheckedAt),
    loadQueueHealthFacts(lastCheckedAt),
    loadScannerPlatformFacts(lastCheckedAt),
  ]);
  const schedulerNote = buildSchedulerSourceNote(schedulerFacts.observed);
  const schedulerHealth = platformHealthFromSchedulerFacts(schedulerFacts);
  rows.push(
    componentRow({
      component_key: 'scheduler',
      component_label: 'Scheduler',
      status: schedulerHealth.status,
      problem: schedulerHealth.problem ?? schedulerNote.reason,
      recommendation: schedulerHealth.recommendation,
      last_check_at: schedulerHealth.last_check_at,
      severity: schedulerHealth.severity,
    }),
  );

  const deliveryCount = deliveryGroups.reduce((sum, g) => sum + g.count, 0);
  const deliveryLastSeen = deliveryGroups.reduce<string | null>((max, g) => {
    if (!g.last_seen_at) return max;
    if (!max || g.last_seen_at > max) return g.last_seen_at;
    return max;
  }, null);
  if (deliveryCount > 0) {
    const issue = resolveSystemHealthIssue('delivery_failed');
    rows.push(
      componentRow({
        component_key: 'delivery',
        component_label: 'Delivery',
        status: 'degraded',
        problem: `${issue.issue_label} (${deliveryCount})`,
        recommendation: issue.recommended_action,
        last_check_at: deliveryLastSeen ?? lastCheckedAt,
        severity: issue.severity,
      }),
    );
  } else {
    rows.push(
      componentRow({
        component_key: 'delivery',
        component_label: 'Delivery',
        status: 'healthy',
        problem: null,
        recommendation: null,
        last_check_at: lastCheckedAt,
        severity: 'none',
      }),
    );
  }

  const docflowCount = deliveryGroups
    .filter((g) => g.source_module === 'docflow' || g.channel === 'docflow')
    .reduce((sum, g) => sum + g.count, 0);
  rows.push(
    componentRow({
      component_key: 'docflow',
      component_label: 'DocFlow',
      status: docflowCount > 0 ? 'degraded' : 'healthy',
      problem: docflowCount > 0 ? `Delivery failures detected (${docflowCount})` : null,
      recommendation: docflowCount > 0 ? 'Review DocFlow delivery configuration.' : null,
      last_check_at: deliveryLastSeen ?? lastCheckedAt,
      severity: docflowCount > 0 ? 'warning' : 'none',
    }),
  );

  const smtpGroups = deliveryGroups.filter((g) => g.channel === 'email');
  const smtpCount = smtpGroups.reduce((sum, g) => sum + g.count, 0);
  const smtpTimeoutCount = smtpGroups
    .filter((g) => emailFailureUsesTimeoutLabel(g.sample_reason))
    .reduce((sum, g) => sum + g.count, 0);
  const smtpIssue =
    smtpCount > 0
      ? resolveSystemHealthIssue(smtpTimeoutCount > 0 ? 'smtp_timeout' : 'delivery_failed')
      : null;
  rows.push(
    componentRow({
      component_key: 'smtp',
      component_label: 'SMTP',
      status: smtpCount > 0 ? 'degraded' : 'healthy',
      problem: smtpCount > 0 ? `${smtpIssue?.issue_label ?? 'Email delivery failed'} (${smtpCount})` : null,
      recommendation: smtpCount > 0 ? smtpIssue?.recommended_action ?? null : null,
      last_check_at: deliveryLastSeen ?? lastCheckedAt,
      severity: smtpCount > 0 ? 'warning' : 'none',
    }),
  );

  rows.push(
    componentRow({
      component_key: 'storage',
      component_label: 'Storage',
      status: 'not_monitored',
      problem: 'No platform-wide storage health source yet.',
      recommendation: 'Add storage diagnostics in a future phase.',
      last_check_at: lastCheckedAt,
      severity: 'info',
    }),
  );

  rows.push(
    componentRow({
      component_key: 'background_workers',
      component_label: 'Background workers',
      status: 'not_monitored',
      problem: 'No platform-wide background worker status source yet.',
      recommendation: 'Add worker heartbeat source in a future phase.',
      last_check_at: lastCheckedAt,
      severity: 'info',
    }),
  );

  const eventCount = workEventGroups.reduce((sum, g) => sum + g.count, 0);
  const eventLastSeen = workEventGroups.reduce<string | null>((max, g) => {
    if (!g.last_seen_at) return max;
    if (!max || g.last_seen_at > max) return g.last_seen_at;
    return max;
  }, null);
  const queueHealth = platformHealthFromQueueFacts({
    ...queueFacts,
    failed_tasks:
      queueFacts.failed_tasks == null && eventCount > 0 ? eventCount : queueFacts.failed_tasks,
  });
  rows.push(
    componentRow({
      component_key: 'queue',
      component_label: 'Queue',
      status: queueHealth.status,
      problem: queueHealth.problem,
      recommendation: queueHealth.recommendation,
      last_check_at: eventLastSeen ?? queueHealth.last_check_at,
      severity: queueHealth.severity,
    }),
  );

  const intakeUnsupported = workEventGroups.filter((g) =>
    g.sample_reason?.includes('Unsupported schema_version'),
  );
  const intakeCount = workEventGroups.reduce((sum, g) => sum + g.count, 0);
  const intakeIssue = intakeUnsupported.length
    ? resolveSystemHealthIssue('event_schema_version_unsupported')
    : resolveSystemHealthIssue('work_event_failed');
  rows.push(
    componentRow({
      component_key: 'event_intake',
      component_label: 'Event Intake',
      status: intakeCount > 0 ? 'degraded' : 'healthy',
      problem: intakeCount > 0 ? `${intakeIssue.issue_label} (${intakeCount})` : null,
      recommendation: intakeCount > 0 ? intakeIssue.recommended_action : null,
      last_check_at: eventLastSeen ?? lastCheckedAt,
      severity: intakeCount > 0 ? intakeIssue.severity : 'none',
    }),
  );

  const pdfCount = pdfByOrg.reduce((sum, g) => sum + g.count, 0);
  if (pdfCount > 0) {
    const issue = resolveSystemHealthIssue('pdf_render_failed');
    legacyRows.push({
      id: buildSystemHealthRowId(['income', 'pdf', 'pdf_render_failed']),
      module_key: 'income',
      area: 'pdf',
      issue_key: issue.issue_key,
      issue_label: issue.issue_label,
      severity: issue.severity,
      status: 'open',
      count: pdfCount,
      last_seen_at: pdfByOrg[0]?.last_seen_at ?? null,
      possible_reason: issue.possible_reason,
      recommended_action: issue.recommended_action,
      source_key: 'income_pdf_render_failed',
      source_ref: null,
    });
  }

  overlayIndependentProbe(rows, 'api', 'API', independentSample?.api, lastCheckedAt);
  overlayIndependentProbe(rows, 'auth', 'Auth', independentSample?.auth, lastCheckedAt);
  if (!schedulerFacts.observed) {
    overlayIndependentProbe(rows, 'scheduler', 'Scheduler', independentSample?.scheduler, lastCheckedAt);
  }
  overlayIndependentProbe(rows, 'storage', 'Storage', independentSample?.storage, lastCheckedAt);
  overlayIndependentProbe(rows, 'background_workers', 'Background workers', independentSample?.workers, lastCheckedAt);
  overlayIndependentProbe(rows, 'backup_engine', 'Backup engine', independentSample?.backup_engine, lastCheckedAt);

  const scannerHealth = platformHealthFromScannerFacts(scannerFacts);
  const scannerRow = componentRow({
    component_key: 'document_scanner',
    component_label: 'Document scanner',
    status: scannerHealth.status,
    problem: scannerHealth.problem,
    recommendation: scannerHealth.recommendation,
    last_check_at: scannerFacts.heartbeat_at ?? lastCheckedAt,
    severity: scannerHealth.severity,
  });
  const scannerIdx = rows.findIndex((row) => row.component_key === 'document_scanner');
  if (scannerIdx >= 0) rows[scannerIdx] = scannerRow;
  else rows.push(scannerRow);
  if (scannerFacts.observed) {
    const workerIdx = rows.findIndex((row) => row.component_key === 'background_workers');
    const workerRow = componentRow({
      component_key: 'background_workers',
      component_label: 'Background workers',
      status: scannerHealth.status,
      problem: scannerHealth.problem,
      recommendation: scannerHealth.recommendation,
      last_check_at: scannerFacts.heartbeat_at ?? lastCheckedAt,
      severity: scannerHealth.severity,
    });
    if (workerIdx >= 0) rows[workerIdx] = workerRow;
  }

  for (const group of deliveryGroups.slice(0, 20)) {
    const issue = resolveSystemHealthIssue(
      group.sample_reason?.toLowerCase().includes('timeout') ? 'smtp_timeout' : 'delivery_failed',
      group.sample_reason,
    );
    legacyRows.push({
      id: buildSystemHealthRowId(['delivery', group.source_module, group.channel, group.failure_bucket]),
      module_key: group.source_module,
      area: 'delivery',
      issue_key: issue.issue_key,
      issue_label: issue.issue_label,
      severity: issue.severity,
      status: 'open',
      count: group.count,
      last_seen_at: group.last_seen_at,
      possible_reason: group.sample_reason ?? issue.possible_reason,
      recommended_action: issue.recommended_action,
      source_key: 'delivery_attempts_failed',
      source_ref: `${group.channel}:${group.failure_bucket}`,
    });
  }

  return { rows, legacyRows };
}
