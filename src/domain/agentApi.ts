/**
 * 给本地 Agent（MCP）用的读写接口。
 *
 * - 读：纯函数，输入一份快照，输出精简过的 JSON。应用内（运行时）和 MCP 桥（应用没开时读数据库）共用这一份代码。
 * - 写：只做参数校验，真正落库由运行中的应用调用 store 完成（见 platform/agentService.ts）。
 */
import { PROJECT_STATUS_LABEL, type SandglassSnapshot, type Task } from './types';
import { computeProjectHealth, phaseTaskCounts } from './telemetry';
import { isArchived, isTodayTodo, liveTasks } from './projectStatus';
import { phaseName } from './phase';
import { isoDateOfTs, shiftIso, todayIso } from '../utils/date';

export class AgentInputError extends Error {}

const taskBrief = (t: Task, projectTitle?: string) => ({
  id: t.id,
  title: t.title,
  project: projectTitle ?? null,
  projectId: t.projectId,
  phaseId: t.milestoneId,
  done: t.done,
  dueDate: t.dueDate,
  scheduledDate: t.scheduledDate,
  scheduledTime: t.scheduledStart ? `${t.scheduledStart}${t.scheduledEnd ? `-${t.scheduledEnd}` : ''}` : null,
  priority: t.priority,
  recurring: t.recurrence !== 'none' ? t.recurrence : null,
});

function projectTitles(s: SandglassSnapshot) {
  return new Map(s.projects.map((p) => [p.id, p.title]));
}

export function listProjects(s: SandglassSnapshot, opts: { includeArchived?: boolean } = {}, now = new Date()) {
  return computeProjectHealth(s.projects, s.tasks, s.focusSessions, now)
    .filter((h) => opts.includeArchived || h.project.status !== 'done')
    .map((h) => {
      const p = h.project;
      const current = p.milestones.find((m) => !m.done) ?? null;
      return {
        id: p.id,
        title: p.title,
        status: p.status,
        statusLabel: PROJECT_STATUS_LABEL[p.status],
        blockedReason: p.status === 'blocked' ? p.blockedReason : undefined,
        completedAt: p.completedAt ? isoDateOfTs(p.completedAt) : undefined,
        tag: p.tag || null,
        stakeholder: p.stakeholder || null,
        deadline: p.deadline,
        daysLeft: h.daysLeft,
        progress: `${h.progress.label} · ${h.progressPercent}%`,
        currentPhase: current ? { id: current.id, title: phaseName(current.title), start: current.startDate, end: current.date } : null,
        stagnantDays: h.stagnant ? h.daysSinceActivity : undefined,
        focusHours: Math.round((h.totalFocusMinutes / 60) * 10) / 10,
        resumeNote: p.resumeNote || null,
      };
    });
}

export function getProject(s: SandglassSnapshot, projectId: string, now = new Date()) {
  const p = findProject(s, projectId);
  const summary = listProjects({ ...s, projects: [p] }, { includeArchived: true }, now)[0];
  const tasks = s.tasks.filter((t) => t.projectId === p.id);
  return {
    ...summary,
    description: p.description || null,
    phases: p.milestones.map((m) => {
      const c = phaseTaskCounts(tasks, m.id);
      return {
        id: m.id,
        title: phaseName(m.title),
        start: m.startDate,
        end: m.date,
        done: m.done,
        tasks: `${c.done}/${c.total}`,
        summary: m.summary || null,
      };
    }),
    deliverables: p.deliverables.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      targetDate: d.targetDate,
      phaseId: d.milestoneId,
      outcomeNote: d.outcomeNote || null,
    })),
    openTasks: tasks.filter((t) => !t.done).map((t) => taskBrief(t, p.title)),
    links: p.links.map((l) => ({ label: l.label, url: l.url })),
    localPaths: p.localPaths.map((l) => ({ label: l.label, path: l.path })),
  };
}

export function getToday(s: SandglassSnapshot, now = new Date()) {
  const today = todayIso(now);
  const titles = projectTitles(s);
  const todo = liveTasks(s.tasks, s.projects)
    .filter((t) => isTodayTodo(t, today))
    .map((t) => ({ ...taskBrief(t, titles.get(t.projectId ?? '')), overdue: !!t.dueDate && t.dueDate < today }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.scheduledTime ?? '99').localeCompare(b.scheduledTime ?? '99'));
  const doneToday = s.tasks
    .filter((t) => t.done && t.completedAt && isoDateOfTs(t.completedAt) === today)
    .map((t) => ({ id: t.id, title: t.title, project: titles.get(t.projectId ?? '') ?? null, unplanned: t.isQuickWin }));
  const focusMinutes = s.focusSessions
    .filter((f) => isoDateOfTs(f.endedAt) === today)
    .reduce((acc, f) => acc + f.durationMinutes, 0);
  const review = s.dailyReviews.find((r) => r.date === today) ?? null;
  return {
    date: today,
    focusMinutes,
    dailyGoalHours: s.settings.dailyGoalHours,
    todo,
    doneToday,
    review: review ? { win: review.winNote, blocker: review.blockerNote, next: review.nextStepNote, mood: review.mood } : null,
  };
}

