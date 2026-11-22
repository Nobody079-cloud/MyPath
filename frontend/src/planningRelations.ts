import type { State } from './types';
// Descendants inherit both their ancestor goals and their top-level representative in the overview.
function groupScopes(groups: State['groups']) {
  const children = new Map<number, State['groups']>();
  const scopes = new Map<number, { rootId: number; goals: Set<number> }>();
  for (const group of groups) {
    if (group.parentId === null) {
      scopes.set(group.id, { rootId: group.id, goals: new Set(group.goalIds) });
    } else {
      const branch = children.get(group.parentId);
      if (branch) branch.push(group);
      else children.set(group.parentId, [group]);
    }
  }
  // Map iteration includes children appended while traversing the forest.
  for (const [id, parent] of scopes) {
    for (const child of children.get(id) ?? [])
      scopes.set(child.id, {
        rootId: parent.rootId,
        goals: new Set([...parent.goals, ...child.goalIds]),
      });
  }
  return scopes;
}

export function planningRelations(state: State) {
  const scopes = groupScopes(state.groups);
  const directGoals = new Map<number, number[]>();
  for (const link of state.links) {
    const goals = directGoals.get(link.actionId);
    if (goals) goals.push(link.goalId);
    else directGoals.set(link.actionId, [link.goalId]);
  }
  const actionGoals = new Map<number, Set<number>>();
  for (const action of state.actions) {
    const inherited = action.groupId === null ? undefined : scopes.get(action.groupId)?.goals;
    actionGoals.set(
      action.id,
      new Set([...(directGoals.get(action.id) ?? []), ...(inherited ?? [])]),
    );
  }
  return { scopes, actionGoals };
}
