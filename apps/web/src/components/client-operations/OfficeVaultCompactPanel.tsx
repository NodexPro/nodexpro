import { useEffect, useState } from 'react';
import { apiJson, userFacingApiMessage } from '../../api/client';
import { OFFICE_VAULT } from '../../api/endpoints';
import { useI18n } from '../../i18n/I18nProvider';

type UnknownRecord = Record<string, unknown>;

export function OfficeVaultCompactPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [aggregate, setAggregate] = useState<UnknownRecord | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    setError('');
    void apiJson<UnknownRecord>(OFFICE_VAULT.aggregate)
      .then((data) => {
        if (!cancelled) setAggregate(data);
      })
      .catch((e) => {
        if (!cancelled) setError(userFacingApiMessage(e));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const entitlement = (aggregate?.entitlement ?? {}) as UnknownRecord;
  const quota = (aggregate?.quota ?? entitlement.quota ?? {}) as UnknownRecord;
  const installer = (aggregate?.installer ?? {}) as UnknownRecord;
  const devices = Array.isArray(aggregate?.devices) ? (aggregate?.devices as UnknownRecord[]) : [];

  return (
    <div className="nx-ov-panel-overlay" data-testid="office-vault-compact-panel">
      <section className="nx-ov-panel" role="dialog" aria-labelledby="office-vault-panel-title">
        <header className="nx-ov-panel__header">
          <h2 id="office-vault-panel-title">{t('officeVault.archive')}</h2>
          <button type="button" className="nx-btn nx-btn-taxes-compact" onClick={onClose}>
            {t('officeVault.close')}
          </button>
        </header>
        {busy ? <p className="nx-ov-panel__status">{t('officeVault.loading')}</p> : null}
        {error ? <p className="nx-ov-panel__error">{error}</p> : null}
        {aggregate ? (
          <div className="nx-ov-panel__body">
            <p>{t('officeVault.fileGrantBlocked')}</p>
            <dl className="nx-ov-panel__facts">
              <div>
                <dt>{t('officeVault.entitlement')}</dt>
                <dd>{String(entitlement.entitlement_status ?? '—')}</dd>
              </div>
              <div>
                <dt>{t('officeVault.quota')}</dt>
                <dd>{String(quota.threshold_state ?? '—')}</dd>
              </div>
              <div>
                <dt>{t('officeVault.devices')}</dt>
                <dd>{String(devices.length)}</dd>
              </div>
              <div>
                <dt>{t('officeVault.installer')}</dt>
                <dd>
                  {installer.installer_available === true
                    ? t('officeVault.installerReady')
                    : t('officeVault.installerNotHosted')}
                </dd>
              </div>
            </dl>
          </div>
        ) : null}
      </section>
    </div>
  );
}
