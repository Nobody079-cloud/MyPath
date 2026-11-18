import { useState, type ReactNode } from 'react';
import type { Goal, State } from './types';
import './goals.css';

const filters = ['全部', '已完成', '未完成'] as const;

export function GoalsView({
  state,
  renderGoal,
  onCreate,
  busy,
}: {
  state: State;
  renderGoal: (goal: Goal) => ReactNode;
  onCreate: () => void;
  busy: boolean;
}) {
  const [filter, setFilter] = useState<(typeof filters)[number]>('全部');
  const [year, setYear] = useState('all');
  const years = [...new Set(state.goals.map((goal) => goal.month.slice(0, 4)))].sort();
  const selectedYear = years.includes(year) ? year : 'all';
  const allConditionsMet = new Map<Goal['id'], boolean>();
  for (const condition of state.conditions) {
    allConditionsMet.set(
      condition.goalId,
      (allConditionsMet.get(condition.goalId) ?? true) && condition.status === 'met',
    );
  }

  const groups = new Map<string, { goal: Goal; complete: boolean }[]>();
  // The snapshot orders goals by scheduled month, then by ID.
  for (const goal of state.goals) {
    const goalYear = goal.month.slice(0, 4);
    if (selectedYear !== 'all' && goalYear !== selectedYear) continue;
    const conditionsMet = allConditionsMet.get(goal.id);
    const complete =
      goal.completed === goal.total &&
      (goal.total > 0 || conditionsMet !== undefined) &&
      conditionsMet !== false;
    if ((filter === '已完成' && !complete) || (filter === '未完成' && complete)) continue;
    const entries = groups.get(goalYear);
    if (entries) entries.push({ goal, complete });
    else groups.set(goalYear, [{ goal, complete }]);
  }

  return (
    <section className="goals-view" aria-labelledby="goal-list-heading">
      <div className="section-heading">
        <h2 id="goal-list-heading">目标与准备</h2>
      </div>
      <div className="goal-filters">
        <div className="switch" role="group" aria-label="目标状态">
          {filters.map((option) => (
            <button key={option} aria-pressed={filter === option} onClick={() => setFilter(option)}>
              {option}
            </button>
          ))}
        </div>
        <label>
          年份
          <select
            aria-label="目标年份"
            value={selectedYear}
            onChange={(e) => setYear(e.target.value)}
          >
            <option value="all">全部年份</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="goal-completion-rule">
        已完成的目标须有行动或等待条件，且每项行动都已完成、每个等待条件都已满足。
      </p>
      {[...groups].map(([groupYear, entries]) => (
        <section key={groupYear} aria-labelledby={`goal-year-${groupYear}`} className="goal-year">
          <h3 id={`goal-year-${groupYear}`}>{groupYear} 年</h3>
          <ul className="goal-year-list">
            {entries.map(({ goal, complete }) => (
              <li key={goal.id}>
                <div className={`goal-item-status${complete ? ' complete' : ''}`}>
                  {complete ? '已完成' : '未完成'}
                </div>
                {renderGoal(goal)}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.size && (
        <div className="goal-list-empty">
          <p role="status">{state.goals.length ? '没有符合筛选条件的目标。' : '尚未创建目标。'}</p>
          {state.goals.length ? (
            <button
              className="outline"
              onClick={() => {
                setFilter('全部');
                setYear('all');
              }}
            >
              查看全部目标
            </button>
          ) : (
            <button className="outline" disabled={busy} onClick={onCreate}>
              创建第一个目标
            </button>
          )}
        </div>
      )}
    </section>
  );
}
