import { actionCount, chinese, type Translate } from './i18n';
import { planningRelations } from './planningRelations';
import type { Condition, State } from './types';

export const cardWidth = 180;
export const cardHeight = 96;
export const columnWidth = cardWidth + 74;
export const rowHeight = cardHeight + 48;
export const nodeLabels = {
  action: '行动',
  group: '任务组',
  preparation: '准备目标',
  goal: '目标',
  condition: '等待条件',
} as const;

const conditionStatus = {
  waiting: '待确认',
  met: '条件已满足',
  unmet: '条件未满足',
} as const satisfies Record<Condition['status'], string>;

export type DiagramNode = {
  id: number;
  key: string;
  month: string;
  title: string;
  status: string;
} & (
  | { kind: 'group'; parentId: number | null }
  | { kind: 'action'; parentId: number | null; shared: boolean }
  | { kind: 'condition'; result: string }
  | { kind: 'goal' | 'preparation' }
);

export interface Connection {
  from: string;
  to: string;
  kind: 'group' | 'action' | 'condition' | 'dependency';
  description: string;
  label: string;
  dependencies: { from: string; to: string; label: string }[];
}

export interface WorkflowGraph {
  positions: Map<string, { node: DiagramNode; x: number; y: number }>;
  headers: { month: string; x: number; width: number }[];
  edges: Connection[];
  incoming: Map<string, Connection[]>;
  outgoing: Map<string, Connection[]>;
  width: number;
  height: number;
}

function projectGroups(
  nodes: Map<string, DiagramNode>,
  dependencies: State['dependencies'],
  groupId: number | null,
  expanded: ReadonlySet<number>,
) {
  const owner = new Map<string, string>();
  const members = new Map<string | null, DiagramNode[]>();
  for (const node of nodes.values()) {
    const id = node.kind === 'action' || node.kind === 'group' ? node.parentId : null;
    const parent = id === null ? null : `group-${id}`;
    if (parent !== null) owner.set(node.key, parent);
    const siblings = members.get(parent);
    if (siblings) siblings.push(node);
    else members.set(parent, [node]);
  }

  const visible = new Map<string, DiagramNode>();
  const representatives = new Map<string, string>();
  function visit(parent: string | null, folded: string | null) {
    for (const node of members.get(parent) ?? []) {
      if (folded === null) visible.set(node.key, node);
      representatives.set(node.key, folded ?? node.key);
      if (node.kind === 'group')
        visit(node.key, folded ?? (expanded.has(node.id) ? null : node.key));
    }
  }
  visit(groupId === null ? null : `group-${groupId}`, null);

  // A dependency changes the boundary of the smallest group containing both ends.
  // Its ancestors inherit those entries and exits from their direct members.
  const internal = new Map<string, State['dependencies']>();
  if (expanded.size) {
    for (const edge of dependencies) {
      const ancestors = new Set<string>();
      for (let p = owner.get(edge.from); p; p = owner.get(p)) ancestors.add(p);
      let common = owner.get(edge.to);
      while (common && !ancestors.has(common)) common = owner.get(common);
      if (!common) continue;
      const links = internal.get(common);
      if (links) links.push(edge);
      else internal.set(common, [edge]);
    }
  }
  type Boundary = { entries: Set<string>; exits: Set<string> };
  const boundaries = new Map<string, Boundary>();
  function boundary(key: string): Boundary {
    const cached = boundaries.get(key);
    if (cached) return cached;
    const children = members.get(key) ?? [];
    const entries = new Set<string>(children.length ? [] : [key]);
    const exits = new Set(entries);
    for (const child of children) {
      const ends = boundary(child.key);
      for (const from of ends.exits) exits.add(from);
      for (const to of ends.entries) entries.add(to);
    }
    for (const edge of internal.get(key) ?? []) {
      for (const from of boundary(edge.from).exits) exits.delete(from);
      for (const to of boundary(edge.to).entries) entries.delete(to);
    }
    const ends = { entries, exits };
    boundaries.set(key, ends);
    return ends;
  }
  function endpoints(key: string, side: keyof Boundary): Set<string> {
    const result = new Set<string>();
    const representative = representatives.get(key);
    if (!representative) return result;
    const node = visible.get(representative);
    if (representative !== key || node?.kind !== 'group' || !expanded.has(node.id)) {
      result.add(representative);
    } else {
      for (const member of boundary(key)[side]) {
        const shown = representatives.get(member);
        if (shown) result.add(shown);
      }
    }
    return result;
  }
  return { visible, representatives, endpoints };
}

