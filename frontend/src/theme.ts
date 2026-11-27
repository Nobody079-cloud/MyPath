export type Scheme = 'light' | 'dark';
export type Locale = 'zh-Hans' | 'en';
export type Mode = Scheme | 'system';
export const colorLabels = {
  accent: '强调色',
  bg: '背景',
  fg: '前景',
  sidebar: '侧栏',
  surface: '卡片',
  border: '边框',
} as const;
export type ColorRole = keyof typeof colorLabels;
export type Palette = Record<'accent' | 'bg' | 'fg', string> &
  Partial<Record<'sidebar' | 'surface' | 'border', string>>;
export type Theme = Record<Scheme, Palette>;
export const desktopName = '桌面工作台';
export const desktop: Theme = {
  light: { bg: '#F3F4F6', fg: '#252830', accent: '#2459D3' },
  dark: { bg: '#191B20', fg: '#E6E8ED', accent: '#82A8FF' },
};
export type Preferences = {
  locale?: Locale;
  mode: Mode;
  selected: string;
  themes: { name: string; colors: Theme }[];
};
const storageKey = 'my-path.appearance.v1';
const defaults: Preferences = { mode: 'system', selected: desktopName, themes: [] };
export const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
export const isHex = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function palette(value: unknown): value is Palette {
  return (
    record(value) &&
    isHex(value.bg) &&
    isHex(value.fg) &&
    isHex(value.accent) &&
    Object.entries(value).every(([key, color]) => Object.hasOwn(colorLabels, key) && isHex(color))
  );
}
function preferences(value: unknown): value is Preferences {
  return (
    record(value) &&
    (value.locale === undefined || value.locale === 'zh-Hans' || value.locale === 'en') &&
    (value.mode === 'system' || value.mode === 'light' || value.mode === 'dark') &&
    typeof value.selected === 'string' &&
    Array.isArray(value.themes) &&
    value.themes.every(
      (item: unknown) =>
        record(item) &&
        typeof item.name === 'string' &&
        item.name.trim() &&
        item.name !== desktopName &&
        record(item.colors) &&
        palette(item.colors.light) &&
        palette(item.colors.dark),
    ) &&
    (value.selected === desktopName || value.themes.some((item) => item.name === value.selected))
  );
}
export function readPreferences(): Preferences {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    return preferences(value) ? value : defaults;
  } catch {
    return defaults;
  }
}
export function writePreferences(value: Preferences) {
  localStorage.setItem(storageKey, JSON.stringify(value));
}
export const getTheme = (settings: Preferences, name = settings.selected) =>
  settings.themes.find((theme) => theme.name === name)?.colors ?? desktop;
export const resolveScheme = (mode: Mode, dark: boolean): Scheme =>
  mode === 'system' ? (dark ? 'dark' : 'light') : mode;
function channels(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function mix(base: string, tint: string, weight: number) {
  const other = channels(tint);
  return (
    '#' +
    channels(base)
      .map((v, i) =>
        Math.round(v + (other[i] - v) * weight)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
function luminance(hex: string) {
  const [r, g, b] = channels(hex)
    .map((n) => n / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const first = luminance(a),
    second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
export function tokens(colors: Palette, scheme: Scheme) {
  const { bg, fg, accent } = colors;
  const dark = scheme === 'dark';
  const surface = colors.surface ?? mix(bg, '#ffffff', dark ? 0.055 : 0.85);
  const warning = dark ? '#ebbc75' : '#85540f';
  const danger = dark ? '#ffada3' : '#a12d29';
  const success = dark ? '#8ad8b3' : '#256747';
  return {
    bg,
    fg,
    accent,
    surface,
    sidebar: colors.sidebar ?? mix(bg, fg, 0.035),
    border: colors.border ?? mix(bg, fg, 0.19),
    muted: mix(bg, fg, 0.72),
    'surface-alt': mix(surface, fg, 0.055),
    selection: mix(surface, accent, 0.13),
    'on-accent': contrast(accent, '#ffffff') >= contrast(accent, '#000000') ? '#ffffff' : '#000000',
    warning,
    danger,
    success,
    dependency: dark ? '#b7acf3' : '#64549a',
    'warning-bg': mix(surface, warning, 0.12),
    'danger-bg': mix(surface, danger, 0.12),
    'success-bg': mix(surface, success, 0.12),
    shadow: dark ? '#00000044' : '#14182017',
    scrim: '#10131a55',
  };
}
export function applyTheme(theme: Theme, scheme: Scheme) {
  const root = document.documentElement;
  const colors = tokens(theme[scheme], scheme);
  root.style.colorScheme = scheme;
  for (const [role, color] of Object.entries(colors)) root.style.setProperty('--' + role, color);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.bg);
}
export const initialPreferences = readPreferences();
applyTheme(getTheme(initialPreferences), resolveScheme(initialPreferences.mode, darkQuery.matches));
