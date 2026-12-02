/** Pure, fail-closed operational transitions. DB checks and row locks are still required. */
export const needTransitionTable = {
  draft: {submit:'submitted'},
  submitted: {approve:'approved',reject:'rejected'},
  approved: {convert:'converted'},
  rejected: {}, converted: {},
} as const;
export const assignmentTransitionTable = {
  assigned: {accept:'accepted',decline:'declined',revoke:'revoked'},
  accepted: {revoke:'revoked'},
  declined: {},revoked: {},completed: {},
} as const;
export const orderTransitionTable = {
  draft: {authorize:'authorized',cancel:'cancelled'},
  authorized: {start:'executing',cancel:'cancelled'},
  executing: {complete:'completed'},
  completed: {}, cancelled: {},
} as const;
export type NeedState = keyof typeof needTransitionTable;
export type AssignmentState = keyof typeof assignmentTransitionTable;
export type OrderState = keyof typeof orderTransitionTable;
export function nextState(
  table:Record<string,Record<string,string>>, from:string, command:string,
):string | null { return Object.prototype.hasOwnProperty.call(table,from)
  ? table[from]?.[command] ?? null : null; }
export function canPerformAssignedWork(input: {
  actorId:string; assigneeId:string; assignmentStatus:string;
  orderStatus:string; operation:'start'|'report'|'void'|'complete';
}):boolean {
  if (input.actorId !== input.assigneeId || input.assignmentStatus !== 'accepted') return false;
  return input.operation === 'start'
    ? input.orderStatus === 'authorized'
    : input.orderStatus === 'executing';
}
export function isSafePage(page:number,pageSize:number):boolean {
  return Number.isInteger(page)&&Number.isInteger(pageSize)&&page>=1&&pageSize>=1&&pageSize<=50;
}