export function buildDiagram(
  state: State,
  groupId: number | null = null,
  expandedGroups: ReadonlySet<number> = new Set(),
  t: Translate = chinese,
): WorkflowGraph {
  const nodes = new Map<string, DiagramNode>();
  const { scopes, actionGoals } = planningRelations(state);
  for (const a of state.actions) {
    const goals = actionGoals.get(a.id) ?? new Set<number>();
    const key = `action-${a.id}`;
    const progress =
      a.targetAmount === null
        ? a.done
          ? t('已完成')
          : t('待完成')
        : `${a.done ? t('已达标') : t('累计')} ${a.totalAmount}/${a.targetAmount} ${a.unit}`.trim();
    nodes.set(key, {
      key,
      id: a.id,
      kind: 'action',
      shared: goals.size > 1,
      parentId: a.groupId,
      title: a.title,
      month: a.scheduledMonth,
      status: goals.size ? progress : `${progress} · ${t('未关联目标')}`,
    });
  }
  for (const group of state.groups) {
    const key = `group-${group.id}`;
    nodes.set(key, {
      key,
      id: group.id,
      parentId: group.parentId,
      kind: 'group',
      title: group.title,
      month: group.month,
      status: group.total
        ? `${t('已完成')} ${group.completed}/${actionCount(t, group.total)}`
        : t('尚无行动'),
    });
  }

  const preparations = new Set(state.conditions.map((c) => c.preparationGoalId));
  for (const goal of state.goals) {
    const key = `goal-${goal.id}`;
    nodes.set(key, {
      key,
      id: goal.id,
      kind: preparations.has(goal.id) ? 'preparation' : 'goal',
      month: goal.month,
      title: goal.title,
      status: goal.total
        ? `${t('已完成')} ${goal.completed}/${actionCount(t, goal.total)}`
        : t('尚未关联行动'),
    });
  }
  for (const c of state.conditions) {
    const key = `condition-${c.id}`;
    nodes.set(key, {
      key,
      id: c.id,
      kind: 'condition',
      month: c.month,
      title: c.title,
      status: t(conditionStatus[c.status]),
      result: c.result,
    });
  }

  const { visible, representatives, endpoints } = projectGroups(
    nodes,
    state.dependencies,
    groupId,
    expandedGroups,
  );
  const counts = new Map<string, number>();
  for (const [id, goals] of actionGoals) {
    const rep = representatives.get(`action-${id}`);
    if (rep && visible.get(rep)?.kind === 'group')
      for (const goal of goals) {
        const pair = `${rep}/goal-${goal}`;
        counts.set(pair, (counts.get(pair) ?? 0) + 1);
      }
  }
  const edges = new Map<string, Connection>();
  function connect(from: string, to: string, kind: Connection['kind'], description: string) {
    const targets = endpoints(to, 'entries');
    if (!targets.size) return;
    for (const sourceKey of endpoints(from, 'exits')) {
      for (const targetKey of targets) {
        if (sourceKey === targetKey) continue;
        const pair = `${sourceKey}/${targetKey}`;
        const original = kind === 'dependency' && {
          from,
          to,
          label: `${nodes.get(from)?.title} → ${nodes.get(to)?.title}`,
        };
        const existing = edges.get(pair);
        if (existing) {
          if (original) existing.dependencies.push(original);
          continue;
        }
        const source = visible.get(sourceKey);
        const target = visible.get(targetKey);
        if (!source || !target) continue;
        const count = counts.get(pair);
        const detail =
          kind === 'action' && source.kind === 'group'
            ? count
              ? t('组内 {count} 项行动计入目标进度', { count })
              : t('已关联目标 · 尚无贡献行动')
            : description;
        edges.set(pair, {
          from: sourceKey,
          to: targetKey,
          kind,
          description: detail,
          label: `${source.title} → ${target.title} · ${detail}`,
          dependencies: original ? [original] : [],
        });
      }
    }
  }
  for (const edge of state.dependencies) connect(edge.from, edge.to, 'dependency', t('先后顺序'));
  // Older plans store a shared goal on every action rather than on the group.
  // Intersect member goals bottom-up so both representations have the same exits.
  const sharedGoals = new Map<number, Set<number>>();
  function includeMember(group: number, goals: Set<number>) {
    const shared = sharedGoals.get(group);
    if (!shared) sharedGoals.set(group, new Set(goals));
    else for (const goal of shared) if (!goals.has(goal)) shared.delete(goal);
  }
  for (const action of state.actions) {
    if (action.groupId !== null)
      includeMember(action.groupId, actionGoals.get(action.id) ?? new Set());
  }
  const parents = new Map(state.groups.map((group) => [group.id, group.parentId]));
  // planningRelations builds scopes parent-first. Empty groups retain their explicit goals.
  for (const [id, scope] of [...scopes].reverse()) {
    const goals = sharedGoals.get(id) ?? new Set<number>();
    for (const goal of scope.goals) goals.add(goal);
    sharedGoals.set(id, goals);
    const parent = parents.get(id);
    if (parent != null) includeMember(parent, goals);
  }
  for (const group of state.groups) {
    const inherited = group.parentId === null ? undefined : sharedGoals.get(group.parentId);
    for (const goal of sharedGoals.get(group.id) ?? [])
      if (!inherited?.has(goal))
        connect(`group-${group.id}`, `goal-${goal}`, 'action', t('计入目标进度'));
  }
  for (const action of state.actions) {
    const inherited = action.groupId === null ? undefined : sharedGoals.get(action.groupId);
    for (const goal of actionGoals.get(action.id) ?? [])
      if (!inherited?.has(goal))
        connect(`action-${action.id}`, `goal-${goal}`, 'action', t('计入目标进度'));
  }
  for (const c of state.conditions) {
    const key = `condition-${c.id}`;
    const status = t(conditionStatus[c.status]);
    if (c.preparationGoalId !== null)
      connect(`goal-${c.preparationGoalId}`, key, 'condition', `${t('当前准备')} · ${status}`);
    connect(key, `goal-${c.goalId}`, 'condition', `${t('等待条件')} · ${status}`);
  }
  return arrange(visible, [...edges.values()]);
}

