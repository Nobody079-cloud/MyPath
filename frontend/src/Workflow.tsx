import { useId, useMemo, useState } from 'react';
import type { Action, Condition, State } from './types';
import './workflow.css';

const conditionStatus = {
  waiting: '等待结果',
  met: '条件已满足',
  unmet: '条件未满足',
} satisfies Record<Condition['status'], string>;
const nodeLabels = {
  action: '行动',
  group: '任务组',
  preparation: '准备目标',
  goal: '目标',
  condition: '等待条件',
};

interface DiagramNode {
  key: string;
  kind: keyof typeof nodeLabels;
  month: string;
  title: string;
  status: string;
  actions: Action[];
}

interface Connection {
  from: string;
  to: string;
  description: string;
  kind: 'action' | 'condition';
}

function buildDiagram(state: State) {
  const nodes = new Map<string, DiagramNode>();
  const edges: Connection[] = [];
  const prepIds = new Set(state.conditions.map((c) => c.preparationGoalId));
  const goalKey = (id: number) => `goal-${id}`;
  for (const goal of state.goals) {
    const key = goalKey(goal.id);
    nodes.set(key, {
      key,
      kind: prepIds.has(goal.id) ? 'preparation' : 'goal',
      month: goal.month,
      title: goal.title,
      status: goal.total ? `已完成 ${goal.completed}/${goal.total} 项行动` : '尚未关联行动',
      actions: [],
    });
  }

  const actionGoals = new Map<number, number[]>();
  for (const link of state.links) {
    const existing = actionGoals.get(link.actionId);
    if (existing) existing.push(link.goalId);
    else actionGoals.set(link.actionId, [link.goalId]);
  }
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const presentGroups = new Set<number>();
  for (const action of state.actions) {
    const group = action.groupId === null ? undefined : groups.get(action.groupId);
    const targets = (actionGoals.get(action.id) ?? []).sort((a, b) => a - b);
    // Aggregate only actions with the same effective month and identical outgoing links.
    const key = group
      ? `group-${group.id}-${action.scheduledMonth}-${targets.join('-') || 'none'}`
      : `action-${action.id}`;
    if (group) presentGroups.add(group.id);
    const existing = nodes.get(key);
    if (existing) {
      existing.actions.push(action);
      continue;
    }
    nodes.set(key, {
      key,
      kind: group ? 'group' : 'action',
      month: action.scheduledMonth,
      title: group?.title ?? action.title,
      status: '',
      actions: [action],
    });
    for (const id of targets) {
      edges.push({ from: key, to: goalKey(id), kind: 'action', description: '计入目标进度' });
    }
  }
  for (const group of state.groups) {
    if (presentGroups.has(group.id)) continue;
    const key = `group-${group.id}-${group.month}-none`;
    nodes.set(key, {
      key,
      kind: 'group',
      month: group.month,
      title: group.title,
      status: '尚无行动',
      actions: [],
    });
  }
  for (const node of nodes.values()) {
    if (!node.actions.length) continue;
    const linked = actionGoals.has(node.actions[0].id);
    const progress =
      node.kind === 'group'
        ? `已完成 ${node.actions.filter((a) => a.done).length}/${node.actions.length} 项`
        : node.actions[0].done
          ? '已完成'
          : '待完成';
    node.status = linked ? progress : `${progress} · 未关联目标`;
  }

  for (const c of state.conditions) {
    const status = conditionStatus[c.status];
    const from = c.preparationGoalId === null ? `condition-${c.id}` : goalKey(c.preparationGoalId);
    if (c.preparationGoalId === null) {
      nodes.set(from, {
        key: from,
        kind: 'condition',
        title: c.title,
        month: c.month,
        status,
        actions: [],
      });
    }
    edges.push({
      from,
      to: goalKey(c.goalId),
      kind: 'condition',
      description: `${c.month} · ${c.title} · ${status}${c.result ? ` · ${c.result}` : ''}`,
    });
  }
  return { nodes, edges };
}

const cardWidth = 180;
const cardHeight = 91;
const columnWidth = 254;
const rowHeight = 121;
const inset = 24;

