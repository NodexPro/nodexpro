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
};

function asRows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '—' : String(value);
}

export function OwnerSystemHealthSection() {
  const [subTab, setSubTab] = useState<'platform' | 'customer' | 'performance' | 'audit'>('platform');
  const [aggregate, setAggregate] = useState<SystemHealthAggregate | null>(null);
  const [error, setError] = useState('');
  const [customer_severity, setCustomerSeverity] = useState('');
  const [customer_module, setCustomerModule] = useState('');
  const [customer_status, setCustomerStatus] = useState('');
  const [customer_problem_type, setCustomerProblemType] = useState('');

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
  const slowQueries = asRows<UnknownRecord>(perf.slow_queries);
  const tableIo = asRows<UnknownRecord>((diskIo.facts as UnknownRecord | undefined)?.table_io);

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
            Version {text(perf.production_version)} · Updated {text(perf.last_updated_at)} · Samples{' '}
            {text(perf.sample_count)} · Instrumentation {perf.instrumentation_enabled ? 'on' : 'off'}
          </p>
          <h2>Process</h2>
          <table className="nx-owner-sheet">
            <tbody>
              <tr>
                <td>RSS MB</td>
                <td>{text(processInfo.rss_mb)}</td>
                <td>Heap used MB</td>
                <td>{text(processInfo.heap_used_mb)}</td>
                <td>Event loop lag ms</td>
                <td>{text(processInfo.event_loop_lag_ms)}</td>
                <td>Active requests</td>
                <td>{text(processInfo.active_requests)}</td>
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
                <th>P50</th>
                <th>P95</th>
                <th>P99</th>
                <th>DB calls P50</th>
                <th>Waves P50</th>
                <th>Error rate</th>
              </tr>
            </thead>
            <tbody>
              {operations.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.operation_key)}</td>
                  <td>{text(row.samples)}</td>
                  <td>{text(row.p50_ms)}</td>
                  <td>{text(row.p95_ms)}</td>
                  <td>{text(row.p99_ms)}</td>
                  <td>{text(row.db_calls_p50)}</td>
                  <td>{text(row.sequential_waves_p50)}</td>
                  <td>{text(row.error_rate)}</td>
                </tr>
              ))}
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
                <th>P95 ms</th>
              </tr>
            </thead>
            <tbody>
              {rpc.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.rpc_name)}</td>
                  <td>{text(row.success_count)}</td>
                  <td>{text(row.fallback_count)}</td>
                  <td>{text(row.fallback_rate)}</td>
                  <td>{text(row.duration_p95_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Disk IO</h2>
          <p className="nx-owner-modules__subtitle">
            {text(diskIo.status)} — {text(diskIo.reason)}
          </p>
          <table className="nx-owner-sheet">
            <thead>
              <tr>
                <th>Table</th>
                <th>Seq scan</th>
                <th>Index scan</th>
                <th>Heap reads</th>
                <th>Hit ratio</th>
                <th>Dead tuples</th>
              </tr>
            </thead>
            <tbody>
              {tableIo.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.table_name)}</td>
                  <td>{text(row.seq_scan)}</td>
                  <td>{text(row.idx_scan)}</td>
                  <td>{text(row.heap_blks_read)}</td>
                  <td>{text(row.buffer_hit_ratio_pct)}</td>
                  <td>{text(row.n_dead_tup)}</td>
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
                <th>Mean ms</th>
                <th>Blocks read</th>
              </tr>
            </thead>
            <tbody>
              {slowQueries.map((row, index) => (
                <tr key={index}>
                  <td>{text(row.queryid)}</td>
                  <td>{text(row.calls)}</td>
                  <td>{text(row.mean_ms)}</td>
                  <td>{text(row.shared_blks_read)}</td>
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
                  <td>{text(row.target_p95_ms)}</td>
                  <td>{text(row.measured_p95_ms)}</td>
                  <td>{text(row.samples)}</td>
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
