import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchOfficeMailCompose, type OfficeMailComposeAggregate } from '../api/public-catalog';
import { PublicSiteShell } from '../components/public/PublicSiteShell';
import { useI18n } from '../i18n/I18nProvider';
import {
  buildOfficeMailtoHref,
  officeMailComposeSubject,
  parseOfficeMailComposeSearch,
} from './office-mail-compose.pure';
import '../styles/nx-public-shell.css';

export function OfficeMailComposePage() {
  const { t, lang } = useI18n();
  const location = useLocation();
  const parsed = useMemo(() => parseOfficeMailComposeSearch(location.search), [location.search]);
  const [compose, setCompose] = useState<OfficeMailComposeAggregate | null>(null);
  const [invalid, setInvalid] = useState(!parsed);
  const [copied, setCopied] = useState(false);
  const subject = compose
    ? officeMailComposeSubject(compose.kind, lang, compose.reporting_year)
    : '';
  const mailto = compose && subject ? buildOfficeMailtoHref(compose.office_email, subject) : '';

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

  const copyAddress = async () => {
    if (!compose) return;
    try {
      await navigator.clipboard.writeText(compose.office_email);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <PublicSiteShell>
      <section className="nx-mail-compose" data-testid="office-mail-compose">
        <h1 className="nx-mail-compose__title">{t('mailCompose.title')}</h1>
        {compose ? (
          <>
            <p className="nx-mail-compose__lead">{t('mailCompose.lead')}</p>
            <p className="nx-mail-compose__address" dir="ltr">
              {compose.office_email}
            </p>
            <p className="nx-mail-compose__note">{t('mailCompose.noAutoSend')}</p>
            <div className="nx-mail-compose__actions">
              {mailto ? (
                <a className="nx-mail-compose__btn" href={mailto}>
                  {t('mailCompose.openApp')}
                </a>
              ) : null}
              <button type="button" className="nx-mail-compose__btn nx-mail-compose__btn--ghost" onClick={() => void copyAddress()}>
                {copied ? t('mailCompose.copied') : t('mailCompose.copy')}
              </button>
            </div>
          </>
        ) : invalid ? (
          <p className="nx-mail-compose__lead">{t('mailCompose.invalid')}</p>
        ) : null}
      </section>
    </PublicSiteShell>
  );
}
