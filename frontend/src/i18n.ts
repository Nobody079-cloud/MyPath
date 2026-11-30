import english from './en.json' with { type: 'json' };
import type { Locale } from './theme';

export type Message = keyof typeof english;
export type Translate = (key: Message, values?: Record<string, string | number>) => string;
function interpolate(copy: string, values?: Record<string, string | number>) {
  return values ? copy.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])) : copy;
}
// The page title is plural in English. Chinese uses the same word as the object type.
export const chinese: Translate = (key, values) =>
  interpolate(key === '目标栏目' ? '目标' : key, values);
const translateEnglish: Translate = (key, values) => interpolate(english[key], values);

export function isMessage(value: unknown): value is Message {
  return typeof value === 'string' && Object.hasOwn(english, value);
}

const monthFormats = {
  stamp: new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  heading: new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  month: new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }),
  tile: new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }),
};

export function monthText(
  locale: Locale,
  iso: string,
  format: keyof typeof monthFormats = 'stamp',
) {
  const [year, month] = iso.split('-').map(Number);
  if (locale === 'en') return monthFormats[format].format(Date.UTC(year, month - 1));
  if (format === 'heading') return `${year} 年 ${month} 月`;
  if (format === 'month') return `${month} 月`;
  return iso;
}

export function actionCount(t: Translate, count: number) {
  if (count === 1) return t('1 项行动');
  return t('{count} 项行动', { count });
}

export const translator = (locale: Locale) => (locale === 'en' ? translateEnglish : chinese);