interface Position {
  node: DiagramNode;
  x: number;
  y: number;
  column: number;
}

function arrange({ nodes, edges }: ReturnType<typeof buildDiagram>) {
  const months = new Map<string, DiagramNode[]>();
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();
  for (const node of nodes.values()) {
    const bucket = months.get(node.month);
    if (bucket) bucket.push(node);
    else months.set(node.month, [node]);
    incoming.set(node.key, new Set());
    outgoing.set(node.key, new Set());
  }
  for (const { from, to } of edges) {
    incoming.get(to)?.add(from);
    outgoing.get(from)?.add(to);
  }

  let columns = 0;
  let bottom = 0;
  const positions = new Map<string, Position>();
  const headers = [];
  for (const [month, entries] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const start = columns;
    const remaining = new Set(entries.map((n) => n.key));
    // Same-month prerequisites get their own columns. A cycle keeps its arrows and dates.
    while (remaining.size) {
      let layer = entries.filter(
        (n) =>
          remaining.has(n.key) &&
          ![...(incoming.get(n.key) ?? [])].some((key) => remaining.has(key)),
      );
      if (!layer.length) layer = entries.filter((n) => remaining.has(n.key)).slice(0, 1);
      layer.forEach((node, row) => {
        const x = inset + columns * columnWidth;
        const y = inset + row * rowHeight;
        positions.set(node.key, { node, x, y, column: columns });
        remaining.delete(node.key);
        bottom = Math.max(bottom, y + cardHeight);
      });
      columns++;
    }
    headers.push({ month, start, count: columns - start });
  }

  // Long and reverse arrows use tracks below the cards, keeping intermediate months legible.
  const tracks: number[] = [];
  const paths = [];
  const routes = edges
    .flatMap((edge) => {
      const a = positions.get(edge.from);
      const b = positions.get(edge.to);
      return a && b ? [{ edge, a, b }] : [];
    })
    .sort((p, q) => Math.min(p.a.column, p.b.column) - Math.min(q.a.column, q.b.column));
  for (const { edge, a, b } of routes) {
    const x1 = a.x + cardWidth;
    const y1 = a.y + cardHeight / 2;
    const x2 = b.x;
    const y2 = b.y + cardHeight / 2;
    let path: string;
    if (b.column === a.column + 1) {
      const mid = (x1 + x2) / 2;
      path = `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2 - 3} ${y2}`;
    } else {
      const left = Math.min(a.column, b.column);
      const right = Math.max(a.column, b.column);
      let track = tracks.findIndex((last) => last < left);
      if (track < 0) track = tracks.length;
      tracks[track] = right;
      const trackY = bottom + 22 + 10 * track;
      path = `M ${x1} ${y1} h 15 V ${trackY} H ${x2 - 15} V ${y2} H ${x2 - 3}`;
    }
    const detail =
      a.node.kind === 'group'
        ? `组内 ${a.node.actions.length} 项行动${edge.description}`
        : edge.description;
    paths.push({ edge, path, label: `${a.node.title} → ${b.node.title} · ${detail}` });
  }
  return {
    positions,
    headers,
    incoming,
    outgoing,
    paths,
    width: inset * 2 + (columns - 1) * columnWidth + cardWidth,
    height: bottom + Math.max(0, tracks.length * 10 + 12) + inset,
  };
}

