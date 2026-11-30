import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLanguage } from './Language';
import { actionCount, monthText, type Message } from './i18n';
import { labels } from './NewItem';
import type { Kind, State } from './types';
import type { DraftSource } from './editorDraft';

export type DetailSelection = { kind: Exclude<Kind, 'group'>; id: number };
const collections = { goal: 'goals', action: 'actions', condition: 'conditions' } as const;
export const conditionStatuses = {
  waiting: '等待结果',
  met: '条件已满足',
  unmet: '条件未满足',
} as const;

export function ObjectDetail({
  selection,
  state,
  actionGoals,
  busy,
  onEdit,
  onClose,
}: {
  selection: DetailSelection;
  state: State;
  actionGoals: Map<number, Set<number>>;
  busy: boolean;
  onEdit: (source: DraftSource) => void;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const object = state[collections[selection.kind]].find((row) => row.id === selection.id);
  if (!object) return null;
  const date = 'scheduledMonth' in object ? object.scheduledMonth : object.month;
  const fields: [Message, ReactNode][] = [['安排月份', monthText(locale, date)]];
  let editObject: () => void;
  if ('purpose' in object) {
    editObject = () => onEdit({ kind: 'goal', entity: object });
    if (object.purpose) fields.push(['目标目的', object.purpose]);
    if (object.expectedMinutes) fields.push(['预计投入', `${object.expectedMinutes} ${t('分钟')}`]);
    fields.push([
      '完成进度',
      object.percent === null
        ? t('尚未设置行动')
        : `${object.completed} / ${actionCount(t, object.total)} · ${Number(object.percent.toFixed(2))}%`,
    ]);
    const actions = state.actions.filter((action) => actionGoals.get(action.id)?.has(object.id));
    if (actions.length)
      fields.push([
        '行动',
        <ul>
          {actions.map((action) => (
            <li key={action.id}>{action.title}</li>
          ))}
        </ul>,
      ]);
    const conditions = state.conditions.filter((condition) => condition.goalId === object.id);
    if (conditions.length)
      fields.push([
        '等待条件',
        <ul>
          {conditions.map((condition) => (
            <li key={condition.id}>
              {condition.title} · {t(conditionStatuses[condition.status])}
            </li>
          ))}
        </ul>,
      ]);
  } else if ('done' in object) {
    editObject = () => onEdit({ kind: 'action', entity: object });
    fields.push(['完成进度', t(object.done ? '已完成' : '未完成')]);
    const group = state.groups.find((group) => group.id === object.groupId);
    if (group) fields.push(['所属任务组', group.title]);
    const goals = state.goals.filter((goal) => actionGoals.get(object.id)?.has(goal.id));
    if (goals.length) fields.push(['关联目标', goals.map((goal) => goal.title).join(' · ')]);
    if (object.targetAmount !== null) {
      fields.push(['累计', `${object.totalAmount}/${object.targetAmount} ${object.unit}`]);
      const entries = state.entries.filter((entry) => entry.actionId === object.id);
      if (entries.length)
        fields.push([
          '进度记录',
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <time dateTime={entry.date}>{entry.date}</time> · +{entry.amount} {object.unit}
              </li>
            ))}
          </ul>,
        ]);
    }
  } else {
    editObject = () => onEdit({ kind: 'condition', entity: object });
    const goalName = (id: number) =>
      state.goals.find((goal) => goal.id === id)?.title ?? t('未知目标');
    fields.push(['用于目标', goalName(object.goalId)]);
    if (object.preparationGoalId !== null)
      fields.push(['关联当前准备', goalName(object.preparationGoalId)]);
    fields.push(
      ['实际条件状态', t(conditionStatuses[object.status])],
      ['实际结果', object.result || t('实际结果尚未记录')],
    );
  }
  return (
    <dialog
      ref={ref}
      className="object-detail"
      aria-labelledby="object-detail-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="dialog-heading">
        <div>
          <small>{t(labels[selection.kind])}</small>
          <h2 id="object-detail-title">{object.title}</h2>
        </div>
        <button className="outline" onClick={onClose}>
          {t('关闭')}
        </button>
      </header>
      <dl>
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <button
        className="primary"
        aria-disabled={busy}
        onClick={() => {
          // Keep the invoking button focusable when the editor closes during a state refresh.
          if (!busy) editObject();
        }}
      >
        {t('编辑')}
      </button>
    </dialog>
  );
}
