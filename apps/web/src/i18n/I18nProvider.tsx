import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useMemo } from 'react';
import en from './en.json';
import he from './he.json';
import ru from './ru.json';
import { resolvePublicApiBaseUrl } from '../lib/resolve-public-api-base-url.pure';
import {
  PUBLIC_GEO_COUNTRY_COOKIE,
  PUBLIC_LANG_STORAGE_KEY,
  buildLangCookie,
  parseCookieValue,
  resolvePublicUiLang,
} from '../lib/public-ui-lang.pure';
import { overlayValueAllowedForLocale, setActiveUiLang } from '../lib/i18n-script.pure';

export type Lang = 'en' | 'he' | 'ru';

type Messages = typeof en;

interface I18nContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: string) => string;
}

function lookup(dict: unknown, key: string): string | undefined {
  const parts = key.split('.');
  let value: unknown = dict;
  for (const part of parts) {
    if (value == null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return typeof value === 'string' ? value : undefined;
}

const translations: Record<Lang, Messages | Record<string, unknown>> = {
  en,
  he,
  ru,
};

const publishedOverlayCache = new Map<Lang, Record<string, string>>();
const overlayInvalidationListeners = new Set<() => void>();

export function invalidatePublishedTranslationOverlay(): void {
  publishedOverlayCache.clear();
  overlayInvalidationListeners.forEach((listener) => listener());
}

export function peekPublishedTranslationOverlay(locale: string): Record<string, string> {
  return publishedOverlayCache.get(locale === 'he' || locale === 'ru' ? locale : 'en') ?? {};
}

const I18nContext = createContext<I18nContextValue | undefined>(undefined);

function persistUiLang(next: Lang): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(PUBLIC_LANG_STORAGE_KEY, next);
  }
  if (typeof document !== 'undefined') {
    document.cookie = buildLangCookie(next);
  }
}

function readInitialUiLang(): Lang {
  if (typeof window === 'undefined') return 'en';
  const stored =
    window.localStorage.getItem(PUBLIC_LANG_STORAGE_KEY) ??
    parseCookieValue(document.cookie, PUBLIC_LANG_STORAGE_KEY) ??
    parseCookieValue(document.cookie, 'nx-lang');
  const geoCountry = parseCookieValue(document.cookie, PUBLIC_GEO_COUNTRY_COOKIE);
  return resolvePublicUiLang({ stored, geoCountry });
}

function apiBase(): string {
  return resolvePublicApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined, Boolean(import.meta.env.PROD));
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => readInitialUiLang());
  const [overlay, setOverlay] = useState<Record<string, string>>(() => publishedOverlayCache.get(readInitialUiLang()) ?? {});
  const [overlayEpoch, setOverlayEpoch] = useState(0);
  setActiveUiLang(lang);

  useLayoutEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    }
    persistUiLang(lang);
    setActiveUiLang(lang);
  }, [lang]);

  useEffect(() => {
    const listener = () => setOverlayEpoch((value) => value + 1);
    overlayInvalidationListeners.add(listener);
    return () => {
      overlayInvalidationListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    const cached = publishedOverlayCache.get(lang);
    if (cached) {
      setOverlay(cached);
      return;
    }
    setOverlay({});
    let cancelled = false;
    const controller = new AbortController();
    void fetch(`${apiBase()}/public/i18n/${encodeURIComponent(lang)}`, {
      signal: controller.signal,
      cache: overlayEpoch === 0 ? 'default' : 'reload',
    })
      .then((res) => (res.ok ? res.text().then((text) => (text.trim() ? JSON.parse(text) : null)) : null))
      .then((data: { messages?: unknown } | null) => {
        if (cancelled || !data || typeof data.messages !== 'object' || !data.messages) return;
        const next: Record<string, string> = {};
        for (const [key, value] of Object.entries(data.messages as Record<string, unknown>)) {
          if (typeof key === 'string' && typeof value === 'string' && value.trim() && overlayValueAllowedForLocale(value, lang)) {
            next[key] = value;
          }
        }
        publishedOverlayCache.set(lang, next);
        setOverlay(next);
      })
      .catch(() => {
        if (!cancelled) setOverlay({});
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [lang, overlayEpoch]);

  const setLang = (next: Lang) => {
    setLangState(next);
  };

  const t = useMemo(
    () =>
      (key: string): string => {
        const published = overlay[key];
        if (published && overlayValueAllowedForLocale(published, lang)) return published;
        return lookup(translations[lang], key) ?? lookup(en, key) ?? key;
      },
    [lang, overlay],
  );

  const value: I18nContextValue = { lang, setLang, t };

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
