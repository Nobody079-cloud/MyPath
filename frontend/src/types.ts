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
}
export interface Action {
  id: number;
  title: string;
  month: string | null;
  scheduledMonth: string;
  groupId: number | null;
  done: boolean;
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
  links: { actionId: number; goalId: number }[];
  conditions: Condition[];
}
export type Kind = 'goal' | 'group' | 'action' | 'condition';
export interface Draft {
  kind: Kind;
  id?: number;
  title: string;
  month: string;
  purpose: string;
  expectedMinutes: number;
  count: number;
  groupId: number | null;
  goalIds: number[];
  goalId: number | null;
  preparationGoalId: number | null;
  status: Condition['status'];
  result: string;
}
