import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PublicSiteShell } from '../components/public/PublicSiteShell';
import { useI18n } from '../i18n/I18nProvider';
import '../styles/nx-landing.css';

const FEATURE_KEYS = [
  'dashboard',
  'reporting',
  'clientProfile',
  'employees',
  'tasks',
  'fees',
] as const;

const FEATURE_SHOTS: Partial<Record<(typeof FEATURE_KEYS)[number], string>> = {
  dashboard: '/landing/client-operations-dashboard.jpg',
  reporting: '/landing/client-operations-reporting.jpg',
  clientProfile: '/landing/client-operations-client-profile.jpg',
  employees: '/landing/client-operations-employees.jpg',
};

export function LandingClientOperationsPage() {
  const { t } = useI18n();
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightbox(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightbox]);

  return (
    <PublicSiteShell>
      <section className="nx-landing__modules nx-landing__page" aria-labelledby="nx-co-page-title">
        <div className="nx-landing__page-inner">
          <header className="nx-landing__page-hero">
            <h1 id="nx-co-page-title" className="nx-landing__modules-title">
              {t('landing.catalog.client-operations.name')}
            </h1>
            <p className="nx-landing__trust-lead">{t('landing.clientOpsPage.lead')}</p>
          </header>

          {FEATURE_KEYS.map((key, index) => {
            const src = FEATURE_SHOTS[key];
            const alt = src ? t(`landing.clientOpsPage.shots.${key}`) : '';
            const withShot = Boolean(src);
            return (
              <article
                key={key}
                className={`nx-landing__co-row${withShot ? '' : ' is-text'}${withShot && index % 2 === 1 ? ' is-alt' : ''}`}
              >
                <div className="nx-landing__co-copy">
                  <h2 className="nx-landing__module-name">{t(`landing.clientOpsPage.sections.${key}.title`)}</h2>
                  <p className="nx-landing__module-desc">{t(`landing.clientOpsPage.sections.${key}.body`)}</p>
                </div>
                {src ? (
                  <figure className="nx-landing__co-media">
                    <button
                      type="button"
                      className="nx-landing__co-shot"
                      data-shot={key}
                      onClick={() => setLightbox({ src, alt })}
                    >
                      <img src={src} alt={alt} />
                    </button>
                  </figure>
                ) : null}
              </article>
            );
          })}

          <div className="nx-landing__page-cta">
            <Link to="/register" className="nx-landing__btn nx-landing__btn--primary">
              {t('landing.clientOpsPage.cta')}
            </Link>
          </div>
        </div>
      </section>

      {lightbox ? (
        <div
          className="nx-landing__lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.alt}
          onClick={() => setLightbox(null)}
        >
          <div className="nx-landing__lightbox-frame" onClick={(event) => event.stopPropagation()}>
            <img src={lightbox.src} alt={lightbox.alt} />
            <button
              type="button"
              className="nx-landing__btn nx-landing__btn--ghost nx-landing__lightbox-close"
              onClick={() => setLightbox(null)}
            >
              {t('landing.clientOpsPage.closeShot')}
            </button>
          </div>
        </div>
      ) : null}
    </PublicSiteShell>
  );
}
