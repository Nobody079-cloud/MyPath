import { planningRelations } from './planningRelations';
import type { Condition, State } from './types';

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
  | { kind: 'group'; id: number }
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

export function buildDiagram(state: State, groupId: number | null = null): WorkflowGraph {
  const nodes = new Map<string, DiagramNode>();
  const edges: Connection[] = [];
  const { scopes, actionGoals } = planningRelations(state);
  const groupContributions = new Map<number, Map<number, number>>();
  for (const scope of scopes.values()) {
    let counts = groupContributions.get(scope.rootId);
    if (!counts) {
      counts = new Map();
      groupContributions.set(scope.rootId, counts);
    }
    // Show explicit group associations even when no action contributes yet.
    for (const goalId of scope.goals) counts.set(goalId, 0);
  }
  for (const a of state.actions) {
    const scope = a.groupId === null ? undefined : scopes.get(a.groupId);
    const goals = actionGoals.get(a.id) ?? new Set<number>();
    if (groupId === null && scope) {
      const counts = groupContributions.get(scope.rootId);
      if (counts) for (const goalId of goals) counts.set(goalId, (counts.get(goalId) ?? 0) + 1);
    }
    if (a.groupId !== groupId) continue;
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
      status: goals.size ? progress : `${progress} · 未关联目标`,
    });
  }
  for (const group of state.groups) {
    if (group.parentId !== groupId) continue;
    const key = `group-${group.id}`;
    nodes.set(key, {
      key,
      id: group.id,
      kind: 'group',
      title: group.title,
      month: group.month,
      status: group.total ? `已完成 ${group.completed}/${group.total} 项行动` : '尚无行动',
    });
  }
  if (groupId !== null) return arrange(nodes, edges);

  const preparations = new Set(state.conditions.map((c) => c.preparationGoalId));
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
  for (const [id, goals] of actionGoals) {
    if (!nodes.has(`action-${id}`)) continue;
    for (const goalId of goals) connect(`action-${id}`, `goal-${goalId}`, 'action', '计入目标进度');
  }
  for (const [group, goals] of groupContributions) {
    for (const [goal, count] of goals)
      connect(
        `group-${group}`,
        `goal-${goal}`,
        'action',
        count ? `组内 ${count} 项行动计入目标进度` : '已关联目标 · 尚无贡献行动',
      );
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
