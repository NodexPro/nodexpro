import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import logoSrc from '../../templates/template-1/assets/nodexpro-logo.png';
import { PublicLanguageSwitch } from '../landing/PublicLanguageSwitch';
import { useI18n } from '../../i18n/I18nProvider';
import '../../styles/nx-public-shell.css';

function PublicSectionLink({
  hash,
  className,
  children,
  onNavigate,
}: {
  hash: string;
  className?: string;
  children: ReactNode;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <a
      href={`/#${hash}`}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.();
        if (location.pathname === '/') {
          window.history.replaceState(null, '', `/#${hash}`);
          document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
          return;
        }
        navigate({ pathname: '/', hash });
      }}
    >
      {children}
    </a>
  );
}

function ComingSoonItem({
  name,
  status,
}: {
  name: string;
  status: string;
}) {
  return (
    <span className="nx-public-header__dropdown-item is-soon">
      <span>{name}</span>
      <span className="nx-landing__showcase-status is-soon">{status}</span>
    </span>
  );
}

export function PublicHeader() {
  const { t } = useI18n();
  const [modulesOpen, setModulesOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const modulesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (!modulesRef.current?.contains(event.target as Node)) setModulesOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModulesOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const closeMenus = () => {
    setModulesOpen(false);
    setMobileOpen(false);
  };

  const modulesPanel = (id: string) => (
    <ul className="nx-public-header__dropdown-menu" id={id} role="list">
      <li>
        <Link
          to="/modules/client-operations"
          className="nx-public-header__dropdown-item"
          onClick={closeMenus}
        >
          <span>{t('landing.nav.clientOperations')}</span>
          <span className="nx-landing__showcase-status is-available">{t('landing.availableNow')}</span>
        </Link>
      </li>
      <li>
        <ComingSoonItem name={t('landing.nav.docflow')} status={t('landing.comingSoon')} />
      </li>
      <li>
        <ComingSoonItem name={t('landing.nav.invoicing')} status={t('landing.comingSoon')} />
      </li>
    </ul>
  );

  const navLinks = (className: string) => (
    <>
      <Link to="/" className={className} onClick={closeMenus}>
        {t('landing.nav.home')}
      </Link>
      <div className={`nx-public-header__dropdown${modulesOpen ? ' is-open' : ''}`} ref={modulesRef}>
        <button
          type="button"
          className={`${className} nx-public-header__menu-btn`}
          aria-expanded={modulesOpen}
          aria-controls="nx-public-modules-menu"
          aria-haspopup="menu"
          onClick={() => setModulesOpen((open) => !open)}
        >
          {t('landing.nav.modules')}
          <span className="nx-landing__showcase-chevron" aria-hidden />
        </button>
        {modulesOpen ? modulesPanel('nx-public-modules-menu') : null}
      </div>
      <PublicSectionLink hash="pricing" className={className} onNavigate={closeMenus}>
        {t('landing.nav.pricing')}
      </PublicSectionLink>
      <PublicSectionLink hash="about" className={className} onNavigate={closeMenus}>
        {t('landing.nav.about')}
      </PublicSectionLink>
      <PublicSectionLink hash="contact" className={className} onNavigate={closeMenus}>
        {t('landing.nav.contact')}
      </PublicSectionLink>
    </>
  );

  return (
    <header className={`nx-public-header nx-landing__header${mobileOpen ? ' is-open' : ''}`}>
      <div className="nx-public-header__bar nx-landing__header-inner">
        <Link to="/" className="nx-public-header__brand nx-landing__brand" aria-label={t('landing.brandHome')} onClick={closeMenus}>
          <img className="nx-public-header__logo nx-landing__logo" src={logoSrc} alt="" />
          <span className="nx-public-header__wordmark">NodexPro</span>
        </Link>
        <nav className="nx-public-header__menu" aria-label={t('landing.navMainAria')}>
          {navLinks('nx-public-header__link')}
        </nav>
        <div className="nx-public-header__end nx-landing__header-actions">
          <button
            type="button"
            className="nx-landing__btn nx-landing__btn--ghost nx-public-header__btn nx-public-header__menu-toggle"
            aria-expanded={mobileOpen}
            aria-controls="nx-public-mobile-menu"
            onClick={() => {
              setModulesOpen(false);
              setMobileOpen((open) => !open);
            }}
          >
            {t('landing.nav.menu')}
          </button>
          <PublicLanguageSwitch compact />
          <nav className="nx-public-header__nav nx-landing__nav" aria-label={t('landing.navAria')}>
            <Link to="/login" className="nx-landing__btn nx-landing__btn--ghost nx-public-header__btn">
              {t('landing.login')}
            </Link>
            <Link to="/register" className="nx-landing__btn nx-landing__btn--primary nx-public-header__btn">
              {t('landing.signIn')}
            </Link>
          </nav>
        </div>
      </div>
      <div className="nx-public-header__horizon nx-landing__horizon" aria-hidden />
      {mobileOpen ? (
        <div className="nx-public-header__mobile" id="nx-public-mobile-menu">
          <nav className="nx-public-header__mobile-nav" aria-label={t('landing.navMainAria')}>
            <Link to="/" className="nx-public-header__mobile-link" onClick={closeMenus}>
              {t('landing.nav.home')}
            </Link>
            <p className="nx-public-header__mobile-label">{t('landing.nav.modules')}</p>
            <Link to="/modules/client-operations" className="nx-public-header__mobile-link" onClick={closeMenus}>
              {t('landing.nav.clientOperations')}
              <span className="nx-landing__showcase-status is-available">{t('landing.availableNow')}</span>
            </Link>
            <span className="nx-public-header__mobile-link is-soon">
              {t('landing.nav.docflow')}
              <span className="nx-landing__showcase-status is-soon">{t('landing.comingSoon')}</span>
            </span>
            <span className="nx-public-header__mobile-link is-soon">
              {t('landing.nav.invoicing')}
              <span className="nx-landing__showcase-status is-soon">{t('landing.comingSoon')}</span>
            </span>
            <PublicSectionLink hash="pricing" className="nx-public-header__mobile-link" onNavigate={closeMenus}>
              {t('landing.nav.pricing')}
            </PublicSectionLink>
            <PublicSectionLink hash="about" className="nx-public-header__mobile-link" onNavigate={closeMenus}>
              {t('landing.nav.about')}
            </PublicSectionLink>
            <PublicSectionLink hash="contact" className="nx-public-header__mobile-link" onNavigate={closeMenus}>
              {t('landing.nav.contact')}
            </PublicSectionLink>
          </nav>
          <div className="nx-public-header__mobile-tools">
            <PublicLanguageSwitch />
            <div className="nx-public-header__mobile-auth">
              <Link to="/login" className="nx-landing__btn nx-landing__btn--ghost nx-public-header__btn" onClick={closeMenus}>
                {t('landing.login')}
              </Link>
              <Link to="/register" className="nx-landing__btn nx-landing__btn--primary nx-public-header__btn" onClick={closeMenus}>
                {t('landing.signIn')}
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}
