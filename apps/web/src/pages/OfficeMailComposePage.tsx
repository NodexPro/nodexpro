import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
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
  const [copied, setCopied] = useState(false);
  const subject = parsed ? officeMailComposeSubject(parsed.kind, lang) : '';
  const mailto = parsed ? buildOfficeMailtoHref(parsed.officeEmail, subject) : '';

  const copyAddress = async () => {
    if (!parsed) return;
    try {
      await navigator.clipboard.writeText(parsed.officeEmail);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <PublicSiteShell>
      <section className="nx-mail-compose" data-testid="office-mail-compose">
        <h1 className="nx-mail-compose__title">{t('mailCompose.title')}</h1>
        {parsed ? (
          <>
            <p className="nx-mail-compose__lead">{t('mailCompose.lead')}</p>
            <p className="nx-mail-compose__address" dir="ltr">
              {parsed.officeEmail}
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
        ) : (
          <p className="nx-mail-compose__lead">{t('mailCompose.invalid')}</p>
        )}
      </section>
    </PublicSiteShell>
  );
}
