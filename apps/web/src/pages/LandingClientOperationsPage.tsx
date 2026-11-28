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

  return (
    <PublicSiteShell>
      <section className="nx-landing__modules nx-landing__page" aria-labelledby="nx-co-page-title">
        <div className="nx-landing__modules-inner">
          <header className="nx-landing__page-hero">
            <h1 id="nx-co-page-title" className="nx-landing__modules-title">
              {t('landing.catalog.client-operations.name')}
            </h1>
            <p className="nx-landing__trust-lead">{t('landing.clientOpsPage.lead')}</p>
          </header>

          {FEATURE_KEYS.map((key) => {
            const src = FEATURE_SHOTS[key];
            return (
              <article key={key} className="nx-landing__feature">
                <div className="nx-landing__feature-copy nx-landing__module-card">
                  <h2 className="nx-landing__module-name">{t(`landing.clientOpsPage.sections.${key}.title`)}</h2>
                  <p className="nx-landing__module-desc">{t(`landing.clientOpsPage.sections.${key}.body`)}</p>
                </div>
                <figure className="nx-landing__feature-shot nx-landing__module-card">
                  {src ? (
                    <div className="nx-landing__shot-slot is-filled" data-shot={key}>
                      <img src={src} alt={t(`landing.clientOpsPage.shots.${key}`)} />
                    </div>
                  ) : (
                    <>
                      <div
                        className="nx-landing__shot-slot"
                        data-shot={key}
                        role="img"
                        aria-label={t('landing.clientOpsPage.shotPending')}
                      />
                      <figcaption className="nx-landing__module-desc">{t('landing.clientOpsPage.shotPending')}</figcaption>
                    </>
                  )}
                </figure>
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
    </PublicSiteShell>
  );
}
