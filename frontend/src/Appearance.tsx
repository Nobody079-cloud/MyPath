import { flushSync } from 'react-dom';
import { chooseStorageFolder, loadStorage } from './api';
import { useLanguage } from './Language';
import { isMessage, type Message } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  applyTheme,
  colorLabels,
  contrast,
  darkQuery,
  desktop,
  desktopName,
  getTheme,
  initialPreferences,
  isHex,
  readPreferences,
  resolveScheme,
  tokens,
  writePreferences,
  type ColorRole,
  type Mode,
  type Palette,
  type Preferences,
  type Theme,
} from './theme';
import './appearance.css';

const modes = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
] as const;
const settingsTabs = [
  ['language', '语言'],
  ['appearance', '外观'],
  ['storage', '数据'],
] as const;

function subscribeDark(update: () => void) {
  darkQuery.addEventListener('change', update);
  return () => darkQuery.removeEventListener('change', update);
}

function ColorField({
  role,
  value,
  onChange,
  auto,
}: {
  role: ColorRole;
  value: string;
  onChange: (value: string | undefined) => void;
  auto?: boolean;
}) {
  const { t, locale } = useLanguage();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const label = t(colorLabels[role]);
  const prefix = label + (locale === 'en' ? ' ' : '');
  return (
    <div className="color-field">
      <label htmlFor={'hex-' + role}>{label}</label>
      {auto !== undefined && (
        <button
          type="button"
          className="auto-color"
          aria-pressed={auto}
          aria-label={prefix + t('自动')}
          onClick={() => {
            onChange(undefined);
            setText(value);
          }}
        >
          {t('自动')}
        </button>
      )}
      <span className="color-input">
        <input
          aria-label={prefix + t('选色器')}
          type="color"
          value={value}
          onChange={(e) => {
            setText(e.target.value);
            onChange(e.target.value.toUpperCase());
          }}
        />
        <input
          id={'hex-' + role}
          aria-label={label + ' HEX'}
          value={text}
          pattern="#[a-fA-F0-9]{6}"
          title={t('请输入 # 和六位十六进制色值')}
          maxLength={7}
          required
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            if (isHex(e.target.value)) onChange(e.target.value.toUpperCase());
          }}
        />
      </span>
    </div>
  );
}

function StoragePanel({
  choosing,
  setChoosing,
}: {
  choosing: boolean;
  setChoosing: (choosing: boolean) => void;
}) {
  const { t } = useLanguage();
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof loadStorage>>>();
  const [error, setError] = useState<Message | ''>('');
  useEffect(() => {
    let active = true;
    loadStorage().then(
      (value) => {
        if (active) setStorage(value);
      },
      (error: unknown) => {
        if (active)
          setError(error instanceof Error && isMessage(error.message) ? error.message : '请求失败');
      },
    );
    return () => {
      active = false;
    };
  }, []);
  async function choose() {
    setError('');
    setChoosing(true);
    try {
      if ((await chooseStorageFolder()) !== null) window.location.reload();
    } catch (error) {
      setError(error instanceof Error && isMessage(error.message) ? error.message : '请求失败');
    } finally {
      setChoosing(false);
    }
  }
  return (
    <>
      <h3>{t('当前数据库')}</h3>
      {storage ? (
        <p className="storage-path">{storage.path}</p>
      ) : (
        !error && <p role="status">{t('读取数据库位置…')}</p>
      )}
      {storage?.configurable ? (
        <>
          <p>{t('所选文件夹已有数据库时会打开它，否则会复制当前规划并保留原文件。')}</p>
          <button className="storage-choose" type="button" disabled={choosing} onClick={choose}>
            {t('选择文件夹')}
          </button>
        </>
      ) : (
        storage && <p>{t('请通过常规启动方式打开程序后更改数据库位置。')}</p>
      )}
      {choosing && <p role="status">{t('请在系统对话框中选择文件夹。')}</p>}
      {error && <p role="alert">{t(error)}</p>}
    </>
  );
}

