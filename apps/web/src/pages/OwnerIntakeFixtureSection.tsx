import { useEffect, useState } from 'react';
import { apiJson, ApiError, userFacingApiMessage } from '../api/client';
import { OWNER } from '../api/endpoints';
import './owner-modules/nx-owner-modules.css';

type ReceivedFile = {
  id?: string;
  file_name?: string;
  byte_size?: number;
  received_at?: string;
};
type Received = {
  folder_visible?: boolean;
  folder_name?: string;
  unread_count?: number;
  files?: ReceivedFile[];
};
type FixtureFile = {
  file_name?: string;
  mime?: string;
  sha256?: string;
  content_base64?: string;
  byte_size?: number;
};
type Scope = {
  tab_scope?: string;
  title?: { he?: string; en?: string };
  collect_path?: string;
  collect_url?: string;
  received?: Received;
};
type Action = {
  action_key: string;
  label: string;
  enabled: boolean;
  tab_scope?: 'annual_report' | 'capital_declaration';
};
type Aggregate = {
  aggregate_key?: string;
  started?: boolean;
  test_mode?: boolean;
  production_gate_open?: boolean;
  scan_kind?: string;
  disclaimer?: { he?: string; en?: string; ru?: string };
  test_client?: { display_name?: string; tax_id?: string };
  fixture_files?: FixtureFile[];
  annual?: Scope | null;
  capital?: Scope | null;
  allowed_actions?: Action[];
};

function downloadFixture(file: FixtureFile) {
  const raw = String(file.content_base64 ?? '');
  if (!raw || !file.file_name) return;
  const bytes = Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes], { type: file.mime || 'application/octet-stream' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = file.file_name;
  a.click();
  URL.revokeObjectURL(href);
}

function ScopeCard({
  title,
  scope,
  onAck,
  ackBusy,
}: {
  title: string;
  scope: Scope | null | undefined;
  onAck: () => void;
  ackBusy: boolean;
}) {
  if (!scope) {
    return (
      <section className="nx-owner-modules" style={{ marginTop: 16 }}>
        <h2 className="nx-owner-modules__title">{title}</h2>
        <p className="nx-owner-modules__subtitle">Start the test to mint the collect link.</p>
      </section>
    );
  }
  const received = scope.received ?? {};
  const files = Array.isArray(received.files) ? received.files : [];
  const href = scope.collect_path || scope.collect_url || '';
  return (
    <section className="nx-owner-modules" style={{ marginTop: 16 }}>
      <h2 className="nx-owner-modules__title">{scope.title?.he || title}</h2>
      <p className="nx-owner-modules__subtitle">{scope.title?.en || title}</p>
      {href ? (
        <p>
          <a className="nx-owner-sheet__link" href={href} target="_blank" rel="noreferrer">
            לצרף ולשלוח מסמכים
          </a>
        </p>
      ) : (
        <p className="nx-owner-modules__subtitle">
          Collect link is issued only by Start and is not stored. Press Start again to mint a new link.
          Previous links stay valid until revoked.
        </p>
      )}
      <p>
        Folder: <strong>{received.folder_visible ? received.folder_name : 'not created yet'}</strong>
        {' · '}
        Unread: <strong>{Number(received.unread_count ?? 0)}</strong>
      </p>
      <ul>
        {files.map((file) => (
          <li key={file.id || file.file_name}>
            {file.file_name} · {file.byte_size} bytes
          </li>
        ))}
      </ul>
      <button type="button" className="nx-btn nx-btn-taxes-compact" disabled={ackBusy} onClick={onAck}>
        Mark folder viewed
      </button>
    </section>
  );
}

export function OwnerIntakeFixtureSection() {
  const [aggregate, setAggregate] = useState<Aggregate | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await apiJson<Aggregate>(OWNER.intakeFixture);
    setAggregate(data);
  }

  useEffect(() => {
    let cancelled = false;
    void load().catch((e) => {
      if (!cancelled) setError(e instanceof ApiError ? userFacingApiMessage(e, 'en') : 'Failed to load');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(command: string, payload: Record<string, unknown> = {}) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const out = await apiJson<{ refreshed?: { aggregate?: Aggregate } }>(OWNER.command, {
        method: 'POST',
        body: JSON.stringify({ command, payload }),
      });
      if (out.refreshed?.aggregate) setAggregate(out.refreshed.aggregate);
      else await load();
    } catch (e) {
      setError(e instanceof ApiError ? userFacingApiMessage(e, 'en') : 'Command failed');
    } finally {
      setBusy(false);
    }
  }

  const startAction = (aggregate?.allowed_actions ?? []).find((a) => a.action_key === 'start_owner_intake_fixture');
  const annualAck = (aggregate?.allowed_actions ?? []).find(
    (a) => a.action_key === 'ack_owner_intake_fixture_documents' && a.tab_scope === 'annual_report',
  );
  const capitalAck = (aggregate?.allowed_actions ?? []).find(
    (a) => a.action_key === 'ack_owner_intake_fixture_documents' && a.tab_scope === 'capital_declaration',
  );

  return (
    <div className="nx-owner-modules">
      <p className="nx-owner-intake-test-banner" role="status">
        TEST MODE — isolated owner fixture. Not a real antivirus scan. Production gate for real clients stays{' '}
        {aggregate?.production_gate_open ? 'ON' : 'OFF'}.
      </p>
      <h1 className="nx-owner-modules__title">Secure document intake test</h1>
      <p className="nx-owner-modules__subtitle">{aggregate?.disclaimer?.en}</p>
      {error ? <p style={{ color: '#b91c1c' }}>{error}</p> : null}
      <p>
        Test client: <strong>{aggregate?.test_client?.display_name}</strong>
        {' · '}
        ת״ז: <strong>{aggregate?.test_client?.tax_id}</strong>
      </p>
      <p>
        Scan kind: <code>{aggregate?.scan_kind}</code> — never treat this as ClamAV.
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        <button
          type="button"
          className="nx-btn nx-btn-primary nx-btn-taxes-compact"
          disabled={busy || startAction?.enabled === false}
          onClick={() => void run('start_owner_intake_fixture')}
        >
          {startAction?.label || 'Start isolated intake test'}
        </button>
        <button type="button" className="nx-btn nx-btn-taxes-compact" disabled={busy} onClick={() => void load()}>
          Refresh results
        </button>
      </div>
      <h2 className="nx-owner-modules__title">Prepared files (SHA-256 allowlist only)</h2>
      <table className="nx-owner-sheet">
        <thead>
          <tr>
            <th>File</th>
            <th>SHA-256</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(aggregate?.fixture_files ?? []).map((file) => (
            <tr key={file.file_name}>
              <td>{file.file_name}</td>
              <td>
                <code>{file.sha256}</code>
              </td>
              <td>
                <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={() => downloadFixture(file)}>
                  Download
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ScopeCard
        title="Annual Report"
        scope={aggregate?.annual}
        ackBusy={busy || annualAck?.enabled === false}
        onAck={() => void run('ack_owner_intake_fixture_documents', { tab_scope: 'annual_report' })}
      />
      <ScopeCard
        title="Capital Declaration"
        scope={aggregate?.capital}
        ackBusy={busy || capitalAck?.enabled === false}
        onAck={() => void run('ack_owner_intake_fixture_documents', { tab_scope: 'capital_declaration' })}
      />
    </div>
  );
}
