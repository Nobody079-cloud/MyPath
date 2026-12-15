import { useLanguage, LanguageProvider } from './Language';
import React, { useEffect, useRef, useState } from 'react';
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
import { LedgerView } from './LedgerView';
import { CausalFlowView } from './CausalFlowView';
import { Workflow } from './Workflow';
import { Editor } from './Editor';
import { editorDraft, type DraftSource } from './editorDraft';
import { NewItem } from './NewItem';
import { ActionRow, localDate } from './ActionRow';
import { ObjectDetail, conditionStatuses as statuses, type DetailSelection } from './ObjectDetail';

const dossiers = [
  { id: 'ledger', num: '01', title: '规划账本', hash: 'ledger' },
  { id: 'flow', num: '02', title: '因果流', hash: 'flow' },
  { id: 'workflow', num: '03', title: '关系图', hash: 'workflow' },
  { id: 'timeline', num: '04', title: '时间轴', hash: 'timeline' },
  { id: 'archive', num: '05', title: '档案库', hash: 'goals' },
] as const;

type DossierId = (typeof dossiers)[number]['id'];

function readRoute() {
  const hash = window.location.hash;
  const group = /^#groups\/(\d+)(\/details)?$/.exec(hash);
  const categoryPage = objectCategories.find(({ href }) => href === hash);
  let section: DossierId;
  let archiveTab: 'goals' | 'groups' = 'goals';

  if (group || categoryPage || hash === '#groups') {
    section = 'archive';
    archiveTab = 'groups';
  } else if (hash === '#goals') {
    section = 'archive';
    archiveTab = 'goals';
  } else if (hash === '#flow') {
    section = 'flow';
  } else if (hash === '#workflow') {
    section = 'workflow';
  } else if (hash === '#timeline') {
    section = 'timeline';
  } else {
    section = 'ledger';
  }

  const category: Kind = categoryPage?.kind ?? 'group';
  return {
    section,
    archiveTab,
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
  const [scopeAllYear, setScopeAllYear] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<DetailSelection | null>(null);
  const [workflowFocusKey, setWorkflowFocusKey] = useState<string | null>(null);
  const [ledgerReturnKey, setLedgerReturnKey] = useState<string | null>(null);

  function openDetail(kind: Kind, id: number) {
    if (kind === 'group') window.location.hash = `groups/${id}/details`;
    else setDetail({ kind, id });
  }
  function jumpToWorkflowFromLedger(key: string) {
    setWorkflowFocusKey(key);
    window.location.hash = 'workflow';
  }
  function returnToLedgerFromWorkflow() {
    if (workflowFocusKey) setLedgerReturnKey(workflowFocusKey);
    setWorkflowFocusKey(null);
    window.location.hash = 'ledger';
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
  function edit(source: DraftSource, initialMonth = month) {
    setDraft(editorDraft(source, initialMonth, state));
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
  const waitingTotal = state.conditions.filter((c) => c.status === 'waiting').length;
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
                        onClick={() => edit({ kind: 'group', entity: g })}
                      >
                        {t('编辑任务组')}
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => edit({ kind: 'action', groupId: g.id }, '')}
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
        onEdit={() => edit({ kind: 'action', entity: action })}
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
            onClick={() => edit({ kind: 'condition', entity: c })}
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
        {c.preparationGoalId !== null && (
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
            onClick={() => edit({ kind: 'goal', entity: g })}
            aria-label={`${t('编辑目标')} ${g.title}`}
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
            {t('关联行动与等待条件')}
            <span aria-hidden="true">↙</span>
          </summary>
          <ul>
            {state.groups
              .filter((group) => group.goalIds.includes(g.id))
              .map((group) => (
                <li key={`group-${group.id}`}>
                  <span aria-hidden="true">▤</span>{' '}
                  <a
                    className="related-object-title"
                    href={`#groups/${group.id}/details`}
                    title={t('查看{name}详情', { name: group.title })}
                  >
                    {group.title}
                  </a>
                  <small>
                    {monthText(locale, group.month)} · {group.completed} /{' '}
                    {actionCount(t, group.total)} · {t('设定占比')} {group.weightPercent}%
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
            onClick={() => edit({ kind: 'condition', goalId: g.id }, g.month)}
          >
            {t('＋ 添加等待条件')}
          </button>
        </details>
      </article>
    );
  }

  return (
    <div className="desk-wrap">
      <header className="desk-chrome">
        <div className="desk-brand-group">
          <a
            className="desk-brand"
            href="#ledger"
            aria-label={t('My Path 首页')}
            onClick={() => setView('year')}
          >
            <span className="desk-mark" aria-hidden="true">
              MP
            </span>
            <span className="desk-title">My Path</span>
          </a>
          <span className="desk-divider" aria-hidden="true" />
          <span className="desk-status" role="status">
            <span className="desk-status-dot" aria-hidden="true" />
            {pending
              ? t('正在处理…')
              : (notice && t(notice)) || (loaded ? t('本机保存') : t('正在读取…'))}
          </span>
          <button
            type="button"
            className="desk-refresh"
            onClick={() => void reload()}
            disabled={pending}
          >
            {t('刷新')}
          </button>
        </div>

        <div className="desk-actions">
          <Settings />
          <NewItem
            disabled={!loaded || busy}
            hasGoals={state.goals.length > 0}
            onChoose={(kind) => edit({ kind })}
          />
        </div>
      </header>

      <main className="folder-binder" data-section={section}>
        <nav className="folder-tabs" aria-label={t('我的规划')}>
          {dossiers.map((tab) => {
            const active = section === tab.id;
            return (
              <button
                type="button"
                key={tab.id}
                className={`folder-tab${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (tab.id === 'timeline') setView('year');
                  window.location.hash = tab.hash;
                }}
              >
                <span className="folder-tab-num" aria-hidden="true">
                  {tab.num}
                </span>
                <span className="folder-tab-label">{t(tab.title)}</span>
                {tab.id === 'ledger' && waitingTotal > 0 && (
                  <span className="folder-tab-signal" aria-label={`${t('待确认')} ${waitingTotal}`}>
                    {waitingTotal}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className={`folder-sheet${section === 'ledger' ? ' is-first-tab' : ''}`}>
          {error && (
            <div className="error-banner" role="alert">
              {t(isMessage(error) ? error : '请求失败')}
              <button onClick={() => void reload()} disabled={pending}>
                {t('重新读取')}
              </button>
            </div>
          )}
          <div className="folder-pane" key={section}>
            {section === 'ledger' ? (
              <LedgerView
                state={state}
                actionGoals={actionGoals}
                month={month}
                thisMonth={thisMonth}
                today={today}
                years={years}
                scopeAllYear={scopeAllYear}
                loaded={loaded}
                busy={!loaded || busy}
                returnKey={ledgerReturnKey}
                onClearReturnKey={() => setLedgerReturnKey(null)}
                onChangeMonth={setMonth}
                onChangeScopeAllYear={setScopeAllYear}
                onToggle={(id, done) => mutate({ op: 'action.complete', data: { id, done } })}
                onLog={(actionId, amount, date, id, requestKey) => {
                  setToday(localDate());
                  return mutate({
                    op: 'action.log',
                    data: id
                      ? { id, actionId, date, amount }
                      : { actionId, date, amount, requestKey: requestKey ?? crypto.randomUUID() },
                  });
                }}
                onOpen={openDetail}
                onEdit={edit}
                onJumpToWorkflow={jumpToWorkflowFromLedger}
              />
            ) : section === 'flow' ? (
              <CausalFlowView
                state={state}
                actionGoals={actionGoals}
                month={month}
                thisMonth={thisMonth}
                years={years}
                scopeAllYear={scopeAllYear}
                loaded={loaded}
                busy={!loaded || busy}
                onChangeMonth={setMonth}
                onChangeScopeAllYear={setScopeAllYear}
                onToggle={(id, done) => mutate({ op: 'action.complete', data: { id, done } })}
                onOpen={openDetail}
                onEdit={edit}
              />
            ) : section === 'workflow' ? (
              <section className="sheet-workflow">
                {workflowFocusKey && (
                  <div className="sheet-return-bar">
                    <button type="button" className="outline" onClick={returnToLedgerFromWorkflow}>
                      ← {t('返回账本')}
                    </button>
                  </div>
                )}
                <Workflow
                  state={state}
                  busy={busy}
                  focusKey={workflowFocusKey}
                  onDependency={changeDependency}
                  onOpen={openDetail}
                />
              </section>
            ) : section === 'timeline' ? (
              <div className="sheet-pad">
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
                        onClick={() => edit({ kind: 'action' }, thisMonth)}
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

                <section className="timeline">
                  <div className="timeline-header">
                    <div className="year-picker">
                      <button
                        type="button"
                        onClick={() => stepPeriod(-1)}
                        aria-label={view === 'year' ? t('上一年') : t('上个月')}
                      >
                        ‹
                      </button>
                      <select
                        aria-label={t('年份')}
                        value={year}
                        onChange={(e) => setMonth(`${e.target.value}-${month.slice(5)}`)}
                      >
                        {years.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => stepPeriod(1)}
                        aria-label={view === 'year' ? t('下一年') : t('下个月')}
                      >
                        ›
                      </button>
                    </div>

                    <div className="timeline-header-right">
                      <button
                        type="button"
                        className="outline"
                        disabled={busy}
                        onClick={() => edit({ kind: 'group' })}
                      >
                        {t('＋ 添加任务组')}
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => edit({ kind: 'action' })}
                      >
                        {t('添加行动')}
                      </button>
                      <div className="switch" aria-label={t('时间轴视图')}>
                        <button
                          type="button"
                          aria-pressed={view === 'year'}
                          onClick={() => setView('year')}
                        >
                          {t('年度')}
                        </button>
                        <button
                          type="button"
                          aria-pressed={view === 'month'}
                          onClick={() => setView('month')}
                        >
                          {t('月度')}
                        </button>
                      </div>
                    </div>
                  </div>

                  {view === 'year' ? (
                    <div className="month-grid">
                      {Array.from({ length: 12 }, (_, index) => {
                        const m = `${year}-${String(index + 1).padStart(2, '0')}`;
                        const items = inMonth(m);
                        const active =
                          items.goals.length +
                            items.groups.length +
                            items.actions.length +
                            items.conditions.length >
                          0;
                        return (
                          <article
                            key={m}
                            className={`month-tile${m === thisMonth ? ' current' : ''}${active ? '' : ' empty'}`}
                          >
                            <button
                              type="button"
                              className="month-open"
                              aria-label={`${t('查看')} ${monthText(locale, m)}`}
                              onClick={() => {
                                setMonth(m);
                                setView('month');
                              }}
                            >
                              <div className="month-top">
                                <strong>
                                  {locale === 'en'
                                    ? monthText(locale, m, 'tile')
                                    : String(index + 1).padStart(2, '0')}
                                  {locale === 'zh-Hans' && <small>月</small>}
                                </strong>
                                {m === thisMonth && <span>{t('本月')}</span>}
                              </div>
                              {!active && (
                                <div className="month-events">
                                  <p className="muted">{t('无')}</p>
                                </div>
                              )}
                            </button>
                            {active && (
                              <>
                                <div className="month-events">
                                  {items.goals.map((g) => (
                                    <p key={`g${g.id}`}>
                                      <button
                                        type="button"
                                        className="object-title"
                                        onClick={() => openDetail('goal', g.id)}
                                      >
                                        <i className="event-dot goal" />
                                        {g.title}
                                      </button>
                                    </p>
                                  ))}
                                  {items.conditions.map((c) => (
                                    <p key={`c${c.id}`}>
                                      <button
                                        type="button"
                                        className="object-title"
                                        onClick={() => openDetail('condition', c.id)}
                                      >
                                        <i className="event-dot waiting" />
                                        {c.title}
                                      </button>
                                    </p>
                                  ))}
                                  {items.actions
                                    .filter((a) => !inScheduledGroup(a.groupId, m))
                                    .map((a) => (
                                      <p key={`a${a.id}`}>
                                        <button
                                          type="button"
                                          className="object-title"
                                          onClick={() => openDetail('action', a.id)}
                                        >
                                          <i className="event-dot task" />
                                          {a.title}
                                        </button>
                                      </p>
                                    ))}
                                </div>
                                {items.groups.length > 0 && (
                                  <div className="year-groups">
                                    {renderGroups(items.groups, state.actions, 'year', m)}
                                  </div>
                                )}
                              </>
                            )}
                            <footer>
                              <span>{actionCount(t, items.actions.length)}</span>
                              <span>{t('查看 →')}</span>
                            </footer>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <section className="month-detail">
                      <div className="month-selector">
                        <h3>{monthText(locale, month, 'heading')}</h3>
                        <select
                          aria-label={t('月份')}
                          value={month.slice(5)}
                          onChange={(e) => setMonth(`${year}-${e.target.value}`)}
                        >
                          {Array.from({ length: 12 }, (_, i) => {
                            const value = String(i + 1).padStart(2, '0');
                            return (
                              <option key={value} value={value}>
                                {monthText(locale, `${year}-${value}`, 'month')}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      {selected.goals.map((g) => (
                        <div className="scheduled-goal" key={g.id}>
                          <i className="event-dot goal" />
                          <div>
                            <strong>
                              <button
                                type="button"
                                className="object-title"
                                onClick={() => openDetail('goal', g.id)}
                              >
                                {g.title}
                              </button>
                            </strong>
                            {g.purpose && <p>{g.purpose}</p>}
                          </div>
                          <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={() => edit({ kind: 'goal', entity: g })}
                          >
                            {t('编辑目标')}
                          </button>
                        </div>
                      ))}
                      {renderGroups(selected.groups, state.actions, 'month', month)}
                      {selected.actions
                        .filter((a) => !inScheduledGroup(a.groupId, month))
                        .map((action) => renderAction(action))}
                      {selected.conditions.map(renderCondition)}
                      {!selected.goals.length &&
                        !selected.groups.length &&
                        !selected.actions.length &&
                        !selected.conditions.length && (
                          <div className="empty-month">
                            <p>{t('无')}</p>
                            <button
                              type="button"
                              className="outline"
                              disabled={busy}
                              onClick={() => edit({ kind: 'action' })}
                            >
                              {t('添加行动')}
                            </button>
                          </div>
                        )}
                    </section>
                  )}

                  <div className="timeline-legend">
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
                  </div>
                </section>
              </div>
            ) : (
              <div className="sheet-pad">
                <div className="archive-subnav" role="navigation" aria-label={t('档案库')}>
                  <a href="#goals" aria-current={route.archiveTab === 'goals' ? 'page' : undefined}>
                    {t('目标总览')}
                  </a>
                  <a
                    href="#groups"
                    aria-current={route.archiveTab === 'groups' ? 'page' : undefined}
                  >
                    {t('对象管理')}
                  </a>
                </div>
                {route.archiveTab === 'goals' ? (
                  <GoalsView
                    state={state}
                    renderGoal={renderGoal}
                    busy={!loaded || busy}
                    onCreate={() => edit({ kind: 'goal' })}
                  />
                ) : (
                  <GroupsView
                    category={route.category}
                    onOpen={openDetail}
                    onDependency={changeDependency}
                    state={state}
                    groupId={route.groupId}
                    details={route.details}
                    busy={!loaded || busy}
                    renderAction={renderAction}
                    onEdit={(g) => edit({ kind: 'group', entity: g })}
                    onCreate={(kind, parent) => {
                      if (parent && kind === 'group') {
                        edit({ kind, parentId: parent.id }, parent.month);
                      } else if (parent && kind === 'action') {
                        edit({ kind, groupId: parent.id }, '');
                      } else {
                        edit({ kind });
                      }
                    }}
                  />
                )}
              </div>
            )}
          </div>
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

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </React.StrictMode>,
);
