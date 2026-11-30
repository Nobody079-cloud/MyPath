import { useLanguage, LanguageProvider } from './Language';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { command, loadState, type PlannerCommand } from './api';
import type { Action, Condition, Draft, Goal, Group, Kind, Progress, State } from './types';
import './style.css';
import { actionCount, isMessage, monthText, type Message } from './i18n';
import { Settings } from './Appearance';
import { planningRelations } from './planningRelations';
import { GroupsView, objectCategories } from './GroupsView';
import { GoalsView } from './GoalsView';
import { Workflow } from './Workflow';
import { NewItem, labels } from './NewItem';
import { ActionRow, localDate } from './ActionRow';
import { ObjectDetail, conditionStatuses as statuses, type DetailSelection } from './ObjectDetail';
const sections = [
  { id: 'timeline', title: '年度时间轴', icon: '▦' },
  { id: 'goals', title: '目标栏目', icon: '◎' },
  { id: 'groups', title: '对象管理', icon: '▤' },
  { id: 'workflow', title: '图示', icon: '⑂' },
] as const;
function readRoute() {
  const hash = window.location.hash;
  const group = /^#groups\/(\d+)(\/details)?$/.exec(hash);
  const categoryPage = objectCategories.find(({ href }) => href === hash);
  const section =
    group || categoryPage
      ? 'groups'
      : (sections.find(({ id }) => hash === `#${id}`)?.id ?? 'timeline');
  const category: Kind = categoryPage?.kind ?? 'group';
  return {
    section,
    category,
    groupId: group ? Number(group[1]) : null,
    details: Boolean(group?.[2]),
  };
}
const empty: State = {
  goals: [],
  groups: [],
  actions: [],
  entries: [],
  links: [],
  conditions: [],
  dependencies: [],
};

