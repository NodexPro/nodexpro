import { useEffect, type ReactNode } from 'react';
import { useI18n, type Lang } from '../i18n/I18nProvider';
import '../styles/nx-collect.css';
import '../styles/nx-office-deep-ocean.css';

const LANGS: readonly Lang[] = ['he', 'en', 'ru'];

/** Specialized public send pages — Deep Ocean card, no marketing nav. */
export function ClientDocumentPublicShell(props: {
  children: ReactNode;
  testId: string;
}) {
  const { lang, setLang } = useI18n();
  const dir = lang === 'he' ? 'rtl' : 'ltr';

  useEffect(() => {
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow, noarchive';
    const referrer = document.createElement('meta');
    referrer.name = 'referrer';
    referrer.content = 'no-referrer';
    document.head.append(robots, referrer);
    return () => {
      robots.remove();
      referrer.remove();
    };
  }, []);

  return (
    <main className="nx-collect nx-office-ocean" dir={dir} lang={lang} data-testid={props.testId}>
      <section className="nx-collect__card">
        <div className="nx-collect__langs" role="group">
          {LANGS.map((code) => (
            <button
              key={code}
              type="button"
              className={lang === code ? 'is-selected' : undefined}
              aria-pressed={lang === code}
              onClick={() => setLang(code)}
            >
              {code.toUpperCase()}
            </button>
          ))}
        </div>
        {props.children}
        <p className="nx-collect__powered">Powered by NodexPro</p>
      </section>
    </main>
  );
}
