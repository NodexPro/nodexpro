import { useEffect, useState } from 'react';
import { apiJson, ApiError, userFacingApiMessage } from '../api/client';
import { OWNER } from '../api/endpoints';
import './owner-modules/nx-owner-modules.css';

type Tone = 'ok' | 'warning' | 'error' | 'unknown';
type Action = { action_key: string; label: string; enabled: boolean; disabled_reason: string | null };
type Aggregate = {
  aggregate_key?: string;
  schema_ready?: boolean;
  overall?: { status?: string; tone?: Tone; label?: string };
  last_success?: {
    at?: string | null;
    duration_sec?: number | null;
    archive_bytes?: number | null;
    storage_file_count?: number | null;
    has_complete?: boolean;
    tone?: Tone;
    label?: string;
  };
  last_attempt?: { at?: string | null; status?: string | null; tone?: Tone; error_text?: string | null; label?: string };
  schedule?: { daily_at?: string; timezone?: string; next_run_at?: string };
  components?: Record<string, { ok?: boolean; tone?: Tone; label?: string }>;
  integrity?: { status?: string; tone?: Tone; label?: string };
  ssd?: { status?: string; tone?: Tone; last_synced_at?: string | null; label?: string };
  engine?: { available?: boolean; tone?: Tone; last_seen_at?: string | null; label?: string; kind?: string };
  restore_readiness?: { code?: string; tone?: Tone; label?: string };
  pending_job?: { id?: string; command?: string; status?: string } | null;
  history?: Array<Record<string, unknown>>;
  limitations?: Array<{ code?: string; label?: string }>;
  allowed_actions?: Action[];
  pairing?: { code?: string; expires_at?: string; engine_token?: string };
  cloud_store?: { status?: string; tone?: Tone; label?: string; object_key?: string | null };
  missed?: { missed?: boolean; tone?: Tone; label?: string; at?: string | null };
  storage_policy?: { keep_days?: number; auto_delete?: boolean; label?: string };
  cost_forecast?: { total_usd?: number; label?: string };
  growth_warning?: { tone?: Tone; label?: string };
  automatic_cycle?: {
    cycle_closed?: boolean;
    attempts_used?: number;
    attempts_max?: number;
    poll?: string;
    tone?: Tone;
    label?: string;
  };
};

const TONE_BG: Record<Tone, string> = {
  ok: '#dcfce7',
  warning: '#fef9c3',
  error: '#fee2e2',
  unknown: '#f3f4f6',
};
const TONE_FG: Record<Tone, string> = {
  ok: '#166534',
  warning: '#854d0e',
  error: '#991b1b',
  unknown: '#6b7280',
};

function toneOf(value: unknown): Tone {
  return value === 'ok' || value === 'warning' || value === 'error' || value === 'unknown' ? value : 'unknown';
}

function Badge({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '4px 8px',
        borderRadius: 6,
        background: TONE_BG[tone],
        color: TONE_FG[tone],
        fontSize: 12,
        fontWeight: 700,
      }}
    >
      {children}
    </span>
  );
}

