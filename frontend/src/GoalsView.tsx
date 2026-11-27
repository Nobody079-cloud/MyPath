import { useLanguage } from './Language';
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
  const { t, locale } = useLanguage();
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
      (goal.percent === null || goal.percent >= 100 - 1e-9) &&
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
        <h2 id="goal-list-heading">{t('目标与准备')}</h2>
      </div>
      <div className="goal-filters">
        <div className="switch" role="group" aria-label={t('目标状态')}>
          {filters.map((option) => (
            <button
              key={t(option)}
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {t(option)}
            </button>
          ))}
        </div>
        <label>
          {t('年份')}
          <select
            aria-label={t('目标年份')}
            value={selectedYear}
            onChange={(e) => setYear(e.target.value)}
          >
            <option value="all">{t('全部年份')}</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
                {locale === 'zh-Hans' && ' 年'}
              </option>
            ))}
          </select>
        </label>
      </div>
      {[...groups].map(([groupYear, entries]) => (
        <section key={groupYear} aria-labelledby={`goal-year-${groupYear}`} className="goal-year">
          <h3 id={`goal-year-${groupYear}`}>
            {groupYear}
            {locale === 'zh-Hans' && ' 年'}
          </h3>
          <ul className="goal-year-list">
            {entries.map(({ goal, complete }) => (
              <li key={goal.id}>
                <div className={`goal-item-status${complete ? ' complete' : ''}`}>
                  {complete ? t('已完成') : t('未完成')}
                </div>
                {renderGoal(goal)}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.size && (
        <div className="goal-list-empty">
          <p role="status">
            {state.goals.length ? t('没有符合筛选条件的目标。') : t('尚未创建目标。')}
          </p>
          {state.goals.length ? (
            <button
              className="outline"
              onClick={() => {
                setFilter('全部');
                setYear('all');
              }}
            >
              {t('查看全部目标')}
            </button>
          ) : (
            <button className="outline" disabled={busy} onClick={onCreate}>
              {t('创建第一个目标')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