function arrange(nodes: Map<string, DiagramNode>, edges: Connection[]): WorkflowGraph {
  const months = new Map<string, DiagramNode[]>();
  for (const node of nodes.values()) {
    const entries = months.get(node.month);
    if (entries) entries.push(node);
    else months.set(node.month, [node]);
  }
  const incoming = new Map<string, Connection[]>();
  const outgoing = new Map<string, Connection[]>();
  for (const edge of edges) {
    const sources = incoming.get(edge.to);
    if (sources) sources.push(edge);
    else incoming.set(edge.to, [edge]);
    const targets = outgoing.get(edge.from);
    if (targets) targets.push(edge);
    else outgoing.set(edge.from, [edge]);
  }

  const inset = 24;
  let nextX = inset;
  const positions: WorkflowGraph['positions'] = new Map();
  const headers: WorkflowGraph['headers'] = [];
  for (const [month, entries] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const firstX = nextX;
    const remaining = new Map(entries.map((node) => [node.key, node]));
    // Arrange same-month dependencies from left to right; a cycle keeps all of its real links.
    while (remaining.size) {
      const candidates = [...remaining.values()];
      const ready = candidates.filter(
        (node) => !incoming.get(node.key)?.some((edge) => remaining.has(edge.from)),
      );
      const layer = ready.length ? ready : candidates.slice(0, 1);
      const rows = Math.ceil(Math.sqrt(layer.length * 1.5));
      layer.forEach((node, index) => {
        const x = nextX + Math.floor(index / rows) * columnWidth;
        positions.set(node.key, { node, x, y: 0 });
        remaining.delete(node.key);
      });
      nextX += Math.ceil(layer.length / rows) * columnWidth;
    }
    headers.push({ month, x: firstX, width: nextX - firstX - columnWidth + cardWidth });
  }
  const bottom = arrangeTracks(positions, incoming, outgoing, inset);
  return {
    positions,
    headers,
    edges,
    incoming,
    outgoing,
    width: Math.max(cardWidth + 2 * inset, nextX - columnWidth + cardWidth + inset),
    height: bottom + inset,
  };
}

