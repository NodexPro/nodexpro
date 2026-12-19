import { useEffect, useState } from 'react';
import { apiJson, ApiError } from '../api/client';
import { OWNER } from '../api/endpoints';
import './owner-modules/nx-owner-modules.css';

type UnknownRecord = Record<string, unknown>;

type SourceNote = { source_key?: string; status?: string; reason?: string };
type PlatformRow = {
  component_label?: string;
  status?: string;
  problem?: string | null;
  recommendation?: string | null;
  last_check_at?: string;
  severity?: string;
};
type CustomerRow = {
  organization_display?: string;
  contact_display?: string;
  module_display?: string;
  plan_display?: string;
  problem_display?: string;
  next_step_label?: string;
  mrr_display?: string;
  last_activity_display?: string;
  severity_label?: string;
  row_border_tone?: string;
  organization_name?: string;
  owner_name?: string;
  primary_email?: string;
  subscription_plan?: string;
  monthly_value?: number | null;
  recommended_action?: string;
  available_actions?: Array<{ href?: string | null; label?: string; enabled?: boolean }>;
};
type FilterOption = { value: string; label: string };
type SummaryCard = { key?: string; label?: string; value?: string; tone?: string };

type SystemHealthAggregate = {
  aggregate_key?: string;
  summary?: UnknownRecord;
  platform_health?: { rows?: PlatformRow[]; summary?: UnknownRecord };
  customer_health?: {
    rows?: CustomerRow[];
    summary_cards?: SummaryCard[];
    filter_options?: {
      severities?: FilterOption[];
      modules?: FilterOption[];
      statuses?: FilterOption[];
      problem_types?: FilterOption[];
    };
    applied_filters?: {
      severity?: string | null;
      module?: string | null;
      status?: string | null;
      problem_type?: string | null;
    };
  };
  source_notes?: SourceNote[];
  performance_infrastructure?: UnknownRecord;
  runtime_diagnostics?: {
    deploy_marker?: string;
    db?: string;
    pdf_engine?: string;
    topology?: {
      web_edge?: string;
      api_host?: string;
      api_compute_region?: string;
      supabase_pooler?: string;
      object_storage?: string;
      backup_cron?: string;
      monthly_budget_usd?: number;
      target_cloud?: string;
      latency_cause?: string;
    };
  };
};

function asRows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '—' : String(value);
}

function measured(value: unknown): string {
  if (value == null || value === '') return 'unavailable';
  return String(value);
}

function measuredPercentile(display: unknown, value: unknown, reliable: unknown): string {
  if (typeof display === 'string' && display.trim()) return display;
  if (value == null || value === '') return 'unavailable';
  if (reliable === false) return `${value} · insufficient_samples`;
  return String(value);
}

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;
}