export function Workflow({ state }: { state: State }) {
  const graph = useMemo(() => arrange(buildDiagram(state)), [state]);
  const marker = useId();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey ? graph.positions.get(selectedKey)?.node : undefined;
  const connected = selected && [
    ...(graph.incoming.get(selected.key) ?? []),
    ...(graph.outgoing.get(selected.key) ?? []),
  ];
  return (
    <section className="workflow" aria-label="规划工作流">
      {graph.positions.size === 0 ? (
        <p className="workflow-empty">还没有规划记录。添加目标或行动后，可在这里查看它们的关联。</p>
      ) : (
        <>
          <div className="workflow-key">
            <span>
              <i />
              行动贡献
            </span>
            <span>
              <i className="condition" />
              前置条件
            </span>
          </div>
          <div
            className="workflow-scroll"
            role="region"
            aria-label="按月份排列的关系图，可滚动"
            tabIndex={0}
          >
            <div className="workflow-sheet" style={{ width: graph.width }}>
              <div className="workflow-months">
                {graph.headers.map(({ month, start, count }) => (
                  <div
                    data-workflow-month={month}
                    key={month}
                    style={{
                      left: inset + start * columnWidth,
                      width: (count - 1) * columnWidth + cardWidth,
                    }}
                  >
                    <time dateTime={month}>{month}</time>
                  </div>
                ))}
              </div>
              <div className="workflow-map" style={{ height: graph.height }}>
                <svg
                  className="workflow-lines"
                  width={graph.width}
                  height={graph.height}
                  role="group"
                  aria-label="有向关联"
                >
                  <defs>
                    {(['action', 'condition'] as const).map((kind) => (
                      <marker
                        key={kind}
                        id={`${marker}-${kind}`}
                        viewBox="0 0 10 8"
                        refX="9"
                        refY="4"
                        markerWidth="8"
                        markerHeight="7"
                        orient="auto"
                      >
                        <path className={`arrow-head ${kind}`} d="M0 0 L10 4 L0 8 Z" />
                      </marker>
                    ))}
                  </defs>
                  {graph.paths.map(({ edge, path, label }, index) => (
                    <g
                      key={index}
                      role="img"
                      aria-label={label}
                      data-from={edge.from}
                      data-to={edge.to}
                      className={
                        selected && edge.from !== selected.key && edge.to !== selected.key
                          ? 'workflow-muted'
                          : undefined
                      }
                    >
                      <title>{label}</title>
                      <path
                        className={`workflow-edge ${edge.kind}`}
                        d={path}
                        markerEnd={`url(#${marker}-${edge.kind})`}
                      />
                    </g>
                  ))}
                </svg>
                {[...graph.positions.values()].map(({ node, x, y }) => (
                  <button
                    type="button"
                    data-workflow-node={node.key}
                    key={node.key}
                    aria-label={`${nodeLabels[node.kind]} ${node.title} · ${node.month} · ${node.status}`}
                    aria-pressed={selected?.key === node.key}
                    className={`workflow-node ${node.kind}${selected && selected.key !== node.key && !connected?.includes(node.key) ? ' workflow-muted' : ''}`}
                    style={{ left: x, top: y, width: cardWidth, height: cardHeight }}
                    onClick={() => setSelectedKey(selected?.key === node.key ? null : node.key)}
                  >
                    <span className="workflow-type">
                      {nodeLabels[node.kind]}
                      {node.kind === 'group' && node.actions.length > 0
                        ? ` · 组内 ${node.actions.length} 项`
                        : ''}
                    </span>
                    <strong title={node.title}>{node.title}</strong>
                    <span className="workflow-status">{node.status}</span>
                    {Boolean(graph.incoming.get(node.key)?.size) && (
                      <i className="workflow-port in" />
                    )}
                    {Boolean(graph.outgoing.get(node.key)?.size) && (
                      <i className="workflow-port out" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {selected && (
            <section className="workflow-inspector" aria-label="选中节点详情">
              <h3>{selected.title}</h3>
              <p>
                {selected.month} · {nodeLabels[selected.kind]} · {selected.status}
              </p>
              {graph.paths.some(
                ({ edge }) => edge.from === selected.key || edge.to === selected.key,
              ) && (
                <ul>
                  {graph.paths
                    .filter(({ edge }) => edge.from === selected.key || edge.to === selected.key)
                    .map(({ label }, i) => (
                      <li key={i}>{label}</li>
                    ))}
                </ul>
              )}
              {selected.kind === 'group' && selected.actions.length > 0 && (
                <details>
                  <summary>查看这 {selected.actions.length} 项行动</summary>
                  <ul>
                    {selected.actions.map((a) => (
                      <li key={a.id}>
                        {a.done ? '已完成' : '待完成'} · {a.title}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