function Editor({
  settings,
  dark,
  onClose,
  onSave,
}: {
  settings: Preferences;
  dark: boolean;
  onClose: () => void;
  onSave: (value: Preferences) => void;
}) {
  const { locale, setLocale, t } = useLanguage();
  const [tab, setTab] = useState<(typeof settingsTabs)[number][0]>('language');
  const [choosingStorage, setChoosingStorage] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(settings.mode);
  const [selected, setSelected] = useState(settings.selected);
  const [theme, setTheme] = useState<Theme>(() => getTheme(settings));
  const [copy, setCopy] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<Message | ''>('');
  const [revision, setRevision] = useState(0);
  const scheme = resolveScheme(mode, dark);
  const colors = theme[scheme];
  const derived = tokens(colors, scheme);
  const needsName =
    copy || (selected === desktopName && JSON.stringify(theme) !== JSON.stringify(desktop));
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  useLayoutEffect(() => {
    applyTheme(theme, scheme);
  }, [theme, scheme]);
  function select(name: string) {
    setSelected(name);
    setTheme(getTheme(settings, name));
    setCopy(false);
    setName('');
    setError('');
    setRevision((n) => n + 1);
  }
  function edit(role: ColorRole, value: string | undefined) {
    setError('');
    const next: Palette = { ...colors };
    if (value) next[role] = value;
    else if (role === 'sidebar' || role === 'surface' || role === 'border') delete next[role];
    setTheme({ ...theme, [scheme]: next });
  }
  const warnings = [
    ['前景与背景', derived.fg, derived.bg, 4.5],
    ['前景与卡片', derived.fg, derived.surface, 4.5],
    ['前景与侧栏', derived.fg, derived.sidebar, 4.5],
    ['强调色与选中背景', derived.accent, derived.selection, 4.5],
  ] as const;
  function reveal(input: HTMLInputElement) {
    flushSync(() => setTab('appearance'));
    const advanced = input.closest('details');
    if (advanced) advanced.open = true;
    input.focus();
  }
  function save(form: HTMLFormElement) {
    const invalid = form.querySelector<HTMLInputElement>('input:invalid');
    if (invalid) {
      setError(
        invalid.id === 'theme-name' ? '请输入未使用的主题名称。' : '请输入 # 和六位十六进制色值',
      );
      reveal(invalid);
      return;
    }
    const latest = readPreferences();
    const target = needsName ? name.trim() : selected;
    if (
      needsName &&
      (!target || target === desktopName || latest.themes.some((t) => t.name === target))
    ) {
      setError('请输入未使用的主题名称。');
      const input = form.querySelector<HTMLInputElement>('#theme-name');
      if (input) reveal(input);
      return;
    }
    const themes = [...latest.themes];
    if (target !== desktopName) {
      const index = themes.findIndex((t) => t.name === target);
      const saved = { name: target, colors: theme };
      if (index < 0) themes.push(saved);
      else themes[index] = saved;
    }
    const result = { locale, mode, selected: target, themes };
    try {
      writePreferences(result);
    } catch {
      setError('浏览器无法保存设置。请允许本地存储后重试。');
      return;
    }
    onSave(result);
  }
  function field(role: ColorRole) {
    const advanced = role === 'surface' || role === 'sidebar' || role === 'border';
    return (
      <ColorField
        key={role + '-' + scheme + '-' + revision}
        role={role}
        value={derived[role]}
        auto={advanced ? colors[role] === undefined : undefined}
        onChange={(value) => edit(role, value)}
      />
    );
  }
  return (
    <dialog
      ref={dialog}
      className="appearance-panel"
      data-scheme={scheme}
      data-tab={tab}
      aria-labelledby="appearance-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!choosingStorage) onClose();
      }}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (tab !== 'storage') save(e.currentTarget);
        }}
      >
        <header>
          <h2 id="appearance-title">{t('设置')}</h2>
          <button
            type="button"
            className="close-appearance"
            aria-label={t('关闭设置')}
            disabled={choosingStorage}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="settings-tabs" role="tablist" aria-label={t('设置')}>
          {settingsTabs.map(([id, label], index) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={'tab-' + id}
              aria-selected={tab === id}
              aria-controls={'panel-' + id}
              tabIndex={tab === id ? 0 : -1}
              disabled={choosingStorage}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const count = settingsTabs.length;
                const nextIndex =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? count - 1
                      : (index + count + (event.key === 'ArrowRight' ? 1 : -1)) % count;
                const next = settingsTabs[nextIndex][0];
                setTab(next);
                dialog.current?.querySelector<HTMLButtonElement>('#tab-' + next)?.focus();
              }}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="panel-language"
          aria-labelledby="tab-language"
          className="appearance-body"
          hidden={tab !== 'language'}
        >
          <fieldset className="language-options">
            <legend>{t('界面语言')}</legend>
            {(['zh-Hans', 'en'] as const).map((id) => (
              <label key={id} lang={id}>
                <input
                  type="radio"
                  name="language"
                  checked={locale === id}
                  onChange={() => setLocale(id)}
                />
                {id === 'en' ? 'English' : '简体中文'}
              </label>
            ))}
          </fieldset>
        </div>
        <div
          role="tabpanel"
          id="panel-appearance"
          onInput={() => {
            if (error) setError('');
          }}
          aria-labelledby="tab-appearance"
          className="appearance-body"
          hidden={tab !== 'appearance'}
        >
          <fieldset className="mode-picks">
            <legend>{t('模式')}</legend>
            {modes.map(([id, label]) => (
              <label key={id}>
                <input
                  type="radio"
                  name="appearance-mode"
                  checked={mode === id}
                  onChange={() => setMode(id)}
                />
                <span aria-hidden="true" className={'mode-picture ' + id}>
                  <i />
                  <i />
                  <i />
                </span>
                <span>{t(label)}</span>
              </label>
            ))}
          </fieldset>
          <label className="preset-row">
            {t('主题')}
            <select value={selected} onChange={(e) => select(e.target.value)}>
              <option value={desktopName}>{t('桌面工作台')}</option>
              {settings.themes.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          <h3>{t(scheme === 'dark' ? '深色配色' : '浅色配色')}</h3>
          {field('accent')}
          {field('bg')}
          {field('fg')}
          <details>
            <summary>{t('高级设置')}</summary>
            {field('sidebar')}
            {field('surface')}
            {field('border')}
          </details>
          {warnings
            .filter(([, a, b, threshold]) => contrast(a, b) < threshold)
            .map(([label]) => (
              <p className="contrast-note" key={label}>
                {t(label)}
                {t('对比度偏低')}
              </p>
            ))}
          <div className="theme-actions">
            <button
              type="button"
              onClick={() => {
                select(desktopName);
                setMode('system');
              }}
            >
              {t('恢复默认')}
            </button>
            {!needsName && (
              <button type="button" onClick={() => setCopy(true)}>
                {t('另存为新主题')}
              </button>
            )}
          </div>
          {needsName && (
            <label className="preset-row">
              {t('主题名称')}
              <input
                id="theme-name"
                required
                maxLength={48}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError('');
                }}
              />
            </label>
          )}
        </div>
        <div
          role="tabpanel"
          id="panel-storage"
          aria-labelledby="tab-storage"
          className="appearance-body"
          hidden={tab !== 'storage'}
        >
          {tab === 'storage' && (
            <StoragePanel choosing={choosingStorage} setChoosing={setChoosingStorage} />
          )}
        </div>
        {error && tab !== 'storage' && (
          <p className="settings-error" role="alert">
            {t(error)}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose} disabled={choosingStorage}>
            {t(tab === 'storage' ? '关闭' : '取消')}
          </button>
          {tab !== 'storage' && (
            <button className="save-appearance" type="submit">
              {t('保存')}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}

export function Settings() {
  const { t, setLocale } = useLanguage();
  const [settings, setSettings] = useState(initialPreferences);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dark = useSyncExternalStore(subscribeDark, () => darkQuery.matches);
  const currentScheme = resolveScheme(settings.mode, dark);
  useLayoutEffect(() => {
    if (!open) applyTheme(getTheme(settings), currentScheme);
  }, [settings, open, currentScheme]);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function quickToggleScheme() {
    const latest = readPreferences();
    const nextMode: Mode = resolveScheme(latest.mode, dark) === 'dark' ? 'light' : 'dark';
    const next: Preferences = { ...latest, mode: nextMode };
    try {
      writePreferences(next);
    } catch {
      // Apply in-memory even if storage is restricted.
    }
    setSettings(next);
  }
  return (
    <>
      <button
        type="button"
        className="desk-pill"
        aria-label={t(currentScheme === 'dark' ? '切换浅色' : '切换深色')}
        onClick={quickToggleScheme}
      >
        <span aria-hidden="true">{currentScheme === 'dark' ? '☀' : '☾'}</span>
        <span>{t(currentScheme === 'dark' ? '浅色' : '深色')}</span>
      </button>
      <button
        ref={trigger}
        type="button"
        className="desk-pill"
        aria-haspopup="dialog"
        onClick={() => {
          const latest = readPreferences();
          setSettings(latest);
          setLocale(latest.locale ?? 'zh-Hans');
          setOpen(true);
        }}
      >
        <span className="gear-icon" aria-hidden="true">
          ⚙︎
        </span>
        <span>{t('设置')}</span>
      </button>
      {open && (
        <Editor
          settings={settings}
          dark={dark}
          onClose={() => {
            setLocale(settings.locale ?? 'zh-Hans');
            close();
          }}
          onSave={(value) => {
            setSettings(value);
            close();
          }}
        />
      )}
    </>
  );
}
