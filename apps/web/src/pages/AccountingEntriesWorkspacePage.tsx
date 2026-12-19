import { useCallback, useEffect, useState } from 'react';
import { apiJson } from '../api/client';
import { ACCOUNTING_BASE } from '../api/endpoints';
import { useI18n } from '../i18n/I18nProvider';
import '../styles/nx-glass-surface.css';
import '../styles/nx-office-deep-ocean.css';

type JournalPage = { limit: number; offset: number; has_more: boolean; total: number };

type JournalRow = {
  entry_id: string;
  entry_date: string;
  description: string | null;
  period_label: string;
  category_name: string;
  direction: string;
  amount: number;
  currency: string;
  posting_state: string;
  status: string;
};

type JournalAggregate = {
  aggregate_key: 'accounting_entries_workspace_aggregate';
  title: string;
  status: { code: string; label: string };
  sections: {
    summary_cards: Array<{ key: string; label: string; value: string }>;
    empty_state: { visible: boolean; title: string; description: string | null };
  };
  table: {
    columns: Array<{ key: string; label: string }>;
    rows: JournalRow[];
    page: JournalPage;
  };
  financial_totals: {
    totals_by_direction: Array<{ direction: string; amount_total: number; currency: string }>;
    entry_count: number;
  } | null;
};

function journalUrl(page: { limit: number; offset: number }) {
  const params = new URLSearchParams();
  params.set('limit', String(page.limit));
  params.set('offset', String(page.offset));
  return `${ACCOUNTING_BASE.entriesWorkspace}?${params.toString()}`;
}

export function AccountingEntriesWorkspacePage() {
  const { t, lang } = useI18n();
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const [aggregate, setAggregate] = useState<JournalAggregate | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (nextOffset: number, limit = 200, signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const data = await apiJson<JournalAggregate>(journalUrl({ limit, offset: nextOffset }), {
        signal,
      });
      setAggregate(data);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void load(0, 200, ac.signal);
    return () => ac.abort();
  }, [load]);

  const page = aggregate?.table.page;
  const showPrev = Boolean(page && page.offset > 0);
  const showNext = Boolean(page && page.has_more);

  return (
    <div className="nx-glass-page" dir={dir}>
      <h1>{aggregate?.title ?? t('nav.accountingBase')}</h1>
      {aggregate?.status?.label ? <p>{aggregate.status.label}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {loading && !aggregate ? <p>{t('smartArchive.loading')}</p> : null}
      {aggregate?.sections.summary_cards?.length ? (
        <ul>
          {aggregate.sections.summary_cards.map((card) => (
            <li key={card.key}>
              {card.label}: {card.value}
            </li>
          ))}
        </ul>
      ) : null}
      {aggregate?.financial_totals ? (
        <section>
          <h2>{t('nav.accountingBase')}</h2>
          <p>
            {aggregate.financial_totals.entry_count}
          </p>
          <ul>
            {aggregate.financial_totals.totals_by_direction.map((row) => (
              <li key={`${row.direction}:${row.currency}`}>
                {row.direction}: {row.amount_total} {row.currency}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {aggregate?.sections.empty_state.visible ? (
        <p>{aggregate.sections.empty_state.description ?? aggregate.sections.empty_state.title}</p>
      ) : (
        <table>
          <thead>
            <tr>
              {(aggregate?.table.columns ?? []).map((column) => (
                <th key={column.key}>{column.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(aggregate?.table.rows ?? []).map((row) => (
              <tr key={row.entry_id}>
                <td>{row.entry_date}</td>
                <td>{row.description ?? ''}</td>
                <td>{row.period_label}</td>
                <td>{row.category_name}</td>
                <td>{row.direction}</td>
                <td>
                  {row.amount} {row.currency}
                </td>
                <td>{row.posting_state}</td>
                <td>{row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {page && (showPrev || showNext) ? (
        <div>
          {showPrev ? (
            <button
              type="button"
              className="nx-btn nx-btn-taxes-compact"
              disabled={loading}
              onClick={() => void load(Math.max(0, page.offset - page.limit), page.limit)}
            >
              {t('clients.previous')}
            </button>
          ) : null}
          {showNext ? (
            <button
              type="button"
              className="nx-btn nx-btn-taxes-compact"
              disabled={loading}
              onClick={() => void load(page.offset + page.limit, page.limit)}
            >
              {t('clients.next')}
            </button>
          ) : null}
          <span>
            {page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} / {page.total}
          </span>
        </div>
      ) : null}
    </div>
  );
}
