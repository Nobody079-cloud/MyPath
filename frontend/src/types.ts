export interface Progress {
  total: number;
  completed: number;
  percent: number | null;
}
export interface Goal extends Progress {
  id: number;
  title: string;
  purpose: string;
  month: string;
  expectedMinutes: number;
}
export interface Group extends Progress {
  id: number;
  title: string;
  month: string;
  parentId: number | null;
  weightPercent: number;
  goalIds: number[];
}
export interface Action {
  id: number;
  title: string;
  month: string | null;
  scheduledMonth: string;
  groupId: number | null;
  done: boolean;
  targetAmount: number | null;
  unit: string;
  totalAmount: number;
}
export interface ProgressEntry {
  id: number;
  actionId: number;
  date: string;
  amount: number;
}
export interface Condition {
  id: number;
  title: string;
  month: string;
  goalId: number;
  preparationGoalId: number | null;
  status: 'waiting' | 'met' | 'unmet';
  result: string;
}
export interface State {
  goals: Goal[];
  groups: Group[];
  actions: Action[];
  entries: ProgressEntry[];
  dependencies: { from: string; to: string }[];
  links: { actionId: number; goalId: number }[];
  conditions: Condition[];
}
interface DraftFields {
  id?: number;
  title: string;
  month: string;
}
export type Draft = DraftFields &
  (
    | ({ kind: 'goal' } & Pick<Goal, 'purpose' | 'expectedMinutes'>)
    | ({ kind: 'group'; count: number } & Pick<Group, 'parentId' | 'weightPercent' | 'goalIds'>)
    | ({ kind: 'action'; goalIds: number[] } & Pick<Action, 'groupId' | 'targetAmount' | 'unit'>)
    | ({ kind: 'condition'; goalId: number | null } & Pick<
        Condition,
        'preparationGoalId' | 'status' | 'result'
      >)
  );
export type Kind = Draft['kind'];
