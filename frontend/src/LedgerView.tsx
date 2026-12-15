import { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from './Language';
import { monthText } from './i18n';
import { formatPercent, projectActionToggle, type ActionPreview } from './goalProjection';
import type { Action, Condition, Goal, Group, Kind, State } from './types';
import type { DraftSource } from './editorDraft';
import './ledger.css';

type Category = 'all' | 'action' | 'group' | 'condition' | 'goal';

interface LedgerViewProps {
  state: State;
  actionGoals: Map<number, Set<number>>;
  month: string;
  thisMonth: string;
  today: string;
  years: number[];
  busy: boolean;
  returnKey: string | null;
  onClearReturnKey: () => void;
  onChangeMonth: (month: string) => void;
  onToggle: (id: number, done: boolean) => Promise<boolean>;
  onLog: (
    actionId: number,
    amount: number,
    date: string,
    id?: number,
    requestKey?: string,
  ) => Promise<boolean>;
  onOpen: (kind: Kind, id: number) => void;
  onEdit: (source: DraftSource, initialMonth?: string) => void;
  onJumpToWorkflow: (key: string) => void;
}

const conditionLedgerStatus = {
  waiting: '待确认',
  met: '已满足',
  unmet: '未满足',
} as const;

export function LedgerView({
  state,
  actionGoals,
  month,
  thisMonth,
  today,
  years,
  busy,
  returnKey,
  onClearReturnKey,
  onChangeMonth,
  onToggle,
  onLog,
  onOpen,
  onEdit,
  onJumpToWorkflow,
}: LedgerViewProps) {
  const { t, locale } = useLanguage();
  const [scopeAllYear, setScopeAllYear] = useState(false);
  const [category, setCategory] = useState<Category>('all');
  const [filterGoalId, setFilterGoalId] = useState<number | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(() => new Set());
  const [preview, setPreview] = useState<ActionPreview | null>(null);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [logOpenId, setLogOpenId] = useState<number | null>(null);
  const [logAmount, setLogAmount] = useState('');
  const [editingEntryId, setEditingEntryId] = useState<number | undefined>(undefined);
  const [logRequestKey, setLogRequestKey] = useState<string | undefined>(undefined);

  const holdTimer = useRef<number | null>(null);
  const previewTriggered = useRef(false);
  const containerRef = useRef<HTMLElement>(null);

  const year = Number(month.slice(0, 4));
  const selectedPeriod = scopeAllYear ? null : month;

  const groupById = useMemo(
    () => new Map(state.groups.map((group) => [group.id, group])),
    [state.groups],
  );
  const goalById = useMemo(
    () => new Map(state.goals.map((goal) => [goal.id, goal])),
    [state.goals],
  );

  // Clean up hold timer on unmount
  useEffect(() => {
    return () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    };
  }, []);

  // Expand ancestors and scroll to returned row when jumping back from Workflow
  useEffect(() => {
    if (!returnKey) return;
    const match = /^(action|group|condition|goal)-(\d+)$/.exec(returnKey);
    if (match) {
      const [, kind, rawId] = match;
      const id = Number(rawId);
      let itemMonth: string | null = null;
      const ancestors: number[] = [];
      if (kind === 'action') {
        const action = state.actions.find((a) => a.id === id);
        if (action) {
          itemMonth = action.scheduledMonth;
          let parent = action.groupId;
          while (parent !== null) {
            ancestors.push(parent);
            parent = groupById.get(parent)?.parentId ?? null;
          }
        }
      } else if (kind === 'group') {
        const group = groupById.get(id);
        if (group) {
          itemMonth = group.month;
          let parent = group.parentId;
          while (parent !== null) {
            ancestors.push(parent);
            parent = groupById.get(parent)?.parentId ?? null;
          }
        }
      } else if (kind === 'condition') {
        const cond = state.conditions.find((c) => c.id === id);
        if (cond) itemMonth = cond.month;
      } else if (kind === 'goal') {
        const goal = goalById.get(id);
        if (goal) {
          itemMonth = goal.month;
          setCategory('goal');
        }
      }
      if (itemMonth) {
        setScopeAllYear(false);
        onChangeMonth(itemMonth);
      }
      if (ancestors.length) {
        setExpandedGroups((prev) => {
          const next = new Set(prev);
          for (const gid of ancestors) next.add(gid);
          return next;
        });
      }
      setFilterGoalId(null);
      if (kind !== 'goal') setCategory('all');
    }
    setFlashKey(returnKey);
    const scrollTimer = window.setTimeout(() => {
      const row = containerRef.current?.querySelector(`[data-ledger-key="${returnKey}"]`);
      if (row instanceof HTMLElement) {
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 60);
    const clearTimer = window.setTimeout(() => {
      setFlashKey(null);
      onClearReturnKey();
    }, 1800);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [returnKey, state, groupById, goalById, onChangeMonth, onClearReturnKey]);

  const monthCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const bump = (m: string) => {
      if (Number(m.slice(0, 4)) === year) counts.set(m, (counts.get(m) ?? 0) + 1);
    };
    for (const g of state.goals) bump(g.month);
    for (const grp of state.groups) bump(grp.month);
    for (const a of state.actions) bump(a.scheduledMonth);
    for (const c of state.conditions) bump(c.month);
    return counts;
  }, [state, year]);

  const matchesPeriod = (m: string) =>
    selectedPeriod ? m === selectedPeriod : m.startsWith(`${year}-`);

  function groupPath(groupId: number | null): string[] {
    const names: string[] = [];
    let cursor = groupId === null ? undefined : groupById.get(groupId);
    while (cursor) {
      names.unshift(cursor.title);
      cursor = cursor.parentId === null ? undefined : groupById.get(cursor.parentId);
    }
    return names;
  }

  function groupGoalSet(groupId: number): Set<number> {
    const ids = new Set<number>();
    let cursor: Group | undefined = groupById.get(groupId);
    while (cursor) {
      for (const gid of cursor.goalIds) ids.add(gid);
      cursor = cursor.parentId === null ? undefined : groupById.get(cursor.parentId);
    }
    for (const action of state.actions) {
      let cur = action.groupId;
      while (cur !== null) {
        if (cur === groupId) {
          for (const gid of actionGoals.get(action.id) ?? []) ids.add(gid);
          break;
        }
        cur = groupById.get(cur)?.parentId ?? null;
      }
    }
    return ids;
  }

  const periodGroups = useMemo(() => {
    const inScope = state.groups.filter((group) => matchesPeriod(group.month));
    const inScopeIds = new Set(inScope.map((g) => g.id));
    // Keep top-level groups in this scope (whose parent is not also in scope)
    return inScope.filter((g) => {
      if (g.parentId !== null && inScopeIds.has(g.parentId)) return false;
      if (filterGoalId !== null && !groupGoalSet(g.id).has(filterGoalId)) return false;
      return true;
    });
  }, [state, selectedPeriod, year, filterGoalId, groupById, actionGoals]);

  const renderedGroupIds = useMemo(() => {
    const ids = new Set<number>();
    const addDescendants = (parentId: number) => {
      ids.add(parentId);
      for (const child of state.groups) {
        if (child.parentId === parentId && !ids.has(child.id)) addDescendants(child.id);
      }
    };
    for (const group of periodGroups) addDescendants(group.id);
    return ids;
  }, [periodGroups, state.groups]);

  const standaloneActions = useMemo(() => {
    return state.actions.filter((action) => {
      if (!matchesPeriod(action.scheduledMonth)) return false;
      if (category === 'all' && action.groupId !== null && renderedGroupIds.has(action.groupId)) {
        return false;
      }
      if (filterGoalId !== null && !actionGoals.get(action.id)?.has(filterGoalId)) return false;
      return true;
    });
  }, [state.actions, selectedPeriod, year, category, renderedGroupIds, filterGoalId, actionGoals]);

  const periodConditions = useMemo(() => {
    return state.conditions.filter((cond) => {
      if (!matchesPeriod(cond.month)) return false;
      if (
        filterGoalId !== null &&
        cond.goalId !== filterGoalId &&
        cond.preparationGoalId !== filterGoalId
      ) {
        return false;
      }
      return true;
    });
  }, [state.conditions, selectedPeriod, year, filterGoalId]);

  const periodGoals = useMemo(() => {
    return state.goals.filter((goal) => {
      if (!matchesPeriod(goal.month)) return false;
      if (filterGoalId !== null && goal.id !== filterGoalId) return false;
      return true;
    });
  }, [state.goals, selectedPeriod, year, filterGoalId]);

  // Goals shown in the top summary band: all goals in the selected year + any cross-year goal linked to visible items
  const stripGoals = useMemo(() => {
    const relevantIds = new Set<number>();
    for (const g of state.goals) {
      if (g.month.startsWith(`${year}-`)) relevantIds.add(g.id);
    }
    for (const a of state.actions) {
      if (matchesPeriod(a.scheduledMonth)) {
        for (const gid of actionGoals.get(a.id) ?? []) relevantIds.add(gid);
      }
    }
    for (const c of periodConditions) {
      relevantIds.add(c.goalId);
      if (c.preparationGoalId !== null) relevantIds.add(c.preparationGoalId);
    }
    const list = state.goals.filter((g) => relevantIds.has(g.id));
    return list.length ? list : state.goals.slice(0, 6);
  }, [state.goals, state.actions, periodConditions, year, selectedPeriod, actionGoals]);

  const waitingConditionsByGoal = useMemo(() => {
    const map = new Map<number, Condition[]>();
    for (const cond of state.conditions) {
      if (cond.status !== 'waiting') continue;
      const list = map.get(cond.goalId) ?? [];
      list.push(cond);
      map.set(cond.goalId, list);
    }
    return map;
  }, [state.conditions]);

  const previewDeltaByGoal = useMemo(() => {
    const map = new Map<number, ActionPreview['deltas'][number]>();
    if (preview) {
      for (const delta of preview.deltas) map.set(delta.goal.id, delta);
    }
    return map;
  }, [preview]);

  const shakenConditionGoalIds = useMemo(() => {
    const ids = new Set<number>();
    if (preview) {
      for (const locked of preview.lockedConditions) {
        if (locked.prepReachesFull) ids.add(locked.condition.goalId);
      }
    }
    return ids;
  }, [preview]);

  function startHold(action: Action) {
    if (busy) return;
    previewTriggered.current = false;
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      previewTriggered.current = true;
      const nextDone = action.targetAmount === null ? !action.done : true;
      setPreview(projectActionToggle(state, action.id, nextDone));
    }, 200);
  }

  function endHold() {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (previewTriggered.current) {
      setPreview(null);
    }
  }

  function toggleGroup(id: number) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openLogForm(action: Action, entry?: { id: number; amount: number }) {
    if (logOpenId === action.id && !entry && editingEntryId === undefined) {
      setLogOpenId(null);
      return;
    }
    setLogOpenId(action.id);
    setEditingEntryId(entry?.id);
    setLogAmount(entry ? String(entry.amount) : '');
    setLogRequestKey(entry ? undefined : crypto.randomUUID());
  }

  async function submitLog(action: Action) {
    const value = Number(logAmount);
    if (!Number.isInteger(value) || value <= 0) return;
    const ok = await onLog(action.id, value, today, editingEntryId, logRequestKey);
    if (ok) {
      setLogOpenId(null);
      setLogAmount('');
      setEditingEntryId(undefined);
      setLogRequestKey(undefined);
    }
  }

  function stepYear(delta: -1 | 1) {
    const nextYear = Math.min(9999, Math.max(1900, year + delta));
    onChangeMonth(`${nextYear}-${month.slice(5)}`);
  }

  function renderDeltaPreview(action: Action) {
    if (!preview || preview.actionId !== action.id) return null;
    return (
      <div className="ledger-delta" role="status" aria-live="polite">
        <div className="ledger-delta-items">
          {preview.deltas.length ? (
            preview.deltas.map((d) => {
              const beforeNum = d.before ?? 0;
              const afterNum = d.after ?? 0;
              const diff = Math.round((afterNum - beforeNum) * 100) / 100;
              const sign = diff > 0 ? '+' : '';
              return (
                <span key={d.goal.id}>
                  {d.goal.title}
                  <span className="ledger-delta-strong">
                    {formatPercent(d.before)} → {formatPercent(d.after)} ({sign}
                    {diff}%)
                  </span>
                </span>
              );
            })
          ) : (
            <span>{t('未关联目标')}</span>
          )}
          {preview.lockedConditions.map((locked) => (
            <span key={locked.condition.id} className="ledger-delta-lock">
              {locked.condition.title} · {t('待确认')}
            </span>
          ))}
        </div>
        <span>{t('松手取消')}</span>
      </div>
    );
  }

  function renderActionRow(action: Action, showPath = false) {
    const key = `action-${action.id}`;
    const goalIds = [...(actionGoals.get(action.id) ?? [])];
    const goalNames = goalIds.map((id) => goalById.get(id)?.title).filter(Boolean);
    const isCumulative = action.targetAmount !== null;
    const todayEntries = isCumulative
      ? state.entries.filter((e) => e.actionId === action.id && e.date === today)
      : [];
    const todayTotal = todayEntries.reduce((sum, e) => sum + e.amount, 0);
    const isHolding = preview?.actionId === action.id;
    const crumbs = showPath ? groupPath(action.groupId) : [];

    return (
      <div
        className={`ledger-wrap${flashKey === key ? ' is-flash' : ''}`}
        key={key}
        data-ledger-key={key}
        data-testid={`ledger-${key}`}
      >
        <div className={`ledger-row${action.done ? ' is-done' : ''}`}>
          {isCumulative ? (
            <button
              type="button"
              className={`ledger-chk${action.done ? ' is-done' : ''}${isHolding ? ' is-holding' : ''}`}
              aria-label={t('试算{name}', { name: action.title })}
              disabled={busy}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                startHold(action);
              }}
              onPointerUp={endHold}
              onPointerCancel={endHold}
              onClick={() => {
                if (previewTriggered.current) {
                  previewTriggered.current = false;
                  return;
                }
                openLogForm(action);
              }}
            >
              {action.done ? '✓' : '◔'}
            </button>
          ) : (
            <button
              type="button"
              role="checkbox"
              aria-checked={action.done}
              aria-label={action.title}
              className={`ledger-chk${action.done ? ' is-done' : ''}${isHolding ? ' is-holding' : ''}`}
              disabled={busy}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                startHold(action);
              }}
              onPointerUp={endHold}
              onPointerCancel={endHold}
              onKeyDown={(e) => {
                if (e.key === ' ' && e.repeat) {
                  e.preventDefault();
                  previewTriggered.current = true;
                  setPreview(projectActionToggle(state, action.id, !action.done));
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' && previewTriggered.current) {
                  e.preventDefault();
                  setPreview(null);
                  window.setTimeout(() => {
                    previewTriggered.current = false;
                  }, 0);
                }
              }}
              onClick={() => {
                if (previewTriggered.current) {
                  previewTriggered.current = false;
                  return;
                }
                void onToggle(action.id, !action.done);
              }}
            >
              {action.done ? '✓' : ''}
            </button>
          )}

          <div className="ledger-main">
            <button
              type="button"
              className="ledger-title"
              onClick={() => onOpen('action', action.id)}
            >
              {action.title}
            </button>
            {crumbs.length > 0 && <span className="ledger-sub">{crumbs.join(' / ')}</span>}
            {action.month === null && action.groupId !== null && (
              <span className="ledger-sub">{monthText(locale, action.scheduledMonth)}</span>
            )}
          </div>

          <div className="ledger-rel" title={goalNames.join(' · ') || t('未关联目标')}>
            {goalNames.length ? goalNames.join(' · ') : t('未关联目标')}
          </div>

          <div className="ledger-ctrl">
            {isCumulative ? (
              <>
                <span>
                  {action.totalAmount}/{action.targetAmount}
                  {action.unit ? ` ${action.unit}` : ''}
                </span>
                {todayTotal > 0 && (
                  <span>
                    +{todayTotal}
                    {action.unit ? ` ${action.unit}` : ''}
                  </span>
                )}
                <button
                  type="button"
                  className="ledger-step-pill"
                  disabled={busy}
                  onClick={() => openLogForm(action)}
                >
                  {t('记进度')}
                </button>
              </>
            ) : (
              <span>{t(action.done ? '已完成' : '待完成')}</span>
            )}
          </div>

          <div className="ledger-date">
            <time dateTime={action.scheduledMonth}>{monthText(locale, action.scheduledMonth)}</time>
            <button
              type="button"
              className="ledger-jump"
              aria-label={t('在图示中查看{name}', { name: action.title })}
              onClick={() => onJumpToWorkflow(key)}
            >
              {t('图示')} ↗
            </button>
          </div>
        </div>

        {renderDeltaPreview(action)}

        {isCumulative && logOpenId === action.id && (
          <div className="ledger-log-drawer">
            <form
              className="ledger-log-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submitLog(action);
              }}
            >
              <label>
                {t('本次新增量')}
                <input
                  type="number"
                  min={1}
                  max={2147483647}
                  step={1}
                  required
                  value={logAmount}
                  onChange={(e) => setLogAmount(e.target.value)}
                />
              </label>
              <button type="submit" className="primary" disabled={busy}>
                {t('保存记录')}
              </button>
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setLogOpenId(null);
                  setEditingEntryId(undefined);
                }}
              >
                {t('取消')}
              </button>
            </form>
            {todayEntries.length > 0 && (
              <ul className="ledger-log-history">
                {todayEntries.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      +{entry.amount} {action.unit}
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => openLogForm(action, entry)}
                    >
                      {t('修改')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderGroupRow(group: Group) {
    const key = `group-${group.id}`;
    const isOpen = expandedGroups.has(group.id);
    const childGroups = state.groups.filter((g) => g.parentId === group.id);
    const childActions = state.actions.filter((a) => a.groupId === group.id);
    const linkedGoals = group.goalIds
      .map((id) => goalById.get(id)?.title)
      .filter(Boolean)
      .join(' · ');

    return (
      <div
        className={`ledger-wrap${flashKey === key ? ' is-flash' : ''}`}
        key={key}
        data-ledger-key={key}
        data-testid={`ledger-${key}`}
      >
        <div className="ledger-row">
          <button
            type="button"
            className="ledger-grp-btn"
            aria-expanded={isOpen}
            aria-label={isOpen ? t('收起任务组') : t('展开任务组')}
            onClick={() => toggleGroup(group.id)}
          >
            {isOpen ? '▾' : '▸'}
          </button>

          <div className="ledger-main">
            <button
              type="button"
              className="ledger-title"
              onClick={() => onOpen('group', group.id)}
            >
              {group.title}
            </button>
            <span className="ledger-sub">
              {t('设定占比')} {group.weightPercent}%
            </span>
          </div>

          <div className="ledger-rel" title={linkedGoals || t('未关联目标')}>
            {linkedGoals || t('未关联目标')}
          </div>

          <div className="ledger-ctrl">
            <span>
              {group.completed}/{group.total}
            </span>
          </div>

          <div className="ledger-date">
            <time dateTime={group.month}>{monthText(locale, group.month)}</time>
            <button
              type="button"
              className="ledger-jump"
              aria-label={t('在图示中查看{name}', { name: group.title })}
              onClick={() => onJumpToWorkflow(key)}
            >
              {t('图示')} ↗
            </button>
          </div>
        </div>

        {isOpen && (
          <div className="ledger-children">
            {childGroups.map((child) => renderGroupRow(child))}
            {childActions.map((child) => renderActionRow(child, false))}
            {childGroups.length === 0 && childActions.length === 0 && (
              <div className="ledger-empty">
                <span>{t('尚无行动')}</span>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => onEdit({ kind: 'action', groupId: group.id }, '')}
                >
                  {t('＋ 为此组添加行动')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderConditionRow(condition: Condition) {
    const key = `condition-${condition.id}`;
    const targetName = goalById.get(condition.goalId)?.title ?? t('未知目标');
    const prepName =
      condition.preparationGoalId !== null
        ? (goalById.get(condition.preparationGoalId)?.title ?? null)
        : null;
    const chain = prepName ? `${prepName} → ${targetName}` : `→ ${targetName}`;
    const pillClass =
      condition.status === 'met' ? ' is-met' : condition.status === 'unmet' ? ' is-unmet' : '';

    return (
      <div
        className={`ledger-wrap${flashKey === key ? ' is-flash' : ''}`}
        key={key}
        data-ledger-key={key}
        data-testid={`ledger-${key}`}
      >
        <div className="ledger-row">
          <button
            type="button"
            className={`ledger-gate-ring${pillClass}`}
            aria-label={`${t('编辑条件')} ${condition.title}`}
            disabled={busy}
            onClick={() => onEdit({ kind: 'condition', entity: condition })}
          >
            {condition.status === 'met' ? '✓' : condition.status === 'unmet' ? '×' : '·'}
          </button>

          <div className="ledger-main">
            <button
              type="button"
              className="ledger-title"
              onClick={() => onOpen('condition', condition.id)}
            >
              {condition.title}
            </button>
            {condition.result && <span className="ledger-sub">{condition.result}</span>}
          </div>

          <div className="ledger-rel" title={chain}>
            {chain}
          </div>

          <div className="ledger-ctrl">
            <button
              type="button"
              className={`ledger-wait-pill${pillClass}`}
              disabled={busy}
              onClick={() => onEdit({ kind: 'condition', entity: condition })}
            >
              {t(conditionLedgerStatus[condition.status])}
            </button>
          </div>

          <div className="ledger-date">
            <time dateTime={condition.month}>{monthText(locale, condition.month)}</time>
            <button
              type="button"
              className="ledger-jump"
              aria-label={t('在图示中查看{name}', { name: condition.title })}
              onClick={() => onJumpToWorkflow(key)}
            >
              {t('图示')} ↗
            </button>
          </div>
        </div>
      </div>
    );
  }

  function renderGoalRow(goal: Goal) {
    const key = `goal-${goal.id}`;
    const waitingCount = waitingConditionsByGoal.get(goal.id)?.length ?? 0;

    return (
      <div
        className={`ledger-wrap${flashKey === key ? ' is-flash' : ''}`}
        key={key}
        data-ledger-key={key}
        data-testid={`ledger-${key}`}
      >
        <div className="ledger-row">
          <span className="ledger-goal-mark" aria-hidden="true">
            ◎
          </span>

          <div className="ledger-main">
            <button type="button" className="ledger-title" onClick={() => onOpen('goal', goal.id)}>
              {goal.title}
            </button>
            {goal.purpose && <span className="ledger-sub">{goal.purpose}</span>}
          </div>

          <div className="ledger-rel">
            {waitingCount > 0 ? (
              <span className="ledger-wait-signal">{t('待确认')}</span>
            ) : (
              `${goal.completed}/${goal.total}`
            )}
          </div>

          <div className="ledger-ctrl">
            <span>{formatPercent(goal.percent)}</span>
          </div>

          <div className="ledger-date">
            <time dateTime={goal.month}>{monthText(locale, goal.month)}</time>
            <button
              type="button"
              className="ledger-jump"
              aria-label={t('在图示中查看{name}', { name: goal.title })}
              onClick={() => onJumpToWorkflow(key)}
            >
              {t('图示')} ↗
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showGroups = category === 'all' || category === 'group';
  const showActions = category === 'all' || category === 'action';
  const showConditions = category === 'all' || category === 'condition';
  const showGoals = category === 'goal';

  const visibleGroups = showGroups ? periodGroups : [];
  const visibleActions = showActions ? standaloneActions : [];
  const visibleConditions = showConditions ? periodConditions : [];
  const visibleGoals =
    showGoals ||
    (category === 'all' &&
      visibleGroups.length === 0 &&
      visibleActions.length === 0 &&
      visibleConditions.length === 0)
      ? periodGoals
      : [];

  const totalVisible =
    visibleGroups.length + visibleActions.length + visibleConditions.length + visibleGoals.length;

  const activeFilterGoal = filterGoalId !== null ? goalById.get(filterGoalId) : undefined;

  return (
    <section className="ledger-sheet" aria-label={t('规划账本')} ref={containerRef}>
      <header className="ledger-ruler-band">
        <div className="ledger-month-hero">
          <div className="ledger-year-nav">
            <button
              type="button"
              className="ledger-year-btn"
              aria-label={t('上一年')}
              onClick={() => stepYear(-1)}
            >
              ‹
            </button>
            <select
              className="ledger-year-select"
              aria-label={t('年份')}
              value={year}
              onChange={(e) => onChangeMonth(`${e.target.value}-${month.slice(5)}`)}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ledger-year-btn"
              aria-label={t('下一年')}
              onClick={() => stepYear(1)}
            >
              ›
            </button>
          </div>
          <div className="ledger-hero-readout">
            <span className="ledger-month-big">{scopeAllYear ? String(year) : month.slice(5)}</span>
            <span className="ledger-month-sub">
              {scopeAllYear ? t('全年') : monthText(locale, month, 'month')} · {totalVisible}
            </span>
          </div>
        </div>

        <div className="ledger-caliper" role="group" aria-label={t('月份筛选尺')}>
          <button
            type="button"
            className={`ledger-tick${scopeAllYear ? ' is-selected' : ''}`}
            aria-pressed={scopeAllYear}
            onClick={() => setScopeAllYear(true)}
          >
            <span className="ledger-tick-pip" aria-hidden="true" />
            <span className="ledger-tick-stem" aria-hidden="true" />
            <span className="ledger-tick-lbl">{t('全年')}</span>
          </button>
          {Array.from({ length: 12 }, (_, idx) => {
            const mm = String(idx + 1).padStart(2, '0');
            const period = `${year}-${mm}`;
            const isNow = period === thisMonth;
            const isSelected = !scopeAllYear && period === month;
            const hasItems = (monthCounts.get(period) ?? 0) > 0;
            return (
              <button
                type="button"
                key={period}
                className={`ledger-tick${isNow ? ' is-now' : ''}${hasItems ? ' has-items' : ''}${isSelected ? ' is-selected' : ''}`}
                aria-pressed={isSelected}
                aria-label={`${monthText(locale, period)}${isNow ? ` (${t('本月')})` : ''}`}
                onClick={() => {
                  setScopeAllYear(false);
                  onChangeMonth(period);
                }}
              >
                <span className="ledger-tick-pip" aria-hidden="true" />
                <span className="ledger-tick-stem" aria-hidden="true" />
                <span className="ledger-tick-lbl">{mm}</span>
              </button>
            );
          })}
        </div>

        <div className="ledger-ruler-meta">
          <button
            type="button"
            className="ledger-now-pill"
            onClick={() => {
              setScopeAllYear(false);
              onChangeMonth(thisMonth);
            }}
          >
            <span className="ledger-now-dot" aria-hidden="true" />
            {t('本月')} {thisMonth}
          </button>
        </div>
      </header>

      {stripGoals.length > 0 && (
        <div className="ledger-goals" aria-label={t('目标栏目')}>
          {stripGoals.map((goal) => {
            const delta = previewDeltaByGoal.get(goal.id);
            const shownPercent = delta ? delta.after : goal.percent;
            const shownCompleted = delta ? delta.afterCompleted : goal.completed;
            const waiting = waitingConditionsByGoal.get(goal.id) ?? [];
            const isSelected = filterGoalId === goal.id;
            const isDim =
              (filterGoalId !== null && filterGoalId !== goal.id) ||
              (preview !== null && !delta && !shakenConditionGoalIds.has(goal.id));
            const isPulse = delta !== undefined;
            const isShake = shakenConditionGoalIds.has(goal.id);

            return (
              <button
                type="button"
                key={goal.id}
                className={`ledger-goal${isSelected ? ' is-selected' : ''}${isDim ? ' is-dim' : ''}${isPulse ? ' is-pulse' : ''}`}
                aria-pressed={isSelected}
                onClick={() => setFilterGoalId((cur) => (cur === goal.id ? null : goal.id))}
              >
                <div className="ledger-goal-head">
                  <span className="ledger-goal-num">{formatPercent(shownPercent)}</span>
                  <time className="ledger-goal-date" dateTime={goal.month}>
                    {monthText(locale, goal.month)}
                  </time>
                </div>
                <span className="ledger-goal-title">{goal.title}</span>
                <div className="ledger-goal-rail">
                  <div
                    className="ledger-goal-fill"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(1, (shownPercent ?? 0) / 100))})`,
                    }}
                  />
                </div>
                <div className="ledger-goal-foot">
                  <span>
                    {shownCompleted}/{goal.total}
                  </span>
                  {waiting.length > 0 && (
                    <span className={`ledger-wait-signal${isShake ? ' is-shake' : ''}`}>
                      {t('待确认')}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="ledger-subbar">
        <div className="ledger-cats" role="group" aria-label={t('对象类型')}>
          {(
            [
              ['all', '全部'],
              ['action', '行动'],
              ['group', '任务组'],
              ['condition', '等待条件'],
              ['goal', '目标'],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              className="ledger-cat"
              aria-pressed={category === id}
              onClick={() => setCategory(id)}
            >
              {t(label)}
            </button>
          ))}
        </div>

        <div className="ledger-subbar-tools">
          {activeFilterGoal && (
            <button
              type="button"
              className="ledger-filter-chip"
              onClick={() => setFilterGoalId(null)}
            >
              {activeFilterGoal.title} ×
            </button>
          )}
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={() => onEdit({ kind: 'action' }, month)}
          >
            {t('添加行动')}
          </button>
        </div>
      </div>

      <div className="ledger-rows">
        {visibleGroups.map(renderGroupRow)}
        {visibleActions.map((action) => renderActionRow(action, action.groupId !== null))}
        {visibleConditions.map(renderConditionRow)}
        {visibleGoals.map(renderGoalRow)}
        {totalVisible === 0 && (
          <div className="ledger-empty">
            <span>{t('当前范围暂无记录')}</span>
            {activeFilterGoal ? (
              <button type="button" className="text-button" onClick={() => setFilterGoalId(null)}>
                {t('查看全部')}
              </button>
            ) : (
              !scopeAllYear && (
                <button type="button" className="text-button" onClick={() => setScopeAllYear(true)}>
                  {t('查看全年')}
                </button>
              )
            )}
          </div>
        )}
      </div>
    </section>
  );
}
