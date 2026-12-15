import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from './Language';
import { monthText } from './i18n';
import { formatPercent } from './goalProjection';
import { MonthCaliper } from './MonthCaliper';
import type { DraftSource } from './editorDraft';
import type { Condition, Kind, State } from './types';
import './causalFlow.css';

interface CausalFlowViewProps {
  state: State;
  actionGoals: Map<number, Set<number>>;
  month: string;
  thisMonth: string;
  years: number[];
  scopeAllYear: boolean;
  loaded: boolean;
  busy: boolean;
  onChangeMonth: (month: string) => void;
  onChangeScopeAllYear: (allYear: boolean) => void;
  onToggle: (id: number, done: boolean) => Promise<boolean>;
  onOpen: (kind: Kind, id: number) => void;
  onEdit: (source: DraftSource, initialMonth?: string) => void;
}

interface CurveEdge {
  id: string;
  from: string;
  to: string;
  kind: 'action' | 'prep' | 'wait';
  d: string;
}

const conditionLabel = {
  waiting: '待确认',
  met: '已满足',
  unmet: '未满足',
} as const satisfies Record<Condition['status'], '待确认' | '已满足' | '未满足'>;

export function CausalFlowView({
  state,
  actionGoals,
  month,
  thisMonth,
  years,
  scopeAllYear,
  loaded,
  busy,
  onChangeMonth,
  onChangeScopeAllYear,
  onToggle,
  onOpen,
  onEdit,
}: CausalFlowViewProps) {
  const { t, locale } = useLanguage();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [edges, setEdges] = useState<CurveEdge[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);

  const year = Number(month.slice(0, 4));
  const selectedPeriod = scopeAllYear ? null : month;
  const matchesPeriod = (m: string) =>
    selectedPeriod ? m === selectedPeriod : m.startsWith(`${year}-`);

  const groupById = useMemo(
    () => new Map(state.groups.map((group) => [group.id, group])),
    [state.groups],
  );
  const goalById = useMemo(
    () => new Map(state.goals.map((goal) => [goal.id, goal])),
    [state.goals],
  );

  // Actions scheduled in the selected period
  const flowActions = useMemo(
    () => state.actions.filter((action) => matchesPeriod(action.scheduledMonth)),
    [state.actions, selectedPeriod, year],
  );

  // Conditions in the period OR attached to any goal linked by this period's actions
  const linkedGoalIdsFromActions = useMemo(() => {
    const ids = new Set<number>();
    for (const action of flowActions) {
      for (const gid of actionGoals.get(action.id) ?? []) ids.add(gid);
    }
    return ids;
  }, [flowActions, actionGoals]);

  const flowConditions = useMemo(() => {
    return state.conditions.filter((cond) => {
      if (matchesPeriod(cond.month)) return true;
      if (cond.preparationGoalId !== null && linkedGoalIdsFromActions.has(cond.preparationGoalId)) {
        return true;
      }
      if (linkedGoalIdsFromActions.has(cond.goalId)) return true;
      return false;
    });
  }, [state.conditions, selectedPeriod, year, linkedGoalIdsFromActions]);

  // Goals shown in the middle column: scheduled in period OR linked by period actions/conditions
  const flowGoals = useMemo(() => {
    const ids = new Set<number>(linkedGoalIdsFromActions);
    for (const goal of state.goals) {
      if (matchesPeriod(goal.month)) ids.add(goal.id);
    }
    for (const cond of flowConditions) {
      ids.add(cond.goalId);
      if (cond.preparationGoalId !== null) ids.add(cond.preparationGoalId);
    }
    return state.goals.filter((goal) => ids.has(goal.id));
  }, [state.goals, linkedGoalIdsFromActions, flowConditions, selectedPeriod, year]);

  // Logical edges between visible cards
  const logicalEdges = useMemo(() => {
    const visibleGoalIds = new Set(flowGoals.map((g) => g.id));
    const list: { id: string; from: string; to: string; kind: 'action' | 'prep' | 'wait' }[] = [];
    for (const action of flowActions) {
      for (const gid of actionGoals.get(action.id) ?? []) {
        if (!visibleGoalIds.has(gid)) continue;
        list.push({
          id: `a-${action.id}-g-${gid}`,
          from: `action-${action.id}`,
          to: `goal-${gid}`,
          kind: 'action',
        });
      }
    }
    for (const cond of flowConditions) {
      if (cond.preparationGoalId !== null && visibleGoalIds.has(cond.preparationGoalId)) {
        list.push({
          id: `p-${cond.preparationGoalId}-c-${cond.id}`,
          from: `goal-${cond.preparationGoalId}`,
          to: `condition-${cond.id}`,
          kind: 'prep',
        });
      }
      if (visibleGoalIds.has(cond.goalId)) {
        list.push({
          id: `c-${cond.id}-g-${cond.goalId}`,
          from: `goal-${cond.goalId}`,
          to: `condition-${cond.id}`,
          kind: 'wait',
        });
      }
    }
    return list;
  }, [flowActions, flowGoals, flowConditions, actionGoals]);

  // Connected component around focusKey for single-chain lighting
  const litKeys = useMemo(() => {
    if (!focusKey) return null;
    const adj = new Map<string, Set<string>>();
    const connect = (a: string, b: string) => {
      const s1 = adj.get(a) ?? new Set<string>();
      s1.add(b);
      adj.set(a, s1);
      const s2 = adj.get(b) ?? new Set<string>();
      s2.add(a);
      adj.set(b, s2);
    };
    for (const edge of logicalEdges) connect(edge.from, edge.to);
    const visited = new Set<string>([focusKey]);
    const queue = [focusKey];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return visited;
  }, [focusKey, logicalEdges]);

  // Dynamically measure DOM ports and compute crisp SVG cubic Beziers
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const measure = () => {
      const svg = stage.querySelector<SVGSVGElement>('svg.causal-svg');
      if (!svg || getComputedStyle(svg).display === 'none') {
        setEdges([]);
        return;
      }
      const host = stage.getBoundingClientRect();
      const next: CurveEdge[] = [];
      for (const edge of logicalEdges) {
        const fromEl = stage.querySelector<HTMLElement>(`[data-flow-key="${edge.from}"]`);
        const toEl = stage.querySelector<HTMLElement>(`[data-flow-key="${edge.to}"]`);
        if (!fromEl || !toEl) continue;
        const a = fromEl.getBoundingClientRect();
        const b = toEl.getBoundingClientRect();
        const x1 = a.right - host.left;
        const y1 = a.top + a.height / 2 - host.top;
        const x2 = b.left - host.left;
        const y2 = b.top + b.height / 2 - host.top;
        const dx = Math.max(32, Math.abs(x2 - x1) * 0.48);
        const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        next.push({ ...edge, d });
      }
      setEdges(next);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [logicalEdges, state, month, scopeAllYear]);

  const totalCount = flowActions.length + flowGoals.length + flowConditions.length;
  const hasAnyInYear = useMemo(() => {
    const prefix = `${year}-`;
    return (
      state.goals.some((g) => g.month.startsWith(prefix)) ||
      state.actions.some((a) => a.scheduledMonth.startsWith(prefix)) ||
      state.conditions.some((c) => c.month.startsWith(prefix))
    );
  }, [state, year]);
  const periodLabel = scopeAllYear ? String(year) : monthText(locale, month, 'month');

  return (
    <section className="causal-view" aria-label={t('因果流')}>
      <MonthCaliper
        state={state}
        month={month}
        thisMonth={thisMonth}
        years={years}
        scopeAllYear={scopeAllYear}
        itemCount={totalCount}
        onChangeMonth={onChangeMonth}
        onChangeScopeAllYear={onChangeScopeAllYear}
      />

      {loaded && totalCount === 0 ? (
        <div className="ledger-empty-stage">
          <span className="ledger-empty-stamp">{scopeAllYear ? String(year) : month}</span>
          <p className="ledger-empty-copy">
            {scopeAllYear ? t('本年尚无安排') : t('本月尚无安排')}
          </p>
          <div className="ledger-empty-actions">
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => onEdit({ kind: 'action' }, month)}
            >
              {t('为 {period} 添加行动', { period: periodLabel })}
            </button>
            {!scopeAllYear && hasAnyInYear && (
              <button
                type="button"
                className="text-button"
                onClick={() => onChangeScopeAllYear(true)}
              >
                {t('查看全年')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="causal-stage-wrap">
          <div className="causal-stage" ref={stageRef} onMouseLeave={() => setFocusKey(null)}>
            <svg className="causal-svg" aria-hidden="true">
              {edges.map((edge) => {
                const isLit = litKeys !== null && litKeys.has(edge.from) && litKeys.has(edge.to);
                const isDim = litKeys !== null && !isLit;
                return (
                  <path
                    key={edge.id}
                    d={edge.d}
                    className={`causal-edge${edge.kind === 'wait' ? ' is-wait' : edge.kind === 'prep' ? ' is-prep' : ''}${isLit ? ' is-lit' : ''}${isDim ? ' is-dim' : ''}`}
                  />
                );
              })}
            </svg>

            <div className="causal-col">
              <div className="causal-col-head">
                <span>{t('行动')}</span>
                <span>{flowActions.length}</span>
              </div>
              {flowActions.map((action) => {
                const key = `action-${action.id}`;
                const group = action.groupId !== null ? groupById.get(action.groupId) : undefined;
                const isDim = litKeys !== null && !litKeys.has(key);
                const isFocus = focusKey === key;
                return (
                  <div
                    key={key}
                    data-flow-key={key}
                    className={`causal-action${action.done ? ' is-done' : ''}${isDim ? ' is-dim' : ''}${isFocus ? ' is-focus' : ''}`}
                    onMouseEnter={() => setFocusKey(key)}
                  >
                    {action.targetAmount === null ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={action.done}
                        aria-label={action.title}
                        className={`ledger-chk${action.done ? ' is-done' : ''}`}
                        disabled={busy}
                        onClick={() => void onToggle(action.id, !action.done)}
                      >
                        {action.done ? '✓' : ''}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`ledger-chk${action.done ? ' is-done' : ''}`}
                        aria-label={t('查看{name}详情', { name: action.title })}
                        onClick={() => onOpen('action', action.id)}
                      >
                        {action.done ? '✓' : '◔'}
                      </button>
                    )}
                    <div className="causal-action-main">
                      <button
                        type="button"
                        className="causal-action-title"
                        onClick={() => onOpen('action', action.id)}
                      >
                        {action.title}
                      </button>
                      {group && <span className="causal-action-sub">{group.title}</span>}
                    </div>
                    <span className="causal-action-badge">
                      {action.targetAmount !== null
                        ? `${action.totalAmount}/${action.targetAmount}${action.unit ? ` ${action.unit}` : ''}`
                        : monthText(locale, action.scheduledMonth)}
                    </span>
                  </div>
                );
              })}
              {flowActions.length === 0 && (
                <p className="causal-col-empty">{t('当前范围暂无记录')}</p>
              )}
            </div>

            <div className="causal-spacer" aria-hidden="true" />

            <div className="causal-col">
              <div className="causal-col-head">
                <span>{t('目标栏目')}</span>
                <span>{flowGoals.length}</span>
              </div>
              {flowGoals.map((goal) => {
                const key = `goal-${goal.id}`;
                const isDim = litKeys !== null && !litKeys.has(key);
                const isFocus = focusKey === key;
                const hasWaiting = state.conditions.some(
                  (c) => c.goalId === goal.id && c.status === 'waiting',
                );
                return (
                  <div
                    key={key}
                    data-flow-key={key}
                    className={`causal-goal${isDim ? ' is-dim' : ''}${isFocus ? ' is-focus' : ''}`}
                    onMouseEnter={() => setFocusKey(key)}
                  >
                    <div className="causal-goal-top">
                      <span className="causal-goal-pct">{formatPercent(goal.percent)}</span>
                      <time className="causal-goal-date" dateTime={goal.month}>
                        {monthText(locale, goal.month)}
                      </time>
                    </div>
                    <button
                      type="button"
                      className="causal-goal-title"
                      onClick={() => onOpen('goal', goal.id)}
                    >
                      {goal.title}
                    </button>
                    <div className="causal-goal-rail">
                      <div
                        className="causal-goal-fill"
                        style={{
                          transform: `scaleX(${Math.max(0, Math.min(1, (goal.percent ?? 0) / 100))})`,
                        }}
                      />
                    </div>
                    <div className="causal-goal-foot">
                      <span>
                        {goal.completed}/{goal.total}
                      </span>
                      {hasWaiting && <span className="ledger-wait-signal">{t('待确认')}</span>}
                    </div>
                  </div>
                );
              })}
              {flowGoals.length === 0 && <p className="causal-col-empty">{t('暂无目标')}</p>}
            </div>

            <div className="causal-spacer" aria-hidden="true" />

            <div className="causal-col">
              <div className="causal-col-head">
                <span>{t('等待条件')}</span>
                <span>{flowConditions.length}</span>
              </div>
              {flowConditions.map((cond) => {
                const key = `condition-${cond.id}`;
                const isDim = litKeys !== null && !litKeys.has(key);
                const targetTitle = goalById.get(cond.goalId)?.title ?? t('未知目标');
                const prepTitle =
                  cond.preparationGoalId !== null
                    ? goalById.get(cond.preparationGoalId)?.title
                    : undefined;
                const statusClass =
                  cond.status === 'met' ? ' is-met' : cond.status === 'unmet' ? ' is-unmet' : '';
                return (
                  <div
                    key={key}
                    data-flow-key={key}
                    className={`causal-gate${statusClass}${isDim ? ' is-dim' : ''}`}
                    onMouseEnter={() => setFocusKey(key)}
                  >
                    <div className="causal-gate-head">
                      <button
                        type="button"
                        className="causal-gate-title"
                        onClick={() => onOpen('condition', cond.id)}
                      >
                        {cond.title}
                      </button>
                      <button
                        type="button"
                        className={`ledger-wait-pill${statusClass}`}
                        disabled={busy}
                        onClick={() => onEdit({ kind: 'condition', entity: cond })}
                      >
                        {t(conditionLabel[cond.status])}
                      </button>
                    </div>
                    <div className="causal-gate-meta">
                      <span>
                        {t('用于')} {targetTitle}
                      </span>
                      {prepTitle && (
                        <span>
                          {t('当前准备：')}
                          {prepTitle}
                        </span>
                      )}
                      {cond.result && <span>{cond.result}</span>}
                    </div>
                    <div className="causal-gate-foot">
                      <time className="causal-goal-date" dateTime={cond.month}>
                        {monthText(locale, cond.month)}
                      </time>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => onEdit({ kind: 'condition', entity: cond })}
                      >
                        {t('编辑')}
                      </button>
                    </div>
                  </div>
                );
              })}
              {flowConditions.length === 0 && (
                <p className="causal-col-empty">{t('当前范围暂无记录')}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
