import { useEffect, useId, useRef, useState } from 'react';
import { useLanguage } from './Language';
import type { Connection } from './workflowGraph';

export function UnlinkDialog({
  choices,
  busy,
  onConfirm,
  onCancel,
}: {
  choices: Connection['dependencies'];
  busy: boolean;
  onConfirm: (from: string, to: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [selection, setSelection] = useState(() =>
    choices.length === 1 ? choices[0].from + '/' + choices[0].to : '',
  );
  const [failed, setFailed] = useState(false);
  const selected = choices.find((d) => d.from + '/' + d.to === selection);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className="unlink-dialog"
      ref={ref}
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!selected || busy) return;
          setFailed(false);
          setFailed(!(await onConfirm(selected.from, selected.to)));
        }}
      >
        <h2 id={title}>{t('确认取消指向')}</h2>
        {choices.length === 1 ? (
          <p>{choices[0].label}</p>
        ) : (
          <fieldset disabled={busy}>
            <legend>{t('这条箭头包含多条指向，请选择一条。')}</legend>
            {choices.map(({ from, to, label }) => {
              const key = from + '/' + to;
              return (
                <label key={key}>
                  <input
                    type="radio"
                    name="dependency"
                    checked={selection === key}
                    onChange={() => {
                      setSelection(key);
                      setFailed(false);
                    }}
                  />
                  {label}
                  {choices.some((d) => d.label === label && (d.from !== from || d.to !== to)) &&
                    ` (${from} → ${to})`}
                </label>
              );
            })}
          </fieldset>
        )}
        {failed && <p role="alert">{t('取消指向失败，请重试。')}</p>}
        <div className="dialog-footer">
          <button type="button" className="text-button" disabled={busy} onClick={onCancel}>
            {t('取消')}
          </button>
          <button className="primary" disabled={busy || !selected}>
            {t('确认取消指向')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
