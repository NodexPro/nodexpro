import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchOfficeMailCompose, type OfficeMailComposeAggregate } from '../api/public-catalog';
import { useI18n } from '../i18n/I18nProvider';
import { ClientDocumentPublicShell } from './ClientDocumentPublicShell';
import { officeMailComposeSubject, parseOfficeMailComposeSearch } from './office-mail-compose.pure';

export function OfficeMailComposePage() {
  const { t, lang } = useI18n();
  const location = useLocation();
  const parsed = useMemo(() => parseOfficeMailComposeSearch(location.search), [location.search]);
  const [compose, setCompose] = useState<OfficeMailComposeAggregate | null>(null);
  const [invalid, setInvalid] = useState(!parsed);
  const title = compose
    ? officeMailComposeSubject(compose.kind, lang, compose.reporting_year) || t('mailCompose.title')
    : t('mailCompose.title');

  useEffect(() => {
    if (!parsed) {
      setCompose(null);
      setInvalid(true);
      return;
    }
    let cancelled = false;
    setCompose(null);
    setInvalid(false);
    void fetchOfficeMailCompose(parsed.token)
      .then((aggregate) => {
        if (cancelled) return;
        if (aggregate.aggregate_key !== 'office_mail_compose' || !aggregate.office_email) {
          setInvalid(true);
          return;
        }
        setCompose(aggregate);
      })
      .catch(() => {
        if (!cancelled) setInvalid(true);
      });
    return () => {
      cancelled = true;
    };
  }, [parsed]);

  return (
    <ClientDocumentPublicShell testId="office-mail-compose">
      <h1 className="nx-collect__title">{title}</h1>
      {compose ? (
        <>
          <p className="nx-collect__lead">{t('mailCompose.lead')}</p>
          <p className="nx-collect__unavailable" role="status">
            {t('mailCompose.unavailable')}
          </p>
          <div className="nx-collect__actions">
            <button type="button" className="nx-glass-btn nx-glass-btn--purple" disabled>
              {t('mailCompose.attachAndSend')}
            </button>
          </div>
        </>
      ) : invalid ? (
        <p className="nx-collect__lead">{t('mailCompose.invalid')}</p>
      ) : null}
    </ClientDocumentPublicShell>
  );
}
