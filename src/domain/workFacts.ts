import type { SandglassSnapshot, Task, TaskBoardStatus } from './types';
import { computeProjectHealth } from './telemetry';
import { isArchived, isOverdue } from './projectStatus';
import { phaseOverdueDays } from './phase';
import { scheduledOn } from './taskDates';
import { planTaskIndex } from './timePlan';
import { waitTarget } from './waiting';
import { daysFromToday, isoDateOfTs, todayIso } from '../utils/date';

type Work = Pick<SandglassSnapshot, 'projects' | 'tasks'>;
export interface PageOptions { limit?: number; offset?: number }

export function page<T>(rows: T[], { limit = 50, offset = 0 }: PageOptions) {
  const items = rows.slice(offset, offset + limit);
  const next = offset + items.length;
  return { items, meta: { total: rows.length, nextOffset: next < rows.length ? next : null } };
}

// 输入只含入口已授权的记录。进度、等待和返工沿用工作台的 projectWork 口径。
export function projectFacts(data: Work & Pick<SandglassSnapshot, 'focusSessions'>, now: Date, includeArchived = false) {
  const today = todayIso(now);
  const projects = data.projects.filter(p => includeArchived || !isArchived(p));
  const grouped = new Map(projects.map(p => [p.id, [] as Task[]]));
  for (const t of data.tasks) if (t.projectId) grouped.get(t.projectId)?.push(t);
  return computeProjectHealth(projects, data.tasks, data.focusSessions, now).map(health => {
    const p = health.project;
    const tasks = grouped.get(p.id)!;
    const open = tasks.filter(t => !t.done);
    const currentIndex = p.milestones.findIndex(m => !m.done);
    const overduePhases = isArchived(p) ? [] : p.milestones.filter(m => phaseOverdueDays(m, today) > 0);
    return { ...health, tasks, open, currentIndex, current: p.milestones[currentIndex], overduePhases,
      overdueTasks: open.filter(t => isOverdue(t, today)).length };
  });
}

export const isWaiting = (t: Task) => !!(t.waitingOn || t.waitingFor);

// 仅在可见记录中解析关系。waitingFor 可能是旧标题，关联失效时不能用它猜测目标。
export function taskFactsFor(data: Work, today: string, waitScope = data) {
  const projects = new Map(data.projects.map(p => [p.id, p]));
  const tasks = planTaskIndex(data.tasks);
  return (t: Task) => {
    const project = t.projectId ? projects.get(t.projectId) : undefined;
    const phase = project?.milestones.find(m => m.id === t.milestoneId);
    const card = project?.deliverables.find(d => d.id === t.deliverableId);
    const parent = t.fromStep && tasks.get(t.fromStep.taskId);
    const target = waitTarget(t.waitingOn, waitScope.tasks, waitScope.projects);
    return {
      id: t.id, title: t.title, projectId: t.projectId, project: project?.title ?? null,
      projectStatus: project?.status, phaseId: phase?.id ?? null, phase: phase?.title,
      board: t.boardStatus, done: t.done, completedAt: t.completedAt,
      dueDate: t.dueDate, scheduledDate: t.scheduledDate, scheduledEndDate: t.scheduledEndDate,
      overdueDays: isOverdue(t, today) ? -daysFromToday(t.dueDate!, today) : undefined,
      waiting: isWaiting(t), waitingOn: target && t.waitingOn ?
        { kind: t.waitingOn.kind, id: t.waitingOn.id, projectId: target.projectId, title: target.title } : undefined,
      waitingFor: t.waitingOn ? target?.title : t.waitingFor || undefined,
      fromStep: parent && t.fromStep ? { taskId: parent.id, title: parent.title, projectId: parent.projectId,
        stepId: t.fromStep.stepId, index: t.fromStep.index } : undefined,
      deliverable: card ? { id: card.id, title: card.title, status: card.status } : null,
    };
  };
}

export type TaskFact = ReturnType<ReturnType<typeof taskFactsFor>>;

export type TaskFilter = {
  query?: string;
  projectIds?: string[]; // 限制可见范围，包括关联对象
  projectId?: string; // 仅筛选结果行
  phaseId?: string | null; // null 表示没有阶段，省略则不限制
  taskId?: string;
  boards?: TaskBoardStatus[];
  waiting?: boolean;
  done?: boolean;
  includeArchived?: boolean;
  date?: { field: 'scheduled' | 'due' | 'completed'; from: string; to: string };
};

function matchesDate(t: Task, range: NonNullable<TaskFilter['date']>) {
  const { field, from, to } = range;
  if (from > to) return false;
  if (field === 'scheduled') {
    return scheduledOn(t, from) || !!t.scheduledDate && t.scheduledDate > from && t.scheduledDate <= to;
  }
  const date = field === 'due' ? t.dueDate : t.done && t.completedAt && isoDateOfTs(t.completedAt);
  return !!date && date >= from && date <= to;
}

// 项目和阶段先取交集，再按任务自身的字段筛选。相同日期保留工作台原顺序。
export function queryTasks(data: Work, filter: TaskFilter, today: string, options: PageOptions = {}) {
  const { projectIds, phaseId, taskId, boards, waiting, done, date } = filter;
  const query = filter.query?.trim().toLowerCase();
  const projects = data.projects.filter(p => (filter.includeArchived || !isArchived(p)) &&
    (!projectIds || projectIds.includes(p.id)));
  const ids = new Set(projects.map(p => p.id));
  const tasks = data.tasks.filter(t => !t.personalTodoLane && (t.projectId ? ids.has(t.projectId) : !projectIds));
  // 转出来源和关联交付物可以跨阶段。等待对象沿用原有的阶段可见范围。
  const phaseProjects = phaseId === undefined ? projects : projects
    .filter(p => phaseId === null || p.milestones.some(m => m.id === phaseId))
    .map(p => ({ ...p, deliverables: p.deliverables.filter(d => d.milestoneId === phaseId) }));
  const phaseOwners = new Set(phaseProjects.map(p => p.id));
  const phaseTasks = phaseId === undefined ? tasks : tasks.filter(t => t.milestoneId === phaseId &&
    (t.projectId ? phaseOwners.has(t.projectId) : phaseId === null));
  const rows = phaseTasks.filter(t => (filter.projectId === undefined || t.projectId === filter.projectId) &&
    (!query || t.title.toLowerCase().includes(query) || t.notes?.toLowerCase().includes(query)) &&
    (taskId === undefined || t.id === taskId) && (!boards || boards.includes(t.boardStatus)) &&
    (waiting === undefined || isWaiting(t) === waiting) && (done === undefined || t.done === done) &&
    (!date || matchesDate(t, date)));
  if (date?.field === 'completed') rows.sort((a, b) => b.completedAt! - a.completedAt!);
  else if (date) {
    const key = date.field === 'due' ? 'dueDate' : 'scheduledDate';
    rows.sort((a, b) => a[key]!.localeCompare(b[key]!));
  }
  const { items, meta } = page(rows, options);
  return { items: items.map(taskFactsFor({ projects, tasks }, today, { projects: phaseProjects, tasks: phaseTasks })), meta };
}
