import type { Action, Condition, Draft, Goal, Group, State } from './types';

export type DraftSource =
  | { kind: 'goal'; entity?: Goal }
  | { kind: 'group'; entity?: Group; parentId?: number }
  | { kind: 'action'; entity?: Action; groupId?: number }
  | { kind: 'condition'; entity?: Condition; goalId?: number };

export function editorDraft(source: DraftSource, month: string, state: State): Draft {
  const base = {
    id: source.entity?.id,
    title: source.entity?.title ?? '',
    month: source.entity ? (source.entity.month ?? '') : month,
  };
  switch (source.kind) {
    case 'goal':
      return {
        ...base,
        kind: 'goal',
        purpose: source.entity?.purpose ?? '',
        expectedMinutes: source.entity?.expectedMinutes ?? 0,
      };
    case 'group':
      return {
        ...base,
        kind: 'group',
        count: 1,
        parentId: source.entity?.parentId ?? source.parentId ?? null,
        weightPercent: source.entity?.weightPercent ?? 100,
        goalIds: source.entity?.goalIds ?? [],
      };
    case 'action': {
      const action = source.entity;
      return {
        ...base,
        kind: 'action',
        groupId: action?.groupId ?? source.groupId ?? null,
        targetAmount: action?.targetAmount ?? null,
        unit: action?.unit ?? '',
        goalIds: action
          ? state.links.filter((link) => link.actionId === action.id).map((link) => link.goalId)
          : [],
      };
    }
    case 'condition':
      return {
        ...base,
        kind: 'condition',
        goalId: source.entity?.goalId ?? source.goalId ?? state.goals[0]?.id ?? null,
        preparationGoalId: source.entity?.preparationGoalId ?? null,
        status: source.entity?.status ?? 'waiting',
        result: source.entity?.result ?? '',
      };
  }
}
