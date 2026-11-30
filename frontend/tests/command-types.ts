import type { command } from '../src/api';

// Compiled by tsc. An unused @ts-expect-error fails the check if the contract loosens.
function checkCommands(send: typeof command) {
  const goal = { title: 'Read', month: '2026-11', purpose: '', expectedMinutes: 15 };
  send({ op: 'goal.save', data: goal });
  // @ts-expect-error The old untyped interface accepted misspelled fields.
  send({ op: 'goal.save', data: { ...goal, expectedMinuts: 15 } });
  // @ts-expect-error Only known operation names are allowed.
  send({ op: 'goal.sav', data: goal });
  // @ts-expect-error An action completion requires a boolean.
  send({ op: 'action.complete', data: { id: 1, done: 1 } });
  // @ts-expect-error An edit cannot reuse a creation key.
  send({ op: 'goal.save', data: { ...goal, id: 1, requestKey: 'retry' } });
  const group = {
    title: 'Study',
    month: goal.month,
    parentId: null,
    goalIds: [],
    weightPercent: 100,
  };
  send({ op: 'group.save', data: { ...group, count: 1 } });
  send({ op: 'group.save', data: { ...group, id: 1 } });
  // @ts-expect-error Editing a group cannot create more actions in bulk.
  send({ op: 'group.save', data: { ...group, id: 1, count: 1 } });
  const entry = { actionId: 1, amount: 2, date: '2026-11-01' };
  send({ op: 'action.log', data: { ...entry, requestKey: 'new-entry' } });
  send({ op: 'action.log', data: { ...entry, id: 2 } });
  // @ts-expect-error An edited progress entry cannot carry a creation key.
  send({ op: 'action.log', data: { ...entry, id: 2, requestKey: 'new-entry' } });
  const condition = { title: 'Wait', month: goal.month, preparationGoalId: null, result: '' };
  send({ op: 'condition.save', data: { ...condition, goalId: 1, status: 'waiting' } });
  // @ts-expect-error A saved condition must belong to a goal.
  send({ op: 'condition.save', data: { ...condition, goalId: null, status: 'waiting' } });
  const action = {
    title: 'Read',
    groupId: 1,
    month: null,
    goalIds: [],
    unit: '',
    targetAmount: null,
  };
  send({ op: 'action.save', data: action });
  // @ts-expect-error A goal's estimate is not an action field.
  send({ op: 'action.save', data: { ...action, expectedMinutes: 15 } });
  send({ op: 'dependency.save', data: { from: 'action-1', to: 'goal-1' } });
  // @ts-expect-error Removing a dependency also requires both endpoints.
  send({ op: 'dependency.remove', data: { from: 'action-1' } });
}
