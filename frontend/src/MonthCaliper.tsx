import { useMemo } from 'react';
import { useLanguage } from './Language';
import { monthText } from './i18n';
import type { State } from './types';

interface MonthCaliperProps {
  state: State;
  month: string;
  thisMonth: string;
  years: number[];
  scopeAllYear: boolean;
  itemCount: number;
  onChangeMonth: (month: string) => void;
  onChangeScopeAllYear: (allYear: boolean) => void;
}

export function MonthCaliper({
  state,
  month,
  thisMonth,
  years,
  scopeAllYear,
  itemCount,
  onChangeMonth,
  onChangeScopeAllYear,
}: MonthCaliperProps) {
  const { t, locale } = useLanguage();
  const year = Number(month.slice(0, 4));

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

  function stepYear(delta: -1 | 1) {
    const nextYear = Math.min(9999, Math.max(1900, year + delta));
    onChangeMonth(`${nextYear}-${month.slice(5)}`);
  }

  return (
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
            {scopeAllYear ? t('全年') : monthText(locale, month, 'month')} · {itemCount}
          </span>
        </div>
      </div>

      <div className="ledger-caliper" role="group" aria-label={t('月份筛选尺')}>
        <button
          type="button"
          className={`ledger-tick${scopeAllYear ? ' is-selected' : ''}`}
          aria-pressed={scopeAllYear}
          onClick={() => onChangeScopeAllYear(true)}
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
                onChangeScopeAllYear(false);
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
            onChangeScopeAllYear(false);
            onChangeMonth(thisMonth);
          }}
        >
          <span className="ledger-now-dot" aria-hidden="true" />
          {t('本月')} {thisMonth}
        </button>
      </div>
    </header>
  );
}
