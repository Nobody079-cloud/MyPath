import { useLanguage } from './Language';
import { monthText } from './i18n';
import { useState } from 'react';
import type { Action, ProgressEntry } from './types';

type EntryDraft =
  | { kind: 'add'; requestKey: string; date?: string; value: string }
  | { kind: 'edit'; id: number; date: string; value: string };

type LogCommand = Pick<ProgressEntry, 'actionId' | 'date' | 'amount'> &
  ({ id: number } | { requestKey: string });

export function localDate() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

export function ActionRow({
  action,
  focus,
  goals,
  todayEntries,
  busy,
  onOpen,
  onComplete,
  onEdit,
  onLog,
}: {
  action: Action;
  focus: boolean;
  goals: string[];
  todayEntries: ProgressEntry[];
  busy: boolean;
  onOpen: () => void;
  onComplete: (done: boolean) => Promise<boolean>;
  onEdit: () => void;
  onLog: (data: LogCommand) => Promise<boolean>;
}) {
  const { t, locale } = useLanguage();
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [pendingDone, setPendingDone] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const { id, title, done, targetAmount, unit, totalAmount } = action;
  const todayAmount = todayEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const suffix = unit ? ' ' + unit : '';

  function start(next: EntryDraft) {
    setFailed(false);
    setDraft(next);
  }
  return (
    <div
      className={`action-row${done ? ' done' : ''}${targetAmount !== null ? ' tracked' : ''}`}
      data-testid={`${focus ? 'focus-' : ''}action-${id}`}
    >
      {targetAmount === null ? (
        <div className="action-check">
          <label className="action-completion-target">
            <input
              type="checkbox"
              aria-label={title}
              checked={pendingDone ?? done}
              disabled={busy}
              onChange={async (e) => {
                const checked = e.target.checked;
                setPendingDone(checked);
                await onComplete(checked);
                setPendingDone(null);
              }}
            />
          </label>
          <button
            className="object-title"
            onClick={onOpen}
            title={t('查看{name}详情', { name: title })}
          >
            {title}
          </button>
        </div>
      ) : (
        <button
          className="object-title tracked-title"
          onClick={onOpen}
          title={t('查看{name}详情', { name: title })}
        >
          {title}
        </button>
      )}
      <div className="action-meta">
        {!focus && <span>{monthText(locale, action.scheduledMonth)}</span>}
        {goals.length > 0 ? (
          <span>{goals.join(' · ')}</span>
        ) : (
          !focus && <span>{t('尚未关联目标')}</span>
        )}
      </div>
      <button
        className="text-button"
        aria-label={`${t('编辑行动')} ${title}`}
        disabled={busy}
        onClick={onEdit}
      >
        {t('编辑')}
      </button>
      {targetAmount !== null && (
        <div className="action-progress">
          <div className="entry-stats">
            <span>
              {t('今日 +')}
              {todayAmount}
              {suffix}
            </span>
            <strong>
              {t('累计')} {totalAmount}/{targetAmount}
              {suffix}
            </strong>
            <progress
              max={targetAmount}
              value={totalAmount}
              aria-label={t('{name}累计进度', { name: title })}
            />
          </div>
          {!draft && (
            <button
              type="button"
              className="outline record-button"
              disabled={busy}
              onClick={() => start({ kind: 'add', requestKey: crypto.randomUUID(), value: '' })}
            >
              {t('记进度')}
            </button>
          )}
          {draft && (
            <form
              className="entry-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const date = draft.date ?? localDate();
                setDraft({ ...draft, date });
                const saved = await onLog({
                  actionId: id,
                  date,
                  amount: Number(draft.value),
                  ...(draft.kind === 'edit' ? { id: draft.id } : { requestKey: draft.requestKey }),
                });
                if (saved) setDraft(null);
                setFailed(!saved);
              }}
            >
              <label>
                {t('本次新增量')}
                <input
                  autoFocus
                  required
                  inputMode="numeric"
                  type="number"
                  min={1}
                  max={2147483647}
                  step={1}
                  value={draft.value}
                  disabled={busy}
                  onChange={(e) => setDraft({ ...draft, value: e.target.value })}
                />
              </label>
              <button className="primary" disabled={busy}>
                {t('保存记录')}
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                {t('取消')}
              </button>
              {failed && <small role="alert">{t('未能确认保存，请核对后重试。')}</small>}
            </form>
          )}
          {todayEntries.length > 0 && (
            <details className="entry-history">
              <summary>{t('今日记录（{count}）', { count: todayEntries.length })}</summary>
              <ul>
                {todayEntries.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      +{entry.amount}
                      {suffix}
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || draft !== null}
                      onClick={() =>
                        start({
                          kind: 'edit',
                          id: entry.id,
                          date: entry.date,
                          value: String(entry.amount),
                        })
                      }
                    >
                      {locale === 'en' ? t('编辑') : t('修改')}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
