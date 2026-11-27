import { useLanguage } from './Language';
import { useEffect, useRef, useState } from 'react';
import type { Kind } from './types';

export const labels = {
  goal: '目标',
  group: '任务组',
  action: '行动',
  condition: '等待条件',
} as const;

export function NewItem({
  disabled,
  hasGoals,
  onChoose,
}: {
  disabled: boolean;
  hasGoals: boolean;
  onChoose: (kind: Kind) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return (
    <div
      className="new-item"
      ref={wrapper}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="primary"
        disabled={disabled}
        aria-expanded={open}
        aria-controls="new-options"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">＋ </span>
        {t('新建')}
      </button>
      <div
        className="new-options"
        id="new-options"
        role="group"
        aria-label={t('新建类型')}
        hidden={!open}
      >
        {(['goal', 'group', 'action', 'condition'] as const).map((kind) => (
          <button
            type="button"
            key={kind}
            disabled={disabled || (kind === 'condition' && !hasGoals)}
            onClick={() => {
              trigger.current?.focus();
              setOpen(false);
              onChoose(kind);
            }}
          >
            {t(labels[kind])}
          </button>
        ))}
        {!hasGoals && <small>{t('创建目标后即可添加等待条件')}</small>}
      </div>
    </div>
  );
}