export function listDeliverables(s: SandglassSnapshot, opts: { withinDays?: number } = {}, now = new Date()) {
  const today = todayIso(now);
  const horizon = opts.withinDays !== undefined ? shiftIso(today, opts.withinDays) : null;
  return s.projects
    .filter((p) => p.status !== 'done')
    .flatMap((p) =>
      p.deliverables
        .filter((d) => d.status !== 'delivered' && (!horizon || (!!d.targetDate && d.targetDate <= horizon)))
        .map((d) => ({
          id: d.id,
          title: d.title,
          project: p.title,
          projectId: p.id,
          status: d.status,
          targetDate: d.targetDate,
          overdue: !!d.targetDate && d.targetDate < today,
        })),
    )
    .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999'));
}

export function focusStats(s: SandglassSnapshot, opts: { days?: number } = {}, now = new Date()) {
  const days = Math.min(90, Math.max(1, Math.round(opts.days ?? 7)));
  const today = todayIso(now);
  const start = shiftIso(today, -(days - 1));
  const titles = projectTitles(s);
  const byDay = new Map<string, number>();
  const byProject = new Map<string, number>();
  for (const f of s.focusSessions) {
    const day = isoDateOfTs(f.endedAt);
    if (day < start || day > today) continue;
    byDay.set(day, (byDay.get(day) ?? 0) + f.durationMinutes);
    const key = titles.get(f.projectId ?? '') ?? '（无项目）';
    byProject.set(key, (byProject.get(key) ?? 0) + f.durationMinutes);
  }
  const daily = Array.from({ length: days }, (_, i) => {
    const d = shiftIso(start, i);
    return { date: d, minutes: byDay.get(d) ?? 0 };
  });
  const completed = s.tasks.filter((t) => t.done && t.completedAt && isoDateOfTs(t.completedAt) >= start).length;
  return {
    from: start,
    to: today,
    totalMinutes: daily.reduce((a, d) => a + d.minutes, 0),
    activeDays: daily.filter((d) => d.minutes > 0).length,
    completedTasks: completed,
    daily,
    byProject: [...byProject.entries()].map(([project, minutes]) => ({ project, minutes })).sort((a, b) => b.minutes - a.minutes),
  };
}