function Meter({ progress }: { progress: Progress }) {
  const { t } = useLanguage();
  const percent = progress.percent;
  return (
    <div className="meter">
      <div className="meter-label">
        <span>
          {progress.completed} / {actionCount(t, progress.total)}
        </span>
        <strong>{percent === null ? t('尚未设置行动') : `${Number(percent.toFixed(2))}%`}</strong>
      </div>
      <progress max={100} value={percent ?? 0} aria-label={t('行动准备进度')} />
    </div>
  );
}
function TimelineGroup({
  group,
  mode,
  displayMonth,
  members,
}: {
  group: Group;
  mode: 'focus' | 'year' | 'month';
  displayMonth?: string;
  members: () => React.ReactNode;
}) {
  const { t, locale } = useLanguage();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    options.current?.querySelector('button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !options.current?.contains(event.target)) setMenu(null);
    };
    const close = () => setMenu(null);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);
  const detail = () => {
    window.location.hash = `groups/${group.id}/details`;
  };
  const toggle = () => setOpen((previous) => !previous);
  return (
    <div
      className={`timeline-group group-${mode}`}
      data-testid={`${mode === 'month' ? '' : mode + '-'}group-${group.id}`}
    >
      <button
        ref={trigger}
        className="group-toggle"
        aria-label={
          displayMonth ? group.title + ' ' + monthText(locale, displayMonth) : group.title
        }
        aria-expanded={open}
        onClick={(e) => {
          if (e.detail <= 1) toggle();
        }}
        onDoubleClick={detail}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(e) => {
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault();
            const bounds = e.currentTarget.getBoundingClientRect();
            setMenu({ x: bounds.left, y: bounds.bottom });
          }
        }}
      >
        <span className="group-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <strong>{group.title}</strong>
        {displayMonth && (
          <time className="timeline-date" dateTime={displayMonth}>
            {monthText(locale, displayMonth)}
          </time>
        )}
        {mode !== 'year' && (
          <small>
            {group.completed} / {group.total}
            {locale === 'zh-Hans' && ' 项'}
          </small>
        )}
      </button>
      {open && <div className="timeline-members">{members()}</div>}
      {menu &&
        createPortal(
          <div
            className="timeline-options"
            role="group"
            aria-label={t('任务组操作')}
            ref={options}
            style={{
              left: `clamp(4px, ${menu.x}px, 100vw - 138px)`,
              top: `clamp(4px, ${menu.y}px, 100vh - 90px)`,
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setMenu(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setMenu(null);
                trigger.current?.focus();
              }
            }}
          >
            <button
              onClick={() => {
                setMenu(null);
                toggle();
                trigger.current?.focus();
              }}
            >
              {open ? t('收起任务组') : t('展开任务组')}
            </button>
            <button onClick={detail}>{t('任务组详情')}</button>
          </div>,
          document.body,
        )}
    </div>
  );
}
function App() {
  const { t, locale } = useLanguage();
  const [state, setState] = useState<State>(empty);
  const [loaded, setLoaded] = useState(false);
  const [pending, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const busy = pending || stale;
  const [today, setToday] = useState(localDate);
  const thisMonth = today.slice(0, 7);
  const thisYear = Number(today.slice(0, 4));
  useEffect(() => {
    const sync = () => setToday(localDate());
    const nextDay = new Date();
    nextDay.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(sync, nextDay.getTime() - Date.now());
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [today]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Message | ''>('');
  const [route, setRoute] = useState(readRoute);
  const { section } = route;
  const [view, setView] = useState<'year' | 'month'>('year');
  const [month, setMonth] = useState(thisMonth);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<DetailSelection | null>(null);
  function openDetail(kind: Kind, id: number) {
    if (kind === 'group') window.location.hash = `groups/${id}/details`;
    else setDetail({ kind, id });
  }
  const year = Number(month.slice(0, 4));
  useEffect(() => {
    const sync = () => {
      setRoute(readRoute());
      setDetail(null);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  function stepPeriod(direction: -1 | 1) {
    const step = view === 'year' ? 12 : 1;
    const index = year * 12 + Number(month.slice(5)) - 1 + direction * step;
    setMonth(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`);
  }
  async function refresh() {
    const next = await loadState();
    setState(next);
    setLoaded(true);
    setStale(false);
  }
  useEffect(() => {
    refresh().catch((e) => setError(String(e.message || e)));
  }, []);
  async function reload() {
    setBusy(true);
    setError('');
    try {
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取失败');
    } finally {
      setBusy(false);
    }
  }
  function edit(kind: Kind, entity?: Goal | Group | Action | Condition) {
    const base: Draft = {
      kind,
      title: '',
      month,
      purpose: '',
      expectedMinutes: 0,
      count: 1,
      parentId: null,
      weightPercent: 100,
      targetAmount: null,
      unit: '',
      groupId: null,
      goalIds: [],
      goalId: state.goals[0]?.id ?? null,
      preparationGoalId: null,
      status: 'waiting',
      result: '',
    };
    if (entity) {
      Object.assign(base, entity);
      if (kind === 'action')
        base.goalIds = state.links.filter((l) => l.actionId === entity.id).map((l) => l.goalId);
    }
    setDraft(base);
  }
  async function mutate(input: PlannerCommand, close = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await command(input);
      if (close) setDraft(null);
      setNotice('已保存到本机');
      try {
        await refresh();
      } catch {
        setStale(true);
        setError('修改已保存，但读取最新数据失败。请点击刷新。');
      }
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : '请求失败';
      if (close) throw new Error(message);
      setError(message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function changeDependency(from: string, to: string, operation: 'save' | 'remove') {
    return mutate({ op: `dependency.${operation}`, data: { from, to } });
  }
  async function save(d: Draft, requestKey: string | undefined) {
    const identity = d.id ? { id: d.id } : { requestKey };
    const title = d.title.trim();
    let input: PlannerCommand;
    switch (d.kind) {
      case 'goal':
        input = {
          op: 'goal.save',
          data: {
            ...identity,
            title,
            month: d.month,
            purpose: d.purpose,
            expectedMinutes: d.expectedMinutes,
          },
        };
        break;
      case 'group':
        input = {
          op: 'group.save',
          data: {
            ...(d.id ? { id: d.id } : { requestKey, count: d.count }),
            title,
            month: d.month,
            parentId: d.parentId,
            weightPercent: d.weightPercent,
            goalIds: d.goalIds,
          },
        };
        break;
      case 'action':
        input = {
          op: 'action.save',
          data: {
            ...identity,
            title,
            month: d.month || null,
            groupId: d.groupId,
            goalIds: d.goalIds,
            targetAmount: d.targetAmount,
            unit: d.unit.trim(),
          },
        };
        break;
      case 'condition':
        if (d.goalId === null) throw new Error('条件须关联目标，准备目标 ID 可为空');
        input = {
          op: 'condition.save',
          data: {
            ...identity,
            title,
            month: d.month,
            goalId: d.goalId,
            preparationGoalId: d.preparationGoalId,
            status: d.status,
            result: d.result,
          },
        };
        break;
    }
    await mutate(input, true);
  }
  const goalName = (id: number) => state.goals.find((g) => g.id === id)?.title ?? t('未知目标');
  const { actionGoals } = React.useMemo(() => planningRelations(state), [state]);
  const allItems = [
    ...state.goals,
    ...state.groups,
    ...state.conditions,
    ...state.actions.map((a) => ({ ...a, month: a.scheduledMonth })),
  ];
  const years = [
    ...new Set([
      thisYear,
      Math.max(1900, year - 1),
      year,
      Math.min(9999, year + 1),
      ...allItems.map((i) => Number(i.month?.slice(0, 4))).filter(Boolean),
    ]),
  ].sort((a, b) => a - b);
  const inMonth = (m: string) => ({
    goals: state.goals.filter((g) => g.month === m),
    groups: state.groups.filter((g) => g.month === m),
    conditions: state.conditions.filter((c) => c.month === m),
    actions: state.actions.filter((a) => a.scheduledMonth === m),
  });
  const selected = inMonth(month);
  const currentActions = state.actions.filter((action) => action.scheduledMonth === thisMonth);
  const completed = currentActions.filter((action) => action.done);
  const groupById = new Map(state.groups.map((g) => [g.id, g]));
  function inScheduledGroup(id: number | null, period: string) {
    let group = id === null ? undefined : groupById.get(id);
    while (group) {
      if (group.month === period) return true;
      group = group.parentId === null ? undefined : groupById.get(group.parentId);
    }
    return false;
  }
  function renderFocusActions(actions: Action[]) {
    const ids = new Set<number>();
    for (const action of actions) {
      let id = action.groupId;
      while (id !== null && !ids.has(id)) {
        ids.add(id);
        id = groupById.get(id)?.parentId ?? null;
      }
    }
    return (
      <>
        {renderGroups(
          state.groups.filter((g) => ids.has(g.id)),
          actions,
          'focus',
        )}
        {actions.filter((a) => a.groupId === null).map((a) => renderAction(a, true))}
      </>
    );
  }
  function renderGroups(
    groups: Group[],
    actions: Action[],
    mode: 'focus' | 'year' | 'month',
    period?: string,
  ) {
    const memberGroups = mode === 'focus' ? groups : state.groups;
    function row(g: Group): React.ReactNode {
      return (
        <TimelineGroup
          group={g}
          mode={mode}
          displayMonth={period && g.month !== period ? g.month : undefined}
          key={g.id}
          members={() => {
            const children = memberGroups.filter((child) => child.parentId === g.id);
            const direct = actions.filter((action) => action.groupId === g.id);
            return (
              <>
                {mode === 'month' && (
                  <>
                    <Meter progress={g} />
                    <div className="group-tools">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => edit('group', g)}
                      >
                        {t('编辑任务组')}
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => {
                          edit('action');
                          setDraft((d) => d && { ...d, groupId: g.id, month: '' });
                        }}
                      >
                        {t('＋ 为此组添加行动')}
                      </button>
                    </div>
                  </>
                )}
                {children.map(row)}
                {direct.map((a) =>
                  mode === 'year' ? (
                    <p key={a.id}>
                      <button className="object-title" onClick={() => openDetail('action', a.id)}>
                        {a.title}
                      </button>
                      {a.scheduledMonth !== period && (
                        <time className="timeline-date" dateTime={a.scheduledMonth}>
                          {monthText(locale, a.scheduledMonth)}
                        </time>
                      )}
                    </p>
                  ) : (
                    renderAction(a, mode === 'focus')
                  ),
                )}
                {!direct.length && !children.length && <small>{t('暂无成员')}</small>}
              </>
            );
          }}
        />
      );
    }
    return groups
      .filter((g) =>
        period === undefined ? g.parentId === null : !inScheduledGroup(g.parentId, period),
      )
      .map(row);
  }
  const todayEntries = new Map<Action['id'], State['entries']>();
  for (const entry of state.entries) {
    if (entry.date !== today) continue;
    const rows = todayEntries.get(entry.actionId);
    if (rows) rows.push(entry);
    else todayEntries.set(entry.actionId, [entry]);
  }
  function renderAction(action: Action, focus = false) {
    return (
      <ActionRow
        key={action.id}
        action={action}
        onOpen={() => openDetail('action', action.id)}
        focus={focus}
        goals={Array.from(actionGoals.get(action.id) ?? [], goalName)}
        todayEntries={todayEntries.get(action.id) ?? []}
        busy={busy}
        onComplete={(done) => mutate({ op: 'action.complete', data: { id: action.id, done } })}
        onEdit={() => edit('action', action)}
        onLog={(data) => {
          setToday(localDate());
          return mutate({ op: 'action.log', data });
        }}
      />
    );
  }
  function renderCondition(c: Condition) {
    return (
      <article className="condition-card" key={c.id} data-testid={`condition-${c.id}`}>
        <div className="card-top">
          <span className={`status ${c.status}`}>{t(statuses[c.status])}</span>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => edit('condition', c)}
            aria-label={`${t('编辑条件')} ${c.title}`}
          >
            {t('编辑')}
          </button>
        </div>
        <h4>
          <button
            className="card-detail-title"
            title={t('查看{name}详情', { name: c.title })}
            onClick={() => openDetail('condition', c.id)}
          >
            {c.title}
          </button>
        </h4>
        <p>
          {t('用于')} {goalName(c.goalId)} · {monthText(locale, c.month)}
        </p>
        {c.preparationGoalId && (
          <p>
            {t('当前准备：')}
            {goalName(c.preparationGoalId)}
          </p>
        )}
        <p className="result">{c.result || t('实际结果尚未记录')}</p>
      </article>
    );
  }
  function renderGoal(g: Goal) {
    return (
      <article className="goal-card" key={g.id} data-testid={`goal-${g.id}`}>
        <div className="card-top">
          <span className="goal-date">{monthText(locale, g.month)}</span>
          <button
            className="text-button"
            disabled={busy}
            aria-label={`${t('编辑目标')} ${g.title}`}
            onClick={() => edit('goal', g)}
          >
            {t('编辑')}
          </button>
        </div>
        <h3>
          <button
            className="card-detail-title"
            title={t('查看{name}详情', { name: g.title })}
            onClick={() => openDetail('goal', g.id)}
          >
            {g.title}
          </button>
        </h3>
        {g.purpose && <p>{g.purpose}</p>}
        {g.expectedMinutes > 0 && (
          <p className="time-estimate">
            {t('预计投入')} {g.expectedMinutes} {t('分钟')}
          </p>
        )}
        <Meter progress={g} />
        <details className="goal-links">
          <summary>
            {t('关联行动与等待条件')} <span aria-hidden="true">↙</span>
          </summary>
          <ul>
            {state.groups
              .filter((group) => group.goalIds.includes(g.id))
              .map((group) => (
                <li key={`group-${group.id}`}>
                  <a
                    className="related-object-title"
                    href={`#groups/${group.id}/details`}
                    title={t('查看{name}详情', { name: group.title })}
                  >
                    {group.title}
                  </a>
                  <small>
                    {t('设定占比')} {group.weightPercent}%
                  </small>
                </li>
              ))}
            {state.actions
              .filter((a) => actionGoals.get(a.id)?.has(g.id))
              .map((a) => (
                <li key={a.id}>
                  <span aria-hidden="true">{a.done ? '✓' : '○'}</span>{' '}
                  <button
                    className="related-object-title"
                    title={t('查看{name}详情', { name: a.title })}
                    onClick={() => openDetail('action', a.id)}
                  >
                    {a.title}
                  </button>
                  <small>{monthText(locale, a.scheduledMonth)}</small>
                </li>
              ))}
          </ul>
          {state.conditions.filter((c) => c.goalId === g.id).map(renderCondition)}
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              edit('condition');
              setDraft((d) => (d ? { ...d, goalId: g.id, month: g.month } : d));
            }}
          >
            {t('＋ 添加等待条件')}
          </button>
        </details>
      </article>
    );
  }
  return (
    <div className="app-shell">
      <aside className="rail">
        <a
          className="brand"
          href="#timeline"
          aria-label={t('My Path 首页')}
          onClick={() => setView('year')}
        >
          <span className="brand-icon" aria-hidden="true">
            MP
          </span>
          <span>
            My Path<small>STUDENT PLANNER</small>
          </span>
        </a>
        <div className="rail-label">{t('我的规划')}</div>
        <nav className="rail-nav" aria-label={t('我的规划')}>
          {sections.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => {
                if (item.id === 'timeline') setView('year');
                window.location.hash = item.id;
              }}
            >
              <span aria-hidden="true">{item.icon}</span>
              {t(item.title)}
            </button>
          ))}
        </nav>
        <div className="rail-footer">
          <div className="rail-note">
            <span className="dot" /> {t('本机保存')}
          </div>
          <Settings />
        </div>
      </aside>
      <main>
        <header className="topbar">
          <span className="workspace-path">
            <span>{t('我的工作台')}</span> <span className="slash">/</span>{' '}
            <span>{t('学生规划')}</span>
          </span>
          <div>
            <span className="save-status" role="status">
              {pending
                ? t('正在处理…')
                : (notice && t(notice)) || (loaded ? t('数据已读取') : t('正在读取…'))}
            </span>
            <button className="text-button" onClick={() => void reload()} disabled={pending}>
              {t('刷新')}
            </button>
          </div>
        </header>
        <div className="content">
          <section className="intro">
            <div>
              <h1 lang="en">Direction, Goals and Steps</h1>
            </div>
            <NewItem disabled={!loaded || busy} hasGoals={state.goals.length > 0} onChoose={edit} />
          </section>
          {error && (
            <div className="error-banner" role="alert">
              {t(isMessage(error) ? error : '请求失败')}
              <button onClick={() => void reload()} disabled={pending}>
                {t('重新读取')}
              </button>
            </div>
          )}
          {section === 'timeline' ? (
            <>
              {view === 'year' && loaded && (
                <section className="month-focus" aria-labelledby="focus-heading">
                  <header className="focus-heading">
                    <div>
                      <p>{monthText(locale, thisMonth, 'heading')}</p>
                      <h2 id="focus-heading">{t('本月行动')}</h2>
                    </div>
                    <button
                      className="outline"
                      disabled={busy}
                      onClick={() => {
                        edit('action');
                        setDraft((d) => d && { ...d, month: thisMonth });
                      }}
                    >
                      {t('添加本月行动')}
                    </button>
                  </header>
                  {renderFocusActions(currentActions.filter((action) => !action.done))}
                  {completed.length > 0 && (
                    <details className="focus-completed">
                      <summary>{t('已完成（{count}）', { count: completed.length })}</summary>
                      {renderFocusActions(completed)}
                    </details>
                  )}
                </section>
              )}
              <section className="summary" aria-label={t('规划概览')}>
                <div>
                  <span>{t('正在规划的目标')}</span>
                  <strong>
                    {state.goals.length.toString().padStart(2, '0')}
                    {locale === 'zh-Hans' && <small>个</small>}
                  </strong>
                </div>
                <div>
                  <span>{t('已完成的具体行动')}</span>
                  <strong>
                    {state.actions.filter((a) => a.done).length}
                    <small>
                      / {state.actions.length}
                      {locale === 'zh-Hans' && ' 项'}
                    </small>
                  </strong>
                </div>
                <div>
                  <span>{t('等待中的外部条件')}</span>
                  <strong>
                    {state.conditions
                      .filter((c) => c.status === 'waiting')
                      .length.toString()
                      .padStart(2, '0')}
                    {locale === 'zh-Hans' && <small>项</small>}
                  </strong>
                </div>
              </section>
              <div className="workspace">
                <section className="timeline">
                  <div className="section-heading">
                    <div>
                      <h2>
                        {t('时间轴')} {locale === 'zh-Hans' && <span>Timeline</span>}
                      </h2>
                    </div>
                    <div className="switch" aria-label={t('时间轴视图')}>
                      <button aria-pressed={view === 'year'} onClick={() => setView('year')}>
                        {t('年度')}
                      </button>
                      <button aria-pressed={view === 'month'} onClick={() => setView('month')}>
                        {t('月度')}
                      </button>
                    </div>
                  </div>
                  <div className="timeline-toolbar">
                    <div className="year-picker">
                      <button
                        aria-label={view === 'year' ? t('上一年') : t('上个月')}
                        disabled={view === 'year' ? year <= 1900 : month === '1900-01'}
                        onClick={() => stepPeriod(-1)}
                      >
                        ‹
                      </button>
                      <select
                        aria-label={t('年份')}
                        value={year}
                        onChange={(e) => {
                          setMonth(`${e.target.value}-${month.slice(5)}`);
                        }}
                      >
                        {years.map((y) => (
                          <option key={y}>{y}</option>
                        ))}
                      </select>
                      <button
                        aria-label={view === 'year' ? t('下一年') : t('下个月')}
                        disabled={view === 'year' ? year >= 9999 : month === '9999-12'}
                        onClick={() => stepPeriod(1)}
                      >
                        ›
                      </button>
                    </div>
                    <button
                      className="outline"
                      disabled={!loaded || busy}
                      onClick={() => edit('group')}
                    >
                      {t('＋ 添加任务组')}
                    </button>
                    <button
                      className="text-button"
                      disabled={!loaded || busy}
                      onClick={() => edit('action')}
                    >
                      {t('添加行动')}
                    </button>
                  </div>
                  {view === 'year' ? (
                    <div className="month-grid">
                      {Array.from({ length: 12 }, (_, i) => {
                        const m = `${year}-${String(i + 1).padStart(2, '0')}`;
                        const items = inMonth(m);
                        const separateActions = items.actions.filter(
                          (a) => !inScheduledGroup(a.groupId, m),
                        );
                        const count =
                          items.goals.length +
                          items.groups.length +
                          items.conditions.length +
                          separateActions.length;
                        return (
                          <article
                            key={m}
                            className={`month-tile${m === thisMonth ? ' current' : ''}${count ? '' : ' empty'}`}
                          >
                            <button
                              className="month-open"
                              aria-label={`${t('查看')} ${monthText(locale, m)}`}
                              onClick={() => {
                                setMonth(m);
                                setView('month');
                              }}
                            >
                              <div className="month-top">
                                <strong>
                                  {locale === 'en' ? (
                                    monthText(locale, m, 'tile')
                                  ) : (
                                    <>
                                      {String(i + 1).padStart(2, '0')}
                                      <small>月</small>
                                    </>
                                  )}
                                </strong>
                                {m === thisMonth && <span>{t('本月')}</span>}
                              </div>
                              {!count && <span className="muted">{t('无')}</span>}
                            </button>
                            {count > 0 && (
                              <div className="month-events">
                                {separateActions.slice(0, 2).map((a) => (
                                  <p key={`action-${a.id}`}>
                                    <button
                                      className="object-title"
                                      onClick={() => openDetail('action', a.id)}
                                    >
                                      <span className="event-dot task" />
                                      {a.title}
                                    </button>
                                  </p>
                                ))}
                                {items.goals.slice(0, 2).map((g) => (
                                  <p key={g.id}>
                                    <button
                                      className="object-title"
                                      onClick={() => openDetail('goal', g.id)}
                                    >
                                      <span className="event-dot goal" />
                                      {g.title}
                                    </button>
                                  </p>
                                ))}
                                {items.conditions.slice(0, 1).map((c) => (
                                  <p key={c.id}>
                                    <button
                                      className="object-title"
                                      onClick={() => openDetail('condition', c.id)}
                                    >
                                      <span className="event-dot waiting" />
                                      {c.title}
                                    </button>
                                  </p>
                                ))}
                              </div>
                            )}
                            {items.groups.length > 0 && (
                              <div className="year-groups">
                                {renderGroups(items.groups, state.actions, 'year', m)}
                              </div>
                            )}
                            <footer>
                              {actionCount(t, items.actions.length)} <span>{t('查看 →')}</span>
                            </footer>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="month-detail">
                      <div className="month-selector">
                        <h3>{monthText(locale, month, 'heading')}</h3>
                        <select
                          aria-label={t('月份')}
                          value={month.slice(5)}
                          onChange={(e) => setMonth(`${year}-${e.target.value}`)}
                        >
                          {Array.from({ length: 12 }, (_, i) => (
                            <option key={i} value={String(i + 1).padStart(2, '0')}>
                              {monthText(
                                locale,
                                `${year}-${String(i + 1).padStart(2, '0')}`,
                                'month',
                              )}
                            </option>
                          ))}
                        </select>
                      </div>
                      {selected.goals.map((g) => (
                        <div className="scheduled-goal" key={g.id}>
                          <span className="event-dot goal" />
                          <div>
                            <strong>
                              <button
                                className="object-title"
                                onClick={() => openDetail('goal', g.id)}
                              >
                                {g.title}
                              </button>
                            </strong>
                            {g.purpose && <p>{g.purpose}</p>}
                          </div>
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() => edit('goal', g)}
                          >
                            {t('编辑目标')}
                          </button>
                        </div>
                      ))}
                      {renderGroups(selected.groups, state.actions, 'month', month)}
                      {selected.actions
                        .filter((a) => !inScheduledGroup(a.groupId, month))
                        .map((a) => renderAction(a))}
                      {selected.conditions.map(renderCondition)}
                      {!selected.goals.length &&
                        !selected.groups.length &&
                        !selected.actions.length &&
                        !selected.conditions.length && <p className="empty-month">{t('无')}</p>}
                    </div>
                  )}
                  <p className="timeline-legend">
                    <span>
                      <i className="event-dot goal" />
                      {t('目标')}
                    </span>
                    <span>
                      <i className="event-dot task" />
                      {t('任务组')}
                    </span>
                    <span>
                      <i className="event-dot waiting" />
                      {t('等待条件')}
                    </span>
                  </p>
                </section>
                <aside className="goals-panel">
                  <div className="section-heading">
                    <div>
                      <h2>{t('目标栏目')}</h2>
                    </div>
                    <span className="number-badge">{state.goals.length}</span>
                  </div>
                  {!state.goals.length && (
                    <div className="empty-goals">
                      <span>◎</span>
                      <button
                        className="outline"
                        disabled={!loaded || busy}
                        onClick={() => edit('goal')}
                      >
                        {t('创建第一个目标')}
                      </button>
                    </div>
                  )}
                  {state.goals.map(renderGoal)}
                </aside>
              </div>
            </>
          ) : section === 'groups' ? (
            <GroupsView
              category={route.category}
              onOpen={openDetail}
              onDependency={changeDependency}
              state={state}
              groupId={route.groupId}
              details={route.details}
              busy={!loaded || busy}
              renderAction={renderAction}
              onEdit={(g) => edit('group', g)}
              onCreate={(kind, parent) => {
                edit(kind);
                if (parent)
                  setDraft(
                    (d) =>
                      d && {
                        ...d,
                        month: kind === 'action' ? '' : parent.month,
                        groupId: kind === 'action' ? parent.id : null,
                        parentId: kind === 'group' ? parent.id : null,
                      },
                  );
              }}
            />
          ) : section === 'goals' ? (
            <GoalsView
              state={state}
              renderGoal={renderGoal}
              busy={!loaded || busy}
              onCreate={() => edit('goal')}
            />
          ) : (
            <section>
              <div className="section-heading">
                <h2>
                  {t('图示')} {locale === 'zh-Hans' && <span>Workflow</span>}
                </h2>
              </div>
              <Workflow
                state={state}
                busy={busy}
                onDependency={changeDependency}
                onOpen={openDetail}
              />
            </section>
          )}
        </div>
      </main>
      {detail && (
        <ObjectDetail
          selection={detail}
          state={state}
          actionGoals={actionGoals}
          busy={busy}
          onEdit={edit}
          onClose={() => setDetail(null)}
        />
      )}
      {draft && (
        <Editor
          key={`${draft.kind}-${draft.id ?? 'new'}`}
          draft={draft}
          state={state}
          busy={busy}
          onClose={() => setDraft(null)}
          onSave={save}
        />
      )}
    </div>
  );
}
function Editor({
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
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setD((current) => ({ ...current, [key]: value }));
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
              onChange={(e) => update('title', e.target.value)}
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
              onChange={(e) => update('month', e.target.value)}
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
                  onChange={(e) => update('purpose', e.target.value)}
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
                  onChange={(e) => update('expectedMinutes', Number(e.target.value))}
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
                    update('parentId', e.target.value ? Number(e.target.value) : null)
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
                    update('weightPercent', value);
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
                onChange={(e) => update('count', Number(e.target.value))}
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
                      onChange={(e) => update('targetAmount', Number(e.target.value))}
                    />
                  </label>
                  <label>
                    {t('单位')}
                    <input
                      maxLength={16}
                      value={d.unit}
                      placeholder={t('例如：分、页、公里')}
                      onChange={(e) => update('unit', e.target.value)}
                    />
                  </label>
                </>
              )}
              <label>
                {t('所属任务组')}
                <select
                  value={d.groupId ?? ''}
                  onChange={(e) =>
                    update('groupId', e.target.value ? Number(e.target.value) : null)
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
                          update(
                            'goalIds',
                            e.target.checked
                              ? [...d.goalIds, g.id]
                              : d.goalIds.filter((id) => id !== g.id),
                          )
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
                  onChange={(e) => update('goalId', Number(e.target.value))}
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
                    update('preparationGoalId', e.target.value ? Number(e.target.value) : null)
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
                  onChange={(e) => update('status', e.target.value as Condition['status'])}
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
                  onChange={(e) => update('result', e.target.value)}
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

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </React.StrictMode>,
);
