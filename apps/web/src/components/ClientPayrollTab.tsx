import { useMemo, useState } from 'react';
import { apiJson, userFacingApiMessage } from '../api/client';
import { moduleClientOperationsPayrollCommands } from '../api/endpoints';
import { useI18n } from '../i18n/I18nProvider';
import { localizeSystemLabel } from '../lib/co-display-label.pure';
import type { ClientOperationsCaseResponse } from './ClientWorkspacePanel';
import type { PayrollFieldModel, PayrollLineModel, PayrollSectionModel, PayrollTabModel } from './payroll-tab-types';
import { ClientOperationsSectionEditButton } from './client-operations/ClientOperationsSectionEditButton';
import '../styles/nx-payroll-tab.css';
import '../styles/nx-workspace-payroll-tab.css';

function sectionIconHe(sectionKey: string): string {
  if (sectionKey === 'employer_details') return '🏢';
  if (sectionKey === 'deductions') return '🧾';
  if (sectionKey === 'bank') return '🏦';
  if (sectionKey === 'reporting') return '📅';
  if (sectionKey === 'process') return '🧩';
  if (sectionKey === 'complexity') return '⚙️';
  if (sectionKey === 'employees') return '👥';
  return '•';
}

function lineIconHe(lineKey: string): string {
  if (lineKey === 'email' || lineKey === 'contact_email') return '✉️';
  if (lineKey === 'phone' || lineKey === 'contact_phone') return '☎️';
  if (
    lineKey === 'form_102' ||
    lineKey === 'form_100' ||
    lineKey === 'form_126' ||
    lineKey === 'data_received_day' ||
    lineKey === 'salary_payment_day' ||
    lineKey === 'reporting_income_tax' ||
    lineKey === 'founded_year'
  ) {
    return '📅';
  }
  if (lineKey === 'bank_number' || lineKey === 'bank_branch' || lineKey === 'bank_account') return '🏦';
  if (
    lineKey === 'has_employees' ||
    lineKey === 'employees_count' ||
    lineKey === 'employees_chart' ||
    lineKey === 'special_arrangements'
  ) {
    return '👥';
  }
  if (
    lineKey === 'income_tax_deductions' ||
    lineKey === 'ni_deductions' ||
    lineKey === 'employer_id_bl' ||
    lineKey === 'postal_code'
  ) {
    return '🔢';
  }
  return '▫';
}

function findLine(section: PayrollSectionModel | null | undefined, lineKey: string): PayrollLineModel | undefined {
  return section?.lines.find((ln) => ln.line_key === lineKey);
}

function chartBarHeightPct(count: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(count) || count <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((count / max) * 100)));
}