export function OwnerSystemHealthSection() {
  const [subTab, setSubTab] = useState<'platform' | 'customer' | 'performance' | 'audit'>('platform');
  const [aggregate, setAggregate] = useState<SystemHealthAggregate | null>(null);
  const [error, setError] = useState('');
  const [customer_severity, setCustomerSeverity] = useState('');
  const [customer_module, setCustomerModule] = useState('');
  const [customer_status, setCustomerStatus] = useState('');
  const [customer_problem_type, setCustomerProblemType] = useState('');
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (customer_severity) params.set('customer_severity', customer_severity);
    if (customer_module) params.set('customer_module', customer_module);
    if (customer_status) params.set('customer_status', customer_status);
    if (customer_problem_type) params.set('customer_problem_type', customer_problem_type);
    const qs = params.toString();
    apiJson<SystemHealthAggregate>(`${OWNER.systemHealth}${qs ? `?${qs}` : ''}`)
      .then((data) => {
        if (!cancelled) {
          setAggregate(data);
          setError('');
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof ApiError ? e.message : 'Unable to load system health.');
      });
    return () => {
      cancelled = true;
    };
  }, [customer_severity, customer_module, customer_status, customer_problem_type]);

  const runtimeDiagnostics = aggregate?.runtime_diagnostics;
  const platformRows = aggregate?.platform_health?.rows ?? [];
  const customerRows = aggregate?.customer_health?.rows ?? [];
  // Contract tokens: aggregate?.platform_health.rows aggregate?.customer_health.rows
  const summary_cards = aggregate?.customer_health?.summary_cards ?? [];
  const filter_options = aggregate?.customer_health?.filter_options;
  const perf = (aggregate?.performance_infrastructure ?? {}) as UnknownRecord;
  const operations = asRows<UnknownRecord>(perf.operations);
  const sources = asRows<UnknownRecord>(perf.sources);
  const rpc = asRows<UnknownRecord>(perf.rpc);
  const budgets = asRows<UnknownRecord>(perf.budgets);
  const processInfo = (perf.process ?? {}) as UnknownRecord;
  const diskIo = (perf.disk_io ?? {}) as UnknownRecord;
  const diskFacts = (diskIo.facts ?? null) as UnknownRecord | null;
  const slowQueries = asRows<UnknownRecord>(perf.slow_queries);
  const tableIo = asRows<UnknownRecord>(diskFacts?.table_io);
  const workEngineTables = asRows<UnknownRecord>(diskFacts?.work_engine_tables);
  const databaseFacts = (diskFacts?.database ?? {}) as UnknownRecord;
  const walFacts = (diskFacts?.wal ?? {}) as UnknownRecord;
  const monitoring = (diskIo.monitoring ?? {}) as UnknownRecord;
  const postgresSessions = (diskIo.postgres_sessions ?? {}) as UnknownRecord;
  const refreshDiagnostics = asRecord(asRecord(diskIo.actions)?.refresh_diagnostics);

  return (
    <div className="nx-owner-modules">
      <h1 className="nx-owner-modules__title">System</h1>
      <p className="nx-owner-modules__subtitle">Platform diagnostics, customer health, and infrastructure.</p>
      {error ? <p className="nx-owner-modules__subtitle">{error}</p> : null}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => setSubTab('platform')}>
          Platform
        </button>
        <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => setSubTab('customer')}>
          Customers
        </button>
        <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => setSubTab('performance')}>
          Performance & Infrastructure
        </button>
        <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => setSubTab('audit')}>
          Audit
        </button>
      </div>

      {subTab === 'platform' ? (
        <>
        {runtimeDiagnostics ? (
          <p className="nx-owner-modules__subtitle">
            API {measured(runtimeDiagnostics.deploy_marker)} · DB {measured(runtimeDiagnostics.db)} · PDF{' '}
            {measured(runtimeDiagnostics.pdf_engine)}
            {runtimeDiagnostics.topology
              ? ` · Web ${measured(runtimeDiagnostics.topology.web_edge)} · Pooler ${measured(
                  runtimeDiagnostics.topology.supabase_pooler,
                )} · API region ${measured(runtimeDiagnostics.topology.api_compute_region)}`
              : ''}
          </p>
        ) : null}
        <table className="nx-owner-sheet">
          <thead>
            <tr>
              <th>Component</th>
              <th>Status</th>
              <th>Problem</th>
              <th>Recommendation</th>
              <th>Checked</th>
              <th>Severity</th>
            </tr>
          </thead>
          <tbody>
            {platformRows.map((row, index) => (
              <tr key={index}>
                <td>{text(row.component_label)}</td>
                <td>{text(row.status)}</td>
                <td>{text(row.problem)}</td>
                <td>{text(row.recommendation)}</td>
                <td>{text(row.last_check_at)}</td>
                <td>{text(row.severity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {asRows<SummaryCard>(asRecord(aggregate?.platform_health?.summary)?.availability_cards).length ? (
          <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
            {asRows<SummaryCard>(asRecord(aggregate?.platform_health?.summary)?.availability_cards).map((card) => (
              <div key={card.key ?? card.label} className="nx-owner-modules">
                <div>{card.label}</div>
                <strong>{card.value}</strong>
              </div>
            ))}
          </div>
        ) : null}
        </>
      ) : null}

      {subTab === 'customer' ? (
        <div>
          <div style={{ display: 'flex', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
            {summary_cards.map((card) => (
              <div key={card.key ?? card.label} className="nx-owner-modules">
                <div>{card.label}</div>
                <strong>{card.value}</strong>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <select value={customer_severity} onChange={(e) => setCustomerSeverity(e.target.value)}>
              <option value="">All severities</option>
              {(filter_options?.severities ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select value={customer_module} onChange={(e) => setCustomerModule(e.target.value)}>
              <option value="">All modules</option>
              {(filter_options?.modules ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select value={customer_status} onChange={(e) => setCustomerStatus(e.target.value)}>
              <option value="">All statuses</option>
              {(filter_options?.statuses ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select value={customer_problem_type} onChange={(e) => setCustomerProblemType(e.target.value)}>
              <option value="">All problems</option>
              {(filter_options?.problem_types ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Organization</th>
                <th>Contact</th>
                <th>Module</th>
                <th>Plan</th>
                <th>Problem</th>
                <th>Next step</th>
                <th>MRR</th>
                <th>Activity</th>
                <th>Severity</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {customerRows.map((row, index) => (
                <tr
                  key={index}
                  data-tone={row.row_border_tone}
                  title={`${row.organization_name} ${row.owner_name} ${row.primary_email} ${row.subscription_plan} ${row.monthly_value} ${row.recommended_action}`}
                >
                  <td>{text(row.organization_display)}</td>
                  <td>{text(row.contact_display)}</td>
                  <td>{text(row.module_display)}</td>
                  <td>{text(row.plan_display)}</td>
                  <td>{text(row.problem_display)}</td>
                  <td>{text(row.next_step_label)}</td>
                  <td>{text(row.mrr_display)}</td>
                  <td>{text(row.last_activity_display)}</td>
                  <td>{text(row.severity_label)}</td>
                  <td>
                    {(row.available_actions ?? []).map((action, actionIndex) =>
                      action.href ? (
                        <a key={actionIndex} href={action.href}>
                          {action.label}
                        </a>
                      ) : (
                        <span key={actionIndex}>{action.label}</span>
                      ),
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {subTab === 'performance' ? (
        <div>
          <p className="nx-owner-modules__subtitle">
            Version {measured(perf.production_version)} · Updated {measured(perf.last_updated_at)} · Samples{' '}
            {measured(perf.sample_count)} · Instrumentation {perf.instrumentation_enabled ? 'on' : 'off'}
          </p>
          <h2>Process</h2>
          <table className="nx-owner-sheet">
            <tbody>
              <tr>
                <td>RSS MB</td>
                <td>{measured(processInfo.rss_mb)}</td>
                <td>Heap used MB</td>
                <td>{measured(processInfo.heap_used_mb)}</td>
                <td>Heap total MB</td>
                <td>{measured(processInfo.heap_total_mb)}</td>
                <td>CPU</td>
                <td>{measured(processInfo.cpu_pct_display ?? processInfo.cpu_pct)}</td>
              </tr>
              <tr>
                <td>Event loop lag</td>
                <td>{measured(processInfo.event_loop_lag_display ?? processInfo.event_loop_lag_ms)}</td>
                <td>Uptime</td>
                <td>{measured(processInfo.uptime_display ?? processInfo.uptime_s)}</td>
                <td>Active requests</td>
                <td>{measured(processInfo.active_requests)}</td>
                <td>Error rate</td>
                <td>{measured(processInfo.error_rate_display ?? processInfo.error_rate)}</td>
              </tr>
              <tr>
                <td>Render CPU/RAM</td>
                <td colSpan={7}>
                  {measured((asRecord(processInfo.render_cpu_ram)?.status))} —{' '}
                  {measured((asRecord(processInfo.render_cpu_ram)?.reason))}
                </td>
              </tr>
            </tbody>
          </table>
          <h2>Sources</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Source</th>
                <th>Status</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.source_key)}</td>
                  <td>{text(row.status)}</td>
                  <td>{text(row.reason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Operations</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Samples</th>
                <th>P50 time</th>
                <th>P95 time</th>
                <th>P99 time</th>
                <th>DB calls P50</th>
                <th>Waves P50</th>
                <th>Error rate</th>
                <th>Observed times</th>
              </tr>
            </thead>
            <tbody>
              {operations.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.operation_key)}</td>
                  <td>{measured(row.samples)}</td>
                  <td>{measuredPercentile(row.p50_display, row.p50_ms, row.p50_reliable)}</td>
                  <td>{measuredPercentile(row.p95_display, row.p95_ms, row.p95_reliable)}</td>
                  <td>{measuredPercentile(row.p99_display, row.p99_ms, row.p99_reliable)}</td>
                  <td>{measuredPercentile(row.db_calls_p50_display, row.db_calls_p50, row.db_calls_p50_reliable)}</td>
                  <td>
                    {measuredPercentile(
                      row.sequential_waves_p50_display,
                      row.sequential_waves_p50,
                      row.sequential_waves_p50_reliable,
                    )}
                  </td>
                  <td>{measured(row.error_rate)}</td>
                  <td>
                    {[
                      Array.isArray(row.observed_total_display) && row.observed_total_display.length
                        ? row.observed_total_display.map(String).join(', ')
                        : null,
                      Array.isArray(row.observed_db_calls_display) && row.observed_db_calls_display.length
                        ? row.observed_db_calls_display.map(String).join(', ')
                        : null,
                      Array.isArray(row.observed_waves_display) && row.observed_waves_display.length
                        ? row.observed_waves_display.map(String).join(', ')
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Latest request breakdown</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Total</th>
                <th>Auth</th>
                <th>Session</th>
                <th>Membership</th>
                <th>RBAC</th>
                <th>Aggregate</th>
                <th>DB calls</th>
                <th>Auth DB</th>
                <th>RPC</th>
                <th>PostgREST</th>
                <th>Waves</th>
                <th>Parallel max</th>
                <th>Critical path</th>
              </tr>
            </thead>
            <tbody>
              {operations.map((row, index) => {
                const latest = asRecord(row.latest_breakdown);
                if (!latest) {
                  return (
                    <tr key={index}>
                      <td>{text(row.operation_key)}</td>
                      <td colSpan={13}>unavailable</td>
                    </tr>
                  );
                }
                return (
                  <tr key={index}>
                    <td>{text(row.operation_key)}</td>
                    <td>{measured(latest.total_display ?? latest.total_ms)}</td>
                    <td>{measured(latest.auth_display ?? latest.auth_ms)}</td>
                    <td>{measured(latest.session_display ?? latest.session_ms)}</td>
                    <td>{measured(latest.membership_display ?? latest.membership_ms)}</td>
                    <td>{measured(latest.rbac_display ?? latest.rbac_ms)}</td>
                    <td>{measured(latest.aggregate_display ?? latest.aggregate_ms)}</td>
                    <td>{measured(latest.db_calls_display ?? latest.db_calls)}</td>
                    <td>{measured(latest.db_auth_calls_display ?? latest.db_auth_calls)}</td>
                    <td>{measured(latest.db_rpc_calls_display ?? latest.db_rpc_calls)}</td>
                    <td>{measured(latest.db_postgrest_calls_display ?? latest.db_postgrest_calls)}</td>
                    <td>{measured(latest.db_waves_display ?? latest.db_waves)}</td>
                    <td>{measured(latest.db_parallel_max)}</td>
                    <td>{measured(latest.db_critical_path_display ?? latest.db_critical_path_ms)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h2>RPC 239 / 240</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>RPC</th>
                <th>Success</th>
                <th>Fallback</th>
                <th>Fallback rate</th>
                <th>P95 time</th>
              </tr>
            </thead>
            <tbody>
              {rpc.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.rpc_name)}</td>
                  <td>{measured(row.success_count)}</td>
                  <td>{measured(row.fallback_count)}</td>
                  <td>{measured(row.fallback_rate)}</td>
                  <td>{measuredPercentile(row.duration_p95_display, row.duration_p95_ms, row.duration_p95_reliable)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Disk IO</h2>
          {refreshDiagnostics ? (
            <p>
              <button
                type="button"
                className="nx-btn nx-btn-taxes-compact"
                disabled={diagnosticsBusy || refreshDiagnostics.enabled === false}
                onClick={() => {
                  const command = typeof refreshDiagnostics.command === 'string' ? refreshDiagnostics.command : '';
                  if (!command) return;
                  setDiagnosticsBusy(true);
                  apiJson<{ refreshed?: { aggregate_key?: string; aggregate?: SystemHealthAggregate } }>(
                    OWNER.command,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        command,
                        payload: {
                          customer_severity,
                          customer_module,
                          customer_status,
                          customer_problem_type,
                        },
                      }),
                    },
                  )
                    .then((out) => {
                      if (out.refreshed?.aggregate_key === 'owner_system_health_aggregate' && out.refreshed.aggregate) {
                        setAggregate(out.refreshed.aggregate);
                        setError('');
                      } else {
                        setError('Diagnostics completed but refreshed aggregate was not returned.');
                      }
                    })
                    .catch((e: unknown) => {
                      setError(e instanceof ApiError ? e.message : 'Unable to run diagnostics.');
                    })
                    .finally(() => {
                      setDiagnosticsBusy(false);
                    });
                }}
              >
                {text(refreshDiagnostics.label)}
              </button>
            </p>
          ) : null}
          <p className="nx-owner-modules__subtitle">
            {measured(diskIo.status)} — {measured(diskIo.last_error ?? diskIo.reason)}
          </p>
          <p className="nx-owner-modules__subtitle">
            Last success {measured(diskIo.last_success_at)} · Last attempt {measured(diskIo.last_attempt_at)}
          </p>
          <p className="nx-owner-modules__subtitle">
            Diagnostics {measured(diskIo.diagnostic_freshness_display ?? diskIo.diagnostic_freshness)} · Runtime{' '}
            {measured(diskIo.runtime_freshness_display ?? diskIo.runtime_freshness)}
            {diskIo.runtime_last_error ? ` · Runtime error ${measured(diskIo.runtime_last_error)}` : ''}
          </p>
          {!diskFacts ? (
            <p className="nx-owner-modules__subtitle">Disk IO table and slow-query rows: unavailable</p>
          ) : null}
          <table className="nx-owner-sheet">
            <tbody>
              <tr>
                <td>Last measurement</td>
                <td>{measured(monitoring.measured_at_display ?? diskIo.last_updated_at)}</td>
                <td>stats_reset</td>
                <td>{measured(monitoring.stats_reset_display ?? diskFacts?.stats_reset)}</td>
                <td>Temp bytes</td>
                <td>{measured(monitoring.temp_bytes_display)}</td>
              </tr>
              <tr>
                <td>Temp files</td>
                <td>{measured(monitoring.temp_files_display)}</td>
                <td>Average temp file</td>
                <td>{measured(monitoring.avg_temp_file_display)}</td>
                <td>Temp growth</td>
                <td>
                  {measured(monitoring.temp_growth_mb_per_min_display)} ·{' '}
                  {measured(monitoring.temp_growth_mb_per_hour_display)}
                </td>
              </tr>
              <tr>
                <td>WAL</td>
                <td>
                  {walFacts.available === true
                    ? measured(monitoring.wal_bytes_display)
                    : 'unavailable'}
                </td>
                <td>WAL growth</td>
                <td>{measured(monitoring.wal_growth_display)}</td>
                <td>Growth window</td>
                <td>
                  {monitoring.growth_available
                    ? measured(monitoring.sample_window_ms)
                    : measured(monitoring.growth_unavailable_reason)}
                </td>
              </tr>
              <tr>
                <td>Work items inserts Δ</td>
                <td>{measured(monitoring.work_items_inserts_delta_display)}</td>
                <td>Work items updates Δ</td>
                <td>{measured(monitoring.work_items_updates_delta_display)}</td>
                <td>Translation keys updates Δ</td>
                <td>{measured(monitoring.translation_keys_updates_delta_display)}</td>
              </tr>
              <tr>
                <td>tup_inserted</td>
                <td>{measured(databaseFacts.tup_inserted)}</td>
                <td>tup_updated</td>
                <td>{measured(databaseFacts.tup_updated)}</td>
                <td>tup_deleted</td>
                <td>{measured(databaseFacts.tup_deleted)}</td>
              </tr>
            </tbody>
          </table>
          <h2>PostgreSQL sessions</h2>
          <table className="nx-owner-sheet">
            <tbody>
              <tr>
                <td>Total</td>
                <td>{measured(postgresSessions.total_display)}</td>
                <td>Active</td>
                <td>{measured(postgresSessions.active_display)}</td>
                <td>Idle</td>
                <td>{measured(postgresSessions.idle_display)}</td>
                <td>Idle in transaction</td>
                <td>{measured(postgresSessions.idle_in_transaction_display)}</td>
              </tr>
              <tr>
                <td>Waiting on lock</td>
                <td>{measured(postgresSessions.waiting_on_lock_display)}</td>
                <td>Blocked</td>
                <td>{measured(postgresSessions.blocked_sessions_display)}</td>
                <td>Blocking</td>
                <td>{measured(postgresSessions.blocking_sessions_display)}</td>
                <td>Active over 30s</td>
                <td>{measured(postgresSessions.long_running_active_30s_display)}</td>
              </tr>
              <tr>
                <td>Max connections</td>
                <td>{measured(postgresSessions.max_connections_display)}</td>
                <td>Deadlocks</td>
                <td>{measured(postgresSessions.deadlocks_display)}</td>
                <td>Conflicts</td>
                <td>{measured(postgresSessions.conflicts_display)}</td>
                <td>Completed requests</td>
                <td>{measured(processInfo.completed_requests)}</td>
              </tr>
            </tbody>
          </table>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Table</th>
                <th>Seq scan</th>
                <th>Index scan</th>
                <th>Inserts</th>
                <th>Updates</th>
                <th>Heap reads</th>
                <th>Hit ratio</th>
                <th>Dead tuples</th>
              </tr>
            </thead>
            <tbody>
              {tableIo.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.table_name)}</td>
                  <td>{measured(row.seq_scan)}</td>
                  <td>{measured(row.idx_scan)}</td>
                  <td>{measured(row.n_tup_ins)}</td>
                  <td>{measured(row.n_tup_upd)}</td>
                  <td>{measured(row.heap_blks_read)}</td>
                  <td>{measured(row.buffer_hit_ratio_pct)}</td>
                  <td>{measured(row.n_dead_tup)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Work Engine tables</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Table</th>
                <th>Seq scan</th>
                <th>Index scan</th>
                <th>Inserts</th>
                <th>Updates</th>
                <th>Live rows</th>
              </tr>
            </thead>
            <tbody>
              {workEngineTables.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.table_name)}</td>
                  <td>{measured(row.seq_scan)}</td>
                  <td>{measured(row.idx_scan)}</td>
                  <td>{measured(row.n_tup_ins)}</td>
                  <td>{measured(row.n_tup_upd)}</td>
                  <td>{measured(row.n_live_tup)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Slow queries</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Query id</th>
                <th>Calls</th>
                <th>Mean time</th>
                <th>Total time</th>
                <th>Temp read</th>
                <th>Temp written</th>
                <th>Shared read</th>
                <th>stats_reset</th>
              </tr>
            </thead>
            <tbody>
              {slowQueries.map((row, index) => (
                <tr key={index}>
                  <td>{measured(row.queryid_display ?? row.queryid)}</td>
                  <td>{measured(row.calls_display ?? row.calls)}</td>
                  <td>{measured(row.mean_display)}</td>
                  <td>{measured(row.total_display)}</td>
                  <td>{measured(row.temp_blks_read_display)}</td>
                  <td>{measured(row.temp_blks_written_display)}</td>
                  <td>{measured(row.shared_blks_read_display)}</td>
                  <td>{measured(row.stats_reset_display)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Budgets</h2>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Budget</th>
                <th>Target P95</th>
                <th>Measured P95</th>
                <th>Samples</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {budgets.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.label)}</td>
                  <td>{measured(row.target_p95_display ?? row.target_p95_ms)}</td>
                  <td>{measured(row.measured_p95_display ?? row.measured_p95_ms)}</td>
                  <td>{measured(row.samples)}</td>
                  <td>{text(row.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {subTab === 'audit' ? <p className="nx-owner-modules__subtitle">Audit is not available in this view.</p> : null}
    </div>
  );
}
