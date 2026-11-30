import { useLanguage } from './Language';
import { actionCount, monthText } from './i18n';
import { Fragment, type ReactNode } from 'react';
import type { Action, Group, Kind, State } from './types';
import { labels } from './NewItem';
import { conditionStatuses } from './ObjectDetail';
import { Workflow, type WorkflowProps } from './Workflow';
import './groups.css';

interface GroupsViewProps {
  state: State;
  category: Kind;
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
} & (
  { kind: Exclude<Kind, 'condition'> } | { kind: 'condition'; goalId: number; goalTitle: string }
);

function ObjectList({
  objects,
  onOpen,
}: {
  objects: ListedObject[];
  onOpen: GroupsViewProps['onOpen'];
}) {
  const { t, locale } = useLanguage();
  return (
    <ul className="groups-list">
      {objects.map((object) => (
        <li key={object.id}>
          <button
            type="button"
            className="object-entry"
            aria-label={
              object.kind === 'condition'
                ? t('查看{name}的对应目标：{goal}', { name: object.title, goal: object.goalTitle })
                : t('查看{name}详情', { name: object.title })
            }
            onClick={() =>
              object.kind === 'condition'
                ? onOpen('goal', object.goalId)
                : onOpen(object.kind, object.id)
            }
          >
            <span className="object-copy">
              <strong>{object.title}</strong>
              {object.kind === 'condition' && (
                <small>{t('对应目标：{name}', { name: object.goalTitle })}</small>
              )}
              <small>
                <time dateTime={object.month}>{monthText(locale, object.month)}</time>
                {object.context && <> {object.context}</>}
              </small>
            </span>
            <span className="groups-tally">{object.status}</span>
            <span className="object-arrow" aria-hidden="true">
              ›
            </span>
          </button>
          {object.kind === 'group' && (
            <a className="groups-link" href={`#groups/${object.id}`}>
              {t('组内成员')}
            </a>
          )}
          {object.kind === 'condition' && (
            <button
              className="groups-link condition-details"
              type="button"
              aria-label={t('查看{name}的条件详情', { name: object.title })}
              onClick={() => onOpen('condition', object.id)}
            >
              {t('条件详情')}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export const objectCategories = [
  { kind: 'goal', href: '#groups', collection: 'goals' },
  { kind: 'group', href: '#groups/group', collection: 'groups' },
  { kind: 'action', href: '#groups/action', collection: 'actions' },
  { kind: 'condition', href: '#groups/condition', collection: 'conditions' },
] as const;
const createLabels = {
  goal: '新建目标',
  group: '新建任务组',
  action: '新建行动',
  condition: '新建等待条件',
} as const;
function ObjectManagement({
  state,
  category,
  groups,
  busy,
  onCreate,
  onOpen,
}: Pick<GroupsViewProps, 'state' | 'category' | 'busy' | 'onCreate' | 'onOpen'> & {
  groups: ListedObject[];
}) {
  const { t } = useLanguage();
  let objects: ListedObject[];
  switch (category) {
    case 'group':
      objects = groups;
      break;
    case 'goal':
      objects = state.goals.map((goal) => ({
        ...goal,
        kind: category,
        status: `${goal.completed} / ${actionCount(t, goal.total)}`,
      }));
      break;
    case 'action':
      objects = state.actions.map((action) => ({
        ...action,
        kind: category,
        month: action.scheduledMonth,
        status:
          action.targetAmount === null
            ? t(action.done ? '已完成' : '未完成')
            : `${action.totalAmount}/${action.targetAmount} ${action.unit}`,
      }));
      break;
    case 'condition': {
      const goalNames = new Map(state.goals.map((goal) => [goal.id, goal.title]));
      objects = state.conditions.map((condition) => ({
        ...condition,
        kind: category,
        goalTitle: goalNames.get(condition.goalId) ?? t('未知目标'),
        status: t(conditionStatuses[condition.status]),
      }));
      break;
    }
  }
  const needsGoal = category === 'condition' && !state.goals.length;
  return (
    <section className="groups-page" aria-label={t('对象管理')}>
      <header className="groups-heading">
        <h2>{t('对象管理')}</h2>
        <button
          className="outline object-create"
          type="button"
          disabled={busy || needsGoal}
          onClick={() => onCreate(category, null)}
        >
          {t(createLabels[category])}
        </button>
      </header>
      <nav className="object-tabs" aria-label={t('对象类型')}>
        {objectCategories.map(({ kind, href, collection }) => (
          <a
            key={kind}
            href={href}
            aria-label={t(labels[kind])}
            aria-current={kind === category ? 'page' : undefined}
          >
            <span>
              {t(labels[kind])} <small>{state[collection].length}</small>
            </span>
          </a>
        ))}
      </nav>
      <section className="object-category" aria-label={t(labels[category])}>
        {needsGoal && <p className="groups-empty">{t('创建目标后即可添加等待条件')}</p>}
        {objects.length > 0 && <ObjectList objects={objects} onOpen={onOpen} />}
      </section>
    </section>
  );
}

export function GroupsView({
  state,
  category,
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
      kind: 'group',
      ...group,
      status: `${group.completed} / ${actionCount(t, group.total)}`,
      context: parent && t('· 上级：') + parent.title,
    };
  }
  if (groupId === null)
    return (
      <ObjectManagement
        state={state}
        category={category}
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
        <a className="groups-link" href="#groups/group">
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
        <a href="#groups/group">{t('对象管理')}</a>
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
              <ObjectList objects={children.map(listGroup)} onOpen={onOpen} />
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