function PayrollFieldInput({
  field,
  value,
  onChange,
  disabled,
  t,
  lang,
}: {
  field: PayrollFieldModel;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled: boolean;
  t: (key: string) => string;
  lang: string;
}) {
  if (field.type === 'textarea') {
    return (
      <textarea
        className="nx-fees-inp"
        rows={3}
        value={value == null ? '' : String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  if (field.type === 'select' && field.options) {
    return (
      <select dir={lang === 'he' ? 'rtl' : 'ltr'} className="nx-fees-inp" value={value == null ? '' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {localizeSystemLabel(t, o.label_key, o.label_he)}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'radio' && field.options) {
    return (
      <div style={{ display: 'flex', gap: 12 }}>
        {field.options.map((o) => (
          <label key={o.value} style={{ display: 'inline-flex', gap: 6 }}>
            <input type="radio" checked={String(value ?? '') === o.value} disabled={disabled} onChange={() => onChange(o.value)} />
            <span>{localizeSystemLabel(t, o.label_key, o.label_he)}</span>
          </label>
        ))}
      </div>
    );
  }
  return (
    <input
      type={field.type === 'number' ? 'number' : 'text'}
      className="nx-fees-inp"
      value={value == null ? '' : String(value)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function ClientPayrollTab({
  clientId,
  payrollTab,
  onCaseUpdated,
  registryQuery,
}: {
  clientId: string;
  payrollTab: PayrollTabModel;
  onCaseUpdated: (next: ClientOperationsCaseResponse) => void;
  registryQuery?: Record<string, unknown> | null;
}) {
  const { t, lang } = useI18n();
  const [editSection, setEditSection] = useState<PayrollSectionModel | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const canEdit = payrollTab.permissions.can_edit;
  const sectionByKey = useMemo(() => {
    const m = new Map<string, PayrollSectionModel>();
    for (const s of payrollTab.sections) m.set(s.section_key, s);
    return m;
  }, [payrollTab.sections]);

  const openSection = (s: PayrollSectionModel) => {
    if (!s.edit_action_key || !canEdit) return;
    const d: Record<string, unknown> = {};
    for (const f of s.edit_fields) d[f.key] = f.value;
    setDraft(d);
    setEditSection(s);
    setErr('');
  };

  const saveSection = async () => {
    if (!editSection?.edit_action_key) return;
    setBusy(true);
    setErr('');
    try {
      const registryPeriod =
        typeof registryQuery?.operational_period_key === 'string' ? registryQuery.operational_period_key.trim() : '';
      const payload =
        editSection.edit_action_key === 'update_payroll_employees'
          ? {
              employees_count: draft.employees_count,
              operational_period_key: registryPeriod || payrollTab.operational_period_key,
            }
          : draft;
      const out = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsPayrollCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({
          type: editSection.edit_action_key,
          expected_version: payrollTab.read_model_version,
          payload,
        }),
      });
      onCaseUpdated(out);
      setEditSection(null);
    } catch (e) {
      setErr(userFacingApiMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const employeesSection = sectionByKey.get('employees') ?? null;
  const processSection = sectionByKey.get('process') ?? null;
  const employerSection = sectionByKey.get('employer_details') ?? null;

  const employeesCountLine = findLine(employeesSection, 'employees_count');
  const payrollSoftwareLine = findLine(processSection, 'payroll_software');
  const employeesCountDisplay = employeesCountLine?.value_he ?? '—';
  const payrollSoftwareDisplay = payrollSoftwareLine?.value_he ?? '—';
  const editLabel = t('clientOperations.edit');

  const renderReportingBody = (s: PayrollSectionModel) => {
    const frequencyLine = findLine(s, 'reporting_income_tax');
    const formLines = s.lines.filter(
      (ln) => ln.line_key === 'form_102' || ln.line_key === 'form_100' || ln.line_key === 'form_126',
    );
    return (
      <div className="nx-payroll-reminders">
        {frequencyLine ? (
          <div className="nx-payroll-reminders-frequency">
            {localizeSystemLabel(t, frequencyLine.label_key, t('clientOperations.payroll.incomeTaxReporting'))}:{' '}
            {localizeSystemLabel(t, frequencyLine.value_key, frequencyLine.value_he ?? '—')}
          </div>
        ) : null}
        {formLines.map((ln) => (
          <div key={ln.line_key} className="nx-payroll-reminder-row">
            <span className="nx-payroll-reminder-form">{localizeSystemLabel(t, ln.label_key, ln.label_he)}</span>
            <span className="nx-payroll-reminder-value">{localizeSystemLabel(t, ln.value_key, ln.value_he)}</span>
          </div>
        ))}
      </div>
    );
  };

  const renderEmployeesBody = (s: PayrollSectionModel) => {
    const countLine = findLine(s, 'employees_count');
    return (
      <div className="nx-payroll-employees">
        <div className="nx-payroll-employees-count-wrap">
          <div className="nx-payroll-employees-count-label">
            {localizeSystemLabel(t, countLine?.label_key, t('clientOperations.payroll.employeeCount'))}
          </div>
          <div className="nx-payroll-employees-count-value">{countLine?.value_he ?? '—'}</div>
        </div>
      </div>
    );
  };

  const renderCard = (s: PayrollSectionModel) => {
    const allowEdit = canEdit && s.edit_action_key;
    const title = localizeSystemLabel(t, s.section_title_key, s.section_title_he);
    return (
      <section
        key={s.section_key}
        className={`nx-payroll-card nx-payroll-card--${s.section_key} ${payrollTab.status.has_employees ? '' : 'nx-payroll-card--inactive'}`}
      >
        <div className="nx-payroll-card-head">
          <h3 className="nx-payroll-card-title">
            <span className="nx-payroll-card-title-icon" aria-hidden>
              {sectionIconHe(s.section_key)}
            </span>
            {title}
          </h3>
          {allowEdit ? (
            <ClientOperationsSectionEditButton onClick={() => openSection(s)} label={editLabel} />
          ) : null}
        </div>
        <div className="nx-payroll-card-body">
          {s.section_key === 'reporting'
            ? renderReportingBody(s)
            : s.section_key === 'employees'
              ? renderEmployeesBody(s)
              : (
                <div className="nx-payroll-kv">
                  {s.lines.map((ln) => (
                    <div key={ln.line_key} className="nx-payroll-kv-row">
                      <span className="nx-payroll-kv-label">
                        <span className="nx-payroll-kv-icon" aria-hidden>
                          {lineIconHe(ln.line_key)}
                        </span>
                        {localizeSystemLabel(t, ln.label_key, ln.label_he)}
                      </span>
                      <span className="nx-payroll-kv-value">{localizeSystemLabel(t, ln.value_key, ln.value_he)}</span>
                    </div>
                  ))}
                </div>
              )}
        </div>
      </section>
    );
  };

  const renderTurnoverCard = () => {
    const chart = payrollTab.employees_chart;
    const points = chart?.points ?? [];
    const max = Math.max(0, ...points.map((p) => p.count));
    const title = localizeSystemLabel(t, chart?.title_key, chart?.title_he || t('clientOperations.payroll.turnoverChart'));
    const empty = localizeSystemLabel(t, chart?.empty_key, chart?.empty_he || t('clientOperations.payroll.turnoverEmpty'));
    return (
      <section className={`nx-payroll-card nx-payroll-card--turnover ${payrollTab.status.has_employees ? '' : 'nx-payroll-card--inactive'}`}>
        <div className="nx-payroll-card-head">
          <h3 className="nx-payroll-card-title">
            <span className="nx-payroll-card-title-icon" aria-hidden>
              📊
            </span>
            {title}
          </h3>
        </div>
        {points.length === 0 ? (
          <div className="nx-payroll-turnover-empty">{empty}</div>
        ) : (
          <div className="nx-payroll-turnover-chart">
            {points.map((point) => (
              <div key={point.period_key} className="nx-payroll-turnover-bar-wrap">
                <span className="nx-payroll-turnover-bar-count">{point.count}</span>
                <span className="nx-payroll-turnover-bar-plot">
                  <span className="nx-payroll-turnover-bar" style={{ height: `${chartBarHeightPct(point.count, max)}%` }} />
                </span>
                <span className="nx-payroll-turnover-bar-label">{point.label_he}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="nx-payroll-tab-root nx-ws-payroll">
      <div className="nx-payroll-tab-shell">
        <div className="nx-payroll-root">
          <div className="nx-payroll-meta-strip">
            <div className="nx-payroll-meta-item">
              <span className="nx-payroll-meta-label">{t('clientOperations.payroll.payrollStatus')}</span>
              <span className="nx-payroll-meta-value">
                {payrollTab.status.has_employees ? t('clientOperations.payroll.active') : t('clientOperations.payroll.inactive')}
              </span>
            </div>
            <div className="nx-payroll-meta-item">
              <span className="nx-payroll-meta-label">{t('clientOperations.payroll.employeeCount')}</span>
              <span className="nx-payroll-meta-value">{employeesCountDisplay}</span>
            </div>
            <div className="nx-payroll-meta-item">
              <span className="nx-payroll-meta-label">{t('clientOperations.payroll.payrollSoftware')}</span>
              <span className="nx-payroll-meta-value">{payrollSoftwareDisplay}</span>
            </div>
            <div className="nx-payroll-meta-item">
              <span className="nx-payroll-meta-label">{t('clientOperations.payroll.lastUpdated')}</span>
              <span className="nx-payroll-meta-value">—</span>
            </div>
            {!payrollTab.status.has_employees ? (
              <span className="nx-payroll-status-badge">{t('clientOperations.payroll.inactive')}</span>
            ) : null}
          </div>

          <div className="nx-payroll-grid">
            <div className="nx-payroll-col nx-payroll-col--employer-stack">
              {employerSection ? renderCard(employerSection) : null}
              {employeesSection ? renderCard(employeesSection) : null}
            </div>
            <div className="nx-payroll-col nx-payroll-col--process-wide">
              {processSection ? renderCard(processSection) : null}
            </div>
            <div className="nx-payroll-col nx-payroll-col--deductions">
              {sectionByKey.get('deductions') ? renderCard(sectionByKey.get('deductions')!) : null}
            </div>
            <div className="nx-payroll-col nx-payroll-col--bank">
              {sectionByKey.get('bank') ? renderCard(sectionByKey.get('bank')!) : null}
            </div>
            <div className="nx-payroll-col nx-payroll-col--row-turnover">
              {renderTurnoverCard()}
            </div>
            <div className="nx-payroll-col nx-payroll-col--complexity">
              {sectionByKey.get('complexity') ? renderCard(sectionByKey.get('complexity')!) : null}
            </div>
          </div>

          {err ? <p className="nx-fees-save-error">{err}</p> : null}
        </div>
      </div>

      {editSection ? (
        <div className="nx-modal-overlay" role="presentation" dir={lang === 'he' ? 'rtl' : 'ltr'} onClick={(e) => e.target === e.currentTarget && !busy && setEditSection(null)}>
          <div
            className={`nx-modal nx-fees-editor-modal${
              editSection.section_key === 'deductions'
                ? ' nx-payroll-editor-modal nx-payroll-editor-modal--compact'
                : editSection.section_key === 'employer_details' ||
                    editSection.section_key === 'employees' ||
                    editSection.section_key === 'process' ||
                    editSection.section_key === 'bank' ||
                    editSection.section_key === 'complexity'
                  ? ' nx-payroll-editor-modal nx-payroll-editor-modal--employer'
                  : ''
            }`}
            role="dialog"
            aria-modal="true"
            dir={lang === 'he' ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nx-modal-header">
              <div className="nx-modal-title-wrap">
                <h2 className="nx-modal-title">{localizeSystemLabel(t, editSection.section_title_key, editSection.section_title_he)}</h2>
              </div>
              <button type="button" className="nx-modal-close" onClick={() => setEditSection(null)} disabled={busy}>
                ×
              </button>
            </div>
            <div className="nx-modal-body nx-fees-editor-modal-body">
              {editSection.edit_fields.map((f) => (
                <div key={f.key} className="client-field">
                  <div className="client-field-label">{localizeSystemLabel(t, f.label_key, f.label_he)}</div>
                  <PayrollFieldInput
                    field={f}
                    value={draft[f.key]}
                    disabled={busy}
                    t={t}
                    lang={lang}
                    onChange={(v) => setDraft((x) => ({ ...x, [f.key]: v }))}
                  />
                </div>
              ))}
              {err ? <p className="nx-fees-save-error">{err}</p> : null}
            </div>
            <div className="nx-modal-footer nx-tax-nested-modal-footer">
              <button type="button" className="nx-btn nx-btn-primary nx-btn-taxes-compact" disabled={busy} onClick={() => void saveSection()}>
                {busy ? t('clientOperations.saving') : t('clientOperations.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
