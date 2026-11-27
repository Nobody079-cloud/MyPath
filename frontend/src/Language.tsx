import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { translator } from './i18n';
import { initialPreferences, type Locale } from './theme';

const Language = createContext<{ locale: Locale; setLocale: (value: Locale) => void } | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(initialPreferences.locale ?? 'zh-Hans');
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.title = 'My Path · ' + translator(locale)('学生规划');
  }, [locale]);
  return <Language.Provider value={{ locale, setLocale }}>{children}</Language.Provider>;
}

export function useLanguage() {
  const context = useContext(Language);
  if (!context) throw new Error('Missing LanguageProvider');
  return { ...context, t: translator(context.locale) };
}
