import { useI18n } from '../../i18n/I18nProvider';
import { useAuth } from '../../contexts/AuthContext';
import '../../styles/nx-public-shell.css';

export function PublicLanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { lang, setLang, t } = useI18n();
  const auth = useAuth();

  const select = (code: 'en' | 'he') => {
    if (code === lang) return;
    if (auth.status !== 'authenticated') {
      setLang(code);
      return;
    }
    void auth.setUiLanguage(code).then((refreshed) => {
      const next = refreshed?.sidebar_account_block?.language_selector?.current_value;
      if (next === 'en' || next === 'he' || next === 'ru') setLang(next);
      else setLang(code);
    }).catch(() => {
      setLang(code);
    });
  };

  const hebrewFirst = lang === 'he';
  const buttons = hebrewFirst
    ? (['he', 'en'] as const)
    : (['en', 'he'] as const);

  return (
    <div
      className={`nx-public-lang${compact ? ' nx-public-lang--compact' : ''} nx-landing__lang`}
      role="group"
      aria-label={t('landing.lang.aria')}
      data-testid="public-language-switch"
    >
      {buttons.map((code) => (
        <button
          key={code}
          type="button"
          className={`nx-public-lang__btn${lang === code ? ' is-selected' : ''}`}
          aria-pressed={lang === code}
          aria-label={t(code === 'en' ? 'landing.lang.en' : 'landing.lang.he')}
          title={t(code === 'en' ? 'landing.lang.en' : 'landing.lang.he')}
          onClick={() => select(code)}
        >
          {t(code === 'en' ? 'landing.lang.shortEn' : 'landing.lang.shortHe')}
        </button>
      ))}
    </div>
  );
}
