import type { Condition, Goal, State } from './types';

export interface GoalDelta {
  goal: Goal;
  before: number | null;
  after: number | null;
  beforeCompleted: number;
  afterCompleted: number;
  total: number;
}

export interface LockedConditionPreview {
  condition: Condition;
  targetTitle: string;
  prepReachesFull: boolean;
}

export interface ActionPreview {
  actionId: number;
  nextDone: boolean;
  deltas: GoalDelta[];
  lockedConditions: LockedConditionPreview[];
}

function computeGoalStats(state: State, overrideDone?: { actionId: number; done: boolean }) {
  const groupById = new Map(state.groups.map((group) => [group.id, group]));
  // Nearest goal-linked ancestor per (childGroupId, goalId), matching SQLite goal_owners view.
  const ownerByChildGoal = new Map<string, number>();
  for (const group of state.groups) {
    let cursor: typeof group | undefined = group;
    while (cursor) {
      for (const goalId of cursor.goalIds) {
        const key = `${group.id}:${goalId}`;
        if (!ownerByChildGoal.has(key)) ownerByChildGoal.set(key, cursor.id);
      }
      cursor = cursor.parentId === null ? undefined : groupById.get(cursor.parentId);
    }
  }

  const isDone = (actionId: number, fallback: boolean) =>
    overrideDone && overrideDone.actionId === actionId ? overrideDone.done : fallback;

  const ownedKeys = new Set<string>();
  const bucketTotals = new Map<string, { total: number; completed: number }>();

  for (const action of state.actions) {
    if (action.groupId === null) continue;
    const done = isDone(action.id, action.done) ? 1 : 0;
    let cursor = groupById.get(action.groupId);
    const seenGoals = new Set<number>();
    while (cursor) {
      for (const goalId of cursor.goalIds) {
        if (seenGoals.has(goalId)) continue;
        seenGoals.add(goalId);
        const ownerId = ownerByChildGoal.get(`${action.groupId}:${goalId}`);
        if (ownerId === undefined) continue;
        ownedKeys.add(`${action.id}:${goalId}`);
        const bucketKey = `${ownerId}:${goalId}`;
        const bucket = bucketTotals.get(bucketKey) ?? { total: 0, completed: 0 };
        bucket.total += 1;
        bucket.completed += done;
        bucketTotals.set(bucketKey, bucket);
      }
      cursor = cursor.parentId === null ? undefined : groupById.get(cursor.parentId);
    }
  }

  const actionById = new Map(state.actions.map((action) => [action.id, action]));
  const directByGoal = new Map<number, { total: number; completed: number }>();
  for (const link of state.links) {
    if (ownedKeys.has(`${link.actionId}:${link.goalId}`)) continue;
    const action = actionById.get(link.actionId);
    if (!action) continue;
    const entry = directByGoal.get(link.goalId) ?? { total: 0, completed: 0 };
    entry.total += 1;
    entry.completed += isDone(action.id, action.done) ? 1 : 0;
    directByGoal.set(link.goalId, entry);
  }

  const weightedByGoal = new Map<
    number,
    { total: number; completed: number; allocated: number; earned: number }
  >();
  for (const group of state.groups) {
    for (const goalId of group.goalIds) {
      const bucket = bucketTotals.get(`${group.id}:${goalId}`) ?? { total: 0, completed: 0 };
      const agg = weightedByGoal.get(goalId) ?? {
        total: 0,
        completed: 0,
        allocated: 0,
        earned: 0,
      };
      agg.total += bucket.total;
      agg.completed += bucket.completed;
      agg.allocated += group.weightPercent;
      if (bucket.total > 0) agg.earned += (group.weightPercent * bucket.completed) / bucket.total;
      weightedByGoal.set(goalId, agg);
    }
  }

  const result = new Map<number, { total: number; completed: number; percent: number | null }>();
  for (const goal of state.goals) {
    const direct = directByGoal.get(goal.id);
    const weighted = weightedByGoal.get(goal.id);
    const total = (direct?.total ?? 0) + (weighted?.total ?? 0);
    const completed = (direct?.completed ?? 0) + (weighted?.completed ?? 0);
    let percent: number | null;
    if (!weighted) {
      percent = direct && direct.total > 0 ? (100 * direct.completed) / direct.total : null;
    } else {
      const base = (100 * weighted.earned) / Math.max(100, weighted.allocated);
      const remainder =
        direct && direct.total > 0
          ? (Math.max(0, 100 - weighted.allocated) * direct.completed) / direct.total
          : 0;
      percent = base + remainder;
    }
    result.set(goal.id, { total, completed, percent });
  }
  return result;
}

export function projectActionToggle(
  state: State,
  actionId: number,
  nextDone: boolean,
): ActionPreview {
  const before = computeGoalStats(state);
  const after = computeGoalStats(state, { actionId, done: nextDone });
  const deltas: GoalDelta[] = [];
  const affectedGoalIds = new Set<number>();

  for (const goal of state.goals) {
    const prev = before.get(goal.id);
    const next = after.get(goal.id);
    if (!prev || !next) continue;
    if (prev.completed !== next.completed || prev.percent !== next.percent) {
      affectedGoalIds.add(goal.id);
      deltas.push({
        goal,
        before: prev.percent,
        after: next.percent,
        beforeCompleted: prev.completed,
        afterCompleted: next.completed,
        total: next.total,
      });
    }
  }

  const goalMap = new Map(state.goals.map((goal) => [goal.id, goal]));
  const deltaByGoal = new Map(deltas.map((delta) => [delta.goal.id, delta]));
  const lockedConditions: LockedConditionPreview[] = [];
  for (const condition of state.conditions) {
    if (condition.status !== 'waiting') continue;
    const linkedPrep =
      condition.preparationGoalId !== null && affectedGoalIds.has(condition.preparationGoalId);
    const linkedTarget = affectedGoalIds.has(condition.goalId);
    if (!linkedPrep && !linkedTarget) continue;
    const prepDelta =
      condition.preparationGoalId !== null
        ? deltaByGoal.get(condition.preparationGoalId)
        : undefined;
    const prepReachesFull =
      prepDelta !== undefined &&
      prepDelta.after !== null &&
      prepDelta.after >= 99.999 &&
      (prepDelta.before ?? 0) < 99.999;
    lockedConditions.push({
      condition,
      targetTitle: goalMap.get(condition.goalId)?.title ?? '',
      prepReachesFull,
    });
  }

  return { actionId, nextDone, deltas, lockedConditions };
}

export function formatPercent(value: number | null) {
  if (value === null) return '—';
  const rounded = Math.round(value * 100) / 100;
  return `${Number(rounded.toFixed(2))}%`;
}
