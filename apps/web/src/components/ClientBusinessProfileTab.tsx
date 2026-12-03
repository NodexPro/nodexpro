import { Fragment, useEffect, useMemo, useState } from 'react';
import { apiJson, type ApiError } from '../api/client';
import { moduleClientOperationsAccountingCommands } from '../api/endpoints';
import { useI18n } from '../i18n/I18nProvider';
import { localizeSystemLabel } from '../lib/co-display-label.pure';
import type { ClientOperationsCaseResponse } from './ClientWorkspacePanel';
import { WorkspaceNestedDialogClose } from './WorkspaceNestedDialogClose';
import '../styles/nx-modal.css';
import '../styles/nx-workspace-accounting-tab.css';

export type BusinessProfileSectionFieldKey =
  | 'business_domain'
  | 'business_activity_description'
  | 'business_address'
  | 'private_address'
  | 'business_operation_mode'
  | 'primary_customer_type'
  | 'is_seasonal_business'
  | 'peak_months'
  | 'business_open_date'
  | 'business_close_date';

export type BusinessProfileFieldType = 'text' | 'textarea' | 'enum_single' | 'boolean' | 'multi_enum' | 'date';

export type BusinessProfileOption = {
  value: string | number | boolean;
  label: string;
  label_key?: string;
};

export type ClientBusinessProfileField = {
  key: BusinessProfileSectionFieldKey;
  label: string;
  label_key?: string;
  type: BusinessProfileFieldType;
  value: string | boolean | number[] | null;
  options?: BusinessProfileOption[];
  required: boolean;
  editable: boolean;
  visible: boolean;
  max_length?: number;
  validation?: Array<{ rule_key: string; message_he: string; message_key?: string }>;
  group_key: string;
  group_label: string;
  group_label_key?: string;
  group_order: number;
  row_order: number;
};

export type ClientBusinessProfileSectionResponse = {
  section_key: 'business_profile';
  section_label: string;
  section_label_key?: string;
  permissions: {
    can_view_business_profile: boolean;
    can_edit_business_profile: boolean;
  };
  version: number;
  fields: ClientBusinessProfileField[];
};

function asStringOrNull(v: string | null | undefined): string | null {
  const s = (v ?? '').trim();
  return s ? s : null;
}

function asDateInputValue(v: string | null | undefined): string {
  return v ?? '';
}

const BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS = new Set<BusinessProfileSectionFieldKey>([
  'peak_months',
  'business_close_date',
]);

function formatDateForLang(iso: string | null | undefined, lang: string): string {
  if (!iso) return '—';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const d = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const loc = lang === 'he' ? 'he-IL' : lang === 'ru' ? 'ru-RU' : 'en-GB';
  return d.toLocaleDateString(loc, dateOnly ? { timeZone: 'UTC' } : undefined);
}

function optionLabel(t: (key: string) => string, o: BusinessProfileOption | undefined, fallback: string): string {
  if (!o) return fallback;
  return localizeSystemLabel(t, o.label_key, o.label);
}

function formatDisplayValue(
  f: ClientBusinessProfileField,
  value: unknown,
  t: (key: string) => string,
  lang: string,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (f.type === 'boolean') {
    const o = (f.options ?? []).find((x) => x.value === value);
    return optionLabel(t, o, value ? t('clientOperations.yes') : t('clientOperations.no'));
  }
  if (f.type === 'enum_single') {
    const o = (f.options ?? []).find((x) => String(x.value) === String(value));
    return optionLabel(t, o, String(value));
  }
  if (f.type === 'multi_enum') {
    const arr = Array.isArray(value) ? (value as number[]) : [];
    if (!arr.length) return '—';
    return arr
      .map((n) => {
        const o = (f.options ?? []).find((opt) => Number(opt.value) === n);
        return optionLabel(t, o, String(n));
      })
      .join(', ');
  }
  if (f.type === 'date') return formatDateForLang(String(value), lang);
  return String(value);
}