// The ruler owns x. Follow forward links back from their destinations to keep
// each chain on one row. Backward links (including cycles) remain visible.
function arrangeTracks(
  positions: WorkflowGraph['positions'],
  incoming: WorkflowGraph['incoming'],
  outgoing: WorkflowGraph['outgoing'],
  inset: number,
) {
  const ordered = [...positions.values()].sort((a, b) => a.x - b.x);
  const starts = new Map<string, number>();
  const ends: number[] = [];
  const placed = new Set<string>();
  const spans = new Map<number, { start: number; end: number }[]>();
  let top = 0;
  let bottom = 0;
  function place(p: (typeof ordered)[number], row: number, end: number) {
    p.y = row;
    placed.add(p.node.key);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
    const span = { start: p.x, end };
    const line = spans.get(row);
    if (line) line.push(span);
    else spans.set(row, [span]);
  }

  // Reserve the preparation → condition → goal tracks first. Stop at
  // forks so that a shared predecessor can later sit between its targets.
  for (const p of ordered) {
    const { node, x } = p;
    let start = x;
    for (const edge of incoming.get(node.key) ?? []) {
      start = Math.min(start, starts.get(edge.from) ?? x);
    }
    starts.set(node.key, start);
    if (start === x || outgoing.get(node.key)?.some((e) => positions.get(e.to)!.x > x)) continue;
    const free = ends.findIndex((end) => end < start);
    const track = free < 0 ? ends.length : free;
    ends[track] = x;
    let head = p;
    place(p, track * 4, x);
    while (true) {
      const edge = incoming.get(head.node.key)?.find((e) => e.kind === 'condition');
      if (!edge || outgoing.get(edge.from)!.length > 1) break;
      const previous = positions.get(edge.from)!;
      if (previous.x >= head.x) break;
      place(previous, head.y, head.x);
      head = previous;
    }
  }

  // Fill connected runs from right to left. Reserve the horizontal part
  // up to the next column, so a later input cannot land on a long line.
  const center = (ends.length - 1) * 2;
  const isolated = [];
  ordered.sort((a, b) => b.x - a.x || starts.get(a.node.key)! - starts.get(b.node.key)!);
  for (const p of ordered) {
    if (placed.has(p.node.key)) continue;
    const targets = (outgoing.get(p.node.key) ?? [])
      .map((e) => positions.get(e.to)!)
      .filter((t) => t.x > p.x)
      .sort((a, b) => a.x - b.x);
    const next = targets[0];
    if (!next) {
      isolated.push(p);
      continue;
    }
    // Direct goal links set the axis of a shared action, even when it
    // also has intermediate dependencies on one of the routes.
    const goals = targets.filter((t) => t.node.kind === 'goal' || t.node.kind === 'preparation');
    const lanes = (goals.length > 1 ? goals : targets).map((t) => t.y);
    const middle = Math.round((Math.min(...lanes) + Math.max(...lanes)) / 2);
    const side = middle < center ? -1 : 1;
    const outside =
      targets.length === 1 &&
      ((next.node.kind === 'preparation' && next.x - p.x > columnWidth) ||
        (next.node.kind === 'goal' &&
          incoming.get(next.node.key)!.some((e) => e.kind === 'condition')));
    const preferred = middle + (outside ? side : 0);
    let row = preferred;
    for (let step = 1; spans.get(row)?.some((s) => s.start < next.x && s.end >= p.x); step++) {
      row = preferred + side * (step % 2 ? Math.ceil(step / 2) : -step / 2);
    }
    place(p, row, next.x - 1);
  }
  // Keep unlinked items in a compact grid outside of active routes.
  const first = top;
  for (const p of isolated) {
    let row = first;
    while (spans.get(row)?.some((s) => s.start <= p.x && s.end >= p.x)) row++;
    place(p, row, p.x);
  }
  for (const p of ordered) p.y = inset + (p.y - top) * rowHeight;
  return inset + (bottom - top) * rowHeight + cardHeight;
}

// Walk each direction separately. An upstream fork must not light up a
// sibling goal, even when both goals share an action.
export function traceRoutes(graph: WorkflowGraph, key: string) {
  const nodes = new Set<string>();
  const edges = new Set<Connection>();
  for (const direction of ['incoming', 'outgoing'] as const) {
    const visit = new Set([key]);
    for (const current of visit) {
      nodes.add(current);
      for (const edge of graph[direction].get(current) ?? []) {
        edges.add(edge);
        visit.add(direction === 'incoming' ? edge.from : edge.to);
      }
    }
  }
  return { nodes, edges };
}
