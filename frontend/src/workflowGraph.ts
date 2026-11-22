import type { Action, Condition, State } from './types';

export const cardWidth = 180;
export const cardHeight = 96;
export const nodeLabels = {
  action: '行动',
  group: '任务组',
  preparation: '准备目标',
  goal: '目标',
  condition: '等待条件',
};

const conditionStatus = {
  waiting: '等待结果',
  met: '条件已满足',
  unmet: '条件未满足',
} satisfies Record<Condition['status'], string>;

export type DiagramNode = {
  key: string;
  month: string;
  title: string;
  status: string;
} & (
  | { kind: 'group'; actions: Action[] }
  | { kind: 'condition'; result: string }
  | { kind: 'goal' | 'preparation' | 'action' }
);

export interface Connection {
  from: string;
  to: string;
  kind: 'group' | 'action' | 'condition';
  description: string;
  label: string;
}

export interface WorkflowGraph {
  positions: Map<string, { node: DiagramNode; x: number; y: number }>;
  headers: { month: string; x: number; width: number }[];
  edges: Connection[];
  width: number;
  height: number;
}

export function buildDiagram(state: State): WorkflowGraph {
  const nodes = new Map<string, DiagramNode>();
  const edges: Connection[] = [];
  const children = new Map<number, Action[]>();
  const contributors = new Set(state.links.map((link) => link.actionId));
  const preparations = new Set(state.conditions.map((c) => c.preparationGoalId));
  for (const a of state.actions) {
    if (a.groupId !== null) {
      const members = children.get(a.groupId);
      if (members) members.push(a);
      else children.set(a.groupId, [a]);
    }
    const key = `action-${a.id}`;
    const progress =
      a.targetAmount === null
        ? a.done
          ? '已完成'
          : '待完成'
        : `${a.done ? '已达标' : '累计'} ${a.totalAmount}/${a.targetAmount} ${a.unit}`.trim();
    nodes.set(key, {
      key,
      kind: 'action',
      title: a.title,
      month: a.scheduledMonth,
      status: contributors.has(a.id) ? progress : `${progress} · 未关联目标`,
    });
  }
  for (const group of state.groups) {
    const key = `group-${group.id}`;
    nodes.set(key, {
      key,
      kind: 'group',
      title: group.title,
      month: group.month,
      actions: children.get(group.id) ?? [],
      status: group.total ? `已完成 ${group.completed}/${group.total} 项行动` : '尚无行动',
    });
  }
  for (const goal of state.goals) {
    const key = `goal-${goal.id}`;
    nodes.set(key, {
      key,
      kind: preparations.has(goal.id) ? 'preparation' : 'goal',
      month: goal.month,
      title: goal.title,
      status: goal.total ? `已完成 ${goal.completed}/${goal.total} 项行动` : '尚未关联行动',
    });
  }
  for (const c of state.conditions) {
    const key = `condition-${c.id}`;
    nodes.set(key, {
      key,
      kind: 'condition',
      month: c.month,
      title: c.title,
      status: conditionStatus[c.status],
      result: c.result,
    });
  }

  function connect(from: string, to: string, kind: Connection['kind'], description: string) {
    const source = nodes.get(from);
    const target = nodes.get(to);
    if (source && target)
      edges.push({
        from,
        to,
        kind,
        description,
        label: `${source.title} → ${target.title} · ${description}`,
      });
  }
  for (const a of state.actions) {
    if (a.groupId !== null) connect(`group-${a.groupId}`, `action-${a.id}`, 'group', '组内行动');
  }
  for (const link of state.links) {
    connect(`action-${link.actionId}`, `goal-${link.goalId}`, 'action', '计入目标进度');
  }
  for (const c of state.conditions) {
    const key = `condition-${c.id}`;
    const status = conditionStatus[c.status];
    if (c.preparationGoalId !== null)
      connect(`goal-${c.preparationGoalId}`, key, 'condition', `当前准备 · ${status}`);
    connect(key, `goal-${c.goalId}`, 'condition', `等待条件 · ${status}`);
  }
  return arrange(nodes, edges);
}

function arrange(nodes: Map<string, DiagramNode>, edges: Connection[]): WorkflowGraph {
  const months = new Map<string, DiagramNode[]>();
  for (const node of nodes.values()) {
    const entries = months.get(node.month);
    if (entries) entries.push(node);
    else months.set(node.month, [node]);
  }
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    const sources = incoming.get(edge.to);
    if (sources) sources.push(edge.from);
    else incoming.set(edge.to, [edge.from]);
  }

  const inset = 24;
  const columnWidth = cardWidth + 74;
  const rowHeight = cardHeight + 28;
  let nextX = inset;
  let bottom = inset;
  const positions: WorkflowGraph['positions'] = new Map();
  const headers: WorkflowGraph['headers'] = [];
  for (const [month, entries] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const firstX = nextX;
    const remaining = new Map(entries.map((node) => [node.key, node]));
    // Arrange same-month dependencies from left to right; a cycle keeps all of its real links.
    while (remaining.size) {
      const candidates = [...remaining.values()];
      const ready = candidates.filter(
        (node) => !(incoming.get(node.key) ?? []).some((source) => remaining.has(source)),
      );
      const layer = ready.length ? ready : candidates.slice(0, 1);
      layer.forEach((node, row) => {
        const y = inset + row * rowHeight;
        positions.set(node.key, { node, x: nextX, y });
        remaining.delete(node.key);
        bottom = Math.max(bottom, y + cardHeight);
      });
      nextX += columnWidth;
    }
    headers.push({ month, x: firstX, width: nextX - firstX - columnWidth + cardWidth });
  }
  return {
    positions,
    headers,
    edges,
    width: Math.max(cardWidth + 2 * inset, nextX - columnWidth + cardWidth + inset),
    height: bottom + inset,
  };
}
