import { Fragment, type ReactNode } from 'react';
import type { Action, Group, State } from './types';
import { Workflow, type WorkflowProps } from './Workflow';
import './groups.css';

interface GroupsViewProps {
  state: State;
  groupId: number | null;
  details: boolean;
  busy: boolean;
  onDependency: WorkflowProps['onDependency'];
  onEdit: (group: Group) => void;
  onCreate: (kind: 'action' | 'group', parent: Group | null) => void;
  renderAction: (action: Action) => ReactNode;
}

function GroupList({ groups, byId }: { groups: Group[]; byId: Map<number, Group> }) {
  return (
    <ul className="groups-list">
      {groups.map((group) => {
        const parent = group.parentId === null ? undefined : byId.get(group.parentId);
        return (
          <li key={group.id}>
            <div>
              <a className="group-title-link" href={`#groups/${group.id}`}>
                {group.title}
              </a>
              <p>
                <time dateTime={group.month}>{group.month}</time>
                {parent && <> · 上级：{parent.title}</>}
              </p>
            </div>
            <span className="groups-tally">
              {group.completed} / {group.total} 项行动
            </span>
            <a
              className="groups-link"
              aria-label={`查看${group.title}详情`}
              href={`#groups/${group.id}/details`}
            >
              详情
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function GroupsView({
  state,
  groupId,
  details,
  busy,
  onEdit,
  onCreate,
  renderAction,
  onDependency,
}: GroupsViewProps) {
  const byId = new Map(state.groups.map((group) => [group.id, group]));
  if (groupId === null)
    return (
      <section className="groups-page" aria-label="任务组管理">
        <header className="groups-heading">
          <h2>任务组管理</h2>
          <button className="outline" disabled={busy} onClick={() => onCreate('group', null)}>
            新建任务组
          </button>
        </header>
        {state.groups.length > 0 && <GroupList groups={state.groups} byId={byId} />}
      </section>
    );
  const group = byId.get(groupId);
  if (!group)
    return (
      <section className="groups-page">
        <h2>未找到任务组</h2>
        <a className="groups-link" href="#groups">
          返回任务组管理
        </a>
      </section>
    );

  const parent = group.parentId === null ? undefined : byId.get(group.parentId);
  const children = state.groups.filter((g) => g.parentId === groupId);
  const members = state.actions.filter((a) => a.groupId === groupId);
  const goalIds = new Set(group.goalIds);
  const goals = state.goals.filter((goal) => goalIds.has(goal.id));
  return (
    <section className="groups-page" aria-label={details ? '任务组详情' : '任务组成员'}>
      <nav className="groups-path" aria-label="任务组路径">
        <a href="#groups">任务组管理</a>
        {parent && (
          <>
            <span aria-hidden="true">/</span>
            <a href={`#groups/${parent.id}`}>{parent.title}</a>
          </>
        )}
      </nav>
      <header className="groups-heading">
        <div>
          <time dateTime={group.month}>{group.month}</time>
          <h2>{group.title}</h2>
        </div>
        <button className="outline" disabled={busy} onClick={() => onEdit(group)}>
          编辑任务组
        </button>
      </header>
      <nav className="groups-tabs" aria-label="任务组视图">
        <a href={`#groups/${groupId}`} aria-current={!details ? 'page' : undefined}>
          组内成员
        </a>
        <a href={`#groups/${groupId}/details`} aria-current={details ? 'page' : undefined}>
          任务组详情
        </a>
      </nav>
      {details ? (
        <div className="groups-details">
          <dl>
            <div>
              <dt>完成进度</dt>
              <dd>
                {group.completed} / {group.total} 项行动
              </dd>
              {group.percent !== null && (
                <>
                  <progress aria-label="任务组完成进度" value={group.percent} max={100} />
                  <small>{Number(group.percent.toFixed(2))}%</small>
                </>
              )}
            </div>
            <div>
              <dt>设定占比</dt>
              <dd>{group.weightPercent}%</dd>
            </div>
            <div>
              <dt>直接成员</dt>
              <dd>
                {members.length} 项行动 · {children.length} 个子任务组
              </dd>
            </div>
          </dl>
          <h3>关联目标</h3>
          {goals.length ? (
            <ul className="groups-goals">
              {goals.map((goal) => {
                const allocated = state.groups.reduce(
                  (sum, g) => sum + (g.goalIds.includes(goal.id) ? g.weightPercent : 0),
                  0,
                );
                return (
                  <li key={goal.id}>
                    <strong>{goal.title}</strong>
                    {allocated > 100 && (
                      <span>
                        折算占比 {Number(((100 * group.weightPercent) / allocated).toFixed(2))}%
                      </span>
                    )}
                    <time dateTime={goal.month}>{goal.month}</time>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="groups-empty">本组尚未设置关联目标。</p>
          )}
        </div>
      ) : (
        <>
          <section aria-label="子任务组" className="groups-section">
            <header>
              <h3>子任务组</h3>
              <button className="outline" disabled={busy} onClick={() => onCreate('group', group)}>
                添加子任务组
              </button>
            </header>
            {children.length > 0 && <GroupList groups={children} byId={byId} />}
          </section>
          <section aria-label="组内行动" className="groups-section">
            <header>
              <h3>组内行动</h3>
              <button className="outline" disabled={busy} onClick={() => onCreate('action', group)}>
                添加行动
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
              onDependency={onDependency}
            />
          )}
        </>
      )}
    </section>
  );
}