export function ClientBusinessProfileTab({
  clientId,
  section,
  onCaseUpdated,
}: {
  clientId: string;
  section: ClientBusinessProfileSectionResponse;
  onCaseUpdated: (next: ClientOperationsCaseResponse) => void;
}) {
  const { t, lang } = useI18n();
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState<Record<BusinessProfileSectionFieldKey, unknown>>(() => {
    const init: Record<BusinessProfileSectionFieldKey, unknown> = {} as any;
    for (const f of section.fields) init[f.key] = f.value;
    return init;
  });
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveErrorHe, setSaveErrorHe] = useState('');
  const [saveSuccessHe, setSaveSuccessHe] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<BusinessProfileSectionFieldKey, string>>>(() => ({}));

  const canEdit = section.permissions.can_edit_business_profile;

  const fieldOrder = useMemo(() => {
    return section.fields
      .filter((f) => f.visible && !BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS.has(f.key))
      .sort((a, b) => a.group_order - b.group_order || a.row_order - b.row_order || a.label.localeCompare(b.label));
  }, [section.fields]);

  const editorGroups = useMemo(() => {
    const grouped = fieldOrder.reduce<
      Map<string, { key: string; title: string; order: number; fields: ClientBusinessProfileField[] }>
    >((acc, f) => {
      const ex = acc.get(f.group_key);
      if (ex) {
        ex.fields.push(f);
        return acc;
      }
      acc.set(f.group_key, {
        key: f.group_key,
        title: localizeSystemLabel(t, f.group_label_key, f.group_label),
        order: f.group_order,
        fields: [f],
      });
      return acc;
    }, new Map());
    return Array.from(grouped.values()).sort((a, b) => a.order - b.order);
  }, [fieldOrder, t]);

  const profileGroups = useMemo(() => {
    const grouped = section.fields
      .filter((f) => f.visible)
      .reduce<Map<string, { key: string; title: string; order: number; fields: ClientBusinessProfileField[] }>>(
        (acc, f) => {
          const ex = acc.get(f.group_key);
          if (ex) {
            ex.fields.push(f);
            return acc;
          }
          acc.set(f.group_key, {
            key: f.group_key,
            title: localizeSystemLabel(t, f.group_label_key, f.group_label),
            order: f.group_order,
            fields: [f],
          });
          return acc;
        },
        new Map(),
      );

    return Array.from(grouped.values())
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
      .map((g) => ({
        ...g,
        fields: g.fields.sort((a, b) => a.row_order - b.row_order || a.label.localeCompare(b.label)),
      }));
  }, [section.fields, t]);

  const resetFromSection = () => {
    const init: Record<BusinessProfileSectionFieldKey, unknown> = {} as any;
    for (const f of section.fields) init[f.key] = f.value;
    setDraft(init);
    setFieldErrors({});
    setSaveErrorHe('');
    setSaveSuccessHe('');
  };

  useEffect(() => {
    resetFromSection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.version, clientId]);

  const openEditModal = () => {
    resetFromSection();
    setEditOpen(true);
  };

  const closeEditModal = () => {
    if (saveBusy) return;
    resetFromSection();
    setEditOpen(false);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    setSaveBusy(true);
    setSaveErrorHe('');
    setSaveSuccessHe('');
    setFieldErrors({});
    try {
      const payload = {
        expected_version: section.version,
        business_domain: asStringOrNull(draft.business_domain as string | null | undefined),
        business_activity_description: asStringOrNull(draft.business_activity_description as string | null | undefined),
        business_address: asStringOrNull(draft.business_address as string | null | undefined),
        private_address: asStringOrNull(draft.private_address as string | null | undefined),
        business_operation_mode: (draft.business_operation_mode as string | null | undefined) ?? null,
        primary_customer_type: (draft.primary_customer_type as string | null | undefined) ?? null,
        is_seasonal_business: Boolean(draft.is_seasonal_business),
        peak_months: Array.isArray(draft.peak_months) ? (draft.peak_months as number[]) : [],
        business_open_date: (draft.business_open_date as string | null | undefined) ?? null,
        business_close_date: (draft.business_close_date as string | null | undefined) ?? null,
      };

      const fullCase = await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAccountingCommands(clientId), {
        method: 'POST',
        body: JSON.stringify({ type: 'save_accounting_business_profile', payload }),
      });
      onCaseUpdated(fullCase);
      setSaveSuccessHe(t('clientOperations.taxes.saveSuccess'));
      setEditOpen(false);
    } catch (e) {
      const ae = e as ApiError;
      const raw = ae.details?.field_errors;
      if (Array.isArray(raw)) {
        const fe: Partial<Record<BusinessProfileSectionFieldKey, string>> = {};
        for (const item of raw as Array<{ key?: string; message_he?: string; message_key?: string }>) {
          if (!item.key) continue;
          const text = item.message_key
            ? localizeSystemLabel(t, item.message_key, item.message_he ?? '')
            : item.message_he;
          if (text) fe[item.key as BusinessProfileSectionFieldKey] = text;
        }
        setFieldErrors(fe);
      }
      const errKey = typeof ae.details?.message_key === 'string' ? ae.details.message_key : '';
      if (errKey) setSaveErrorHe(localizeSystemLabel(t, errKey, ae.message ?? ''));
      else if (ae.message) setSaveErrorHe(ae.message);
      else setSaveErrorHe(t('clientOperations.saveError'));
    } finally {
      setSaveBusy(false);
    }
  };

  const renderReadOnlyGrid = () => (
    <div className="nx-ws-accounting-profile-groups">
      {profileGroups.map((g) => (
        <div key={g.key} className="nx-ws-accounting-profile-group">
          <h4 className="nx-ws-accounting-profile-group__title">{g.title}</h4>
          <dl className="nx-ws-accounting-card__rows">
            {g.fields.map((f) => (
              <div key={f.key} className="nx-ws-accounting-row">
                <dt className="nx-ws-accounting-row__label">
                  {localizeSystemLabel(t, f.label_key, f.label)}
                  {f.required ? ' *' : null}
                </dt>
                <dd
                  className="nx-ws-accounting-row__value"
                  style={f.type === 'textarea' ? { whiteSpace: 'pre-wrap' } : undefined}
                >
                  {formatDisplayValue(f, f.value, t, lang)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );

  const renderEditorGrid = () => (
    <div className="client-profile-grid">
      {editorGroups.map((g) => (
        <Fragment key={g.key}>
          <div className="client-field client-field-full">
            <div className="client-field-label" style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>
              {g.title}
            </div>
          </div>
          {g.fields.map((f) => {
          const fieldError = fieldErrors[f.key];

          const fieldLabel = localizeSystemLabel(t, f.label_key, f.label);
          const commonLabel = (
            <div className="client-field-label">
              {fieldLabel}
              {f.required ? ' *' : null}
            </div>
          );

          const commonError = fieldError ? (
            <div style={{ marginTop: 6, color: '#b91c1c', fontWeight: 700, fontSize: 12 }}>{fieldError}</div>
          ) : null;

          const disabled = !f.editable || saveBusy;

          if (f.type === 'text') {
            return (
              <div key={f.key} className="client-field">
                {commonLabel}
                <div className="client-field-box">
                  <input
                    value={(draft[f.key] as string | null | undefined) ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    aria-label={fieldLabel}
                    disabled={disabled}
                    maxLength={f.max_length}
                    style={{ border: 'none', background: 'transparent', boxShadow: 'none', padding: 0, width: '100%', outline: 'none', font: 'inherit' }}
                  />
                </div>
                {commonError}
              </div>
            );
          }

          if (f.type === 'textarea') {
            return (
              <div key={f.key} className="client-field client-field-full">
                {commonLabel}
                <div className="client-field-box">
                  <textarea
                    value={(draft[f.key] as string | null | undefined) ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    aria-label={fieldLabel}
                    disabled={disabled}
                    maxLength={f.max_length}
                    rows={3}
                    style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 10, width: '100%', outline: 'none', font: 'inherit', resize: 'vertical' }}
                  />
                </div>
                {commonError}
              </div>
            );
          }

          if (f.type === 'enum_single') {
            const empty = !((draft[f.key] as string | null | undefined) ?? '');
            return (
              <div key={f.key} className="client-field">
                {commonLabel}
                <div className="client-field-box">
                  <select
                    value={(draft[f.key] as string | null | undefined) ?? ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        [f.key]: e.target.value ? e.target.value : null,
                      }))
                    }
                    aria-label={fieldLabel}
                    disabled={disabled}
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    className={empty ? 'client-field-select-choose' : undefined}
                    style={{ border: 'none', background: 'transparent', padding: 0, width: '100%', outline: 'none', font: 'inherit', appearance: 'none' }}
                  >
                    <option value="">{empty ? t('clientOperations.choose') : '—'}</option>
                    {(f.options ?? []).map((o) => (
                      <option key={String(o.value)} value={String(o.value)}>
                        {localizeSystemLabel(t, o.label_key, o.label)}
                      </option>
                    ))}
                  </select>
                </div>
                {commonError}
              </div>
            );
          }

          if (f.type === 'boolean') {
            const boolVal = Boolean(draft[f.key]);
            return (
              <div key={f.key} className="client-field">
                {commonLabel}
                <div className="client-field-box">
                  <select
                    value={boolVal ? 'true' : 'false'}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value === 'true' }))}
                    aria-label={fieldLabel}
                    disabled={disabled}
                    dir={lang === 'he' ? 'rtl' : 'ltr'}
                    style={{ border: 'none', background: 'transparent', padding: 0, width: '100%', outline: 'none', font: 'inherit', appearance: 'none' }}
                  >
                    {(f.options ?? []).map((o) => (
                      <option key={String(o.value)} value={o.value ? 'true' : 'false'}>
                        {localizeSystemLabel(t, o.label_key, o.label)}
                      </option>
                    ))}
                  </select>
                </div>
                {commonError}
              </div>
            );
          }

          if (f.type === 'date') {
            return (
              <div key={f.key} className="client-field">
                {commonLabel}
                <div className="client-field-box">
                  <input
                    type="date"
                    value={asDateInputValue(draft[f.key] as string | null | undefined)}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        [f.key]: e.target.value ? e.target.value : null,
                      }))
                    }
                    aria-label={fieldLabel}
                    disabled={disabled}
                    style={{ border: 'none', background: 'transparent', boxShadow: 'none', padding: 0, width: '100%', outline: 'none', font: 'inherit' }}
                  />
                </div>
                {commonError}
              </div>
            );
          }

          if (f.type === 'multi_enum') {
            const selected = Array.isArray(draft[f.key]) ? (draft[f.key] as number[]) : [];
            const selectedSet = new Set(selected);
            return (
              <div key={f.key} className="client-field client-field-full">
                {commonLabel}
                <div className="client-field-box">
                  <div className="nx-peak-months-row">
                    {(f.options ?? []).map((o) => {
                      const month = Number(o.value);
                      const checked = selectedSet.has(month);
                      return (
                        <label key={String(o.value)} style={{ display: 'inline-flex', gap: 8, alignItems: 'center', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.7 : 1 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={(e) => {
                              const next = new Set(selectedSet);
                              if (e.target.checked) next.add(month);
                              else next.delete(month);
                              setDraft((d) => ({ ...d, [f.key]: Array.from(next).sort((a, b) => a - b) }));
                            }}
                          />
                          <span>{localizeSystemLabel(t, o.label_key, o.label)}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                {commonError}
              </div>
            );
          }

          return null;
        })}
        </Fragment>
      ))}
    </div>
  );

  return (
    <>
      <section className="nx-ws-accounting-card" data-section-key="business_profile">
        <div className="nx-ws-accounting-card__head">
          <h3 className="nx-ws-accounting-card__title">
            {localizeSystemLabel(t, section.section_label_key, section.section_label)}
          </h3>
          {canEdit ? (
            <button
              type="button"
              className="nx-taxes-section-edit-btn"
              onClick={openEditModal}
              aria-label={t('clientOperations.editBusinessProfile')}
              title={t('clientOperations.editBusinessProfile')}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
          ) : null}
        </div>
        {saveSuccessHe && !editOpen ? (
          <span className="nx-workspace-save-success" role="status" aria-live="polite" style={{ display: 'block', marginBottom: 8 }}>
            {saveSuccessHe}
          </span>
        ) : null}
        {renderReadOnlyGrid()}
      </section>

      {editOpen ? (
        <div
          className="nx-modal-overlay"
          style={{ zIndex: 10000 }}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
        >
          <div className="nx-modal nx-accounting-editor-modal" role="dialog" aria-modal="true" style={{ maxWidth: 720 }} dir={lang === 'he' ? 'rtl' : 'ltr'} onClick={(e) => e.stopPropagation()}>
            <div className="nx-modal-header">
              <h3 className="nx-modal-title">{localizeSystemLabel(t, section.section_label_key, section.section_label)}</h3>
              <WorkspaceNestedDialogClose disabled={saveBusy} onClick={closeEditModal} />
            </div>
            <div className="nx-modal-body" style={{ flex: '0 1 auto' }}>
              {renderEditorGrid()}
              {saveErrorHe ? (
                <p style={{ color: '#b91c1c', fontWeight: 700, margin: '12px 0 0', fontSize: 14 }}>{saveErrorHe}</p>
              ) : null}
            </div>
            <div className="nx-modal-footer nx-tax-nested-modal-footer" style={{ justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
              {canEdit ? (
                <>
                  <button type="button" className="nx-btn nx-btn-primary nx-btn-taxes-compact" style={{ minWidth: 96 }} onClick={() => void handleSave()} disabled={saveBusy}>
                    {saveBusy ? t('clientOperations.saving') : t('clientOperations.save')}
                  </button>
                  <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" style={{ minWidth: 96 }} onClick={closeEditModal} disabled={saveBusy}>
                    {t('clientOperations.cancel')}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