/* ---------------- 写操作的参数 ---------------- */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function str(v: unknown, name: string, { required = false, max = 500 } = {}): string | undefined {
  if (v === undefined || v === null || v === '') {
    if (required) throw new AgentInputError(`缺少参数 ${name}`);
    return undefined;
  }
  if (typeof v !== 'string') throw new AgentInputError(`${name} 必须是字符串`);
  const t = v.trim();
  if (required && !t) throw new AgentInputError(`缺少参数 ${name}`);
  if (t.length > max) throw new AgentInputError(`${name} 太长（最多 ${max} 字）`);
  return t;
}
function date(v: unknown, name: string): string | undefined {
  const t = str(v, name, { max: 10 });
  if (t === undefined) return t;
  // 格式对、而且是真实存在的日期（拒绝 2026-02-30 这类会被 Date 顺延的值）
  const d = ISO.test(t) ? new Date(`${t}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t)
    throw new AgentInputError(`${name} 要用 YYYY-MM-DD 格式，并且是存在的日期`);
  return t;
}
/** 可选的整数参数：给了就必须是 min–max 之间的数 */
function int(v: unknown, name: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) throw new AgentInputError(`${name} 要是 ${min}–${max} 之间的数`);
  return Math.round(n);
}
/** 按 id 或完整名称找项目；名称撞车时要求改用 id */
function findProject(s: SandglassSnapshot, ref: string) {
  const byId = s.projects.find((x) => x.id === ref);
  if (byId) return byId;
  const byTitle = s.projects.filter((x) => x.title === ref);
  if (byTitle.length > 1)
    throw new AgentInputError(`有 ${byTitle.length} 个项目都叫「${ref}」，请改用 id：${byTitle.map((p) => p.id).join('、')}`);
  if (!byTitle[0]) throw new AgentInputError(`找不到项目：${ref}（先用 list_projects 查 id）`);
  return byTitle[0];
}
/** 写操作用：项目必须存在且没有归档 */
function resolveProject(s: SandglassSnapshot, v: unknown): string | null {
  const ref = str(v, 'project_id', { max: 200 });
  if (!ref) return null;
  const p = findProject(s, ref);
  if (isArchived(p)) throw new AgentInputError(`项目「${p.title}」已完成归档，不能再往里写；需要的话先在流沙里重新启用它`);
  return p.id;
}

export function parseAddTask(s: SandglassSnapshot, a: Record<string, unknown>) {
  const projectId = resolveProject(s, a.project_id);
  const phaseRef = str(a.phase_id, 'phase_id', { max: 200 });
  let milestoneId: string | null = null;
  if (projectId) {
    const p = s.projects.find((x) => x.id === projectId)!;
    if (phaseRef) {
      const m = p.milestones.find((x) => x.id === phaseRef || phaseName(x.title) === phaseRef);
      if (!m) throw new AgentInputError(`项目「${p.title}」里没有阶段：${phaseRef}`);
      milestoneId = m.id;
    } else milestoneId = p.milestones.find((m) => !m.done)?.id ?? null;
  } else if (phaseRef) throw new AgentInputError('指定 phase_id 时也要给 project_id');
  const priority = a.priority === undefined ? undefined : String(a.priority);
  if (priority !== undefined && !['low', 'medium', 'high'].includes(priority))
    throw new AgentInputError('priority 只能是 low / medium / high');
  return {
    title: str(a.title, 'title', { required: true, max: 200 })!,
    notes: str(a.notes, 'notes', { max: 4000 }),
    projectId,
    milestoneId,
    dueDate: date(a.due_date, 'due_date') ?? null,
    scheduledDate: date(a.scheduled_date, 'scheduled_date') ?? null,
    priority: priority as Task['priority'] | undefined,
  };
}

export function parseCompleteTask(s: SandglassSnapshot, a: Record<string, unknown>) {
  const id = str(a.task_id, 'task_id', { required: true, max: 200 })!;
  const t = s.tasks.find((x) => x.id === id);
  if (!t) throw new AgentInputError(`找不到任务：${id}（先用 get_today 或 get_project 查 id）`);
  const p = t.projectId ? s.projects.find((x) => x.id === t.projectId) : null;
  if (p && isArchived(p)) throw new AgentInputError(`任务所在的项目「${p.title}」已归档，不能再改`);
  return t;
}

export function parseLogUnplanned(s: SandglassSnapshot, a: Record<string, unknown>) {
  return {
    title: str(a.title, 'title', { required: true, max: 200 })!,
    projectId: resolveProject(s, a.project_id),
    minutes: int(a.minutes, 'minutes', 0, 600) ?? 15,
  };
}

export function parseWriteReview(a: Record<string, unknown>, now = new Date()) {
  const patch: { winNote?: string; blockerNote?: string; nextStepNote?: string; mood?: number } = {};
  const win = str(a.win, 'win', { max: 2000 });
  const blocker = str(a.blocker, 'blocker', { max: 2000 });
  const next = str(a.next_step, 'next_step', { max: 2000 });
  if (win !== undefined) patch.winNote = win;
  if (blocker !== undefined) patch.blockerNote = blocker;
  if (next !== undefined) patch.nextStepNote = next;
  const mood = int(a.mood, 'mood', 1, 5);
  if (mood !== undefined) patch.mood = mood;
  if (Object.keys(patch).length === 0) throw new AgentInputError('至少写一项：win / blocker / next_step / mood');
  return { date: date(a.date, 'date') ?? todayIso(now), patch };
}

export const AGENT_READ_METHODS = ['list_projects', 'get_project', 'get_today', 'list_deliverables', 'focus_stats'] as const;
export const AGENT_WRITE_METHODS = ['add_task', 'complete_task', 'log_unplanned', 'write_review'] as const;

/** 读操作的统一入口（应用内和 MCP 桥共用） */
export function runAgentRead(s: SandglassSnapshot, method: string, a: Record<string, unknown>, now = new Date()): unknown {
  switch (method) {
    case 'list_projects':
      return listProjects(s, { includeArchived: a.include_archived === true }, now);
    case 'get_project':
      return getProject(s, str(a.project_id, 'project_id', { required: true, max: 200 })!, now);
    case 'get_today':
      return getToday(s, now);
    case 'list_deliverables':
      return listDeliverables(s, { withinDays: int(a.within_days, 'within_days', 0, 3650) }, now);
    case 'focus_stats':
      return focusStats(s, { days: int(a.days, 'days', 1, 90) }, now);
    default:
      throw new AgentInputError(`未知的读操作：${method}`);
  }
}
