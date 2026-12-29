import { shiftIso, todayIso } from '../utils/date';
import { applySchedule, planSchedule, sameSchedule, scheduleGraph, type Choices, type ScheduleData, type SchedulePlan, type ScheduleRequest, type ScheduleRow } from './schedule';

export function initialChoice(root: ScheduleRow | undefined, request: ScheduleRequest): Choices {
  const soon = shiftIso(root?.end || todayIso(), 3);
  const date = request.date ?? (soon > todayIso() ? soon : todayIso());
  const scope = request.scope ?? (request.target.taskId ? 'only' : root?.links.length ? 'linked' : request.target.milestoneId ? 'later' : 'only');
  return { date, scope, fields: new Set(), toggleDeadline: new Set(), skip: new Set(request.assistant?.skip) };
}

/** 预览期间数据变过就拒绝，避免把旧预览盖到新排期上。 */
export function commitSchedule(current: ScheduleData, request: ScheduleRequest, choice: Choices, plan: SchedulePlan) {
  if ((request.drag && !current.projects.includes(request.drag.after)) || !sameSchedule(plan, planSchedule(scheduleGraph(current, request), choice))) {
    throw new Error('数据有变化，已刷新预览，请核对后再应用');
  }
  return applySchedule(current, plan);
}
