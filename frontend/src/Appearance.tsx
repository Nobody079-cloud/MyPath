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
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const label = colorLabels[role];
  return (
    <div className="color-field">
      <label htmlFor={'hex-' + role}>{label}</label>
      {auto !== undefined && (
        <button
          type="button"
          className="auto-color"
          aria-pressed={auto}
          aria-label={label + '自动'}
          onClick={() => {
            onChange(undefined);
            setText(value);
          }}
        >
          自动
        </button>
      )}
      <span className="color-input">
        <input
          aria-label={label + '选色器'}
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
          title="请输入 # 和六位十六进制色值"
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(settings.mode);
  const [selected, setSelected] = useState(settings.selected);
  const [theme, setTheme] = useState<Theme>(() => getTheme(settings));
  const [copy, setCopy] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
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
  function save() {
    const latest = readPreferences();
    const target = needsName ? name.trim() : selected;
    if (
      needsName &&
      (!target || target === desktopName || latest.themes.some((t) => t.name === target))
    ) {
      setError('请输入未使用的主题名称。');
      return;
    }
    const themes = [...latest.themes];
    if (target !== desktopName) {
      const index = themes.findIndex((t) => t.name === target);
      const saved = { name: target, colors: theme };
      if (index < 0) themes.push(saved);
      else themes[index] = saved;
    }
    const result = { mode, selected: target, themes };
    try {
      writePreferences(result);
    } catch {
      setError('浏览器无法保存外观设置。请允许本地存储后重试。');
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
      aria-labelledby="appearance-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <header>
          <h2 id="appearance-title">外观</h2>
          <button
            type="button"
            className="close-appearance"
            aria-label="关闭外观"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="appearance-body">
          <fieldset className="mode-picks">
            <legend>模式</legend>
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
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <label className="preset-row">
            主题
            <select value={selected} onChange={(e) => select(e.target.value)}>
              <option>{desktopName}</option>
              {settings.themes.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          <h3>{scheme === 'dark' ? '深色' : '浅色'}配色</h3>
          {field('accent')}
          {field('bg')}
          {field('fg')}
          <details>
            <summary>高级设置</summary>
            {field('sidebar')}
            {field('surface')}
            {field('border')}
          </details>
          {warnings
            .filter(([, a, b, threshold]) => contrast(a, b) < threshold)
            .map(([label]) => (
              <p className="contrast-note" key={label}>
                {label}对比度偏低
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
              恢复默认
            </button>
            {!needsName && (
              <button type="button" onClick={() => setCopy(true)}>
                另存为新主题
              </button>
            )}
          </div>
          {needsName && (
            <label className="preset-row">
              主题名称
              <input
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
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="save-appearance" type="submit">
            保存
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function Appearance() {
  const [settings, setSettings] = useState(initialPreferences);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dark = useSyncExternalStore(subscribeDark, () => darkQuery.matches);
  useLayoutEffect(() => {
    if (!open) applyTheme(getTheme(settings), resolveScheme(settings.mode, dark));
  }, [settings, open, dark]);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="text-button"
        aria-haspopup="dialog"
        onClick={() => {
          setSettings(readPreferences());
          setOpen(true);
        }}
      >
        外观
      </button>
      {open && (
        <Editor
          settings={settings}
          dark={dark}
          onClose={close}
          onSave={(value) => {
            setSettings(value);
            close();
          }}
        />
      )}
    </>
  );
}
