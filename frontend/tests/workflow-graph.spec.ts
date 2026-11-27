import { expect, test } from '@playwright/test';
import { buildDiagram, type WorkflowGraph } from '../src/workflowGraph';
import type { Action, Group, State } from '../src/types';

const month = '2031-01';
function group(id: number, parentId: number | null, goalIds: number[] = []): Group {
  return {
    id,
    title: `G${id}`,
    month,
    parentId,
    goalIds,
    weightPercent: 100,
    completed: 0,
    total: 0,
    percent: null,
  };
}
function action(id: number, groupId: number | null): Action {
  return {
    id,
    title: `A${id}`,
    month,
    scheduledMonth: month,
    groupId,
    done: false,
    targetAmount: null,
    totalAmount: 0,
    unit: '',
  };
}
const state: State = {
  groups: [group(1, null, [1]), group(2, 1), group(3, null)],
  actions: [
    action(1, null),
    action(2, 1),
    action(3, 2),
    action(4, 2),
    action(5, 1),
    action(6, null),
  ],
  goals: [
    {
      id: 1,
      title: '目标',
      month,
      purpose: '',
      expectedMinutes: 0,
      completed: 0,
      total: 4,
      percent: 0,
    },
  ],
  links: [],
  conditions: [],
  entries: [],
  dependencies: [
    { from: 'action-1', to: 'group-1' },
    { from: 'action-2', to: 'group-2' },
    { from: 'action-3', to: 'action-4' },
    { from: 'group-1', to: 'group-3' },
    { from: 'group-3', to: 'action-6' },
  ],
};

function expectEdges(graph: WorkflowGraph, pairs: string[]) {
  expect(graph.edges.map(({ from, to }) => from + '/' + to).sort()).toEqual(pairs.sort());
}

test('fold groups, project entry and exit dependencies, and keep isolated members on both boundaries', () => {
  const folded = buildDiagram(state);
  expectEdges(folded, [
    'action-1/group-1',
    'group-1/group-3',
    'group-3/action-6',
    'group-1/goal-1',
  ]);
  const outer = buildDiagram(state, null, new Set([1]));
  expectEdges(outer, [
    'action-1/action-2',
    'action-1/action-5',
    'action-2/group-2',
    'group-2/group-3',
    'action-5/group-3',
    'group-3/action-6',
    'group-2/goal-1',
    'action-5/goal-1',
  ]);
  const all = buildDiagram(state, null, new Set([1, 2, 3]));
  expectEdges(all, [
    'action-1/action-2',
    'action-1/action-5',
    'action-2/action-3',
    'action-3/action-4',
    'action-4/group-3',
    'action-5/group-3',
    'group-3/action-6',
    'action-4/goal-1',
    'action-5/goal-1',
  ]);
  for (const { from, to } of all.edges) {
    const source = all.positions.get(from);
    const target = all.positions.get(to);
    if (!source || !target) throw new Error('Missing endpoint');
    expect(source.x).toBeLessThan(target.x);
  }
  expectEdges(buildDiagram(state, 1, new Set([2])), ['action-2/action-3', 'action-3/action-4']);
});

test('specific cross-group edges keep their endpoints after expansion and collapse into one arrow', () => {
  const crossing = {
    ...state,
    dependencies: [
      { from: 'action-1', to: 'action-3' },
      { from: 'action-1', to: 'action-4' },
    ],
  };
  const folded = buildDiagram(crossing);
  expectEdges(folded, ['action-1/group-1', 'group-1/goal-1']);
  expect(folded.edges.find((edge) => edge.to === 'group-1')?.dependencies).toEqual([
    { from: 'action-1', to: 'action-3', label: 'A1 → A3' },
    { from: 'action-1', to: 'action-4', label: 'A1 → A4' },
  ]);
  expect(folded.edges.find((edge) => edge.to === 'goal-1')?.dependencies).toEqual([]);
  const open = buildDiagram(crossing, null, new Set([1, 2]));
  expectEdges(open, [
    'action-1/action-3',
    'action-1/action-4',
    'action-2/goal-1',
    'action-3/goal-1',
    'action-4/goal-1',
    'action-5/goal-1',
  ]);
});

test('native layout packs independent group members into distinct rows and columns', () => {
  const independent = {
    ...state,
    dependencies: [],
    actions: Array.from({ length: 20 }, (_, i) => action(i + 1, 2)),
  };
  const positions = [...buildDiagram(independent, 2).positions.values()];
  expect(positions).toHaveLength(20);
  expect(new Set(positions.map((p) => `${p.x},${p.y}`)).size).toBe(20);
  expect(new Set(positions.map((p) => p.x)).size).toBeGreaterThan(1);
  expect(new Set(positions.map((p) => p.y)).size).toBeGreaterThan(1);
});

test('removing overlapping dependencies leaves the underlying goal contribution visible', () => {
  const groupLink = { from: 'group-1', to: 'goal-1' };
  const memberLink = { from: 'action-2', to: 'goal-1' };
  const plan = { ...state, groups: [group(1, null, [1])], actions: [action(2, 1)] };
  for (const expanded of [false, true]) {
    const visibleSource = expanded ? 'action-2' : 'group-1';
    const open = new Set(expanded ? [1] : []);
    for (const remaining of [[groupLink, memberLink], [memberLink], []]) {
      const graph = buildDiagram({ ...plan, dependencies: remaining }, null, open);
      expectEdges(graph, [visibleSource + '/goal-1']);
      const [edge] = graph.edges;
      expect(edge.dependencies.map(({ from, to }) => ({ from, to }))).toEqual(remaining);
      expect(edge.kind).toBe(remaining.length ? 'dependency' : 'action');
      if (!remaining.length) expect(edge.label).toContain('计入目标进度');
    }
  }
});

test('legacy per-action links route common goals through group exits and preserve partial goals', () => {
  const legacy = {
    ...state,
    groups: [group(1, null), group(2, 1)],
    goals: [...state.goals, { ...state.goals[0], id: 2 }],
    links: [
      ...[2, 3, 4, 5].map((actionId) => ({ actionId, goalId: 1 })),
      { actionId: 2, goalId: 2 },
      { actionId: 3, goalId: 2 },
    ],
    dependencies: [
      { from: 'action-2', to: 'group-2' },
      { from: 'action-3', to: 'action-4' },
    ],
  };
  expectEdges(buildDiagram(legacy), ['group-1/goal-1', 'group-1/goal-2']);
  expectEdges(buildDiagram(legacy, null, new Set([1, 2])), [
    'action-2/action-3',
    'action-3/action-4',
    'action-4/goal-1',
    'action-5/goal-1',
    'action-2/goal-2',
    'action-3/goal-2',
  ]);
});