export function OwnerBackupRecoverySection() {
  const [aggregate, setAggregate] = useState<Aggregate | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('02:30');
  const [pairing, setPairing] = useState<{ code: string; expires_at: string; engine_token?: string } | null>(null);

  async function load() {
    const data = await apiJson<Aggregate>(OWNER.backupRecovery);
    setAggregate(data);
    if (data.schedule?.daily_at) setScheduleAt(data.schedule.daily_at);
  }

  useEffect(() => {
    let cancelled = false;
    load()
      .then(() => {
        if (!cancelled) setError('');
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : 'Unable to load Backup & Recovery.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(command: string, payload: Record<string, unknown> = {}) {
    setBusy(true);
    setError('');
    try {
      const out = await apiJson<Aggregate>(OWNER.command, {
        method: 'POST',
        body: JSON.stringify({ command, payload }),
      });
      setAggregate(out);
      if (out.schedule?.daily_at) setScheduleAt(out.schedule.daily_at);
      if (out.pairing?.code) {
        setPairing({
          code: out.pairing.code,
          expires_at: out.pairing.expires_at ?? '',
          engine_token: out.pairing.engine_token,
        });
      }
    } catch (e) {
      setError(userFacingApiMessage(e));
      try {
        await load();
      } catch {
        /* keep command error */
      }
    } finally {
      setBusy(false);
    }
  }

  const actions = aggregate?.allowed_actions ?? [];
  const action = (key: string) => actions.find((row) => row.action_key === key);

  return (
    <div className="nx-owner-modules">
      <h1 className="nx-owner-modules__title">Backup & Recovery</h1>
      <p className="nx-owner-modules__subtitle">
        Status from the Backup Engine aggregate. Secrets and archive contents never appear here.
      </p>
      {error ? <p className="nx-owner-modules__subtitle">{error}</p> : null}

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: 16 }}>
        <StatusCard title="Overall" tone={toneOf(aggregate?.overall?.tone)} text={aggregate?.overall?.label ?? '—'} />
        <StatusCard title="Last complete archive" tone={toneOf(aggregate?.last_success?.tone)} text={aggregate?.last_success?.label ?? '—'} />
        <StatusCard title="Last archive attempt" tone={toneOf(aggregate?.last_attempt?.tone)} text={aggregate?.last_attempt?.label ?? '—'} />
        <StatusCard title="Backup Engine" tone={toneOf(aggregate?.engine?.tone)} text={aggregate?.engine?.label ?? '—'} />
        <StatusCard title="Integrity" tone={toneOf(aggregate?.integrity?.tone)} text={aggregate?.integrity?.label ?? aggregate?.integrity?.status ?? 'unknown'} />
        <StatusCard title="SSD" tone={toneOf(aggregate?.ssd?.tone)} text={aggregate?.ssd?.label ?? 'SSD status unknown'} />
        <StatusCard title="Cloudflare R2" tone={toneOf(aggregate?.cloud_store?.tone)} text={aggregate?.cloud_store?.label ?? '—'} />
        <StatusCard title="Missed window" tone={toneOf(aggregate?.missed?.tone)} text={aggregate?.missed?.label ?? '—'} />
        <StatusCard title="Automatic cycle" tone={toneOf(aggregate?.automatic_cycle?.tone)} text={aggregate?.automatic_cycle?.label ?? '—'} />
        <StatusCard title="R2 growth" tone={toneOf(aggregate?.growth_warning?.tone)} text={aggregate?.growth_warning?.label ?? '—'} />
        <StatusCard title="Restore readiness" tone={toneOf(aggregate?.restore_readiness?.tone)} text={aggregate?.restore_readiness?.label ?? '—'} />
      </div>

      <table className="nx-owner-sheet" style={{ marginBottom: 16 }}>
        <tbody>
          <tr>
            <th>Last successful backup</th>
            <td>{aggregate?.last_success?.label ?? aggregate?.last_success?.at ?? '—'}</td>
          </tr>
          <tr>
            <th>Last archive attempt</th>
            <td>{aggregate?.last_attempt?.label ?? '—'}</td>
          </tr>
          <tr>
            <th>Next scheduled run</th>
            <td>{aggregate?.schedule?.next_run_at ?? '—'} ({aggregate?.schedule?.daily_at ?? '02:30'} {aggregate?.schedule?.timezone ?? ''})</td>
          </tr>
          <tr>
            <th>Duration</th>
            <td>{aggregate?.last_success?.duration_sec != null ? `${aggregate.last_success.duration_sec}s` : '—'}</td>
          </tr>
          <tr>
            <th>Archive size</th>
            <td>{aggregate?.last_success?.archive_bytes != null ? `${aggregate.last_success.archive_bytes} bytes` : '—'}</td>
          </tr>
          <tr>
            <th>Storage files</th>
            <td>{aggregate?.last_success?.storage_file_count ?? '—'}</td>
          </tr>
          <tr>
            <th>SSD last sync</th>
            <td>{aggregate?.ssd?.last_synced_at ?? 'never'}</td>
          </tr>
          <tr>
            <th>Pending job</th>
            <td>{aggregate?.pending_job ? `${aggregate.pending_job.command} (${aggregate.pending_job.status})` : 'none'}</td>
          </tr>
          <tr>
            <th>Retention</th>
            <td>{aggregate?.storage_policy?.label ?? '—'}</td>
          </tr>
          <tr>
            <th>Cost forecast</th>
            <td>{aggregate?.cost_forecast?.label ?? '—'}</td>
          </tr>
          <tr>
            <th>R2 growth</th>
            <td>{aggregate?.growth_warning?.label ?? '—'}</td>
          </tr>
          <tr>
            <th>Automatic cycle</th>
            <td>{aggregate?.automatic_cycle?.label ?? '—'}</td>
          </tr>
        </tbody>
      </table>

      <h2 className="nx-owner-modules__title" style={{ fontSize: 16 }}>
        Components of last complete archive
      </h2>
      <p className="nx-owner-modules__subtitle">{aggregate?.last_success?.label ?? '—'}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {['postgres', 'auth', 'storage', 'git', 'config', 'secrets'].map((key) => (
          <Badge key={key} tone={toneOf(aggregate?.components?.[key]?.tone)}>
            {`${key}: ${aggregate?.components?.[key]?.label ?? 'unavailable'}`}
          </Badge>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <CommandButton action={action('backup.create')} busy={busy} onClick={() => void run('backup.create')} />
        <CommandButton action={action('backup.verify')} busy={busy} onClick={() => void run('backup.verify')} />
        <CommandButton action={action('backup.sync_ssd')} busy={busy} onClick={() => void run('backup.sync_ssd')} />
        <CommandButton action={action('backup.register_engine')} busy={busy} onClick={() => void run('backup.register_engine')} />
        <input
          aria-label="Daily backup time"
          value={scheduleAt}
          onChange={(e) => setScheduleAt(e.target.value)}
          style={{ width: 72, padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db', fontSize: 14 }}
        />
        <CommandButton
          action={action('backup.set_schedule')}
          busy={busy}
          onClick={() => void run('backup.set_schedule', { daily_at: scheduleAt })}
        />
      </div>
      {pairing?.code ? (
        <p className="nx-owner-modules__subtitle">
          Pairing code (valid until {pairing.expires_at}): <strong>{pairing.code}</strong>
          {pairing.engine_token ? (
            <>
              {' '}
              Render Cron env BACKUP_ENGINE_TOKEN (shown once): <strong>{pairing.engine_token}</strong>
            </>
          ) : null}
        </p>
      ) : null}

      <h2 className="nx-owner-modules__title" style={{ fontSize: 16 }}>History</h2>
      <table className="nx-owner-sheet" style={{ marginBottom: 16 }}>
        <thead>
          <tr>
            <th>Started</th>
            <th>Status</th>
            <th>Integrity</th>
            <th>SSD</th>
            <th>Files</th>
            <th>Error</th>
          </tr>
        </thead>
        <tbody>
          {(aggregate?.history ?? []).length === 0 ? (
            <tr>
              <td colSpan={6}>No backup runs recorded.</td>
            </tr>
          ) : (
            (aggregate?.history ?? []).map((row) => (
              <tr key={String(row.id)}>
                <td>{String(row.started_at ?? '—')}</td>
                <td>
                  <Badge tone={toneOf(row.status_tone)}>{String(row.display_status ?? row.status ?? '—')}</Badge>
                </td>
                <td>{String(row.integrity_status ?? '—')}</td>
                <td>{String(row.ssd_status ?? '—')}</td>
                <td>{String(row.storage_file_count ?? '—')}</td>
                <td>{String(row.error_text ?? '')}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <h2 className="nx-owner-modules__title" style={{ fontSize: 16 }}>Open restore limitations</h2>
      <ul>
        {(aggregate?.limitations ?? []).map((row) => (
          <li key={row.code}>{row.label}</li>
        ))}
      </ul>
    </div>
  );
}

function StatusCard({ title, tone, text }: { title: string; tone: Tone; text: string }) {
  return (
    <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, background: TONE_BG[tone] }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: TONE_FG[tone], marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 13, color: TONE_FG[tone] }}>{text}</div>
    </div>
  );
}

function CommandButton({
  action,
  busy,
  onClick,
}: {
  action: Action | undefined;
  busy: boolean;
  onClick: () => void;
}) {
  const enabled = Boolean(action?.enabled) && !busy;
  return (
    <button
      type="button"
      className="nx-btn nx-btn-taxes-compact"
      disabled={!enabled}
      title={action?.disabled_reason ?? ''}
      onClick={onClick}
    >
      {action?.label ?? '—'}
    </button>
  );
}
