import { useLanguage } from './Language';
import { actionCount, monthText } from './i18n';
import { Fragment, useState, type ReactNode } from 'react';
import type { Action, Group, Kind, State } from './types';
import { labels } from './NewItem';
import { conditionStatuses } from './ObjectDetail';
import { Workflow, type WorkflowProps } from './Workflow';
import './groups.css';

interface GroupsViewProps {
  state: State;
  groupId: number | null;
  details: boolean;
  busy: boolean;
  onDependency: WorkflowProps['onDependency'];
  onEdit: (group: Group) => void;
  onCreate: (kind: Kind, parent: Group | null) => void;
  onOpen: (kind: Kind, id: number) => void;
  renderAction: (action: Action) => ReactNode;
}

type ListedObject = {
  id: number;
  title: string;
  month: string;
  status: string;
  context?: string;
};

function ObjectList({
  kind,
  objects,
  onOpen,
}: {
  kind: Kind;
  objects: ListedObject[];
  onOpen: GroupsViewProps['onOpen'];
}) {
  const { t, locale } = useLanguage();
  return (
    <ul className="groups-list">
      {objects.map(({ id, title, month, status, context }) => (
        <li key={id}>
          <button
            type="button"
            className="object-entry"
            aria-label={t('查看{name}详情', { name: title })}
            onClick={() => onOpen(kind, id)}
          >
            <span className="object-copy">
              <strong>{title}</strong>
              <small>
                <time dateTime={month}>{monthText(locale, month)}</time>
                {context && <> {context}</>}
              </small>
            </span>
            <span className="groups-tally">{status}</span>
            <span className="object-arrow" aria-hidden="true">
              ›
            </span>
          </button>
          {kind === 'group' && (
            <a className="groups-link" href={`#groups/${id}`}>
              {t('组内成员')}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

const kinds = ['goal', 'group', 'action', 'condition'] as const;
const createLabels = {
  goal: '新建目标',
  group: '新建任务组',
  action: '新建行动',
  condition: '新建等待条件',
} as const;
function ObjectManagement({
  state,
  groups,
  busy,
  onCreate,
  onOpen,
}: Pick<GroupsViewProps, 'state' | 'busy' | 'onCreate' | 'onOpen'> & { groups: ListedObject[] }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState<Kind | 'all'>('all');
  const listings = {
    goal: state.goals.map((goal) => ({
      ...goal,
      status: `${goal.completed} / ${actionCount(t, goal.total)}`,
    })),
    group: groups,
    action: state.actions.map((action) => ({
      ...action,
      month: action.scheduledMonth,
      status:
        action.targetAmount === null
          ? t(action.done ? '已完成' : '未完成')
          : `${action.totalAmount}/${action.targetAmount} ${action.unit}`,
    })),
    condition: state.conditions.map((condition) => ({
      ...condition,
      status: t(conditionStatuses[condition.status]),
    })),
  };
  return (
    <section className="groups-page" aria-label={t('对象管理')}>
      <header className="groups-heading">
        <h2>{t('对象管理')}</h2>
        <label className="object-filter">
          {t('对象类型')}
          <select
            value={filter}
            onChange={(event) =>
              setFilter(kinds.find((kind) => kind === event.target.value) ?? 'all')
            }
          >
            <option value="all">{t('全部')}</option>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {t(labels[kind])}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="object-board">
        {kinds
          .filter((kind) => filter === 'all' || filter === kind)
          .map((kind) => (
            <section key={kind} className="object-column" aria-label={t(labels[kind])}>
              <header>
                <h3>{t(labels[kind])}</h3>
                <span className="object-count">{listings[kind].length}</span>
                <button
                  className="outline"
                  type="button"
                  aria-label={t(createLabels[kind])}
                  title={t(createLabels[kind])}
                  disabled={busy || (kind === 'condition' && !state.goals.length)}
                  onClick={() => onCreate(kind, null)}
                >
                  <span aria-hidden="true">＋</span>
                </button>
              </header>
              {kind === 'condition' && !state.goals.length && (
                <p className="groups-empty">{t('创建目标后即可添加等待条件')}</p>
              )}
              {listings[kind].length > 0 && (
                <ObjectList kind={kind} objects={listings[kind]} onOpen={onOpen} />
              )}
            </section>
          ))}
      </div>
    </section>
  );
}

export function GroupsView({
  state,
  groupId,
  details,
  busy,
  onEdit,
  onCreate,
  onOpen,
  renderAction,
  onDependency,
}: GroupsViewProps) {
  const { t, locale } = useLanguage();
  const byId = new Map(state.groups.map((group) => [group.id, group]));
  function listGroup(group: Group): ListedObject {
    const parent = group.parentId === null ? undefined : byId.get(group.parentId);
    return {
      ...group,
      status: `${group.completed} / ${actionCount(t, group.total)}`,
      context: parent && t('· 上级：') + parent.title,
    };
  }
  if (groupId === null)
    return (
      <ObjectManagement
        state={state}
        groups={state.groups.map(listGroup)}
        busy={busy}
        onCreate={onCreate}
        onOpen={onOpen}
      />
    );
  const group = byId.get(groupId);
  if (!group)
    return (
      <section className="groups-page">
        <h2>{t('未找到任务组')}</h2>
        <a className="groups-link" href="#groups">
          {t('返回对象管理')}
        </a>
      </section>
    );

  const parent = group.parentId === null ? undefined : byId.get(group.parentId);
  const children = state.groups.filter((g) => g.parentId === groupId);
  const members = state.actions.filter((a) => a.groupId === groupId);
  const goalIds = new Set(group.goalIds);
  const goals = state.goals.filter((goal) => goalIds.has(goal.id));
  return (
    <section className="groups-page" aria-label={details ? t('任务组详情') : t('任务组成员')}>
      <nav className="groups-path" aria-label={t('任务组路径')}>
        <a href="#groups">{t('对象管理')}</a>
        {parent && (
          <>
            <span aria-hidden="true">/</span>
            <a href={`#groups/${parent.id}`}>{parent.title}</a>
          </>
        )}
      </nav>
      <header className="groups-heading">
        <div>
          <time dateTime={group.month}>{monthText(locale, group.month)}</time>
          <h2>{group.title}</h2>
        </div>
        <button className="outline" disabled={busy} onClick={() => onEdit(group)}>
          {t('编辑任务组')}
        </button>
      </header>
      <nav className="groups-tabs" aria-label={t('任务组视图')}>
        <a href={`#groups/${groupId}`} aria-current={!details ? 'page' : undefined}>
          {t('组内成员')}
        </a>
        <a href={`#groups/${groupId}/details`} aria-current={details ? 'page' : undefined}>
          {t('任务组详情')}
        </a>
      </nav>
      {details ? (
        <div className="groups-details">
          <dl>
            <div>
              <dt>{t('完成进度')}</dt>
              <dd>
                {group.completed} / {actionCount(t, group.total)}
              </dd>
              {group.percent !== null && (
                <>
                  <progress aria-label={t('任务组完成进度')} value={group.percent} max={100} />
                  <small>{Number(group.percent.toFixed(2))}%</small>
                </>
              )}
            </div>
            <div>
              <dt>{t('设定占比')}</dt>
              <dd>{group.weightPercent}%</dd>
            </div>
            <div>
              <dt>{t('直接成员')}</dt>
              <dd>
                {actionCount(t, members.length)} ·{' '}
                {children.length === 1
                  ? t('1 个子任务组')
                  : t('{count} 个子任务组', { count: children.length })}
              </dd>
            </div>
          </dl>
          <h3>{t('关联目标')}</h3>
          {goals.length ? (
            <ul className="groups-goals">
              {goals.map((goal) => {
                const allocated = state.groups.reduce(
                  (sum, g) => sum + (g.goalIds.includes(goal.id) ? g.weightPercent : 0),
                  0,
                );
                return (
                  <li key={goal.id}>
                    <button
                      type="button"
                      className="group-title-link"
                      onClick={() => onOpen('goal', goal.id)}
                    >
                      {goal.title}
                    </button>
                    {allocated > 100 && (
                      <span>
                        {t('折算占比')}{' '}
                        {Number(((100 * group.weightPercent) / allocated).toFixed(2))}%
                      </span>
                    )}
                    <time dateTime={goal.month}>{monthText(locale, goal.month)}</time>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="groups-empty">{t('本组尚未设置关联目标。')}</p>
          )}
        </div>
      ) : (
        <>
          <section aria-label={t('子任务组')} className="groups-section">
            <header>
              <h3>{t('子任务组')}</h3>
              <button className="outline" disabled={busy} onClick={() => onCreate('group', group)}>
                {t('添加子任务组')}
              </button>
            </header>
            {children.length > 0 && (
              <ObjectList kind="group" objects={children.map(listGroup)} onOpen={onOpen} />
            )}
          </section>
          <section aria-label={t('组内行动')} className="groups-section">
            <header>
              <h3>{t('组内行动')}</h3>
              <button className="outline" disabled={busy} onClick={() => onCreate('action', group)}>
                {t('添加行动')}
              </button>
            </header>
            {members.length > 0 && (
              <div className="group-actions">
                {members.map((action) => (
                  <Fragment key={action.id}>{renderAction(action)}</Fragment>
                ))}
              </div>
            )}
          </section>
          {(children.length > 0 || members.length > 0) && (
            <Workflow
              key={groupId}
              state={state}
              groupId={groupId}
              busy={busy}
              onOpen={onOpen}
              onDependency={onDependency}
            />
          )}
        </>
      )}
    </section>
  );
}
