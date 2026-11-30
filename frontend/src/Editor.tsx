import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from './Language';
import { isMessage, monthText } from './i18n';
import { labels } from './NewItem';
import { conditionStatuses as statuses } from './ObjectDetail';
import type { Condition, Draft, State } from './types';

export function Editor({
  draft: initial,
  state,
  busy,
  onClose,
  onSave,
}: {
  draft: Draft;
  state: State;
  busy: boolean;
  onClose: () => void;
  onSave: (d: Draft, requestKey: string | undefined) => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const [d, setD] = useState(initial);
  const [requestKey] = useState(() => (initial.id ? undefined : crypto.randomUUID()));
  const [error, setError] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  function itemVerb(verb: '编辑' | '新建' | '保存') {
    const label = t(labels[d.kind]);
    return t(verb) + (locale === 'en' ? ' ' + label.toLowerCase() : label);
  }
  const blockedParents = new Set<number>();
  if (d.kind === 'group' && d.id) {
    const children = new Map<number, number[]>();
    for (const group of state.groups) {
      if (group.parentId === null) continue;
      const siblings = children.get(group.parentId) ?? [];
      siblings.push(group.id);
      children.set(group.parentId, siblings);
    }
    const pending = [d.id];
    for (let i = 0; i < pending.length; i++) {
      const id = pending[i];
      blockedParents.add(id);
      pending.push(...(children.get(id) ?? []));
    }
  }
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      aria-labelledby="editor-title"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          try {
            await onSave(d, requestKey);
          } catch (e) {
            setError(e instanceof Error ? e.message : '保存失败');
          }
        }}
      >
        <div className="dialog-heading">
          <div>
            <h2 id="editor-title">{itemVerb(d.id ? '编辑' : '新建')}</h2>
          </div>
          <button
            type="button"
            className="text-button"
            aria-label={t('关闭表单')}
            disabled={busy}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {t(isMessage(error) ? error : '保存失败')}
            {(error === '无法连接服务器，请检查连接后重试。' || error === '数据格式异常') &&
              ' ' +
                (requestKey
                  ? t('保存结果未确认，可以重试。')
                  : t('若网络中断，请刷新核对后再试。'))}
          </p>
        )}
        <fieldset disabled={busy}>
          <label>
            {t('名称')}
            <input
              autoFocus
              required
              maxLength={d.kind === 'group' ? 160 : 170}
              value={d.title}
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </label>
          <label>
            {t('安排月份')}
            <input
              type="month"
              min="1900-01"
              max="9999-12"
              required={d.kind !== 'action' || !d.groupId}
              value={d.month ?? ''}
              onChange={(e) => setD({ ...d, month: e.target.value })}
            />
            {d.kind === 'action' && d.groupId && <small>{t('留空则沿用任务组月份。')}</small>}
          </label>
          {d.kind === 'goal' && (
            <>
              <label>
                {t('目标目的')}
                <textarea
                  maxLength={1300}
                  value={d.purpose}
                  onChange={(e) => setD({ ...d, purpose: e.target.value })}
                />
              </label>
              <label>
                {t('预计投入（分钟）')}
                <input
                  type="number"
                  min={0}
                  max={10000000}
                  step={1}
                  required
                  value={d.expectedMinutes}
                  onChange={(e) => setD({ ...d, expectedMinutes: Number(e.target.value) })}
                />
              </label>
            </>
          )}
          {d.kind === 'group' && (
            <>
              <label>
                {t('上级任务组')}
                <select
                  value={d.parentId ?? ''}
                  onChange={(e) =>
                    setD({ ...d, parentId: e.target.value ? Number(e.target.value) : null })
                  }
                >
                  <option value="">{t('无（顶层任务组）')}</option>
                  {state.groups
                    .filter((g) => !blockedParents.has(g.id))
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {t('目标占比（%）')}
                <input
                  type="number"
                  required
                  min="0"
                  max="100"
                  step="any"
                  defaultValue={d.weightPercent}
                  onChange={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    e.currentTarget.setCustomValidity(value === 0 ? t('占比须大于 0%。') : '');
                    setD({ ...d, weightPercent: value });
                  }}
                />
              </label>
            </>
          )}
          {d.kind === 'group' && !d.id && (
            <label>
              {t('具体行动数量')}
              <input
                type="number"
                min={0}
                max={500}
                step={1}
                required
                value={d.count}
                onChange={(e) => setD({ ...d, count: Number(e.target.value) })}
              />
              <small>{t('填 0 可创建空组。')}</small>
            </label>
          )}
          {d.kind === 'action' && (
            <>
              <label>
                {t('记录方式')}
                <select
                  value={d.targetAmount === null ? 'check' : 'cumulative'}
                  disabled={state.entries.some((entry) => entry.actionId === d.id)}
                  onChange={(e) =>
                    setD({ ...d, targetAmount: e.target.value === 'check' ? null : 1, unit: '' })
                  }
                >
                  <option value="check">{t('普通行动 · 勾选完成')}</option>
                  <option value="cumulative">{t('累计行动 · 记录增量')}</option>
                </select>
              </label>
              {d.targetAmount !== null && (
                <>
                  <label>
                    {t('累计目标')}
                    <input
                      type="number"
                      required
                      min={1}
                      max={2147483647}
                      step={1}
                      value={d.targetAmount || ''}
                      onChange={(e) => setD({ ...d, targetAmount: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    {t('单位')}
                    <input
                      maxLength={16}
                      value={d.unit}
                      placeholder={t('例如：分、页、公里')}
                      onChange={(e) => setD({ ...d, unit: e.target.value })}
                    />
                  </label>
                </>
              )}
              <label>
                {t('所属任务组')}
                <select
                  value={d.groupId ?? ''}
                  onChange={(e) =>
                    setD({ ...d, groupId: e.target.value ? Number(e.target.value) : null })
                  }
                >
                  <option value="">{t('独立行动')}</option>
                  {state.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {(d.kind === 'action' || d.kind === 'group') && (
            <div className="field">
              <span>{t('关联目标（可多选）')}</span>
              <div className="goal-options">
                {state.goals.length ? (
                  state.goals.map((g) => (
                    <label key={g.id}>
                      <input
                        type="checkbox"
                        checked={d.goalIds.includes(g.id)}
                        onChange={(e) =>
                          setD({
                            ...d,
                            goalIds: e.target.checked
                              ? [...d.goalIds, g.id]
                              : d.goalIds.filter((id) => id !== g.id),
                          })
                        }
                      />
                      {g.title}
                      <small>{monthText(locale, g.month)}</small>
                    </label>
                  ))
                ) : (
                  <p>{t('暂无目标')}</p>
                )}
              </div>
            </div>
          )}
          {d.kind === 'condition' && (
            <>
              <label>
                {t('用于目标')}
                <select
                  required
                  value={d.goalId ?? ''}
                  onChange={(e) => setD({ ...d, goalId: Number(e.target.value) })}
                >
                  <option value="" disabled>
                    {t('请选择')}
                  </option>
                  {state.goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('关联当前准备')}
                <select
                  value={d.preparationGoalId ?? ''}
                  onChange={(e) =>
                    setD({
                      ...d,
                      preparationGoalId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                >
                  <option value="">{t('暂不关联')}</option>
                  {state.goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('实际条件状态')}
                <select
                  value={d.status}
                  onChange={(e) => setD({ ...d, status: e.target.value as Condition['status'] })}
                >
                  {Object.entries(statuses).map(([value, label]) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('实际结果')}
                <textarea
                  maxLength={1300}
                  value={d.result}
                  onChange={(e) => setD({ ...d, result: e.target.value })}
                />
              </label>
              <p className="field-note">{t('完成关联行动不会自动改变这里的状态。')}</p>
            </>
          )}
        </fieldset>
        <div className="dialog-footer">
          <button type="button" className="outline" disabled={busy} onClick={onClose}>
            {t('取消')}
          </button>
          <button className="primary" type="submit" disabled={busy}>
            {busy ? t('保存中…') : itemVerb('保存')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
